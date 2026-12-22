// 同一个 Web 宿主里发布应用、由宿主安装、移除构建平台后继续收发事件。
import { nativeWeb } from './fixtures/native-web.mjs'
import { installProviders } from './fixtures/declared-plugins.mjs'
import { mkdtempSync, writeFileSync, rmSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'dsh-application-install-'))
const s = createServer()
s.listen(0, '127.0.0.1')
await once(s, 'listening')
const base = 'http://localhost:' + s.address().port
s.close()
const host = nativeWeb(dir, base)
try {
  writeFileSync(host.patch, '- ' + JSON.stringify(host.workspace) + '\n')
  host.install()
  installProviders(dir)
  let api = await host.start()
  const post = async (data, path = '/api/awareness/studio') => {
    const resp = await api.post(path, { data })
    const body = await resp.json()
    assert.ok(resp.ok(), body.error)
    return body.result
  }
  const draft = await post({
    type: 'compose',
    source: 'inventory',
    process: 'record',
    query: 'inventory.records',
    title: '库存直装',
  })
  const { id, revision } = draft
  await post({ type: 'applicationPublish', id, revision })
  await assert.rejects(post({ type: 'applicationInstall', id, version: 99 }), /版本不存在/)
  const first = await api.get('/api/awareness/application-package?id=' + id + '&version=1')
  assert.equal(first.status(), 200)
  const install = await post({ type: 'applicationInstall', id, version: 1 })
  console.log('应用直装', install)
  assert.ok(host.manifest().dsh.profile.bundles.includes('@awareness/app-' + id))
  const root = '/api/dsh-app/' + id
  if (install.restart) {
    await host.stop()
    api = await host.start()
  }
  assert.equal((await post({ type: 'list' }, root + '/apps'))[0].title, '库存直装')
  const input = { item: '独立插件', count: 4 }
  await post({ source: 'inventory', key: 'inv1', input }, root + '/events')
  const history = () => post({ type: 'history', id, version: 1 }, root + '/apps')
  assert.deepEqual(
    (await history()).map((r) => r.state),
    ['review']
  )
  assert.deepEqual(await post({ type: 'history', id, version: 1 }, '/api/awareness/apps'), [])
  const second = await api.get('/api/awareness/application-package?id=' + id + '&version=1')
  assert.ok((await first.body()).equals(await second.body()))
  await host.stop()
  host.remove()
  renameSync(join(dir, 'plugins.patch.yml'), join(dir, 'providers-disabled.yml'))
  renameSync(host.data, join(dir, 'platform-backup'))
  api = await host.start(true, false)
  const [run] = await history()
  assert.equal(run.state, 'review')
  await post({ type: 'decision', id, version: 1, run: run.id, yes: true }, root + '/apps')
  assert.equal((await history())[0].state, 'done')
  console.log('移除 Awareness、删除原生提供方配置、移走原业务库后仍能完成审批')
} finally {
  await host.stop()
  rmSync(dir, { recursive: true, force: true })
}
