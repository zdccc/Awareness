import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { testContext } from './context'
import { Engine } from '../server/engine'
import { sessionSummary } from '../server/sessions'
import { current } from '../shared/model'

async function create(t: TestContext) {
  const ctx = await testContext(t)
  const engine = new Engine(ctx, ':memory:')
  await engine.start()
  t.after(() => engine.close())
  return { ctx, engine }
}
test('真实 Agent Loop 为每个方案创建独立会话，工具结果与最终提案均持久化', async (t) => {
  const { ctx, engine } = await create(t)
  await engine.command({
    type: 'ingest',
    kind: 'release',
    service: 'v4',
    version: '2.5',
    impact: 2,
    note: '批量导出',
  })
  const [a, b] = [4, 10].map((i) => current(engine.data.solutions[i]))
  assert.notEqual(a.harness!.sessionId, b.harness!.sessionId)
  for (const outcome of [a, b]) {
    const h = outcome.harness!
    assert.equal(h.plan, 'follow-up')
    assert.deepEqual(h.tools, ['read_solution', 'read_records', 'read_knowledge', 'submit_assessment'])
    const saved = await sessionSummary(ctx, h.sessionId)
    assert.deepEqual(saved, {
      sessionId: h.sessionId,
      tools: h.tools,
      completed: true,
      results: 4,
      errors: 0,
      modelSteps: 5,
    })
  }
  assert.ok(a.refs.some((r) => r.ref === 'W-S105') && !a.refs.some((r) => r.ref === 'W-S111'))
  assert.ok(b.refs.some((r) => r.ref === 'W-S111') && !b.refs.some((r) => r.ref === 'W-S105'))
})
test('停用知识插件，真实工具清单随授权范围缩小，低风险只观察', async (t) => {
  const { ctx, engine } = await create(t)
  for (const id of ['wiki', 'kb']) await engine.command({ type: 'plugin', id, value: false })
  const tasks = engine.data.tasks.length
  await engine.command({ type: 'assess', sid: 'S105' })
  const a = current(engine.data.solutions[4])
  const summary = await sessionSummary(ctx, a.harness!.sessionId)
  assert.deepEqual(summary.tools, ['read_solution', 'read_records', 'submit_assessment'])
  assert.equal(summary.modelSteps, 4)
  assert.match(a.gap, /业务知识/)
  assert.equal(a.harness!.plan, 'observe')
  assert.equal(engine.data.tasks.length, tasks)
})
test('证据工具异常时不提交新结论或处置任务，下一次运行仍可用', async (t) => {
  const { engine } = await create(t)
  const before = engine.data
  const fn = engine.host.call.bind(engine.host)
  const stub = t.mock.method(
    engine.host,
    'call',
    async (key: Parameters<typeof fn>[0], args: Parameters<typeof fn>[1]) => {
      if (key === 'wiki') throw Error('模拟资料不可用')
      return fn(key, args)
    }
  )
  await assert.rejects(engine.command({ type: 'assess', sid: 'S101' }), /模拟资料不可用/)
  assert.equal(engine.data, before)
  stub.mock.restore()
  await engine.command({ type: 'assess', sid: 'S101' })
  assert.equal(current(engine.data.solutions[0]).harness?.plan, 'follow-up')
})
