// 只在临时 profile 中发布应用，切换管理面并真实重启 DSH。
import { writeFileSync, mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { nativeWeb } from './native-web.mjs'
import { request } from 'playwright'

export async function openSettings(page) {
  const settings = page.getByText('设置', { exact: true })
  if (!(await settings.isVisible())) await page.getByText('更多', { exact: true }).last().click()
  await settings.click()
}

export async function launchTestProfile(fixtures = false) {
  const dir = mkdtempSync(join(tmpdir(), 'awareness-graph-'))
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  server.close()
  const base = 'http://localhost:' + port
  const entry = join(dir, 'harness/runtime/awareness-' + port + '.url')
  const native =
    process.env.AWARENESS_INSTALL_TEST === '1' && !fixtures ? nativeWeb(dir, base) : undefined
  if (native) {
    // 无模型场景需保留空目录，关闭首次启动时会阻挡画布操作的配置向导。
    writeFileSync(
      native.patch,
      '- ' +
        JSON.stringify(native.workspace) +
        '\n- id: ui-settings-models\n  name: "@deepseek-ai/dsh-client-ui-settings-models"\n  config: {credentialOnboarding: false}\n'
    )
    native.install()
  }
  const apiRoot = native?.apiRoot ?? '/api'
  let child, api
  async function start(studio) {
    if (native) {
      api = await native.start(studio)
      return
    }
    child = spawn('bash', ['scripts/serve.sh'], {
      env: {
        ...process.env,
        AWARENESS_TEST_FIXTURES: fixtures ? '1' : '0',
        PORT: String(port),
        AWARENESS_DATA: dir,
        AWARENESS_STUDIO: studio ? '1' : '0',
        AWARENESS_WEB: '1',
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    for (let i = 0; i < 130; i++) {
      if (child.exitCode !== null) throw Error('DSH 启动失败')
      if (existsSync(entry)) {
        const health = await fetch(base + '/api/health')
          .then((r) => r.json())
          .catch(() => null)
        if (health?.authenticatedApi) {
          assert.equal(health.workflowEngine, 'langgraph')
          assert.equal(health.clients.includes('@awareness/studio'), studio)
          assert.equal(health.clients.includes('@awareness/workflow-studio'), studio)
          api = await request.newContext({ baseURL: base })
          const login = await api.get(readFileSync(entry, 'utf8').trim(), { maxRedirects: 0 })
          assert.equal(login.status(), 303)
          return
        }
      }
      await sleep(100)
    }
    throw Error('DSH 启动超时')
  }
  async function stop() {
    if (native) return native.stop()
    await api?.dispose()
    if (child?.exitCode === null && child.signalCode === null) {
      const until = once(child, 'exit')
      child.kill('SIGTERM')
      await until
    }
  }
  async function post(data, studio = true) {
    const res = await api.post(apiRoot + (studio ? '/studio' : '/apps'), { data })
    const body = await res.json()
    if (!res.ok()) throw Error(body.error || '请求失败')
    return body.result
  }
  const inspect = (fn) => {
    const db = new DatabaseSync(join(native?.data ?? dir, 'awareness.sqlite'), { readOnly: true })
    try {
      return fn(db)
    } finally {
      db.close()
    }
  }
  return {
    start,
    stop,
    apiRoot,
    profilePatch: native?.patch ?? join(dir, 'harness/profiles/awareness/cordis.patch.yml'),
    modelId: native ? 'agent-default-model' : 'agent-model-selection',
    post,
    inspect,
    dir,
    base,
    api: {
      get: (...args) => api.get(...args),
      post: (...args) => api.post(...args),
      storageState: () => api.storageState(),
    },
  }
}
