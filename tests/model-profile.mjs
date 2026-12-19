// 真实 DSH + 官方 pi-ai 适配器。推理端点仅在测试期间监听回环地址。
import { launchTestProfile } from './fixtures/dsh-profile.mjs'
import { installProviders } from './fixtures/declared-plugins.mjs'
import { createServer } from 'node:http'
import { appendFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const calls = [],
  nodeCalls = []
let invalid = false
const endpoint = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const { messages, model } = JSON.parse(body)
  const content = messages.at(-1).content
  const question = JSON.parse(typeof content === 'string' ? content : content[0].text)
  const node = question.kind === 'node'
  const list = node ? nodeCalls : calls
  list.push({ model, question })
  const answer = JSON.stringify(
    node
      ? question.results.length
        ? { value: '模型核对完成' }
        : { tool: 'warehouse.records', input: {} }
      : {
          targets: invalid ? ['not.granted'] : [question.available[0]],
          reason: '按授权选择',
        }
  )
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const [delta, finish_reason] of [
    [{ role: 'assistant', content: answer }, null],
    [{}, 'stop'],
  ]) {
    const chunk = {
      id: 'local-test',
      object: 'chat.completion.chunk',
      created: 1,
      model,
      choices: [{ index: 0, delta, finish_reason }],
    }
    res.write('data: ' + JSON.stringify(chunk) + '\n\n')
  }
  res.end('data: [DONE]\n\n')
})
endpoint.listen(0, '127.0.0.1')
await once(endpoint, 'listening')
const { start, stop, api, post, dir, base } = await launchTestProfile()
const file = join(dir, 'harness/profiles/awareness/cordis.patch.yml')
const route = 'local-fixture'
const fallback = 'dsh:default'
const pinned = 'dsh:local-fixture/alpha%2Fchat'
process.env.AWARENESS_LOOPBACK_TEST = 'local-only'
const profile = {
  apiKeyEnv: 'AWARENESS_LOOPBACK_TEST',
  displayName: '隔离提供商',
  api: 'openai-completions',
  baseURL: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
  models: [
    { id: 'alpha/chat', name: '甲模型' },
    { id: 'beta', name: '乙模型' },
  ],
}
const override = (id, name, config) =>
  appendFileSync(file, '- ' + JSON.stringify({ id, name: '@deepseek-ai/dsh-' + name, config }) + '\n')
const changeDefault = (model) =>
  override('agent-model-selection', 'agent-default-model', { provider: route, model })
let browser
try {
  installProviders(dir, { web: true })
  await start(true)
  await stop()
  override('llm-pi-ai', 'llm-pi-ai', { providers: { [route]: profile } })
  changeDefault('beta')
  await start(true)
  const catalog = await post({ type: 'catalog' })
  assert.deepEqual(
    catalog.runtime.models
      .filter((m) => m.id.includes('local-fixture/') || m.id === fallback)
      .map((m) => m.id),
    [fallback, pinned, 'dsh:local-fixture/beta']
  )
  assert.match(catalog.runtime.models[0].title, /乙模型/)
  assert.ok(!JSON.stringify(catalog.runtime).includes(profile.baseURL))
  const env = { ...process.env }
  if (existsSync('.local/browser/fonts.conf')) {
    env.LD_LIBRARY_PATH =
      resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH ?? '')
    env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
  }
  browser = await chromium.launch({ env })
  const page = await browser.newPage({
    storageState: await api.storageState(),
    locale: 'zh-CN',
    viewport: { width: 1440, height: 925 },
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const modelSelect = page.getByRole('combobox', { name: '模型', exact: true })
  await page.goto(base + '/#/studio/agents')
  await button('继续')
    .click({ timeout: 2200 })
    .catch(() => {})
  await button('新建智能体').click()
  assert.equal(await modelSelect.inputValue(), fallback)
  await modelSelect.selectOption(pinned)
  await page.getByLabel('智能体名称').fill('界面固定模型')
  await page.getByRole('checkbox', { name: /库存变化/ }).check()
  await page.getByRole('checkbox', { name: /库存登记/ }).check()
  await button('保存智能体').click()
  await page.getByRole('heading', { name: '界面固定模型' }).waitFor()
  const pinnedAgent = (await post({ type: 'catalog' })).agents.find((a) => a.title === '界面固定模型')
  assert.equal(pinnedAgent.model, pinned)
  await page.goto(base + '/#/studio/flows/new')
  await button('规则').click()
  await page.getByLabel('执行方式').selectOption('model')
  assert.equal(await modelSelect.inputValue(), fallback)
  await modelSelect.selectOption(pinned)
  await button('保存草稿').click()
  await page.getByText('未发布草稿', { exact: true }).waitFor()
  assert.equal((await post({ type: 'catalog' })).drafts[0].model, pinned)
  await page.setViewportSize({ width: 1180, height: 948 })
  await page.goto(base + '/#/studio/flows/new')
  await button('从输入添加节点').waitFor()
  await page.waitForTimeout(480)
  const map = await page.locator('.wf-map').boundingBox(),
    panel = await page.locator('.wf-inspector').boundingBox()
  assert.ok(panel.y < map.y && panel.x >= map.x + map.width - 1, '右侧属性栏应与画布并排')
  assert.equal(await button('查看处置流程插件').count(), 0)
  if (process.env.AWARENESS_EDITOR_SCREEN) await page.screenshot({ path: '.local/nodes-input.jpg' })
  await button('从输入添加节点').click()
  await page
    .locator('.wf-kinds')
    .getByRole('button', { name: /数据查询/ })
    .click()
  await page.getByLabel('数据源查询').selectOption('warehouse.records')
  const quick = page.locator('.wf-tools')
  await quick.getByRole('button', { name: '规则代码' }).click()
  await page
    .getByRole('textbox', { name: '规则代码' })
    .fill('const score = input.severity * 10; return score >= 20')
  await page.getByLabel('允许后续模型读取结果').check()
  await quick.getByRole('button', { name: '模型处理' }).click()
  await modelSelect.selectOption(pinned)
  await page.getByRole('textbox', { name: '提示词' }).fill('归纳判断 ')
  await page.getByTitle('插入 rule1', { exact: true }).click()
  await page.getByRole('checkbox', { name: '库存记录' }).check()
  await page.waitForTimeout(420)
  if (process.env.AWARENESS_EDITOR_SCREEN) await page.screenshot({ path: '.local/nodes-model.jpg' })
  await button('试跑草稿').click()
  const trial = page.getByRole('dialog', { name: '试跑草稿' })
  await trial.getByLabel('事项').fill('仅在本地处理')
  await trial.getByLabel('影响等级').fill('3')
  await button('查看计划').click()
  await trial.locator('.wf-values').filter({ hasText: '模型核对完成' }).waitFor()
  assert.deepEqual(
    nodeCalls.map((c) => c.model),
    ['alpha/chat', 'alpha/chat']
  )
  assert.deepEqual(nodeCalls[0].question.input, { rule1: true })
  assert.equal(nodeCalls[0].question.instructions, '归纳判断 true')
  assert.equal(nodeCalls[1].question.results[0].tool, 'warehouse.records')
  assert.ok(!JSON.stringify(nodeCalls).includes('仅在本地处理'))
  await trial.getByTitle('关闭').click()
  await page.getByLabel('流程名称').fill('独立处理节点')
  await button('保存流程模板').click()
  await page.getByRole('heading', { name: '独立处理节点' }).waitFor()
  const savedNodes = (await post({ type: 'catalog' })).flows.find(
    (f) => f.title === '独立处理节点'
  ).nodes
  assert.deepEqual(
    savedNodes.map((n) => n.kind),
    ['query', 'code', 'model']
  )
  console.log('画布添加节点、1180 宽度属性栏、变量处理、只读工具、DSH 双轮模型试跑和模板保存通过')
  await button('设置').click()
  await page.getByText('模型', { exact: true }).last().click()
  await page.getByText('添加模型提供商', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  await browser.close()
  browser = undefined
  console.log('DSH 原生设置页、智能体选模及工作流模型选择通过')
  const input = { subject: '不允许模型读取', severity: 2 }
  const draft = await post({
    type: 'compose',
    title: '本机验证',
    source: 'warehouse',
    process: 'book',
    query: 'warehouse.records',
  })
  const flow = (await post({ type: 'catalog' })).flows.find(
    (f) => f.id === draft.config.bindings[0].flow
  )
  const preview = (model) =>
    post({
      type: 'previewFlow',
      flow: { ...flow, mode: 'model', model, modelFields: ['severity'] },
      input,
    })
  assert.equal((await post({ type: 'previewFlow', flow, input })).calls, 0)
  assert.equal(calls.length, 0)
  const plan = await preview(fallback)
  assert.equal(plan.calls, 1)
  assert.equal(plan.steps[0].id, 'book')
  assert.equal(calls.at(-1).model, 'beta')
  assert.equal((await preview(pinned)).steps[0].policy, 'review')
  assert.equal(calls.at(-1).model, 'alpha/chat')
  invalid = true
  await assert.rejects(preview(pinned), /未授权/)
  invalid = false
  await assert.rejects(preview('dsh:local-fixture/missing'), /模型不可用/)
  assert.equal(calls.length, 3)
  const agent = {
    id: 'agent.model',
    title: '验证智能体',
    model: fallback,
    instructions: '根据事件选择',
    topics: ['warehouse.changed'],
    queries: ['warehouse.records'],
    flows: ['book'],
    enabled: true,
    threshold: 1,
  }
  await post({ type: 'agent', agent })
  const saved = await post({
    type: 'applicationDraft',
    id: draft.id,
    revision: draft.revision,
    spec: { ...draft.config, bindings: [], agents: [agent.id] },
  })
  await post({ type: 'applicationPublish', id: draft.id, revision: saved.revision })
  const event = (key) => post({ type: 'publishEvent', id: 'warehouse', key, input })
  await event('b1')
  assert.equal(calls.length, 4)
  assert.equal(calls.at(-1).model, 'beta')
  assert.equal(calls.at(-1).question.choices[0].title, '库存登记')
  const history = () => post({ type: 'history', id: draft.id, version: 1 }, false)
  assert.equal((await history())[0].state, 'review')
  assert.ok(!JSON.stringify(calls).includes(input.subject))
  await stop()
  changeDefault('alpha/chat')
  await start(true)
  await event('a2')
  assert.equal(calls.at(-1).model, 'alpha/chat')
  assert.equal((await history()).length, 2)
  const agents = (await post({ type: 'catalog' })).agents
  assert.equal(agents.find((a) => a.id === agent.id).model, fallback)
  assert.equal(agents.find((a) => a.id === pinnedAgent.id).model, pinned)
  assert.ok(readFileSync(file, 'utf8').includes('local-fixture'))
  console.log('DSH 原生目录、默认模型与固定模型、授权校验、静态零调用、实际事件决策、审批与重启切换通过')
} finally {
  await browser?.close()
  await stop()
  console.log('测试调用次数', calls.length)
  endpoint.close()
  rmSync(dir, { recursive: true, force: true })
}
