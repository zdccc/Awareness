// 真实 DSH + 官方 pi-ai 适配器。推理端点仅在测试期间监听回环地址。
import { launchTestProfile, openSettings } from './fixtures/dsh-profile.mjs'
import { installProviders } from './fixtures/declared-plugins.mjs'
import { createServer } from 'node:http'
import { appendFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const drawings = []
const lateReply = Promise.withResolvers()
function draw(turn) {
  const rule = {
    id: 'rule',
    kind: 'code',
    title: '判断等级',
    variable: 'high',
    type: 'boolean',
    code: 'return input.severity >= 2',
    from: ['!input'],
  }
  switch (turn) {
    case 1:
      return {
        reply: '按库存等级分流，高等级进入登记。',
        flow: {
          title: '库存分流',
          inputFrom: 'warehouse',
          nodes: [
            {
              id: 'qty',
              kind: 'query',
              title: '统计库存',
              variable: 'rows',
              query: 'warehouse.records',
              type: 'number',
              column: '',
              share: true,
              from: ['!input'],
            },
            rule,
            {
              id: 'ai',
              kind: 'model',
              title: '等级分析',
              variable: 'advice',
              type: 'string',
              prompt: '说明 {{severity}} 和 {{rows}}',
              inputs: ['severity', 'rows'],
              tools: [],
              from: ['qty', 'rule'],
            },
          ],
          steps: [
            {
              id: 'bookIt',
              target: 'book',
              when: 'field',
              condition: { field: 'high', op: 'eq', value: true },
              args: { subject: '$advice', severity: '$severity' },
            },
          ],
        },
      }
    case 5:
    case 2:
      return {
        reply: '保留分析，去掉登记。',
        flow: { title: '仅分析库存', nodes: [{ id: 'qty' }, { id: 'rule' }, { id: 'ai' }], steps: [] },
      }
    case 3:
      return { reply: '错误连线', flow: { nodes: [{ ...rule, from: ['rule'] }], steps: [] } }
    default:
      return { reply: '条件成立时会进入登记。' }
  }
}
const designs = []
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
  const design = question.kind === 'pageDesign'
  const drawing = question.kind === 'flowDesign'
  const list = drawing ? drawings : design ? designs : node ? nodeCalls : calls
  list.push({ model, question })
  if (drawing && drawings.length === 5) await lateReply.promise
  const answer = JSON.stringify(
    drawing
      ? draw(drawings.length)
      : design
        ? {
            reply: designs.length === 1 ? '已添加库存指标和登记入口。' : '已更新页面。',
            page: {
              title: '库存值班台',
              widgets: [
                {
                  id: 'stock',
                  view: 'ui.metric',
                  title: designs.length === 1 ? '库存事件' : '今日库存事件',
                  width: 1,
                  query: designs.length === 3 ? 'missing' : 'warehouse.records',
                },
                {
                  id: 'list',
                  view: 'ui.table',
                  title: '库存明细',
                  width: 2,
                  query: 'warehouse.records',
                },
                {
                  id: 'start',
                  view: 'ui.button',
                  title: '检查库存',
                  width: 3,
                  target: question.context.flows[0].id,
                  ...(designs.length === 1
                    ? { input: { subject: '仅本地查看的固定值', severity: 1, amount: 5 } }
                    : {}),
                },
              ],
            },
          }
        : node
          ? question.results.length
            ? question.results.length === 1
              ? { tool: 'workspace:read', input: { file_path: 'input.json' } }
              : { value: '模型核对完成' }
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
const { start, stop, api, post, dir, base, profilePatch: file, modelId } = await launchTestProfile()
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
const changeDefault = (model) => override(modelId, 'agent-default-model', { provider: route, model })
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
  await button('清空参数').click()
  assert.equal(await page.getByLabel('输入来源').inputValue(), '')
  await button('撤销').click()
  await button('删除参数 说明').click()
  await button('添加参数').click()
  const add = page.getByRole('dialog', { name: '添加参数' })
  await add.getByLabel('参数名称').fill('报价')
  await add.getByLabel('变量名').fill('severity')
  assert.ok(await add.getByRole('button', { name: '保存参数' }).isDisabled())
  await add.getByLabel('变量名').fill('amount')
  await add.getByLabel('参数类型').selectOption('number')
  await add.getByLabel('允许模型读取').check()
  await button('保存参数').click()
  await button('编辑参数 报价').click()
  await page.getByLabel('参数名称').fill('订单金额')
  await button('保存参数').click()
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
    .fill('const score = input.amount * 10; return score >= 20')
  await page.getByLabel('允许后续模型读取结果').check()
  await quick.getByRole('button', { name: '模型处理' }).click()
  await modelSelect.selectOption(pinned)
  await page.getByRole('textbox', { name: '提示词' }).fill('归纳判断 ')
  await page.getByTitle('插入 rule1', { exact: true }).click()
  await page.getByRole('checkbox', { name: '库存记录' }).check()
  for (const name of ['bash', 'read', 'write', 'edit', 'glob', 'grep']) {
    const option = page.getByRole('checkbox', { name: new RegExp(' ' + name + '$') })
    assert.equal(await option.isChecked(), false)
    if (name === 'read') await option.check()
  }
  await page.waitForTimeout(420)
  if (process.env.AWARENESS_EDITOR_SCREEN) await page.screenshot({ path: '.local/nodes-model.jpg' })
  await button('试跑草稿').click()
  const trial = page.getByRole('dialog', { name: '试跑草稿' })
  await trial.getByLabel('事项').fill('仅在本地处理')
  await trial.getByLabel('影响等级').fill('1')
  await trial.getByLabel('订单金额').fill('3')
  await button('查看计划').click()
  await trial.locator('.wf-values').filter({ hasText: '模型核对完成' }).waitFor()
  assert.deepEqual(
    nodeCalls.map((c) => c.model),
    ['alpha/chat', 'alpha/chat', 'alpha/chat']
  )
  assert.ok(nodeCalls[0].question.tools.some((t) => t.id === 'workspace:read'))
  assert.deepEqual(nodeCalls[0].question.input, { rule1: true })
  assert.equal(nodeCalls[0].question.instructions, '归纳判断 true')
  assert.equal(nodeCalls[1].question.results[0].tool, 'warehouse.records')
  const toolResult = nodeCalls[2].question.results[1]
  assert.equal(toolResult.tool, 'workspace:read')
  assert.deepEqual(JSON.parse(toolResult.rows[0].stdout), { rule1: true })
  assert.ok(!JSON.stringify(nodeCalls).includes('仅在本地处理'))
  await trial.getByTitle('关闭').click()
  await page.getByLabel('流程名称').fill('独立处理节点')
  await button('保存流程模板').click()
  await page.getByRole('heading', { name: '独立处理节点' }).waitFor()
  const savedFlow = (await post({ type: 'catalog' })).flows.find((f) => f.title === '独立处理节点')
  assert.equal(savedFlow.fields.amount.title, '订单金额')
  assert.equal(savedFlow.fields.amount.modelReadable, true)
  assert.equal(savedFlow.fields.detail, undefined)
  const savedNodes = savedFlow.nodes
  assert.deepEqual(savedNodes[2].dshTools, ['read'])
  assert.deepEqual(
    savedNodes.map((n) => n.kind),
    ['query', 'code', 'model']
  )
  console.log(
    '画布添加节点、1180 宽度属性栏、变量处理、只读工具、工作区读取、DSH 三轮模型试跑和模板保存通过'
  )
  await post({
    type: 'publishEvent',
    id: 'warehouse',
    key: 'designer',
    input: { subject: '不可进入模型的业务行', severity: 1 },
  })
  await page.setViewportSize({ width: 1154, height: 974 })
  await page.goto(base + '/#/studio/flows/new')
  const name = page.getByLabel('流程名称')
  const drawingPanel = page.locator('.wf-assistant')
  const drawText = page.getByLabel('绘图需求', { exact: true })
  const drawingShot = async (key) => {
    if (process.env.AWARENESS_EDITOR_SCREEN) {
      await page.waitForTimeout(420)
      await page.screenshot({ path: '.local/builder-flow-' + key + '.jpg', quality: 90 })
    }
  }
  await button('用 AI 生成流程').click()
  assert.equal(await page.getByLabel('绘图模型').inputValue(), fallback)
  await drawingShot('empty')
  await button('一键生成').click()
  await drawingPanel
    .getByText('按库存等级分流，高等级进入登记。')
    .or(drawingPanel.getByRole('alert'))
    .waitFor()
  assert.equal(await name.inputValue(), '库存分流', await drawingPanel.innerText())
  assert.equal(drawings[0].model, 'beta')
  const diagram = drawings[0].question.context
  assert.equal(diagram.selected, '!input')
  assert.equal(diagram.flows[0].title, savedFlow.title)
  assert.equal(diagram.workflows[0].receiptQuery, 'book.records')
  assert.equal(diagram.sources[0].fields.severity.modelReadable, true)
  assert.equal(diagram.sources[0].example, undefined)
  assert.deepEqual(diagram.current.nodes, [])
  assert.ok(await button('保存流程模板').isEnabled())
  await drawingShot('preview')
  await page.locator('.wf-tile').getByText('等级分析', { exact: true }).click()
  await button('AI 绘图').click()
  await button('选择绘图上下文').click()
  const drawSettings = page.getByRole('dialog', { name: '绘图上下文' })
  await drawSettings.getByRole('checkbox', { name: /独立处理节点/ }).uncheck()
  await button('完成').click()
  await page.getByLabel('绘图模型').selectOption(pinned)
  await drawText.fill('保留分析，去掉登记')
  await drawText.press('Enter')
  await drawingPanel.getByText('保留分析，去掉登记。').waitFor()
  assert.equal(await name.inputValue(), '仅分析库存')
  assert.equal(drawings[1].model, 'alpha/chat')
  const redraw = drawings[1].question.context
  assert.equal(redraw.selected, 'ai')
  assert.equal(redraw.flows.length, 0)
  assert.equal(redraw.history.length, 2)
  assert.deepEqual(redraw.current.nodes[2].from, ['qty', 'rule'])
  assert.equal(redraw.current.steps[0].args.subject, '$advice')
  await button('撤销').click()
  assert.equal(await name.inputValue(), '库存分流')
  await button('重做').click()
  assert.equal(await name.inputValue(), '仅分析库存')
  await button('撤销').click()
  await drawText.fill('错误连线')
  await button('发送绘图需求').click()
  await drawingPanel.getByRole('alert').waitFor()
  assert.match(await drawingPanel.getByRole('alert').innerText(), /循环/)
  assert.equal(await drawText.inputValue(), '错误连线')
  assert.equal(await name.inputValue(), '库存分流')
  await drawText.fill('只解释不修改')
  await button('发送绘图需求').click()
  await drawingPanel.getByText('条件成立时会进入登记。').waitFor()
  assert.equal(await name.inputValue(), '库存分流')
  await drawText.fill('重新生成')
  await button('发送绘图需求').click()
  await drawingPanel.locator('.pd-wait').waitFor()
  assert.ok(await button('保存流程模板').isDisabled())
  await name.fill('手工修改要保留')
  lateReply.resolve()
  await drawingPanel.getByRole('alert').waitFor()
  assert.match(await drawingPanel.getByRole('alert').innerText(), /画布已变化/)
  assert.equal(await name.inputValue(), '手工修改要保留')
  assert.equal((await post({ type: 'catalog' })).flows.length, 1)
  assert.doesNotMatch(JSON.stringify(drawings), /不可进入模型的业务行|归纳判断|input.amount|local-only/)
  await page.setViewportSize({ width: 390, height: 850 })
  // 缩到手机宽度时 DSH 会折叠侧栏，等待画布与属性栏完成上下排列。
  await page.waitForFunction(() => {
    const panel = document.querySelector('.wf-inspector')
    const stage = document.querySelector('.wf-stage')
    return (
      panel?.clientWidth >= 320 &&
      panel.getBoundingClientRect().top >= stage.getBoundingClientRect().bottom - 1
    )
  })
  await page.locator('.wf-assistant').scrollIntoViewIfNeeded()
  await drawingShot('mobile')
  assert.ok(await page.locator('.wf-inspector').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1154, height: 974 })
  console.log('AI 绘图一键生成、分支汇合、所选节点和上下文、多轮修改、撤销重做、循环拒绝和纯问答通过')
  await page.goto(base + '/#/studio/pages/new')
  const designPanel = page.locator('.pd-work')
  const chat = page.locator('.pd-chat')
  const previewPanel = page.locator('.pd-preview')
  const requirements = page.getByLabel('页面需求')
  const shot = async (key) => {
    await page.waitForTimeout(240)
    if (process.env.AWARENESS_EDITOR_SCREEN)
      await page.screenshot({ path: '.local/builder-page-' + key + '.jpg', quality: 90 })
  }
  await button('一键生成').waitFor()
  assert.equal(await page.getByLabel('设计模型').inputValue(), fallback)
  await shot('empty')
  assert.ok((await chat.boundingBox()).x < (await previewPanel.boundingBox()).x)
  await button('一键生成').click()
  await previewPanel.getByText('库存事件', { exact: true }).waitFor()
  await previewPanel.getByText('不可进入模型的业务行').waitFor()
  assert.ok(await previewPanel.getByRole('button', { name: '独立处理节点' }).isDisabled())
  assert.equal(designs[0].model, 'beta')
  const ctx = designs[0].question.context
  assert.equal(ctx.flows[0].title, savedFlow.title)
  assert.equal(ctx.flows[0].nodes.length, 3)
  assert.ok(ctx.plugins.some((p) => p.id === 'book'))
  assert.equal(ctx.catalog.workflows[0].receiptQuery, 'book.records')
  assert.equal(
    ctx.catalog.queries.find((q) => q.id === 'warehouse.records').fields.severity.type,
    'number'
  )
  assert.equal(ctx.catalog.sources[0].example, undefined)
  assert.equal((await post({ type: 'catalog' })).pages.length, 0)
  await shot('preview')
  await button('选择上下文').click()
  const settings = page.getByRole('dialog', { name: '设计上下文' })
  await settings.getByRole('checkbox', { name: /库存登记/ }).uncheck()
  await button('完成').click()
  await page.getByLabel('设计模型').selectOption(pinned)
  await requirements.fill('首个指标改为今日库存事件')
  await requirements.press('Enter')
  await previewPanel.getByText('今日库存事件').waitFor()
  assert.equal(designs[1].model, 'alpha/chat')
  const update = designs[1].question.context
  assert.equal(update.history.length, 2)
  assert.equal(update.currentPage.widgets.length, 3)
  assert.ok(!update.catalog.queries.some((q) => q.id === 'book.records'))
  assert.equal(update.plugins.length, 1)
  assert.doesNotMatch(
    JSON.stringify(designs),
    /不可进入模型的业务行|仅本地查看的固定值|归纳判断|input.amount|local-only/
  )
  await shot('turns')
  await requirements.fill('使用不存在的接口')
  await button('发送需求').click()
  await chat.getByRole('alert').waitFor()
  assert.equal(await requirements.inputValue(), '使用不存在的接口')
  await previewPanel.getByText('今日库存事件').waitFor()
  await button('恢复此版').first().click()
  await previewPanel.getByText('库存事件', { exact: true }).waitFor()
  await button('手动编辑').click()
  await page.getByLabel('页面名称').fill('值班总览')
  await button('对话设计').click()
  assert.equal(await page.getByLabel('页面名称').inputValue(), '值班总览')
  await page.setViewportSize({ width: 390, height: 850 })
  await shot('mobile')
  assert.ok(await designPanel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1300, height: 935 })
  await button('保存到页面库').click()
  await page.getByRole('heading', { name: '值班总览' }).waitFor()
  const stored = (await post({ type: 'catalog' })).pages[0].published
  assert.equal(stored.widgets[2].input.subject, '仅本地查看的固定值')
  assert.equal(stored.widgets[0].title, '库存事件')
  console.log(
    '页面设计一键生成、工作流和插件上下文、真实查询预览、多轮选模、错误保留、版本恢复与保存通过'
  )
  await openSettings(page)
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
  lateReply.resolve()
  await browser?.close()
  await stop()
  console.log('测试调用次数', calls.length)
  endpoint.close()
  rmSync(dir, { recursive: true, force: true })
}
