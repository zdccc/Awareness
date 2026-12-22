import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Registry } from '../server/platform/registry'
import { Studio } from '../server/platform/studio'
import { designFlow } from '../server/platform/flow-design'
import { dshDefault, field, standardOutput, visualFlow, type Flow } from '../shared/platform'

const rule = {
  id: 'threshold',
  kind: 'code',
  title: '缺货',
  variable: 'lack',
  type: 'boolean',
  code: 'return input.severity >= 2',
  share: true,
} as const
const analysis = {
  id: 'summary',
  kind: 'model',
  title: '处理建议',
  variable: 'advice',
  type: 'string',
  prompt: '给出建议 {{lack}}',
  inputs: ['lack'],
  tools: [],
} as const
const step = {
  id: 'submit',
  target: 'order',
  when: 'field',
  condition: { field: 'lack', op: 'eq', value: true },
  args: { subject: '$advice' },
} as const
const start = visualFlow('design', '库存')
function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const registry = new Registry()
  const meta = { version: '1', description: '测试', title: '仓库' }
  registry.provide('source', 'source', {
    ...meta,
    id: 'stock',
    queries: [
      {
        id: 'rows',
        title: '库存查询',
        fields: { subject: field('标题') },
        read() {
          assert.fail('设计不应查询数据')
        },
      },
    ],
  })
  registry.provide('process', 'process', {
    ...meta,
    id: 'book',
    actions: [
      {
        id: 'order',
        title: '下单',
        fields: { subject: field('标题') },
        policy: 'review',
        output: standardOutput,
        execute() {
          assert.fail('不应执行处置')
        },
      },
    ],
  })
  const sent: unknown[] = []
  let proposal: unknown
  const studio = new Studio(registry, db, async (model, q) => {
    assert.equal(model, dshDefault)
    if (q.kind === 'node') return { value: '建议补货' }
    assert.equal(q.kind, 'flowDesign')
    sent.push(q.context)
    return { reply: '推荐方案', flow: proposal }
  })
  studio.modelOptions = () => [{ id: dshDefault, title: '跟随 DSH' }]
  function generate(value: unknown, flow: Flow = start, plugins = ['stock', 'book']) {
    proposal = value
    return designFlow(studio, {
      type: 'flowDesign',
      model: dshDefault,
      prompt: '帮我绘制',
      selected: '!input',
      history: [],
      plugins,
      flows: [],
      flow,
    })
  }
  return { studio, generate, sent }
}
test('AI 图可供试跑，模型处理和条件映射生效，绘图本身不执行不落库', async (t) => {
  const { studio, generate } = setup(t)
  const result = await generate({ nodes: [rule, analysis], steps: [step] })
  const f = result.flow!
  assert.equal(f.id, start.id)
  assert.equal(studio.allFlows().length, 0)
  const high = await studio.previewFlow(f, { subject: '单号', severity: 3 })
  assert.deepEqual(high.values, { lack: true, advice: '建议补货' })
  assert.deepEqual(
    high.steps.map((s) => [s.id, s.policy]),
    [['order', 'review']]
  )
  const low = await studio.previewFlow(f, { subject: '单号', severity: 1 })
  assert.deepEqual(low.steps, [])
})
test('绘图拒绝越权工具、不可读变量、未选接口、非法连线和自引用', async (t) => {
  const { generate } = setup(t)
  const graph = { nodes: [rule, analysis], steps: [step] }
  await assert.rejects(
    generate({ ...graph, nodes: [rule, { ...analysis, dshTools: ['bash'] }] }),
    /格式无效/
  )
  await assert.rejects(
    generate({ ...graph, nodes: [rule, { ...analysis, inputs: ['lack', 'subject'] }] }),
    /无权读取/
  )
  await assert.rejects(
    generate({ ...graph, nodes: [rule, { ...analysis, tools: ['rows'] }] }, start, ['book']),
    /查询不在/
  )
  await assert.rejects(generate(graph, start, ['stock']), /处置不在/)
  await assert.rejects(
    generate({ ...graph, nodes: [{ ...rule, from: ['missing'] }, analysis] }),
    /连线无效/
  )
  await assert.rejects(generate({ ...graph, steps: [{ ...step, target: start.id }] }), /处置不在/)
  await assert.rejects(
    generate({
      ...graph,
      fields: { subject: { ...field('标题'), modelReadable: true } },
      nodes: [{ ...analysis, inputs: ['subject'], prompt: '{{subject}}' }],
      steps: [],
    }),
    /无权读取/
  )
})
test('追问保留固定值、原有授权、策略和连线样式，变化的模型提示词需重新授权', async (t) => {
  const { generate, sent } = setup(t)
  const original: Flow = {
    ...start,
    policy: 'review',
    nodes: [rule, { ...analysis, model: dshDefault, tools: [], inputs: ['lack'], dshTools: ['read'] }],
    steps: [{ ...step, args: { subject: '仅保留在本地' } }],
    builderEdges: { 'threshold:summary': { label: '复核' }, '!gate:submit': { animated: true } },
  }
  const nodes = [{ id: rule.id }, { id: analysis.id }]
  const f = (
    await generate({ nodes, steps: [{ ...step, args: { subject: '<保留固定值>' } }] }, original)
  ).flow!
  assert.doesNotMatch(JSON.stringify(sent), /仅保留在本地|dshTools/)
  assert.equal(f.steps[0].args.subject, '仅保留在本地')
  assert.equal(f.policy, 'review')
  assert.deepEqual(f.builderEdges, original.builderEdges)
  assert.match(JSON.stringify(sent), /复核/)
  const colored = await generate(
    { nodes, steps: [{ id: 'submit' }], builderEdges: { 'threshold:summary': { color: '#2563eb' } } },
    f
  )
  assert.deepEqual(colored.flow?.builderEdges?.['threshold:summary'], {
    label: '复核',
    color: '#2563eb',
  })
  await assert.rejects(
    generate({ nodes, steps: [], builderEdges: { 'threshold:submit': { animated: true } } }, f),
    /找不到指定连线/
  )
  const kept = f.nodes![1]
  assert.ok(kept.kind === 'model')
  assert.deepEqual(kept.dshTools, ['read'])
  const modified = (await generate({ nodes: [nodes[0], { ...analysis, prompt: '总结' }], steps: [] }, f))
    .flow!
  const changed = modified.nodes![1]
  assert.ok(changed.kind === 'model')
  assert.equal(changed.dshTools, undefined)
  assert.deepEqual(Object.keys(modified.builderEdges!), ['threshold:summary'])
})
