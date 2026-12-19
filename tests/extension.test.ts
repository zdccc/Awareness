import { test } from 'node:test'
import assert from 'node:assert/strict'
import { testContext } from './context'
import { Engine } from '../server/engine'
import { Registry } from '../server/platform/registry'
import { Studio } from '../server/platform/studio'
import { design } from '../server/platform/designer'
import { createModel } from '../server/platform/intelligence'
import { connectRisk } from '../plugins/lib/bridge'
import risk from '../plugins/bundles/risk'
import release from '../plugins/bundles/release'
import care from '../plugins/bundles/care'
import widgets from '../plugins/bundles/components'
import type { TestContext } from 'node:test'

async function setup(t: TestContext) {
  const ctx = await testContext(t)
  const engine = new Engine(ctx, ':memory:')
  await engine.start()
  t.after(() => engine.close())
  const studio = new Studio(new Registry(), engine.db, createModel(ctx, design))
  ctx.provide('awareness', { engine, studio })
  for (const factory of [widgets, care, risk, release])
    studio.registry.mount(factory({ ctx, publish: studio.publish.bind(studio) }))
  connectRisk(engine, studio)
  return { engine, studio }
}
test('P4 发版连接器经事件、智能体和工作流更新两张看板，事务失败不遗留事件', async (t) => {
  const { engine, studio: s } = await setup(t)
  const spec = s.registry.get('sources', 'source.release')
  for (let i = 0; i < 2; i++)
    await s.command({ type: 'publishEvent', id: spec.id, key: 'r17', input: spec.example })
  assert.equal(s.bus.records('risk.changes').length, 2)
  assert.equal(engine.data.solutions[4].level, 2)
  assert.equal(s.runs.length, 1)
  const previous = engine.data.revision
  const original = engine.onCommit
  engine.onCommit = (before, after) => {
    original?.(before, after)
    throw Error('事务回滚')
  }
  await assert.rejects(engine.command({ type: 'assess', sid: 'S105' }))
  assert.equal(s.bus.records('risk.changes').length, 2)
  assert.equal(engine.data.revision, previous)
})
test('P4 模拟模型生成有标签和趋势的页面，流程草稿不可直接执行', async (t) => {
  const { studio: s, engine } = await setup(t)
  const page = await s.draft('page', '重点业务风险看板，30天趋势和 AI 摘要')
  assert.ok('widgets' in page)
  assert.equal(s.pages[0].published, undefined)
  const view = await s.board(page)
  assert.equal(
    +view.tile0.value!,
    engine.data.solutions.filter((i) => i.tags.includes('重点业务')).length
  )
  assert.equal(view.tile3.rows.length, 30)
  assert.match(view.tile6.value!, /当前范围/)
  const flow = await s.draft('flow', '先准备客户摘要，高影响时提交客服复核单')
  assert.ok('steps' in flow)
  assert.equal(flow.steps.length, 2)
  await assert.rejects(s.startFlow(flow.id, { subject: 'x', severity: 2 }))
  await s.command({ type: 'flow', flow })
  assert.equal((await s.startFlow(flow.id, { subject: 'x', severity: 2 })).state, 'review')
})
test('P4 页面绑定与生成权限受能力清单限制', async (t) => {
  const { studio: s } = await setup(t)
  await assert.rejects(s.draft('flow', '没有该能力'))
  const page = s.allPages()[0].published!
  assert.throws(() =>
    s.validatePage({
      ...page,
      widgets: [{ ...page.widgets[0], view: 'ui.button', target: 'care.case' }],
    })
  )
  assert.throws(() => s.validatePage({ ...page, widgets: [{ ...page.widgets[0], query: 'missing' }] }))
})
