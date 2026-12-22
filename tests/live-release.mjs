import { chromium } from 'playwright'
import { readFileSync, realpathSync, existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
// 显式指定空白验收服务。此脚本会产生真实模型费用、部署插件并发布一个本地应用。
assert.ok(process.env.AWARENESS_LIVE_DATA && process.env.AWARENESS_LIVE_PORT, '请先指定独立验收环境')
const root = process.cwd()
const dataDir = realpathSync(process.env.AWARENESS_LIVE_DATA)
const port = Number(process.env.AWARENESS_LIVE_PORT)
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535 && port !== 4317)
assert.notEqual(
  dataDir,
  existsSync('.local/data') ? realpathSync('.local/data') : resolve('.local/data')
)
const base = 'http://localhost:' + port
const proof = resolve(dataDir, 'acceptance')
mkdirSync(proof, { recursive: true, mode: 0o700 })
const env = { ...process.env }
if (existsSync('.local/browser/fonts.conf')) {
  env.LD_LIBRARY_PATH =
    resolve(root, '.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH ?? '')
  env.FONTCONFIG_FILE = resolve(root, '.local/browser/fonts.conf')
}
let stage = '准备'
const browser = await chromium.launch({ env })
const p = await browser.newPage({ viewport: { width: 1440, height: 970 }, locale: 'zh-CN' })
const api = p.context().request
const panel = p.locator('.awareness-panel')
const btn = (name, el = p) => el.getByRole('button', { name, exact: true })
const click = (name, el = p) => btn(name, el).click()
const label = (name, el = p) => el.getByLabel(name, { exact: true })
const see = (name, el = panel) => el.getByText(name, { exact: true }).first().waitFor()
const tab = (name) => panel.locator('nav').getByText(name, { exact: true }).click()
const shot = async (name) => {
  await p.waitForTimeout(350)
  await p.screenshot({ path: resolve(proof, name + '.png') })
}
const goto = async (path) => {
  await p.goto(base + '/#/studio/' + path)
  await panel.waitFor()
}
const call = async (data, url = 'studio') => {
  const res = await api.post(base + '/api/' + url, { data })
  const body = await res.json()
  if (!res.ok()) throw Error(body.error ?? '请求出错')
  return body.result
}
const catalog = () => call({ type: 'catalog' })
const status = () => call({ type: 'status' }, 'plugin-builder')
const errors = []
p.on('pageerror', (e) => {
  console.log('pageerror', e.message.slice(0, 150))
  errors.push(e.message)
})
p.on('response', async (r) => {
  if (
    r.url().startsWith(base + '/api/') &&
    r.request().method() === 'POST' &&
    /\/(studio|plugin-builder|apps)$/.test(r.url())
  ) {
    const kind = r.request().postDataJSON().type
    if (!['catalog', 'status'].includes(kind) || r.status() >= 400)
      console.log('HTTP', kind, r.status(), Math.round(r.request().timing().responseStart) + 'ms')
    if (r.status() >= 400)
      console.log('响应错误', String((await r.json().catch(() => ({}))).error).slice(0, 160))
  }
})
p.setDefaultTimeout(5800)
await p.addLocatorHandler(p.getByText('预览版说明', { exact: true }), async () => click('继续'))
const source = 'release-feed',
  processID = 'release-review'
const flowTitle = '上线复核分流',
  pageTitle = '上线复核看板',
  appTitle = '版本上线复核'
const waitResult = async (action, kind) => {
  const [r] = await Promise.all([
    p.waitForResponse(
      (r) =>
        r.url().startsWith(base + '/api/') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.type === kind,
      { timeout: 95000 }
    ),
    action(),
  ])
  const body = await r.json()
  if (!r.ok()) throw Error(kind + ' ' + (body.error ?? r.status()))
  return body.result
}
try {
  const url = readFileSync(resolve(dataDir, 'harness/runtime/awareness-' + port + '.url'), 'utf8').trim()
  assert.equal(new URL(url).origin, base)
  const login = await api.get(url, { maxRedirects: 0 }).catch(() => {
    throw Error('登录失败')
  })
  assert.equal(login.status(), 303)
  const h = await (await api.get(base + '/api/health')).json()
  assert.equal(h.mode, 'core')
  assert.equal(h.workflowEngine, 'langgraph')
  assert.equal((await status()).remote, null)
  let plugins = await status()
  const initial = await call({ type: 'info' })
  assert.equal(plugins.history.length, 0, '验收服务里已有插件')
  for (const key of ['events', 'flows', 'pages', 'applications', 'runs'])
    assert.equal(initial[key]?.length ?? 0, 0, '验收服务应为空白环境 ' + key)
  assert.ok(
    !initial.plugins.some((o) => o.kind === 'source' || o.kind === 'process'),
    '验收环境已有业务插件'
  )

  const high = {
    subject: '协作平台 2.4.0',
    severity: 3,
    detail: '新增合作方批量导出订单功能，现有报告只覆盖旧流程。',
  }
  const low = { subject: '协作平台 2.4.1', severity: 1, detail: '仅修正首页帮助文字。' }
  async function fillEvent(el, row) {
    for (const [k, v] of Object.entries(row)) {
      const title = plugins.history.find((h) => h.plugin.id === source).plugin.fields[k].title
      await label(title, el).fill(String(v))
    }
  }
  const records = async (id) => call({ type: 'query', id: id + '.records' })

  stage = 'plugins'
  {
    await goto('builder')
    const prompt = label('插件需求')
    await prompt.waitFor()
    const model = label('助手模型')
    await model.locator('option:not([disabled])').first().waitFor({ state: 'attached' })
    console.log('真实模型', await model.locator('option:checked').innerText())
    for (const [kind, id, text] of [
      [
        'source',
        source,
        '请创建数据源插件「上线电子流」，编号 release-feed。只接收上线审批已通过的事件，主题 release.approved，并提供“上线历史”查询。每条记录严格只有三个必填字段，subject 是文本“版本名称”，severity 是数值“影响等级”，detail 是文本“变更说明”，三个字段都允许模型读取。采用平台自带事件和历史查询，无外部接口。',
      ],
      [
        'process',
        processID,
        '请创建处置流程插件「复核登记」，编号 release-review。在本地台账登记复核，必须经人工审批才能执行，要求幂等，有回执查询，不连接任何外部系统。输入恰好三个必填字段，subject 文本“版本名称”，severity 数值“影响等级”，advice 文本“复核建议”。回执和回执查询只包含输入的这三个字段，按原值记录，直接返回 ctx.receipts()，最新的在前。幂等由平台按操作 key 保证。execute 输出仅 summary 文本。',
      ],
    ]) {
      if (kind === 'process') await click('新对话', panel)
      await prompt.fill(
        text +
          ' 请直接编写完整 TypeScript 和测试，保留指定名称和字段。查询 ID 使用 ' +
          id +
          '.records。事件历史请按原样返回事件 data。编译并测试通过后等我确认部署。'
      )
      console.log('发送', text)
      const job = await waitResult(() => click('发送', panel), 'chat')
      await btn('停止').waitFor()
      await btn('停止').waitFor({ state: 'hidden', timeout: 255000 })
      const work = await call({ type: 'workspace', id: job.id }, 'plugin-builder')
      assert.ok(!work.error, work.error)
      const res = work.proposal
      assert.ok(res?.ticket, work.messages.at(-1)?.text)
      assert.ok(res.checks.assertions > 0)
      assert.ok(res.checks.tools.some((t) => ['write', 'apply_patch', 'bash', 'edit'].includes(t)))
      assert.ok(
        work.code.source.includes('awarenessPlugins.register') && work.code.tests.includes('test')
      )
      console.log('助手', res.checks, JSON.stringify(res.draft))
      const spec = res.draft
      assert.equal(spec.id, id)
      assert.equal(spec.kind, kind)
      assert.equal(spec.mode, 'typescript')
      assert.equal(spec.fields.subject.type, 'string')
      assert.equal(spec.fields.severity.type, 'number')
      if (kind === 'source') {
        assert.equal(spec.topic, 'release.approved')
        for (const k of ['subject', 'severity', 'detail'])
          assert.equal(spec.fields[k].modelReadable, true)
      } else {
        assert.equal(spec.fields.advice.type, 'string')
        assert.equal(spec.policy, 'review')
      }
      await shot('draft-' + kind)
      await waitResult(() => click('部署到当前 DSH'), 'deploy')
      await panel
        .getByText('已部署 ' + spec.title, { exact: false })
        .first()
        .waitFor()
      assert.ok((await status()).history.some((h) => h.plugin.id === id))
      await shot('deployed-' + kind)
    }
    await tab('插件管理')
    await see('@awareness/source-' + source)
    await see('@awareness/process-' + processID)
    await shot('plugins')
    plugins = await status()
  }

  stage = 'flow'
  {
    await goto('flows')
    await click('新建工作流')
    await label('流程名称').fill(flowTitle)
    await click('从输入添加节点')
    await p.locator('.wf-kinds [data-capability="' + source + '"]').click()
    assert.equal(await label('输入来源').inputValue(), source)
    const add = async (id) => {
      await click('添加节点')
      await label('搜索节点').fill(id)
      await p.locator('.wf-kinds [data-capability="' + id + '"]').click()
    }
    await add(source + '.records')
    assert.equal(await label('数据源查询').inputValue(), source + '.records')
    await click('规则代码', p.locator('.wf-tools'))
    await p.getByRole('textbox', { name: '规则代码' }).fill('return input.severity >= 2')
    await label('输出变量').fill('review')
    await p.getByLabel('允许后续模型读取结果').check()
    await click('模型处理', p.locator('.wf-tools'))
    console.log('模型节点', await p.locator('select[aria-label="模型"] option:checked').innerText())
    await p
      .getByRole('textbox', { name: '提示词' })
      .fill(
        '先调用一次 release-feed.records 只读工具查询历史。收到 results 后，结合变更说明给出一句中文复核建议，最多45字。没有历史也要给建议。不要声称已执行任何动作。版本、变更、是否需复核依次为 '
      )
    for (const key of ['subject', 'detail', 'review'])
      await p.getByTitle('插入 ' + key, { exact: true }).click()
    await p.locator('label[title="release-feed.records"] input').check()
    await label('输出变量').fill('advice')
    await shot('model-node')
    await add(processID)
    for (const key of ['subject', 'severity', 'advice'])
      await label('参数来源 ' + key).selectOption('$' + key)
    await label('执行条件').selectOption('field')
    await label('判断字段').selectOption('review')
    await p.getByRole('combobox', { name: '比较值' }).selectOption('true')
    await shot('approval-node')
    await click('试跑草稿')
    const modal = p.getByRole('dialog', { name: '试跑草稿' })
    await fillEvent(modal, high)
    const result = await waitResult(() => click('查看计划', modal), 'previewFlow')
    console.log('试跑', JSON.stringify(result))
    assert.equal(result.steps.length, 1)
    assert.equal(result.values.review, true)
    assert.ok(result.values.advice?.length > 0)
    assert.equal((await records(processID)).length, 0)
    assert.equal((await records(source)).length, 0)
    await shot('trial')
    await modal.getByTitle('关闭').click()
    await waitResult(() => click('保存流程模板'), 'flow')
    await see(flowTitle)
    const f = (await catalog()).flows.find((t) => t.title === flowTitle)
    assert.equal(f.inputFrom, source)
    assert.equal(f.steps[0].args.advice, '$advice')
    console.log('保存模板', f.id, JSON.stringify(f.nodes.map((n) => n.kind)), JSON.stringify(f.steps[0]))
  }
  stage = 'page'
  {
    await goto('pages')
    await click('新建页面')
    await click('手动编辑')
    await label('页面名称').fill(pageTitle)
    for (const [type, title, id] of [
      ['指标卡', '已上线版本', source],
      ['指标卡', '已登记复核', processID],
      ['数据表格', '上线明细', source],
      ['数据表格', '复核台账', processID],
    ]) {
      await click(type)
      await label('显示标题').fill(title)
      await label('数据接口').selectOption(id + '.records')
      if (type === '指标卡' && id === source) await label('占用宽度').selectOption('2')
    }
    await click('预览')
    await see('复核台账')
    await shot('dashboard')
    await click('继续编辑')
    await waitResult(() => click('保存到页面库'), 'page')
    await see(pageTitle)
  }

  stage = 'app'
  {
    await goto('manage')
    await click('新建应用')
    await label('应用名称').fill(appTitle)
    await waitResult(() => click('创建草稿'), 'applicationDraft')
    await see('菜单与首页')
    await label('添加页面').selectOption({ label: pageTitle })
    await label('页面操作权限').selectOption('operate')
    await click('事件与流程')
    {
      await label('事件源').selectOption(source)
      await label('触发工作流').selectOption({ label: flowTitle })
      await click('添加触发')
    }
    await see('上线电子流 → ' + flowTitle)
    await shot('binding')
    await click('依赖插件')
    await shot('dependencies')
    await click('预览')
    await see('返回编辑')
    await see('上线明细')
    await shot('preview')
    await click('返回编辑')
    await click('发布应用')
    await see('发布记录')
    await shot('preflight')
    const result = await waitResult(() => click('确认发布 v1'), 'applicationPublish')
    console.log('应用', result.id, result.config.plugins, result.config.bindings, result.errors)
    await see('上线明细')
    await panel.locator('.st-number').first().waitFor()
    await shot('published')
    const live = (await catalog()).runtime.applications
    console.log('已加载应用', JSON.stringify(live).slice(0, 520))
    assert.equal(live.length, 1)
    assert.equal(await panel.locator('.st-number').count(), 2)
  }

  const state = async () => {
    const d = await call({ type: 'info' })
    const logs = await records(processID),
      rows = await records(source)
    console.log(
      '事件',
      rows.length,
      '登记',
      logs.length,
      '应用',
      d.runtime.applications.map((o) => o.version),
      '任务',
      d.runs.map((r) => [r.event, r.state, r.modelCalls, r.app.version])
    )
    return { logs, rows, runs: d.runs, d }
  }
  const send = async (key, row) => {
    await goto('plugins')
    await panel
      .locator('.build-item')
      .filter({ hasText: '上线电子流' })
      .getByRole('button', { name: '事件与采集' })
      .click()
    const modal = p.getByRole('dialog', { name: '上线电子流' })
    await label('事件编号', modal).fill(key)
    await fillEvent(modal, row)
    await shot('event-' + key)
    const receipt = await waitResult(() => click('发布事件', modal), 'publishEvent')
    console.log('事件回执', JSON.stringify(receipt))
    await panel
      .locator('.st-box')
      .filter({ hasText: '事件 #' + receipt.id })
      .first()
      .waitFor()
    await shot('run-' + key)
    return receipt
  }
  stage = 'high'
  {
    const evt = await send('approval-240', high)
    const s = await state()
    assert.equal(s.logs.length, 0)
    assert.equal(s.runs.length, 1)
    const run = s.runs.find((r) => r.event === evt.id)
    console.log('执行轨迹', run.trace, '待审批', run.todo[0]?.input)
    assert.equal(run.state, 'review')
    assert.ok(
      run.trace.some((t) => t.includes('早于本次事件 0 条')),
      '首条事件应触发只读历史查询，并区分本次与历史'
    )
    assert.equal(run.modelCalls, 2)
    assert.equal(run.todo[0].input.subject, high.subject)
    assert.ok(run.todo[0].input.advice.length)
    await click('前往应用待办')
    await btn('批准执行').waitFor()
    await see('复核登记')
    await shot('inbox')
    assert.ok((await panel.locator('.st-review').innerText()).includes(run.todo[0].input.advice))
  }
  stage = 'decision'
  {
    const before = await state()
    const run = before.runs.find((r) => r.state === 'review')
    await p.goto(base + '/#/apps')
    await p.reload()
    await panel
      .locator('.app-card')
      .filter({ hasText: appTitle })
      .getByRole('button', { name: /待审批/ })
      .click()
    await btn('批准执行').waitFor()
    await shot('resume')
    await waitResult(() => click('批准执行'), 'decision')
    await see('已完成')
    await shot('approved')
    const after = await state()
    console.log('登记结果', JSON.stringify(after.logs))
    assert.equal(after.runs[0].state, 'done')
    assert.equal(after.runs[0].modelCalls, run.modelCalls)
    assert.equal(after.logs.length, 1)
    assert.deepEqual(after.logs[0], run.todo[0].input)
    await tab(pageTitle)
    await panel.locator('table').last().getByText(run.todo[0].input.advice, { exact: true }).waitFor()
    await shot('first-receipt')
    assert.deepEqual(await panel.locator('.st-number').allTextContents(), ['1', '1'])
  }
  stage = 'branches'
  {
    const duplicate = await send('approval-240', high)
    assert.equal(duplicate.duplicate, true)
    const first = await state()
    assert.equal(first.logs.length, 1)
    assert.equal(first.runs.length, 1)
    assert.equal(first.rows.length, 1)
    const normal = await send('approval-241', low)
    const second = await state()
    const skipped = second.runs.find((r) => r.event === normal.id)
    console.log('普通等级', skipped.trace)
    assert.equal(skipped.state, 'done')
    assert.equal(second.logs.length, 1)
    assert.equal(second.rows.length, 2)
    assert.equal(second.runs.length, 2)
    const rejected = await send('approval-242', {
      ...high,
      subject: '协作平台 2.4.2',
      detail: '增加批量修改档案功能，尚缺变更复核。',
    })
    const third = await state()
    const task = third.runs.find((r) => r.event === rejected.id)
    assert.equal(task.state, 'review')
    await click('前往应用待办')
    await waitResult(() => click('拒绝'), 'decision')
    const last = await state()
    assert.equal(last.runs.find((r) => r.id === task.id).state, 'denied')
    assert.equal(last.logs.length, 1)
    assert.equal(last.runs.length, 3)
    await tab(pageTitle)
    await panel.locator('table').last().getByText(high.subject, { exact: true }).waitFor()
    assert.deepEqual(await panel.locator('.st-number').allTextContents(), ['3', '1'])
    await shot('dashboard-results')
  }

  stage = 'upgrade'
  {
    const title = '上线影响分级'
    const d = await catalog()
    const original = d.flows.find((f) => f.title === flowTitle)
    {
      await goto('flows')
      await click('新建工作流')
      await label('流程名称').fill(title)
      await click('从输入添加节点')
      await p.locator('.wf-kinds [data-capability="' + source + '"]').click()
      await click('添加节点')
      await label('搜索节点').fill(flowTitle)
      await p.locator('.wf-kinds [data-capability="' + original.id + '"]').click()
      await label('执行条件').selectOption('urgent')
      for (const key of ['subject', 'severity', 'detail'])
        assert.equal(await label('参数来源 ' + key).inputValue(), '$' + key)
      await shot('v2-guard')
      await click('试跑草稿')
      const modal = p.getByRole('dialog', { name: '试跑草稿' })
      await fillEvent(modal, low)
      const result = await waitResult(() => click('查看计划', modal), 'previewFlow')
      console.log('低影响试跑', result)
      assert.equal(result.calls, 0)
      assert.equal(result.steps.length, 0)
      await modal.getByTitle('关闭').click()
      await waitResult(() => click('保存流程模板'), 'flow')
      await see(title)
    }
    await goto('manage')
    await click('配置应用')
    await click('事件与流程')
    await click('移除触发')
    await label('事件源').selectOption(source)
    await label('触发工作流').selectOption({ label: title })
    await click('添加触发')
    await see('上线电子流 → ' + title)
    await waitResult(() => click('保存草稿'), 'applicationDraft')
    const staged = await catalog()
    assert.equal(staged.runtime.applications[0].version, 1)
    assert.equal(staged.applications[0].config.bindings.length, 1)
    assert.equal(staged.applications[0].history[0].spec.bindings[0].flow, original.id)
    await click('发布应用')
    await see('发布记录')
    await shot('v2-checks')
    await waitResult(() => click('确认发布 v2'), 'applicationPublish')
    await see('上线明细')
    assert.equal((await catalog()).runtime.applications[0].version, 2)
  }
  stage = 'verify2'
  {
    const ordinary = await send('approval-243', { ...low, subject: '协作平台 2.4.3' })
    const a = await state()
    const result = a.runs.find((r) => r.event === ordinary.id)
    console.log('v2普通影响', result.trace)
    assert.equal(result.app.version, 2)
    assert.equal(result.state, 'done')
    assert.equal(result.modelCalls, 0)
    assert.equal(a.runs.length, 4)
    assert.equal(a.logs.length, 1)
    const changed = await send('approval-250', {
      ...high,
      subject: '协作平台 2.5.0',
      detail: '首次支持合作方委托管理员批量调整订单状态，需复核审批规则和变更通知。',
    })
    const b = await state()
    const approval = b.runs.find((r) => r.event === changed.id)
    console.log('v2高影响', approval.trace, approval.todo[0]?.input)
    assert.equal(approval.app.version, 2)
    assert.equal(approval.state, 'review')
    assert.ok(approval.modelCalls > 0)
    assert.equal(b.runs.length, 5)
    assert.equal(b.logs.length, 1)
    await click('前往应用待办')
    await btn('批准执行').waitFor()
    await shot('v2-inbox')
    await waitResult(() => click('批准执行'), 'decision')
    await btn('批准执行').waitFor({ state: 'hidden' })
    const after = await state()
    assert.equal(after.logs.length, 2)
    assert.deepEqual(after.logs[0], approval.todo[0].input)
    assert.equal(after.runs.find((r) => r.id === approval.id).modelCalls, approval.modelCalls)
    await tab(pageTitle)
    await panel
      .locator('table')
      .last()
      .getByText(approval.todo[0].input.advice, { exact: true })
      .waitFor()
    assert.deepEqual(await panel.locator('.st-number').allTextContents(), ['5', '2'])
    await shot('v2-dashboard')
  }
  assert.deepEqual(errors, [])
  console.log('真实模型发布验收通过')
} catch (e) {
  console.log(
    '失败',
    e.message.slice(0, 520),
    String(e.stack)
      .split('\n')
      .filter((s) => s.includes('live-release.mjs'))
      .slice(-2)
  )
  console.log('界面', (await panel.innerText({ timeout: 1600 }).catch(() => '-')).slice(-830))
  await shot('failure-' + stage).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
