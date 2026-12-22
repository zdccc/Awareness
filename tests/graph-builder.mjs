import { existsSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
import { launchTestProfile } from './fixtures/dsh-profile.mjs'
const { start, stop, api, post, dir, base } = await launchTestProfile()
// 在真实 DSH、空数据目录和默认插件清单下验收，隔离目录内创建的记录随测试结束移除。
import { chromium } from 'playwright'
import { resolve } from 'node:path'
let browser
async function openBrowser() {
  const env = { ...process.env }
  if (existsSync('.local/browser/fonts.conf')) {
    env.LD_LIBRARY_PATH =
      resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH || '')
    env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
  }
  browser = await chromium.launch({ env })
}
try {
  await start(true)
  await openBrowser()
  const p = await browser.newPage({
    storageState: await api.storageState(),
    viewport: { width: 1180, height: 948 },
    locale: 'zh-CN',
  })
  p.setDefaultTimeout(4200)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const btn = (name) => p.getByRole('button', { name, exact: true })
  await p.addLocatorHandler(p.getByText('预览版说明', { exact: true }), async () => btn('继续').click())
  await p.goto(base + '/#/studio/flows/new')
  const pane = p.locator('.react-flow__pane'),
    tile = p.locator('.wf-tile.wf-code'),
    input = p.locator('.wf-start')
  const shot = async (name) => {
    if (process.env.AWARENESS_EDITOR_SCREEN)
      await p.screenshot({ path: '.local/builder-' + name + '.png' })
  }
  const center = async (loc) => {
    const b = await loc.boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const pull = async (src, to) => {
    const b = await center(src)
    await p.mouse.move(b.x, b.y)
    await p.mouse.down()
    await p.mouse.move(to.x, to.y, { steps: 20 })
    await p.mouse.up()
    await p.waitForTimeout(220)
  }
  await input.waitFor()
  assert.equal(
    await p.locator('.lg-builder').getAttribute('data-builder-revision'),
    '86bab4bd5fbb8986f7390266f4799affc1c18921'
  )
  await p.locator('.react-flow__node-source').getByText('__start__').waitFor()
  await p.locator('.react-flow__node-end').getByText('__end__').waitFor()
  await p.waitForTimeout(500)
  const b = await pane.boundingBox()
  const first = { x: b.width - 122, y: b.height - 105 }
  await pane.click({ position: first, modifiers: ['Control'] })
  await tile.first().waitFor()
  await p.locator('.react-flow__node-dsh-rule').waitFor()
  await p.waitForTimeout(350)
  const spot = await center(tile.first())
  await shot('cursor')
  assert.ok(Math.abs(spot.x - b.x - first.x) < 5 && Math.abs(spot.y - b.y - first.y) < 5)
  assert.ok(await btn('试跑草稿').isDisabled())
  await pull(input.locator('.source'), await center(tile.first().locator('.target')))
  assert.ok(await btn('试跑草稿').isEnabled(), '端口拖线应让独立节点接入工作流')
  await tile.first().locator('strong').dblclick()
  const rename = p.getByLabel('修改节点名称')
  await rename.fill('判断是否复核')
  await rename.press('Enter')
  await tile.first().filter({ hasText: '判断是否复核' }).waitFor()
  const old = await center(tile.first())
  await pull(tile.first(), { x: old.x - 70, y: old.y - 30 })
  assert.ok((await center(tile.first())).x < old.x - 55)
  await pull(input.locator('.source'), { x: b.x + 130, y: b.y + b.height - 142 })
  const palette = p.getByRole('dialog', { name: '选择节点类型' })
  await palette.waitFor()
  await shot('branch')
  await p.getByLabel('搜索节点').fill('规则')
  await p.keyboard.press('Enter')
  await tile.nth(1).waitFor()
  assert.equal(await p.locator('.react-flow__edge:not([data-id$=":!end"])').count(), 2)
  await btn('自动布局').click()
  await p.waitForTimeout(400)
  await shot('joined')
  const line = p.locator('.react-flow__edge:not([data-id$=":!end"]) .react-flow__edge-path').first()
  const mid = await line.evaluate((el) => {
    const point = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM())
    return [point.x, point.y]
  })
  await p.mouse.click(...mid)
  await p.getByTitle('断开连线').waitFor()
  await p.keyboard.press('Delete')
  assert.ok(await btn('试跑草稿').isDisabled())
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(220)
  assert.ok(await btn('试跑草稿').isEnabled())
  await p.mouse.click(...mid)
  await p.getByTitle('在连线中插入节点').click()
  await palette.getByRole('button', { name: /规则代码/ }).click()
  await tile.nth(2).waitFor()
  await p.waitForTimeout(220)
  assert.equal(await p.locator('.react-flow__edge:not([data-id$=":!end"])').count(), 3)
  await tile.nth(1).click()
  await p.keyboard.press('Backspace')
  assert.equal(await tile.count(), 2)
  await btn('撤销').click()
  assert.equal(await tile.count(), 3)
  await btn('重做').click()
  assert.equal(await tile.count(), 2)
  await p.waitForTimeout(300)
  await pane.dblclick({ position: { x: 110, y: 60 } })
  await palette.getByRole('button', { name: /模型处理/ }).click()
  await p.getByRole('textbox', { name: '提示词' }).waitFor()
  await btn('撤销').click()
  await p
    .locator('.wf-tools')
    .getByRole('button', { name: '规则代码' })
    .dragTo(pane, { targetPosition: { x: 132, y: 73 } })
  await tile.nth(2).waitFor()
  assert.ok(await btn('试跑草稿').isDisabled())
  await btn('撤销').click()
  await p.waitForTimeout(200)
  const styled = await line.evaluate((el) => {
    const point = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM())
    return { x: point.x, y: point.y, id: el.closest('.react-flow__edge').getAttribute('data-id') }
  })
  await p.keyboard.down('Control')
  await p.mouse.click(styled.x, styled.y)
  await p.keyboard.up('Control')
  await p.getByLabel('连线颜色').fill('#1983da')
  await pane.click({ position: { x: 28, y: 60 } })
  await p.locator('.lg-link foreignObject > div').first().click()
  await p.getByLabel('分支标注').fill('复核判定')
  await p.getByLabel('分支标注').press('Enter')
  await p.locator('.lg-link foreignObject').getByText('复核判定').first().waitFor()
  await btn('试跑草稿').click()
  const modal = p.getByRole('dialog', { name: '试跑草稿' })
  await modal.getByLabel('事项').fill('分支测试')
  await modal.getByLabel('影响等级').fill('3')
  await btn('查看计划').click()
  await modal.locator('.wf-values p').nth(1).waitFor()
  await modal.getByTitle('关闭').click()
  await btn('保存流程模板').click()
  await btn('编辑流程').click()
  await p.locator('.react-flow__edge').nth(1).waitFor({ state: 'attached' })
  const catalog = await post({ type: 'catalog' })
  assert.deepEqual(
    catalog.flows[0].nodes.map((n) => n.from),
    [['!input'], ['!input']]
  )
  assert.deepEqual(catalog.flows[0].builderEdges[styled.id], {
    animated: true,
    color: '#1983da',
    label: '复核判定',
  })
  await p.locator('.lg-link foreignObject').getByText('复核判定').first().waitFor()
  for (const [key, style] of [
    [styled.id, { color: 'invalid' }],
    [styled.id, { label: 'x'.repeat(61) }],
    ['bad:edge', { animated: true }],
  ]) {
    await assert.rejects(
      post({ type: 'flow', flow: { ...catalog.flows[0], builderEdges: { [key]: style } } }),
      /连线样式无效/
    )
  }
  await btn('保存草稿').click()
  await btn('删除草稿').click()
  const popup = p.getByRole('dialog', { name: '删除草稿' })
  await popup.waitFor()
  assert.ok(await popup.evaluate((el) => el.matches(':modal')))
  const bounds = await popup.boundingBox()
  assert.ok(Math.abs(bounds.x + bounds.width / 2 - p.viewportSize().width / 2) < 2)
  assert.ok(Math.abs(bounds.y + bounds.height / 2 - p.viewportSize().height / 2) < 2)
  await p.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  await btn('删除草稿').click()
  await btn('取消').click()
  assert.equal((await post({ type: 'catalog' })).drafts.length, 1)
  await btn('删除草稿').click()
  await btn('确认删除').click()
  await btn('删除模板').waitFor()
  const retained = await post({ type: 'catalog' })
  assert.equal(retained.drafts.length, 0)
  assert.deepEqual(retained.flows, catalog.flows)
  await btn('删除模板').click()
  await p.getByRole('dialog', { name: '删除模板' }).waitFor()
  await btn('确认删除').click()
  await p.getByText('还没有工作流', { exact: true }).waitFor()
  assert.equal((await post({ type: 'catalog' })).flows.length, 0)
  assert.deepEqual(errors, [])
  console.log('自由建点、窄屏拖动、改名、拖线分支、连线插入、删除撤销、工具栏拖放、试跑与重新打开均通过')
} finally {
  await browser?.close()
  await stop()
  rmSync(dir, { recursive: true, force: true })
}
