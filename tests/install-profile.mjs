// 在普通 DSH Web profile 中真实安装、移除、重装。测试使用临时配置与模拟模型目录。
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { nativeWeb } from './fixtures/native-web.mjs'

const server = createServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://localhost:' + server.address().port
server.close()
const dir = mkdtempSync(join(tmpdir(), 'awareness-install-'))
const host = nativeWeb(dir, base)
const before = host.manifest().dsh.profile.bundles
const env = { ...process.env }
if (existsSync('.local/browser/fonts.conf')) {
  env.LD_LIBRARY_PATH =
    resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH || '')
  env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
}
let browser
try {
  process.env.AWARENESS_LOCAL_MODEL = 'loopback-test'
  const overrides = [
    host.workspace,
    {
      id: 'llm-pi-ai',
      name: '@deepseek-ai/dsh-llm-pi-ai',
      config: {
        providers: {
          warehouse: {
            apiKeyEnv: 'AWARENESS_LOCAL_MODEL',
            displayName: '已有提供商',
            api: 'openai-completions',
            baseURL: 'http://127.0.0.1:1/v1',
            models: [{ id: 'existing', name: '已有模型' }],
          },
        },
      },
    },
    {
      id: 'agent-default-model',
      name: '@deepseek-ai/dsh-agent-default-model',
      config: { provider: 'warehouse', model: 'existing' },
    },
  ]
  writeFileSync(host.patch, overrides.map((c) => '- ' + JSON.stringify(c) + '\n').join(''))
  const api = await host.start(true, false)
  assert.notEqual(
    (await api.post(host.apiRoot + '/studio', { data: { type: 'catalog' } })).status(),
    200
  )
  browser = await chromium.launch({ env })
  const original = await browser.newPage({ storageState: await api.storageState(), locale: 'zh-CN' })
  await original.goto(base)
  await original.getByRole('button', { name: '继续', exact: true }).click({ timeout: 8000 })
  // 欢迎页确认会异步写入宿主设置，完成后再采集安装前基线。
  for (let i = 0; i < 100 && !readFileSync(host.patch, 'utf8').includes('welcomeNoticeVersion'); i++) {
    await original.waitForTimeout(50)
  }
  assert.match(readFileSync(host.patch, 'utf8'), /welcomeNoticeVersion/)
  await original.getByText('新会话', { exact: true }).first().waitFor({ timeout: 7000 })
  await original.getByText('默认工作区', { exact: true }).first().waitFor({ timeout: 7000 })
  await original.close()
  await host.stop()
  const previous = readFileSync(host.patch, 'utf8')
  assert.ok(previous.includes('AWARENESS_LOCAL_MODEL'))
  console.log('原生 DSH Web 在安装前已运行，保留既有模型配置')
  host.install()
  assert.deepEqual(host.manifest().dsh.profile.bundles, [...before, '@awareness/platform'])
  assert.equal(readFileSync(host.patch, 'utf8'), previous)
  const installed = await host.start()
  const result = async (client, body) => {
    const res = await client.post(host.apiRoot + '/studio', { data: body })
    const data = await res.json()
    assert.ok(res.ok(), data.error)
    return data.result
  }
  const d = await result(installed, { type: 'catalog' })
  console.log(
    '模型目录',
    d.runtime.models.map((m) => m.id)
  )
  assert.ok(d.runtime.models.some((m) => m.id === 'dsh:warehouse/existing'))
  assert.ok(d.runtime.models.some((m) => m.id === 'dsh:default'))
  assert.ok(
    [401, 403].includes(
      (await fetch(base + host.apiRoot + '/studio', { method: 'POST', redirect: 'manual' })).status
    )
  )
  assert.ok(!existsSync(join(dir, '.local/data')))
  assert.ok(existsSync(join(host.data, 'awareness.sqlite')))
  const page = await browser.newPage({
    storageState: await installed.storageState(),
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message.split('http')[0]))
  await page.goto(base)
  await page.waitForTimeout(1200)
  const button = (name) => page.getByRole('button', { name, exact: true })
  if (await button('继续').isVisible()) await button('继续').click()
  await page.waitForTimeout(500)

  await page.getByText('默认工作区', { exact: true }).first().waitFor()
  await button('Awareness').click()
  await page.locator('.awareness-panel').waitFor()
  await page.goto(base + '/#/studio/flows/new')
  await button('AI 绘图').click()
  await button('一键生成').waitFor()
  assert.equal(await page.getByLabel('绘图模型').inputValue(), 'dsh:default')
  await page.screenshot({ path: '.local/installed-flow.jpg' })
  await page.goto(base + '/#/studio/builder')
  await page.getByRole('heading', { name: '插件助手', exact: true }).waitFor()
  await page.goto(base + '/#/studio/pages/new')
  await page.getByLabel('设计模型').waitFor()
  await button('返回会话').click()
  await page.locator('.awareness-panel').waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  await browser.close()
  browser = undefined
  console.log('宿主认证、侧栏、AI 绘图、插件助手、页面设计和返回会话通过')
  await result(installed, {
    type: 'flowDraft',
    flow: {
      id: 'repeat',
      title: '重装后保留',
      fields: {},
      steps: [],
      model: 'local',
      mode: 'graph',
      instructions: '顺序处理',
      policy: 'auto',
      output: { summary: { title: '结论', type: 'string' } },
    },
  })
  await host.stop()
  host.remove()
  assert.deepEqual(host.manifest().dsh.profile.bundles, before)
  assert.equal(readFileSync(host.patch, 'utf8'), previous)
  const bare = await host.start(true, false)
  assert.notEqual(
    (await bare.post(host.apiRoot + '/studio', { data: { type: 'catalog' } })).status(),
    200
  )
  await host.stop()
  host.install()
  const restored = await host.start()
  const catalog = await result(restored, { type: 'catalog' })
  assert.equal(catalog.drafts[0].title, '重装后保留')
  assert.equal(readFileSync(host.patch, 'utf8'), previous)
  console.log('官方 CLI 移除、原生宿主重启、重装后读取旧草稿、原配置逐字节比对通过')
} finally {
  await browser?.close()
  await host.stop()
  rmSync(dir, { recursive: true, force: true })
}
