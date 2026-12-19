import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Studio } from '../server/platform/studio'
import { Registry } from '../server/platform/registry'
import { field, visualFlow, standardOutput, type Flow, type Row } from '../shared/platform'

const input = { subject: '发版', severity: 3, detail: '复核范围' }
const fields = {
  subject: field('主题'),
  severity: { ...field('等级', 'number'), modelReadable: true },
  detail: field('内部记录'),
}
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const registry = new Registry()
  const issued: string[] = [],
    reads: Row[] = []
  const dispose = registry.provide('test-process', 'process', {
    id: 'test',
    version: '1.0',
    description: '测试',
    title: '模拟受理',
    actions: ['request', 'record'].map((id) => ({
      id,
      title: id,
      fields,
      output: standardOutput,
      policy: id === 'request' ? 'review' : 'auto',
      execute(_input, call) {
        issued.push(call.key)
        return { summary: id }
      },
    })),
  })
  const s = new Studio(registry, db, async (_, question) => {
    if (question.kind !== 'decide') throw Error('非预期模型调用')
    reads.push(question.input)
    return { targets: question.available, reason: '模拟选择' }
  })
  const args = { severity: '$severity', subject: '$subject', detail: '$detail' }
  const flow: Flow = {
    ...visualFlow('example', '复核'),
    mode: 'hybrid',
    fields,
    modelFields: ['severity'],
    steps: [
      {
        id: 'high',
        target: 'request',
        when: 'field',
        condition: { field: 'severity', op: 'gte', value: 2 },
        args,
      },
      { id: 'second', target: 'record', when: 'after', after: 'high', args },
      { id: 'other', target: 'record', when: 'model', args },
    ],
  }
  s.saveFlow(flow)
  return { s, db, registry, flow, issued, reads, dispose }
}
test('LangGraph 按连线执行后继节点，预览不提交，未命中只读显式字段', async (t) => {
  const { s, flow, issued, reads } = fixture(t)
  const preview = await s.previewFlow(flow, input)
  assert.equal(preview.calls, 0)
  assert.equal(preview.steps.length, 2)
  assert.deepEqual(issued, [])
  const high = await s.startFlow(flow.id, input)
  assert.equal(high.state, 'review')
  assert.equal(high.engine, 'langgraph')
  await s.approve(high.id, true)
  assert.deepEqual(issued, [high.id + '-2', high.id + '-3'])
  const low = await s.startFlow(flow.id, { ...input, severity: 1 })
  assert.equal(low.modelCalls, 1)
  assert.equal(issued.length, 3)
  assert.deepEqual(reads, [{ severity: 1 }])
  assert.throws(() => s.saveFlow({ ...flow, modelFields: ['detail'] }), /未授权/)
  assert.throws(() => s.saveFlow({ ...flow, steps: flow.steps.toReversed() }), /前序节点/)
})
test('模型越界或返回额外指令、超时错误时不执行候选操作', async (t) => {
  const { db, registry, issued } = fixture(t)
  for (const value of [
    { targets: ['high'], reason: '越界' },
    { targets: ['other'], reason: '代批', policy: 'auto' },
    null,
  ]) {
    const runner = new Studio(registry, db, async () => {
      if (!value) throw Error('timeout')
      return value
    })
    const result = await runner.startFlow('example', { ...input, severity: 1 })
    assert.equal(result.state, 'unknown')
  }
  assert.equal(issued.length, 0)
})
test('核对审批时再检查能力和授权，禁止重复提交', async (t) => {
  const { s, issued, dispose } = fixture(t)
  const r = await s.startFlow('example', input)
  s.restrict('request', 'deny')
  assert.equal((await s.approve(r.id, true)).state, 'denied')
  s.restrict('request', 'auto')
  const r2 = await s.startFlow('example', input)
  dispose()
  await assert.rejects(s.approve(r2.id, true), /停用|未登记/)
  assert.equal(r2.state, 'review')
  assert.equal(issued.length, 0)
})
test('已保存的执行进度可以恢复，受理状态不明不重发', async (t) => {
  const { s, db, registry, issued } = fixture(t)
  const run = await s.startFlow('example', input)
  const saved = structuredClone(run)
  saved.state = 'running'
  const unknown = { ...saved, id: 'lost', inFlight: 'lost-2' }
  s.bus.save('runs', [saved, unknown])
  const boot = new Studio(registry, db, s.ask)
  await boot.recover()
  assert.equal(boot.runs[0].state, 'review')
  assert.equal(boot.runs[1].state, 'unknown')
  assert.deepEqual(issued, [])
})

test('纯模型模式同样按字段授权，原始参数仍可传给已授权的处置流程', async (t) => {
  const { s, flow, reads, issued } = fixture(t)
  const next: Flow = { ...flow, mode: 'model', steps: [{ ...flow.steps[2], when: 'always' }] }
  s.saveFlow(next)
  const run = await s.startFlow(next.id, input)
  assert.deepEqual(reads, [{ severity: 3 }])
  assert.equal(issued.length, 1)
  assert.equal(run.modelCalls, 1)
  assert.throws(() => s.saveFlow({ ...next, modelFields: ['subject'] }), /未授权/)
})
test('插件注册必须匹配类型，数据源按声明开放字段', async (t) => {
  const { registry } = fixture(t)
  registry.provide('order', 'source', {
    id: 'source',
    title: '订单',
    description: '登记',
    version: '1.0',
    sources: [{ id: 'change', topic: 'order.updated', title: '变更', fields }],
  })
  const available = registry.get('sources', 'change').fields
  assert.equal(available.subject.modelReadable, undefined)
  assert.equal(available.severity.modelReadable, true)
  const wrong = { ...registry.packages.get('test')!, id: 'other' }
  assert.throws(() => registry.provide('wrong', 'source', wrong), /对应类型/)
  assert.equal(registry.packages.has('other'), false)
})

test('混合流程在固定处置后才检查跳过条件，跳过不调用模型和处置', async (t) => {
  const { s, flow, reads, issued } = fixture(t)
  const skip: Flow = { ...flow, skipIf: { field: 'severity', op: 'lt', value: 1 } }
  s.saveFlow(skip)
  const zero = await s.startFlow(skip.id, { ...input, severity: 0 })
  assert.equal(zero.state, 'done')
  assert.match(zero.trace.join(' '), /命中跳过条件/)
  assert.deepEqual([issued, reads], [[], []])
  const must = { ...skip, skipIf: { field: 'severity' as const, op: 'gte' as const, value: 0 } }
  s.saveFlow(must)
  assert.equal((await s.startFlow(flow.id, input)).state, 'review')
  assert.throws(
    () => s.saveFlow({ ...skip, skipIf: { field: 'invalid', op: 'lt', value: 3 } }),
    /条件字段/
  )
})
