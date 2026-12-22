import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Repository } from '../server/platform/repository'
import { newSpec } from '../shared/applications'

const remote = { url: 'https://github.com/awareness-tests/releases.git', branch: 'main' }
function legacy() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE builder_settings(k TEXT PRIMARY KEY,v TEXT);
    CREATE TABLE builder_versions(seq INTEGER PRIMARY KEY,id TEXT,spec TEXT,files TEXT)`)
  const set = (key: string, value: unknown) =>
    db.prepare('INSERT INTO builder_settings VALUES(?,?)').run(key, JSON.stringify(value))
  set('remote', remote)
  function deploy(id: string, version = '1.0.0') {
    const item = { kind: 'source' as const, id, version, title: '数据源 ' + id }
    const files = version === '1.0.0' ? { 'legacy.ts': 'v1', 'index.ts': id } : { 'index.ts': version }
    db.prepare('INSERT INTO builder_versions(id,spec,files) VALUES (?,?,?)').run(
      id,
      JSON.stringify(item),
      JSON.stringify(files)
    )
    return item
  }
  return { db, set, deploy }
}

test('升级保留旧仓库和分支提交位置，重启不会将新部署自动标为发布', () => {
  const { db, set, deploy } = legacy()
  deploy('first')
  deploy('second')
  set(remote.url + '#main', { seq: 1, commit: 'previous' })
  const r = new Repository(db)
  assert.equal(r.status().pending, 1)
  assert.equal(r.status().commit, 'previous')
  assert.deepEqual(r.status().remote, remote)
  const old = deploy('local')
  deploy('local', '1.0.1')
  assert.throws(() => r.publishPlugin(old), /插件版本已变化/)
  assert.throws(() => r.publishPlugin({ ...old, id: 'external' }), /插件助手/)
  assert.throws(() => r.configure({ ...remote, branch: '../outside' }), /格式/)
  r.configure({ ...remote, branch: 'other' })
  assert.equal(r.status().pending, 2)
  assert.throws(() => r.checkDestination(remote), /仓库配置已修改/)
  r.configure(null)
  assert.equal(r.status().remote, null)
  r.configure(remote)
  const restarted = new Repository(db)
  assert.equal(restarted.status().pending, 1)
  assert.equal(restarted.status().releases.length, 2)
  assert.equal(restarted.status().deployed.length, 3)
  assert.equal(restarted.status().commit, 'previous')
  db.close()
})

test('单独发布只同步当前包，批量补推不回退已发布版本，应用使用实际 DSH 包', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'awareness-release-'))
  const bare = join(root, 'remote.git')
  const git = (...args: string[]) =>
    execFileSync('git', ['--git-dir', bare, ...args], { encoding: 'utf8' }).trim()
  const { db, deploy } = legacy()
  const env = { ...process.env }
  t.after(() => {
    db.close()
    process.env = env
    rmSync(root, { force: true, recursive: true })
  })
  Object.assign(process.env, {
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'url.file://' + bare + '.insteadOf',
    GIT_CONFIG_VALUE_0: remote.url,
  })
  git('init', '--bare', '-q', '-b', 'main')
  deploy('one')
  const two = deploy('two')
  const r = new Repository(db, root)
  deploy('private')
  const app = {
    spec: newSpec('dashboard', '示例'),
    version: 1,
    at: 1,
    pages: [],
    agents: [],
    flows: [],
    versions: {},
    targets: [],
  }
  const files = {
    'cordis.patch.yml': '- insert: []',
    'manifest.json': JSON.stringify(app),
    'runtime.mjs': 'export default {}',
  }
  r.recordApp(app, files)
  assert.deepEqual(r.application(app.spec.id, 1), files)
  r.sync({ kind: 'app', id: app.spec.id })
  assert.throws(() => r.configure(null), /正在同步/)
  r.publishPlugin(two)
  r.publishPlugin(two)
  await r.idle()
  assert.equal(r.status().pending, 1, r.status().problem)
  assert.equal(git('rev-list', '--count', 'main'), '2')
  const tree = () => git('ls-tree', '--name-only', '-r', 'main')
  assert.doesNotMatch(tree(), /source-(one|private)/)
  for (const [file, content] of Object.entries(files))
    assert.equal(git('show', 'main:awareness-plugins/app-dashboard/' + file), content.trim())
  const restart = new Repository(db, root)
  assert.equal(restart.status().pending, 1)
  restart.sync()
  await restart.idle()
  assert.equal(restart.status().pending, 0)
  assert.equal(git('rev-list', '--count', 'main'), '3')
  assert.match(tree(), /source-one/)
  assert.doesNotMatch(tree(), /source-private/)
  restart.publishPlugin(deploy('two', '1.0.1'))
  await restart.idle()
  assert.equal(restart.status().pending, 0, restart.status().problem)
  assert.doesNotMatch(tree(), /source-two\/legacy/)
  assert.match(tree(), /source-one\/legacy/)
  restart.sync()
  await restart.idle()
  assert.equal(git('rev-list', '--count', 'main'), '4')
})
