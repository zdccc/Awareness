// 业务包在全新的 DSH Web 中安装，不保留任何开发平台路径或插件依赖。
import { nativeWeb } from './fixtures/native-web.mjs'
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

export async function verifyApplication(
  path,
  id,
  title,
  source = 'arrival',
  input = { name: '独立验收货物' }
) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-app-only-'))
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://localhost:' + server.address().port
  server.close()
  const host = nativeWeb(dir, base)
  const name = '@awareness/app-' + id
  const root = '/api/dsh-app/' + id
  const original = host.manifest().dsh.profile.bundles
  const env = { ...process.env }
  if (existsSync('.local/browser/fonts.conf')) {
    env.LD_LIBRARY_PATH =
      resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH || '')
    env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
  }
  let browser, page
  try {
    writeFileSync(
      host.patch,
      '- ' +
        JSON.stringify(host.workspace) +
        '\n- id: ui-settings-models\n  name: "@deepseek-ai/dsh-client-ui-settings-models"\n  config: {credentialOnboarding: false}\n'
    )
    host.installApp(path)
    assert.deepEqual(host.manifest().dsh.profile.bundles, [...original, name])
    assert.ok(!host.manifest().dsh.profile.bundles.includes('@awareness/platform'))
    let api = await host.start(true, false)
    const call = async (data, route = '/apps') => {
      const resp = await api.post(root + route, { data })
      const body = await resp.text()
      assert.ok(resp.ok(), resp.status() + ' ' + body.slice(0, 250))
      return JSON.parse(body).result
    }
    assert.notEqual(
      (await api.post('/api/awareness/studio', { data: { type: 'catalog' } })).status(),
      200
    )
    assert.equal(
      (await fetch(base + root + '/apps', { method: 'POST', redirect: 'manual' })).status,
      401
    )
    const [app] = await call({ type: 'list' })
    assert.equal(app.title, title)
    const ref = { id, version: app.version }
    const history = () => call({ ...ref, type: 'history' })
    assert.deepEqual(await history(), [])
    await assert.rejects(call({ ...ref, type: 'history', id: 'another' }), /400/)
    await assert.rejects(call({ source: 'unknown', key: 'A', input }, '/events'), /400/)
    const event = { source, key: 'A', input }
    assert.equal((await call(event, '/events')).duplicate, false)
    assert.equal((await call(event, '/events')).duplicate, true)
    assert.deepEqual(
      (await history()).map((r) => r.state),
      ['review']
    )
    await host.stop()
    api = await host.start(true, false)
    assert.equal((await history())[0].state, 'review')
    browser = await chromium.launch({ env })
    page = await browser.newPage({
      storageState: await api.storageState(),
      locale: 'zh-CN',
      viewport: { width: 1366, height: 868 },
    })
    page.setDefaultTimeout(9500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 140)))
    const button = (name) => page.getByRole('button', { name, exact: true })
    await page.goto(base)
    await button('继续').click()
    await button(title).click()
    const panel = page.locator('[data-dsh-panel="dsh-app-' + id + '"]')
    await panel
      .getByText(String(Object.values(input)[0]), { exact: true })
      .first()
      .waitFor()
    await panel.getByRole('button', { name: /我的待办/ }).click()
    await button('批准执行').click()
    await button('批准执行').waitFor({ state: 'hidden' })
    assert.equal((await history())[0].state, 'done')
    await button(app.pages[0].title).click()
    const screen = await call({ ...ref, type: 'screen', page: app.pages[0].id })
    assert.deepEqual(screen.board.receipts.rows, [input])
    await panel.getByText('流程受理记录', { exact: true }).waitFor()
    await page.screenshot({ path: '.local/standalone-app.jpg' })
    await button('返回会话').click()
    await panel.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    await host.stop()
    host.removeApp(name)
    assert.deepEqual(host.manifest().dsh.profile.bundles, original)
    host.installApp(path)
    api = await host.start(true, false)
    assert.equal((await history())[0].state, 'done')
    console.log('无 Awareness 的 DSH 独立安装、鉴权、事件去重、重启审批、页面回执、卸载重装通过')
  } catch (e) {
    if (page && !page.isClosed())
      await page.screenshot({ path: '.local/standalone-failure.jpg' }).catch(() => {})
    throw e
  } finally {
    await browser?.close()
    await host.stop()
    rmSync(dir, { recursive: true, force: true })
  }
}
