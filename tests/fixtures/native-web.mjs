import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { request } from 'playwright'

// 测试使用原生 Web profile，从项目树外启动。宿主配置和浏览器凭据只存在临时目录与内存。
export function nativeWeb(dir, base) {
  const home = join(dir, 'harness')
  const profile = join(home, 'profiles/web')
  const patch = join(profile, 'cordis.patch.yml')
  // WSL 测试容器没有 xdg-user-dir，给宿主指定独立文档目录。
  const workspace = {
    id: 'workspace-controller',
    name: '@deepseek-ai/dsh-api-workspace-controller',
    config: { documentsDirectory: dir },
  }
  const manifest = () => JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
  const dsh = process.env.AWARENESS_DSH_BIN || 'dsh'
  const artifact = resolve(
    'dist/awareness-platform-' + JSON.parse(readFileSync('package.json', 'utf8')).version + '.tgz'
  )
  function env() {
    const env = {
      ...process.env,
      DSH_HOME: home,
      DSH_TELEMETRY_DISABLED: '1',
      DSH_AGENTS_HOME: join(dir, 'agents'),
    }
    delete env.AWARENESS_DATA
    delete env.AWARENESS_TEST_FIXTURES
    delete env.NODE_PATH
    return env
  }
  const run = (args) =>
    execFileSync(dsh, args, { cwd: dir, env: env(), encoding: 'utf8', timeout: 45000 })
  const config = () => run(['web', '--dump-config'])
  config()
  const companion = process.env.AWARENESS_TEST_COMPANION
  if (companion) run(['plugin', '--profile', 'web', 'add', resolve(companion)])
  function install() {
    assert.ok(existsSync(artifact), '先执行 npm run pack:plugin')
    run(['plugin', '--profile', 'web', 'add', artifact])
    assert.equal(manifest().dsh.profile.bundles.filter((id) => id === '@awareness/platform').length, 1)
    assert.match(config(), /id: awareness-platform/)
  }
  function remove() {
    run(['plugin', '--profile', 'web', 'remove', '@awareness/platform'])
    assert.ok(!manifest().dsh.profile.bundles.includes('@awareness/platform'))
    assert.doesNotMatch(config(), /id: awareness-platform/)
  }
  let child, api
  const apiRoot = '/api/awareness'
  async function start(studio = true, installed = true) {
    const extra = join(dir, 'plugins.patch.yml')
    const args = ['--profile', 'web', '--no-open', '--port', new URL(base).port]
    if (existsSync(extra)) args.splice(2, 0, '--patch', extra)
    const environment = env()
    environment.AWARENESS_STUDIO = studio ? '1' : '0'
    child = spawn(dsh, args, { cwd: dir, env: environment, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const capture = (chunk) => {
      output = (output + chunk).slice(-24000)
    }
    child.stdout.on('data', capture)
    child.stderr.on('data', capture)
    const diagnostics = () =>
      output
        .replace(/https?:\/\/\S+/g, '[URL]')
        .replace(/token=[^\s]+/gi, '[secret]')
        .slice(-2400)
    for (let i = 0; i < 200; i++) {
      if (child.exitCode !== null) break
      const token = output.match(/http:\/\/(?:localhost|127\.0\.0\.1):\d+\/\?token=([\w-]+)\s/)?.[1]
      if (token) {
        api = await request.newContext({ baseURL: base })
        const resp = await api.get('/?token=' + token, { maxRedirects: 0 }).catch(() => null)
        assert.equal(resp?.status(), 303, '宿主登录失败')
        if (installed) {
          const check = await api.get(apiRoot + '/health')
          const health = await check.json().catch(() => null)
          if (!health?.authenticatedApi)
            throw Error('插件未就绪 ' + check.status() + ' ' + diagnostics())
          assert.equal(health.profile, 'web')
          assert.equal(health.workflowEngine, 'langgraph')
          assert.ok(health.clients.includes('@awareness/platform'))
          if (companion) {
            const name = JSON.parse(readFileSync(join(companion, 'package.json'), 'utf8')).name
            assert.ok(health.clients.includes(name))
            console.log('验证已有客户端共存', name)
          }
        }
        return api
      }
      await sleep(100)
    }
    throw Error('原生 DSH 启动失败 ' + diagnostics())
  }
  async function stop() {
    await api?.dispose()
    if (child?.exitCode === null && child.signalCode === null) {
      const until = once(child, 'exit')
      child.kill('SIGTERM')
      await until
    }
  }
  return {
    install,
    installApp: (path) => run(['plugin', '--profile', 'web', 'add', '--offline', resolve(path)]),
    removeApp: (name) => run(['plugin', '--profile', 'web', 'remove', name]),
    remove,
    manifest,
    home,
    patch,
    workspace,
    apiRoot,
    start,
    stop,
    config,
    data: join(home, 'awareness/web'),
  }
}
