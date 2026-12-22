import { installProviders } from './fixtures/declared-plugins.mjs'
import { chromium } from 'playwright'
import { mkdtempSync, rmSync, mkdirSync, existsSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'

const temp = mkdtempSync(join(tmpdir(), 'awareness-test-'))
mkdirSync('.local', { recursive: true })
const probe = createServer()
probe.listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = probe.address().port
probe.close()
function start(web = true) {
  return spawn('bash', ['scripts/serve.sh'], {
    env: {
      ...process.env,
      AWARENESS_TEST_FIXTURES: '1',
      PORT: String(port),
      AWARENESS_DATA: temp,
      AWARENESS_WEB: web ? '1' : '0',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const stopped = once(child, 'exit')
  child.kill('SIGTERM')
  await stopped
}
installProviders(temp, { web: true })
let child = start(false)
const base = 'http://localhost:' + port
const entryFile = join(temp, 'harness/runtime/awareness-' + port + '.url')
let browser
const errors = []
async function ready(web = true) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null || child.signalCode !== null) throw Error('Harness 提前退出')
    try {
      const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) })
      const status = await r.json()
      if (
        r.ok &&
        existsSync(entryFile) &&
        status.authenticatedApi &&
        status.runtime === 'deepseek-harness' &&
        status.clients.includes('@awareness/web') === web
      )
        return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw Error('等待 Harness 启动超时')
}
try {
  await ready(false)
  const env = { ...process.env }
  if (existsSync('.local/browser/fonts.conf')) {
    env.LD_LIBRARY_PATH =
      resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH || '')
    env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
  }
  browser = await chromium.launch({ env })
  const p = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  p.setDefaultTimeout(8000)
  p.on('response', async (r) => {
    const path = new URL(r.url()).pathname
    if (r.status() === 400 && ['/api/apps', '/api/studio', '/api/command'].includes(path)) {
      const info = await r.json().catch(() => ({}))
      console.log('业务请求失败', path, r.request().postDataJSON()?.type, info.error)
    }
  })
  p.on('pageerror', (err) => errors.push(err.message))
  p.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  const see = (t) => p.getByText(t, { exact: true }).filter({ visible: true }).first().waitFor()
  const btn = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => btn(name).click()
  const nav = async (name) => {
    await p.locator('.awareness-panel nav').getByText(name, { exact: true }).click()
    await p
      .locator('h1')
      .getByText(name, { exact: true })
      .or(p.locator('h1').filter({ hasText: name }))
      .first()
      .waitFor()
  }
  const shot = async (id) => {
    await p.evaluate(() => document.fonts.ready)
    await p.screenshot({ path: '.local/' + id + '.jpg', type: 'jpeg', quality: 89 })
  }
  const close = async () => {
    await p.keyboard.press('Escape')
    await p.locator('.slide').waitFor({ state: 'hidden' })
  }
  const api = p.context().request
  const state = async () => await (await api.get(base + '/api/state')).json()
  // 旧版和先以无界面模式运行的实例已有研判会话，第一次进入 DSH 也应可直接对话。
  const legacy = await browser.newContext()
  try {
    const login = await legacy.request
      .get(readFileSync(entryFile, 'utf8').trim(), { maxRedirects: 0 })
      .catch(() => {
        throw Error('无界面初始化登录失败')
      })
    assert.equal(login.status(), 303)
    const prep = await legacy.request.post(base + '/api/command', {
      data: { type: 'assess', sid: 'S105' },
    })
    assert.equal(prep.status(), 200)
    assert.ok((await prep.json()).state.solutions[4].history[0].harness.sessionId)
  } finally {
    await legacy.close()
  }
  await stop(child)
  child = start()
  await ready()
  for (const path of ['/', '/index.html', '/api/state', '/api/sessions/not-linked']) {
    assert.equal((await fetch(base + path)).status, 401)
  }
  assert.equal((await fetch(base + '/api/command', { method: 'POST' })).status, 401)
  const guidePage = await browser.newPage({ viewport: { width: 1040, height: 760 } })
  const response = await guidePage.goto(base + '/#/studio/flows/new')
  assert.equal(response.status(), 401)
  await guidePage.getByRole('heading', { name: '登录工作台' }).waitFor()
  await guidePage.screenshot({ path: '.local/login.jpg', type: 'jpeg', quality: 90 })
  assert.ok((await guidePage.locator('code').textContent()).endsWith('--open studio/flows/new'))
  assert.ok((await guidePage.locator('#manual').textContent()).endsWith('--login studio/flows/new'))
  await guidePage.goto(base + '/#/studio/flows;exit')
  await guidePage.waitForFunction(() => document.querySelector('code')?.textContent.endsWith('--open'))
  await guidePage.goto(readFileSync(entryFile, 'utf8').trim() + '#/studio/sources').catch(() => {
    throw Error('登录跳转失败')
  })
  await guidePage.locator('.studio').waitFor()
  assert.ok(guidePage.url() === base + '/#/studio/sources', '跳转应清理登录参数并保留目标页面')
  await guidePage.close()
  const landing = await fetch(base, { headers: { Accept: 'text/html' } })
  assert.equal(landing.status, 401)
  const guide = await landing.text()
  assert.ok(
    guide.includes('./start.sh --open') && !guide.includes('token=') && !guide.includes('__DSH_BOOT__')
  )
  assert.equal((await fetch(base + '/api/studio', { method: 'POST' })).status, 401)
  assert.equal((await fetch(base + '/api/apps', { method: 'POST' })).status, 401)
  assert.equal(statSync(entryFile).mode & 0o777, 0o600)
  // 临时 profile 使用与本地用户相同的官方登录流程，不把入口地址写到输出。
  const login = await api.get(readFileSync(entryFile, 'utf8').trim(), { maxRedirects: 0 }).catch(() => {
    throw Error('临时 profile 登录失败')
  })
  assert.equal(login.status(), 303)
  assert.equal(login.headers().location, './')
  const home = await api.get(base + '/')
  assert.equal(home.status(), 200)
  const policy = home.headers()['content-security-policy']
  assert.ok(policy.includes("'nonce-") && !policy.includes("'unsafe-eval'"))
  assert.notEqual((await api.get(base + '/')).headers()['content-security-policy'], policy)
  const badOrigin = await api.post(base + '/api/command', {
    headers: { Origin: 'https://example.invalid' },
    data: {},
  })
  assert.equal(badOrigin.status(), 403)
  assert.equal(
    (await api.post(base + '/api/command', { data: { note: 'x'.repeat(33000) } })).status(),
    413
  )
  assert.equal(
    (
      await api.post(base + '/api/command', { data: '{}', headers: { 'Content-Type': 'text/plain' } })
    ).status(),
    415
  )
  const rev = (await state()).revision
  assert.deepEqual(await (await api.get(base + '/api/state?rev=' + rev)).json(), { unchanged: true })
  const save = async (fn) => {
    const resp = p.waitForResponse((r) => r.url() === base + '/api/command')
    await fn()
    const r = await resp
    assert.equal(r.status(), 200)
    return (await r.json()).state
  }
  const modules = []
  p.on('response', (response) => {
    if (response.status() === 200 && response.url().includes('/plugins/')) modules.push(response.url())
  })
  await p.goto(base)
  await see('默认工作区')
  await see('新会话')
  await see('设置')
  await see('插件')
  const panel = p.locator('.awareness-panel')
  const openPanel = async () => {
    await p.getByText('Awareness', { exact: true }).first().click()
    await panel.waitFor()
  }
  await p.locator('[contenteditable=true][role=textbox]:visible').first().waitFor()
  assert.equal(await panel.count(), 0)
  await shot('dsh-home')
  await p.getByText('设置', { exact: true }).first().click()
  await see('通用设置')
  await p.keyboard.press('Escape')
  await p.getByText('插件', { exact: true }).first().click()
  await see('安装、启用和配置插件')
  await p.getByText('新会话', { exact: true }).first().click()
  await see('默认工作区')
  const question = '目前有哪些高风险方案？'
  await p.locator('[contenteditable=true][role=textbox]:visible').first().click()
  await p.keyboard.insertText(question)
  await p.keyboard.press('Enter')
  await see('Awareness · 本地模拟查询')
  const initial = await state()
  assert.equal(initial.revision, rev)
  const countHigh = initial.solutions.filter((s) => s.level >= 2).length
  await p
    .getByText(countHigh + ' 个为高风险及以上', { exact: false })
    .first()
    .waitFor()
  await shot('dsh-chat')
  await openPanel()
  await see('我的应用')
  await click('进入应用')
  await p.locator('[data-dsh-panel="@awareness/app-risk"]').waitFor()
  await click('应用设置')
  await see('风险等级分布')
  await nav('事件中心')
  await click('返回会话')
  await see('Awareness · 本地模拟查询')
  await panel.waitFor({ state: 'detached' })
  assert.equal(new URL(p.url()).hash, '')
  await openPanel()
  await see('我的应用')
  await click('进入应用')
  await click('应用设置')
  await see('风险等级分布')
  const entries = await p.evaluate(() => window.__DSH_BOOT__.entries.map((e) => e.id))
  assert.ok(
    entries.includes('@awareness/web') && entries.includes('@deepseek-ai/dsh-client-ui-renderer')
  )
  for (const component of [
    'ui-layout',
    'ui-sidebar',
    'ui-workspace',
    'ui-chat',
    'ui-settings',
    'ui-plugin-manager',
  ]) {
    assert.ok(entries.includes('@deepseek-ai/dsh-client-' + component))
  }
  assert.ok(modules.some((url) => url.includes('@awareness/web/client.js')))
  assert.equal((await fetch(base + '/app.js')).status, 404)
  await shot('overview')
  await p.getByLabel('趋势时间范围').selectOption('30')
  await click('模拟事件')
  await see('模拟业务事件')
  const after = await save(() => click('提交模拟事件'))
  assert.equal(after.events[0].solutions.length, 2)
  assert.equal(after.events[0].version, '2.5')
  await p.locator('.resultline').getByText('运营简报').waitFor()
  const info = await (await fetch(base + '/api/health')).json()
  assert.ok(info.ok && !('revision' in info) && !('solutions' in info))
  assert.equal(info.runtime, 'deepseek-harness')
  assert.equal(info.webServer, '@deepseek-ai/dsh-host-webserver')
  assert.ok(info.authenticatedApi && info.clients.includes('@deepseek-ai/dsh-client-connection'))
  assert.ok(info.agentLoop && info.tools && info.sessions)
  await nav('Harness 运行中心')
  await see('访问认证')
  await see('Web Server')
  await p.locator('tbody tr').first().click()
  await see('本轮已结束 · 5 次模型响应')
  await see('4 次调用 · 4 条结果 · 0 次错误')
  await p.locator('.toast').waitFor({ state: 'hidden' })
  await shot('harness-session')
  await close()
  await shot('harness')
  await nav('事件中心')
  await p.locator('tbody tr').first().click()
  await p.getByRole('dialog').getByText('云台账', { exact: true }).click()
  await see('Agent 综合研判')
  await shot('detail')
  await p.getByPlaceholder('选择或输入新标签').fill('验收')
  const changed = await save(() => click('添加'))
  assert.ok(changed.solutions[4].tags.includes('验收'))
  await click('提交权限')
  await save(() => p.getByLabel('人工审计限制').selectOption('review'))
  await click('查看依据')
  await see('研判依据')
  await save(() => click('确认等级'))
  await nav('处置任务')
  await click('待审批')
  const selectedId = await p.locator('tbody tr td').first().textContent()
  await p.locator('tbody tr').first().click()
  const approved = await save(() => click('通过审批'))
  assert.equal(approved.tasks.find((t) => t.id === selectedId)?.state, '办理中')
  await save(() => click('模拟办结'))
  await see('补交复核报告')
  await close()
  await nav('工作流编排')
  await p.locator('.react-flow__node').first().waitFor()
  await p.waitForTimeout(500)
  await shot('flow')
  await click('人工审计')
  await p.locator('.react-flow__node').nth(4).waitFor()
  await click('移除')
  await p.waitForTimeout(400)
  await p.locator('.react-flow__edge').first().locator('text').click({ force: true })
  await p.getByLabel('连线条件').selectOption('covered')
  const published = await save(() => click('发布新版本'))
  assert.equal(published.graphs[0].version, 2)
  await click('运行已发布版')
  await save(() => click('运行 v2'))
  await nav('插件管理')
  const agent = p.getByRole('switch', { name: '感知 Agent' })
  await save(() => agent.click())
  await see('研判已暂停')
  await save(() => agent.click())
  await see('Harness 已就绪')
  await nav('研判策略')
  await click('新增标签规则')
  await p.getByPlaceholder('选择已有标签或输入新标签').fill('验收')
  await save(() => click('保存并启用'))
  assert.equal((await state()).rules.at(-1).tag, '验收')
  await nav('审计日志')
  await see('标签规则已更新')
  await nav('解决方案')
  await click('下一页')
  await nav('态势总览')
  // 平台能力使用真实的侧栏、服务与持久化，所有数据都在临时 profile。
  await click('应用面')
  await see('我的应用')
  await shot('apps-home')
  await click('查看申请')
  await p.getByRole('dialog').getByText('任务时间线').waitFor()
  await close()
  await click('应用面')
  await see('我的应用')
  await click('进入应用')
  await see('解决方案风险看板')
  await p.locator('.app-table tbody tr').first().waitFor()
  assert.ok(await p.locator('.app-kind-bars .st-bar').first().isVisible())
  await shot('apps-board')
  await p.locator('.app-title-link').first().click()
  await see('Agent 综合研判')
  assert.equal(await btn('管理研判策略').count(), 0)
  assert.equal(await btn('提交权限').count(), 0)
  await click('应用设置')
  await p.locator('.awareness-panel nav').getByText('应用选项', { exact: true }).click()
  await p.getByLabel('增加研判摘要').check()
  await p.getByLabel('审批人', { exact: true }).selectOption('owner')
  await click('保存到应用草稿')
  await see('菜单与首页')
  assert.equal(await p.getByLabel('增加研判摘要').count(), 0)
  assert.equal(await p.getByTitle('审批提醒').count(), 0)
  await shot('apps-editor')
  await click('预览')
  await see('返回编辑')
  await p.locator('.st-summary').first().waitFor()
  assert.ok(await btn('申请补充材料').isDisabled())
  await click('返回编辑')
  await click('发布应用')
  await see('发布记录')
  await shot('apps-release')
  await click('确认发布 v2')
  await see('解决方案风险看板')
  await p.locator('.st-summary').first().waitFor()
  await click('申请补充材料')
  await see('确认提交')
  await click('确认提交')
  await see('处置任务')
  await p.locator('.awareness-panel main h1').filter({ hasText: '处置任务' }).waitFor()
  await click('管理面')
  await see('应用构建')
  await shot('apps-admin')
  const studioTab = async (t) => p.locator('.awareness-panel nav').getByText(t, { exact: true }).click()
  await studioTab('插件管理')
  await p
    .locator('.build-item')
    .filter({ hasText: '客服反馈单' })
    .first()
    .getByRole('button', { name: '事件与采集' })
    .click()
  await click('发布事件')
  await see('前往应用待办')
  assert.equal(await btn('批准执行').count(), 0)
  await click('应用面')
  await p
    .locator('.app-card')
    .filter({ hasText: '客户反馈' })
    .getByRole('button', { name: /待审批/ })
    .click()
  await click('批准执行')
  await click('管理面')
  await click('平台设置')
  await click('运行诊断')
  await p
    .locator('.st-box')
    .filter({ hasText: '客户反馈助理' })
    .getByText('已完成', { exact: true })
    .first()
    .waitFor()
  await click('应用面')
  await click('客户反馈看板')
  await p.locator('.st-number').filter({ hasText: '1' }).first().waitFor()
  await shot('feedback')
  await click('管理面')
  await studioTab('页面设计')
  await click('新建页面')
  await click('手动编辑')
  await p.getByLabel('页面名称').fill('验收看板')
  await p.getByRole('button', { name: '指标卡', exact: true }).dragTo(p.locator('.st-canvas'))
  await p.getByLabel('显示标题').fill('本期反馈')
  await p.getByLabel('数据接口', { exact: true }).selectOption('customer.recent')
  await click('预览')
  await p.locator('.st-number').filter({ hasText: '1' }).first().waitFor()
  await click('继续编辑')
  await shot('designer')
  await click('存草稿')
  await p
    .locator('.st-box')
    .filter({ hasText: '验收看板' })
    .getByRole('button', { name: '编辑' })
    .click()
  await click('保存到页面库')
  await see('验收看板')
  await studioTab('工作流编排')
  await p
    .locator('.st-box')
    .filter({ hasText: '客户反馈复核' })
    .getByRole('button', { name: '编辑流程' })
    .click()
  await see('流程设计器')
  await shot('studio-flow')
  assert.ok(modules.some((url) => url.includes('@awareness/studio/client.js')))
  assert.ok(modules.some((url) => url.includes('@awareness/workflow-studio/client.js')))
  await studioTab('工作流编排')
  await p
    .locator('.st-box')
    .filter({ hasText: '发版材料复核' })
    .getByRole('button', { name: '编辑流程' })
    .click()
  const graph = p.locator('.wf-map')
  await graph.locator('.react-flow__edge').nth(3).waitFor({ state: 'attached' })
  assert.equal(await graph.locator('.react-flow__node').count(), 6)
  await graph.locator('.react-flow__node-end').waitFor()
  assert.equal(await graph.locator('.react-flow__edge:not([data-id$=":!end"])').count(), 4)
  const anchors = await graph
    .locator('.react-flow__edge:not([data-id$=":!end"]) .react-flow__edge-path')
    .evaluateAll((paths) =>
      paths.map((path) => {
        const p = path.getPointAtLength(0)
        return [p.x, p.y].join(',')
      })
    )
  assert.equal(new Set(anchors).size, 4, '固定规则与模型分支应使用独立的出线端口')
  const target = graph.locator('.react-flow__node[data-id="required"]')
  const pos = await target.boundingBox()
  assert.ok(pos)
  await p.mouse.move(pos.x + 30, pos.y + 20)
  await p.mouse.down()
  await p.mouse.move(pos.x + 60, pos.y + 35, { steps: 10 })
  await p.mouse.up()
  await p.waitForFunction(
    (x) =>
      document.querySelector('.wf-map .react-flow__node[data-id="required"]')?.getBoundingClientRect()
        .x >
      x + 10,
    pos.x
  )
  await click('试跑草稿')
  const trial = p.getByRole('dialog', { name: '试跑草稿' })
  const impact = trial.getByLabel('影响等级')
  assert.equal(await impact.inputValue(), '2')
  await click('查看计划')
  await trial
    .locator('.wf-brief')
    .filter({ hasText: '模型调用 0 次' })
    .filter({ hasText: '申请版本复核材料' })
    .waitFor()
  await impact.selectOption('1')
  await click('查看计划')
  await trial
    .locator('.wf-brief')
    .filter({ hasText: '模型调用 1 次' })
    .filter({ hasText: '生成复核提示' })
    .waitFor()
  await impact.selectOption('0')
  await click('查看计划')
  await trial
    .locator('.wf-brief')
    .filter({ hasText: '模型调用 0 次' })
    .filter({ hasText: '命中跳过条件' })
    .waitFor()
  await trial.getByTitle('关闭').click()
  await studioTab('页面设计')
  await click('新建页面')
  await p.getByLabel('页面需求').fill('创建重点业务风险看板，含近 30 天趋势和 AI 摘要')
  await click('发送需求')
  await see('页面设计器')
  await p.locator('.st-summary').waitFor()
  await shot('generated')
  await click('保存到页面库')
  await see('重点业务解决方案风险看板')
  await studioTab('工作流编排')
  await click('AI 生成流程')
  await p.getByLabel('需求描述').fill('先准备客户摘要，高影响时提交客服复核单')
  await click('生成草稿')
  await see('流程设计器')
  await click('保存流程模板')
  await see('提交客服复核单流程')
  await click('智能体')
  await p
    .locator('.st-box')
    .filter({ hasText: '客户反馈助理' })
    .getByRole('button', { name: '编辑授权' })
    .click()
  await see('事件订阅')
  await click('保存智能体')
  await p.getByRole('dialog').waitFor({ state: 'detached' })
  await click('平台设置')
  await see('动作和工作流授权')
  await click('管理面')
  await see('应用构建')
  await studioTab('插件管理')
  await see('@test/source-warehouse')
  await see('@test/process-book')
  await shot('discover-all')
  await click('数据源')
  await panel.getByText('@test/process-book', { exact: true }).waitFor({ state: 'detached' })
  await see('@test/source-warehouse')
  assert.equal(await panel.getByText('@test/process-book', { exact: true }).count(), 0)
  assert.equal(await panel.getByText('登记回执', { exact: true }).count(), 0)
  assert.equal(await panel.getByText('本地适配器').count(), 0)
  await panel.getByLabel('搜索 DSH 插件或能力').fill('warehouse')
  await panel.getByText('库存记录', { exact: true }).first().waitFor()
  await shot('discover-source')
  await click('处置流程')
  await see('@test/process-book')
  assert.equal(await panel.getByText('@test/source-warehouse', { exact: true }).count(), 0)
  await panel.getByLabel('搜索 DSH 插件或能力').fill('book')
  await panel.getByText('登记回执', { exact: true }).first().waitFor()
  await shot('discover-process')
  await p
    .locator('.build-item')
    .filter({ hasText: '库存登记' })
    .getByRole('button', { name: '查看契约' })
    .click()
  await click('用此流程开始编排')
  await see('1 · 库存登记')
  await studioTab('构建首页')
  await p.getByLabel('应用名称').fill('库存管理')
  await p.getByLabel('触发事件的数据源').selectOption('warehouse')
  assert.equal(await p.getByLabel('要执行的流程').inputValue(), '')
  await p.getByLabel('要执行的流程').selectOption('book')
  assert.equal(await p.getByLabel('要执行的流程').inputValue(), 'book')
  assert.equal(await p.getByLabel('页面展示的查询').inputValue(), 'warehouse.records')
  await shot('build-ready')
  await click('生成应用草稿')
  await see('菜单与首页')
  await click('事件与流程')
  await see('库存变化 → 库存管理 · 事件处理')
  await click('移除触发')
  await p.getByLabel('事件源', { exact: true }).selectOption('warehouse')
  await p.getByLabel('触发工作流', { exact: true }).selectOption({ label: '库存管理 · 事件处理' })
  await click('添加触发')
  await see('库存变化 → 库存管理 · 事件处理')
  await shot('build-binding')
  await click('预览')
  await see('流程受理记录')
  await click('返回编辑')
  await click('发布应用')
  await click('确认发布 v1')
  await see('流程受理记录')
  await shot('build-result')
  await click('管理面')
  await studioTab('插件管理')
  await p
    .locator('.build-item')
    .filter({ hasText: '库存变化' })
    .getByRole('button', { name: '事件与采集' })
    .click()
  await click('发布事件')
  await see('前往应用待办')
  await click('前往应用待办')
  await click('批准执行')
  await see('已完成')
  await studioTab('库存管理 · 总览')
  await p.locator('.st-number').filter({ hasText: '1' }).first().waitFor()
  await p.locator('table').last().getByText('库存', { exact: true }).first().waitFor()
  await shot('build-receipt')
  await click('管理面')
  await see('应用构建')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(350)
  await shot('build-mobile')
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await p.setViewportSize({ width: 1440, height: 960 })
  await click('应用面')
  await click('进入应用')
  await click('应用设置')
  await see('风险等级分布')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(400)
  await shot('mobile')
  await click('切换导航')
  await nav('处置任务')
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('返回会话')
  await see('Awareness · 本地模拟查询')
  await p.setViewportSize({ width: 1440, height: 960 })
  assert.deepEqual(errors, [])
  const session = after.solutions[4].history[0].harness.sessionId
  const recordUrl = base + '/api/sessions/' + session
  const saved = await (await api.get(recordUrl)).json()
  assert.ok(saved.completed)
  assert.equal((await api.get(base + '/api/sessions/not-linked')).status(), 404)
  await p.goto('about:blank')
  await stop(child)
  assert.ok(!existsSync(entryFile))
  child = start(false)
  await ready(false)
  assert.equal((await fetch(base + '/')).status, 404)
  assert.equal((await fetch(base + '/api/state')).status, 401)
  const headless = await api.post(base + '/api/command', {
    data: {
      type: 'ingest',
      kind: 'release',
      service: 'v4',
      version: '2.6',
      impact: 1,
      note: '无界面验收',
    },
  })
  assert.equal(headless.status(), 200)
  const result = await headless.json()
  assert.equal(result.state.events[0].outcome, '已研判')
  assert.equal(result.state.solutions[4].history[0].harness.tools.length, 4)
  await stop(child)
  child = start()
  await ready()
  assert.deepEqual(await (await api.get(recordUrl)).json(), saved)
  assert.equal((await state()).graphs[0].version, 2)
  await p.goto(base + '/#/studio/apps/risk.board')
  await see('解决方案风险看板')
  await p.locator('.st-summary').waitFor()
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(600)
  await shot('application-mobile')
  assert.ok(
    await p.locator('.awareness-panel .main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
  )
  await p.setViewportSize({ width: 1440, height: 960 })
  await p.goto(base + '/#/harness')
  await see('Web Server')
  await click('返回会话')
  await see(question)
  await p.getByText(question, { exact: true }).first().click()
  await see('Awareness · 本地模拟查询')
  assert.deepEqual(errors, [])
  const editor = p.locator('[contenteditable=true][role=textbox]:visible').first()
  await editor.click()
  await p.keyboard.insertText('生成客户反馈看板，包含 AI 摘要')
  await p.keyboard.press('Enter')
  await p.getByText('已生成本地模拟草稿', { exact: false }).first().waitFor()
  const persisted = await (await api.post(base + '/api/studio', { data: { type: 'info' } })).json()
  assert.ok(persisted.result.pages.some((p) => p.draft?.title === '客户反馈看板'))
  assert.ok(persisted.result.pages.some((p) => p.published?.title === '验收看板'))
  assert.equal(persisted.result.applications[0].history[0].version, 2)
  assert.ok(persisted.result.catalog.sources.some((s) => s.id === 'warehouse'))
  assert.ok(persisted.result.catalog.workflows.some((s) => s.id === 'book'))
  assert.ok(!('connections' in persisted.result))
  assert.ok(
    persisted.result.applications.some((a) => a.config.bindings?.some((b) => b.source === 'warehouse'))
  )
  assert.deepEqual(errors, [])
  console.log(
    '浏览器验收通过，覆盖DSH 插件分类发现、查询归属、停用与重启加载、快速组装、触发绑定、发布审批和回执、应用目录、管理面与应用面切换、应用草稿和发布、业务按钮、旧链接恢复、移动应用、订阅与审批、拖拽看板、对话生成、流程发布、已有研判会话升级、官方首页、对话查询、业务面板切换、历史会话、深链接、官方 Web Server、登录鉴权、请求限制、Web 插件加载、无界面研判、Harness 会话、重启回读、总览、事件、方案、审批、编排、插件、策略、审计与移动布局。'
  )
} finally {
  if (errors.length) console.error(errors)
  if (browser) await browser.close()
  await stop(child)
  rmSync(temp, { recursive: true, force: true })
}
