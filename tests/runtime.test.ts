import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { testContext } from './context'
import { Runtime } from '../server/platform/runtime'
import { Registry } from '../server/platform/registry'
import { createModel } from '../server/platform/intelligence'
import care from '../plugins/bundles/care'
import customer from '../plugins/bundles/customer'
export async function studio(t: TestContext) {
  const ctx = await testContext(t),
    r = new Registry(),
    db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const s = new Runtime(r, db, createModel(ctx))
  for (const factory of [care, customer]) r.mount(factory({ ctx, publish: s.publish.bind(s) }))
  return s
}
test('P2 DSH 模型选择流程，嵌套 TypeScript、审批、恢复和完成事件', async (t) => {
  const s = await studio(t),
    example = s.registry.get('sources', 'customer.inbox').example!
  s.publish('customer.inbox', 'msg1', example)
  await s.tick()
  const run = s.runs[0]!
  assert.equal(run.state, 'review', JSON.stringify(s.bus.jobs()))
  assert.match(String(run.result.summary), /摘要/)
  const resumed = new Runtime(s.registry, s.storage, s.ask)
  const approved = await resumed.approve(run.id, true)
  assert.equal(approved.state, 'done')
  assert.match(String(approved.result.summary), /模拟受理/)
  await assert.rejects(resumed.approve(run.id, true))
  assert.equal(resumed.bus.records()[0].topic, 'platform.workflow.completed')
})
test('P2 授权收紧与流程范围，不能从模型越权调用动作', async (t) => {
  const s = await studio(t)
  const input = { subject: '退款', severity: 3 }
  await assert.rejects(s.startFlow('care.case', input))
  const r = await s.startFlow('care.triage', input)
  s.restrict('care.case', 'deny')
  assert.equal((await s.approve(r.id, true)).state, 'denied')
  const a = s.allAgents()[0]
  assert.throws(() => s.saveAgent({ ...a, flows: ['not-found'] }))
  const f = s.allFlows()[0]
  assert.throws(() => s.saveFlow({ ...f, steps: [{ ...f.steps[0], target: f.id }] }))
  const bad = new Runtime(s.registry, s.storage, async () => ({
    targets: ['care.case'],
    reason: '不可信',
  }))
  bad.publish('customer.inbox', 'msg2', s.registry.get('sources', 'customer.inbox').example!)
  await bad.tick()
  assert.match(bad.bus.jobs()[0].error, /未授权/)
})
test('P2 条件分支和模型停止决策', async (t) => {
  const s = await studio(t)
  const f = s.allFlows()[0]
  s.saveFlow({ ...f, mode: 'graph' })
  const run = await s.startFlow(f.id, { subject: '咨询', severity: 1 })
  assert.equal(run.state, 'done')
  assert.match(String(run.result.summary), /摘要/)
  s.saveAgent({ ...s.allAgents()[0], instructions: '仅观察' })
  s.publish('customer.inbox', 'msg3', s.registry.get('sources', 'customer.inbox').example!)
  await s.tick()
  assert.equal(s.runs[0].state, 'done')
  assert.equal(s.runs[0].steps, 0)
})
test('P2 工作流异步回发自身订阅事件时，在第六层停止分发', async (t) => {
  const s = await studio(t)
  const source = s.registry.get('sources', 'customer.inbox')
  s.registry.mount({
    id: 'echo',
    title: '闭环验证',
    version: '1',
    description: '',
    workflows: [
      {
        id: 'echo.repeat',
        title: '重复',
        fields: source.fields,
        policy: 'auto',
        output: {},
        async execute(input, { key }) {
          await Promise.resolve()
          s.publish(source.id, key, input)
          return {}
        },
      },
    ],
  })
  s.saveAgent({ ...s.allAgents()[0], flows: ['echo.repeat'] })
  s.publish(source.id, 'start', source.example!)
  for (let i = 0; i < 10; i++) await s.tick()
  assert.deepEqual(
    s.bus.records(source.id).map((e) => e.depth),
    [6, 5, 4, 3, 2, 1, 0]
  )
  assert.equal(s.runs.length, 6)
  assert.equal(s.bus.due(), false)
  s.publish(source.id, 'independent', source.example!)
  assert.equal(s.bus.records(source.id)[0].depth, 0)
})
