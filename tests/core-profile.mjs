import { installProviders } from './fixtures/declared-plugins.mjs'
import { existsSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
import { launchTestProfile } from './fixtures/dsh-profile.mjs'
const { start, stop, api, post, inspect, dir, base, apiRoot } = await launchTestProfile()
// 在真实 DSH、空数据目录和默认插件清单下验收，隔离目录内创建的记录随测试结束移除。
import { chromium } from 'playwright'
import { resolve } from 'node:path'

let browser
async function assertEmpty() {
  const health = await (await api.get(apiRoot + '/health')).json()
  assert.equal(health.mode, 'core')
  assert.equal(health.modelConfigured, false)
  const state = await (await api.get(apiRoot + '/state')).json()
  for (const field of ['solutions', 'services', 'tasks', 'logs', 'events', 'pending'])
    assert.deepEqual(state[field], [])
  const info = await post({ type: 'diagnostics' })
  for (const key of [
    'runs',
    'events',
    'jobs',
    'schedules',
    'flows',
    'drafts',
    'agents',
    'pages',
    'applications',
  ])
    assert.deepEqual(info[key], [], key)
  assert.deepEqual((await post({ type: 'catalog', audit: true })).audit, [])
  assert.deepEqual(await post({ type: 'list' }, false), [])
  assert.deepEqual(info.runtime.applications, [])
  assert.deepEqual(
    info.packages.map((x) => x.id),
    ['components']
  )
  assert.ok(info.catalog.views.length > 0)
  for (const [k, v] of Object.entries(info.catalog)) if (k !== 'views') assert.equal(v.length, 0, k)
  assert.equal((await api.post(apiRoot + '/command', { data: { type: 'simulate' } })).status(), 404)
  await assert.rejects(post({ type: 'draft', kind: 'page', prompt: '生成草稿' }), /未接入模型/)
}
async function openBrowser() {
  const env = { ...process.env }
  if (existsSync('.local/browser/fonts.conf')) {
    env.LD_LIBRARY_PATH =
      resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH || '')
    env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
  }
  browser = await chromium.launch({ env })
}
async function openPages() {
  await openBrowser()
  const p = await browser.newPage({
    storageState: await api.storageState(),
    viewport: { width: 1440, height: 960 },
    locale: 'zh-CN',
  })
  p.setDefaultTimeout(6500)
  await p.addLocatorHandler(p.getByText('预览版说明', { exact: true }), async () => {
    await p.getByRole('button', { name: '继续', exact: true }).click()
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.name))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().split('http')[0].slice(0, 105))
  })
  const panel = p.locator('.awareness-panel')
  for (const [path, title] of [
    ['apps', '还没有已发布的应用'],
    ['studio/start', '发现数据源插件'],
    ['studio/plugins', '未发现业务插件'],
    ['studio/sources', '未发现数据源插件'],
    ['studio/processes', '未发现处置流程插件'],
    ['studio/flows', '工作流编排'],
    ['studio/agents', '智能体'],
    ['studio/pages', '页面设计'],
    ['studio/manage', '应用管理'],
    ['studio/packages', '查看能力'],
    ['studio/runs', '暂无运行记录'],
    ['home', '还没有已发布的应用'],
  ]) {
    await p.goto(base + '/#/' + path)
    await panel.getByText(title, { exact: true }).last().waitFor()
    assert.doesNotMatch(
      await panel.innerText(),
      /安全风险看护|客户反馈|模拟|发版材料复核|示例事项|云台账/
    )
    if (path === 'studio/plugins') {
      const nav = panel.getByRole('navigation', { name: '应用构建导航' })
      assert.equal(await nav.getByText('插件管理', { exact: true }).count(), 1)
      assert.equal(await nav.getByText(/^(数据源插件|处置流程插件)$/).count(), 0)
      assert.equal(
        await panel.getByRole('button', { name: '全部', exact: true }).getAttribute('aria-pressed'),
        'true'
      )
    }
    if (path === 'studio/sources' || path === 'studio/processes') {
      await panel
        .getByText(path === 'studio/sources' ? '未发现数据源插件' : '未发现处置流程插件', {
          exact: true,
        })
        .waitFor()
      assert.equal(await panel.getByText('本地适配器').count(), 0)
      assert.equal(await panel.getByRole('button', { name: /^接入(数据源|流程)$/ }).count(), 0)
      await panel.getByRole('button', { name: '刷新目录' }).click()
    }
  }
  assert.deepEqual(errors, [])
  await browser.close()
  browser = undefined
}
async function verifyEditor(withProcess) {
  await openBrowser()
  const p = await browser.newPage({
    storageState: await api.storageState(),
    viewport: { width: 1440, height: 930 },
    locale: 'zh-CN',
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(6000)
  await p.addLocatorHandler(p.getByText('预览版说明', { exact: true }), async () => {
    await p.getByRole('button', { name: '继续', exact: true }).click()
  })
  const button = (name) => p.getByRole('button', { name, exact: true })
  const tile = (id) => p.locator('.react-flow__node[data-id="' + id + '"]')
  const catalog = () => post({ type: 'catalog' })
  await p.goto(base + '/#/studio/flows')
  if (!withProcess) {
    await button('新建工作流').click()
    await p.getByLabel('流程名称').fill('跨重启草稿')
    assert.ok(await button('保存流程模板').isDisabled())
    assert.ok(await button('试跑草稿').isDisabled())
    await button('添加节点').waitFor()
    assert.equal(await button('查看处置流程插件').count(), 0)
    await button('规则').click()
    await p.getByLabel('执行限制').selectOption('review')
    await tile('!input').click()
    await p.getByLabel('输入来源').waitFor()
    await p.setViewportSize({ width: 390, height: 844 })
    await p.waitForTimeout(850)
    const bounds = await p.locator('.wf-map').boundingBox()
    assert.equal(await p.locator('.wf-workspace').evaluate((e) => e.scrollWidth <= e.clientWidth), true)
    for (const id of ['!input', '!end']) {
      const box = await tile(id).boundingBox()
      assert.ok(
        box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width && box.width > 165,
        '窄屏节点应居中可读'
      )
    }
    await button('保存草稿').click()
    await p.getByText('未发布草稿', { exact: true }).waitFor()
    const { drafts, flows } = await catalog()
    assert.equal(flows.length, 0)
    assert.equal(drafts.length, 1)
    assert.equal(drafts[0].policy, 'review')
    await assert.rejects(post({ type: 'flow', flow: drafts[0] }), /1 到 12/)
    await assert.rejects(
      post({ type: 'previewFlow', flow: drafts[0], input: { subject: 'item', severity: 1 } }),
      /1 到 12/
    )
  } else {
    const card = p.locator('.st-box').filter({ hasText: '跨重启草稿' })
    await card.getByRole('button', { name: '编辑流程' }).click()
    await button('从输入添加节点').click()
    await p.locator('.wf-kinds [data-capability="inventory"]').click()
    assert.equal(await p.getByLabel('输入来源').inputValue(), 'inventory')
    await p.getByLabel('补充查询').selectOption('inventory.records')
    await tile('!query').waitFor()
    await p.getByLabel('补充查询').selectOption('')
    await button('添加节点').click()
    await p.getByLabel('搜索节点').fill('@test/source-inventory')
    await p.locator('.wf-kinds [data-capability="inventory.records"]').click()
    assert.equal(await p.getByLabel('数据源查询').inputValue(), 'inventory.records')
    assert.equal(
      await p.locator('.react-flow__node-dsh-query .wf-tile').getAttribute('data-dsh-plugin'),
      '@test/source-inventory'
    )
    for (let i = 0; i < 2; i++) {
      await button('添加节点').click()
      await p.getByLabel('搜索节点').fill('@test/process-record')
      await p
        .locator('.wf-kinds')
        .getByRole('button', { name: /库存登记/ })
        .click()
    }
    assert.equal(await p.getByLabel('参数来源 item').inputValue(), '$item')
    await p.locator('.wf-op').nth(1).waitFor()
    assert.equal(
      await p.locator('.react-flow__node-dsh-process .wf-tile').first().getAttribute('data-dsh-plugin'),
      '@test/process-record'
    )
    await p.waitForTimeout(320)
    const out = await p.locator('.wf-op').first().locator('.react-flow__handle.source').boundingBox()
    const dest = await p.locator('.wf-op').nth(1).locator('.react-flow__handle.target').boundingBox()
    await p.mouse.move(out.x + out.width / 2, out.y + out.height / 2)
    await p.mouse.down()
    await p.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 20 })
    await p.mouse.up()
    await p.getByLabel('前序节点', { exact: true }).waitFor()
    assert.equal(await p.getByLabel('执行条件').inputValue(), 'after')
    assert.ok(await p.getByTitle('上移').isDisabled())
    await button('试跑草稿').click()
    const modal = p.getByRole('dialog', { name: '试跑草稿' })
    await modal.getByLabel('事项').fill('测试')
    await modal.getByLabel('数量').fill('2')
    await button('查看计划').click()
    await modal.locator('.wf-brief').filter({ hasText: '模型调用 0 次' }).waitFor()
    assert.equal(await modal.locator('.wf-brief p').filter({ hasText: '库存登记' }).count(), 2)
    await modal.getByTitle('关闭').click()
    await button('保存流程模板').click()
    await card.waitFor()
    const { flows, drafts } = await catalog()
    const flow = flows.find((f) => f.title === '跨重启草稿')
    assert.equal(drafts.length, 0)
    assert.equal(flow.steps[1].after, flow.steps[0].id)
    assert.equal(flow.steps[1].when, 'after')
    assert.equal(flow.inputFrom, 'inventory')
    assert.equal(flow.nodes[0].query, 'inventory.records')
    await card.getByRole('button', { name: '编辑流程' }).click()
    await tile('!input').click()
    assert.equal(await p.getByLabel('输入来源').inputValue(), 'inventory')
    await p.getByLabel('流程名称').fill('正在修订')
    await button('保存草稿').click()
    await button('测试已保存模板').waitFor()
    const updated = await catalog()
    assert.equal(updated.flows.find((x) => x.id === flow.id).title, '跨重启草稿')
    assert.equal(updated.drafts.find((x) => x.id === flow.id).title, '正在修订')
    assert.equal((await post({ type: 'query', id: 'record.records' })).length, 0)
  }
  assert.deepEqual(errors, [])
  await browser.close()
  browser = undefined
}
try {
  await start(true)
  await assertEmpty()
  await openPages()
  await assertEmpty()
  await stop()
  inspect((db) =>
    assert.equal(
      db.prepare("select count(*) n from sqlite_master where name in ('demo','material_receipts')").get()
        .n,
      0
    )
  )
  await start(true)
  await assertEmpty()
  console.log('空库启动、管理面所有入口、应用面、旧链接回退、拒绝模拟指令、无模型和重启空库验证通过')
  await verifyEditor(false)
  await assert.rejects(post({ type: 'connect', spec: { kind: 'source', id: 'inventory' } }), /DSH/)
  await stop()
  installProviders(dir, { disabled: true })
  await start(true)
  const partial = await post({ type: 'catalog' })
  assert.deepEqual(
    partial.plugins.filter((x) => x.kind === 'source').map((x) => x.provider),
    ['@test/source-inventory']
  )
  assert.ok(!partial.plugins.some((x) => x.kind === 'process'))
  await stop()
  installProviders(dir)
  await start(true)
  const active = await post({ type: 'catalog' })
  assert.deepEqual(
    active.plugins.filter((x) => x.kind === 'process').map((x) => x.provider),
    ['@test/process-record']
  )
  assert.deepEqual(active.plugins.find((x) => x.kind === 'source').capabilities.queries, [
    'inventory.records',
  ])
  assert.deepEqual(active.plugins.find((x) => x.kind === 'process').capabilities.queries, [
    'record.records',
  ])
  const processContract = active.packages.find((p) => p.id === 'record').manifests
  assert.deepEqual(
    processContract.map((p) => p.kind),
    ['process']
  )
  assert.equal(processContract[0].receiptQueries[0].name, 'record.records')
  assert.equal(processContract[0].ports[0].receiptQuery, 'record.records')
  assert.ok(!('connections' in active))
  await post({ type: 'package', id: 'record', enabled: false })
  const off = await post({ type: 'catalog' })
  assert.equal(off.catalog.workflows.length, 0)
  assert.equal(off.plugins.find((x) => x.kind === 'process').enabled, false)
  await post({ type: 'package', id: 'record', enabled: true })
  await verifyEditor(true)
  console.log('空草稿、属性切换、窄屏重排、重启续编、连线、试跑与模板保存通过')
  const source = (await post({ type: 'catalog' })).catalog.sources[0]
  assert.ok(!source.pollable)
  await assert.rejects(post({ type: 'schedule', id: source.id, seconds: 10 }), /不支持轮询/)
  const draft = await post({
    type: 'compose',
    title: '自建应用',
    source: 'inventory',
    process: 'record',
    query: 'inventory.records',
  })
  await post({ type: 'applicationPublish', id: draft.id, revision: draft.revision })
  const history = () => post({ type: 'history', id: draft.id, version: 1 }, false)
  assert.deepEqual(await history(), [])
  const event = {
    type: 'publishEvent',
    id: 'inventory',
    key: '1',
    input: { item: '用户录入', count: 4 },
  }
  await post(event)
  await post(event)
  const rows = await history()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].state, 'review')
  await stop()
  await start(true)
  assert.deepEqual(
    (await post({ type: 'list' }, false)).map((a) => a.id),
    [draft.id]
  )
  assert.equal(
    (await post({ type: 'catalog' })).plugins.filter((x) => x.kind === 'source' || x.kind === 'process')
      .length,
    2
  )
  await post({ type: 'decision', id: draft.id, version: 1, run: rows[0].id, yes: true }, false)
  assert.equal((await history())[0].state, 'done')
  const records = await post({ type: 'query', id: 'inventory.records' })
  assert.equal(records.length, 1)
  assert.equal(records[0].item, '用户录入')
  assert.equal((await post({ type: 'query', id: 'record.records' })).length, 1)
  await stop()
  inspect((db) =>
    assert.equal(db.prepare("SELECT count(*) n FROM studio_store WHERE id='connections'").get().n, 0)
  )
  installProviders(dir, { disabled: true })
  await start(true)
  const withoutProcess = await post({ type: 'catalog' })
  assert.ok(!withoutProcess.plugins.some((p) => p.kind === 'process'))
  assert.equal(withoutProcess.catalog.workflows.length, 0)
  assert.equal(withoutProcess.applications.length, 1)
  console.log('DSH 按类型发现、停用、拒绝表单注册、无本地实例、发布、去重和重启审批通过')
} finally {
  await browser?.close()
  await stop()
  rmSync(dir, { recursive: true, force: true })
}
