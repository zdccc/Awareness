import { dependencies } from '../shared/connections'
import type { AppSpec } from '../shared/applications'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Registry } from '../server/platform/registry'
import { Studio } from '../server/platform/studio'
import {
  type NodeQuestion,
  type Row,
  type Flow,
  type Calculation,
  field,
  standardOutput,
  visualFlow,
} from '../shared/platform'
import { compileRule } from '../server/platform/rule-code'
import { checkSourceAccess, runNodes } from '../server/platform/calculations'

const input = { subject: '仅本地可见', severity: 3 }
const code = {
  id: 'scale',
  title: '分数',
  kind: 'code',
  variable: 'score',
  type: 'number',
  share: true,
  code: 'const base = input.severity * 10; return base + 1',
} as const
const model: Extract<Calculation, { kind: 'model' }> = {
  id: 'summary',
  title: '判断',
  kind: 'model',
  model: 'dsh:default',
  variable: 'decision',
  type: 'string',
  prompt: '依据 {{score}} 判断',
  inputs: ['score'],
  tools: ['items'],
}
const flow: Flow = { ...visualFlow('sample', '综合'), nodes: [code, model] }
test('删除区分草稿和模板，检查旧版本及子流程引用，并持久化结果', async (t) => {
  const { studio } = setup(t, () => assert.fail())
  const template = { ...flow, nodes: [code] }
  await studio.command({ type: 'flow', flow: template })
  const remove = { type: 'deleteFlow', flow: template, draft: false }
  const draft = { ...template, title: '修改中' }
  await studio.command({ type: 'flowDraft', flow: draft })
  await assert.rejects(studio.command(remove), /草稿/)
  await assert.rejects(studio.command({ ...remove, draft: true }), /变更/)
  await studio.command({ ...remove, draft: true, flow: draft })
  assert.deepEqual(studio.bus.load('drafts', []), [])
  const parent = {
    ...visualFlow('parent', '上级流程'),
    steps: [{ id: 'run', target: template.id, when: 'always', args: { subject: 'test', severity: 1 } }],
  }
  await studio.command({ type: 'flowDraft', flow: parent })
  await assert.rejects(studio.command(remove), /上级流程/)
  await studio.command({ ...remove, draft: true, flow: parent })
  await studio.command(remove)
  assert.deepEqual(studio.bus.load('flows', []), [])
  await assert.rejects(studio.command(remove), /删除/)
})
function setup(t: TestContext, answer: (q: NodeQuestion) => unknown) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const registry = new Registry()
  const submitted: Row[] = [],
    queries: Row[] = []
  registry.mount({
    id: 'stock',
    version: '1',
    description: '测试',
    title: '库存',
    queries: [
      {
        id: 'items',
        title: '查库存',
        input: { severity: field('等级', 'number') },
        fields: { total: { ...field('数量', 'number'), modelReadable: true }, name: field('联系人') },
        read(params) {
          queries.push(params)
          return [{ total: 42, name: '内部信息' }]
        },
      },
    ],
    actions: [
      {
        id: 'submit',
        title: '提交',
        fields: { subject: field('事项') },
        policy: 'review',
        output: standardOutput,
        execute(args) {
          submitted.push(args)
          return { summary: args.subject }
        },
      },
    ],
  })
  const studio = new Studio(registry, db, async (key, q) => {
    assert.equal(q.kind, 'node')
    assert.equal(key, 'dsh:default')
    return answer(q)
  })
  return { studio, submitted, queries, registry }
}
test('无插件的规则支持变量、缺省值与类型校验，试跑和实际运行一致', async (t) => {
  const { studio } = setup(t, () => assert.fail('不应调用模型'))
  const f: Flow = {
    ...flow,
    nodes: [
      code,
      {
        ...code,
        id: 'grade',
        variable: 'grade',
        type: 'string',
        code: 'return (input.detail ?? "缺省") + (input.score > 20 ? "高" : "低")',
      },
    ],
  }
  const trial = await studio.previewFlow(f, input)
  assert.equal(trial.calls, 0)
  assert.deepEqual(trial.values, { score: 31, grade: '缺省高' })
  studio.saveFlow(f)
  const r = await studio.startFlow(f.id, input)
  assert.equal(r.state, 'done')
  assert.equal(r.result.summary, '缺省高')
  await assert.rejects(
    studio.previewFlow({ ...flow, nodes: [{ ...code, type: 'string' }] }, input),
    /输出类型/
  )
})
test('只读工具逐次核对参数及可见字段，结果可驱动条件、传参和审批', async (t) => {
  const { studio, queries, submitted } = setup(t, (q) => {
    assert.deepEqual(q.input, { score: 31 })
    assert.equal(q.instructions, '依据 31 判断')
    if (!q.results.length) return { tool: 'items', input: { severity: 2 } }
    assert.deepEqual(q.tools, [])
    assert.deepEqual(q.results, [{ tool: 'items', count: 1, rows: [{ total: 42 }] }])
    return { value: '需要复核' }
  })
  const f: Flow = {
    ...flow,
    nodes: [
      {
        id: 'read',
        kind: 'query',
        title: '数量',
        variable: 'amount',
        type: 'number',
        query: 'items',
        column: 'total',
        share: true,
      },
      code,
      model,
    ],
    steps: [
      {
        id: 'act',
        target: 'submit',
        when: 'field',
        condition: { field: 'amount', op: 'gte', value: 40 },
        args: { subject: '$decision' },
      },
    ],
  }
  const trial = await studio.previewFlow(f, input)
  assert.equal(trial.calls, 2)
  assert.deepEqual(trial.values, { amount: 42, score: 31, decision: '需要复核' })
  assert.equal(trial.steps[0].id, 'submit')
  assert.deepEqual(queries, [{ severity: 3 }, { severity: 2 }])
  assert.deepEqual(submitted, [])
  studio.saveFlow(f)
  const r = await studio.startFlow(f.id, input)
  assert.equal(r.state, 'review')
  await studio.approve(r.id, true)
  assert.deepEqual(submitted, [{ subject: '需要复核' }])
  assert.equal(queries.length, 4)
})
test('拒绝未授权查询、重复调用、越权变量、来源不匹配和外部代码', async (t) => {
  const { studio, queries, registry } = setup(t, () => ({ tool: 'submit', input: {} }))
  await assert.rejects(studio.previewFlow(flow, input), /未授权/)
  assert.deepEqual(queries, [])
  assert.throws(
    () => studio.validateFlow({ ...flow, nodes: [code, { ...model, inputs: ['subject'] }] }),
    /无权/
  )
  assert.throws(
    () => studio.validateFlow({ ...flow, nodes: [code, { ...model, prompt: '{{subject}}' }] }),
    /勾选/
  )
  assert.throws(
    () => studio.validateFlow({ ...flow, nodes: [{ ...code, code: 'return input.subject' }] }),
    /不可读/
  )
  assert.throws(() => studio.validateFlow({ ...flow, nodes: [code, { ...code, id: 'again' }] }), /重名/)
  assert.throws(() => checkSourceAccess(flow, { severity: field('等级', 'number') }, registry), /不可读/)
  for (const line of [
    'return Date.now()',
    'return input[key]',
    'while(true){}',
    'return input.unknown',
    'return []',
    'input.severity = 0',
    'return input.severity.toString()',
  ]) {
    assert.throws(() => compileRule(line, flow.fields))
  }
  assert.throws(() => compileRule('return 1/0', flow.fields).run(input), /有限数值/)
  const repeat = setup(t, () => ({ tool: 'items', input: { severity: 2 } }))
  await assert.rejects(repeat.studio.previewFlow(flow, input), /重复/)
  assert.equal(repeat.queries.length, 1)
})
test('计算结果跨审批和多轮模型路由复用，查询插件自动列入应用依赖', async (t) => {
  const { registry, submitted } = setup(t, () => assert.fail())
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let calls = 0
  const s = new Studio(registry, db, async (_key, q) => {
    if (q.kind === 'node') {
      calls++
      return { value: '复核' }
    }
    assert.equal(q.kind, 'decide')
    assert.deepEqual(q.input, { decision: '复核' })
    return { targets: [q.available[0]], reason: '依次处理' }
  })
  s.saveFlow(flow)
  const spec: AppSpec = {
    id: 'board',
    title: '面板',
    plugins: [],
    pages: [],
    agents: [],
    writable: true,
    summary: false,
    tag: '',
    request: '',
    reviewer: 'owner',
    bindings: [{ source: 'incoming', flow: flow.id }],
  }
  assert.deepEqual(dependencies(spec, s.info()), ['stock'])
  s.saveFlow({
    ...flow,
    mode: 'model',
    modelFields: ['decision'],
    steps: ['one', 'two'].map((id) => ({
      id,
      target: 'submit',
      when: 'always',
      args: { subject: '$decision' },
    })),
  })
  const r = await s.startFlow(flow.id, input)
  assert.equal(r.state, 'review')
  assert.equal((await s.approve(r.id, true)).state, 'review')
  assert.equal((await s.approve(r.id, true)).state, 'done')
  assert.equal(calls, 1)
  assert.deepEqual(submitted, [{ subject: '复核' }, { subject: '复核' }])
})

test('计算图按依赖而非数组位置执行，分支汇合只能引用自己的上游', async (t) => {
  const { studio } = setup(t, () => assert.fail('不调用模型'))
  const a = { ...code, from: ['!input'] }
  const b = { ...code, id: 'b', variable: 'amount', code: 'return 7', from: ['!input'] }
  const c = {
    ...code,
    id: 'c',
    variable: 'total',
    code: 'return input.score + input.amount',
    from: ['scale', 'b'],
  }
  const graph = { ...flow, nodes: [c, b, a] }
  assert.deepEqual((await studio.previewFlow(graph, input)).values, { amount: 7, score: 31, total: 38 })
  studio.saveFlow(graph)
  assert.equal((await studio.startFlow(graph.id, input)).result.summary, '38')
  assert.throws(
    () => studio.validateFlow({ ...flow, nodes: [a, { ...b, code: 'return input.score' }] }),
    /变量不存在/
  )
  assert.throws(
    () => studio.validateFlow({ ...flow, nodes: [a, { ...model, from: ['!input'] }] }),
    /模型无权/
  )
  assert.throws(
    () => studio.validateFlow({ ...flow, nodes: [a, { ...b, variable: 'score' }] }),
    /不能重名/
  )
})
test('断线可存为草稿，执行时拒绝断线、循环和悬空引用', async (t) => {
  const { studio } = setup(t, () => assert.fail())
  const draft = { ...flow, nodes: [{ ...code, from: [] }] }
  await studio.command({ type: 'flowDraft', flow: draft })
  assert.equal(studio.drafts[0].nodes?.[0].from?.length, 0)
  await assert.rejects(studio.previewFlow(draft, input), /先连接/)
  for (const from of [['scale'], ['missing'], ['!input', '!input']]) {
    assert.throws(() => studio.saveFlow({ ...flow, nodes: [{ ...code, from }] }), /连线/)
  }
  assert.throws(
    () =>
      studio.saveFlow({
        ...flow,
        nodes: [
          { ...code, from: ['summary'] },
          { ...model, from: ['scale'] },
        ],
      }),
    /循环/
  )
  assert.throws(
    () =>
      studio.saveFlow({
        ...flow,
        steps: [
          {
            id: 'task',
            when: 'always',
            detached: true,
            target: 'submit',
            args: { subject: '$subject' },
          },
        ],
      }),
    /连接处置/
  )
})

test('事件工具区分本次、先前及后续记录，保留顺序和权限，不按字段内容猜测', async (t) => {
  const answers: NodeQuestion['results'][] = []
  const { registry, studio } = setup(t, (q) => {
    if (!q.results.length) return { tool: 'changes.rows', input: {} }
    answers.push(q.results)
    return { value: '核对结果' }
  })
  const fields = { name: field('内部名称'), total: { ...field('数量', 'number'), modelReadable: true } }
  registry.mount({
    id: 'changes',
    version: '1',
    title: '变更',
    description: '事件',
    sources: [{ id: 'changes.feed', topic: 'change', title: '变更', fields }],
    queries: [
      {
        id: 'changes.rows',
        title: '历史',
        fields,
        read: (_, ctx) => ctx.records('changes.feed').map((e) => e.data),
      },
    ],
  })
  const sample = { name: '不得发送', total: 3 }
  const f = { ...flow, nodes: [code, { ...model, tools: ['changes.rows'] }] }
  const fire = (key: string) => studio.publish('changes.feed', key, sample).id
  const execute = (event: number) =>
    runNodes(studio, f, input, {
      id: 'run',
      at: 0,
      updated: 0,
      event,
      depth: 0,
      title: '测试',
      state: 'running',
      trace: [],
      todo: [],
      result: {},
      steps: 0,
    })
  const first = fire('first')
  await execute(first)
  assert.deepEqual(answers[0], [
    {
      tool: 'changes.rows',
      count: 1,
      rows: [{ total: 3 }],
      eventContext: { earlier: 0, current: 1, later: 0, rowOrder: ['current'] },
    },
  ])
  const current = fire('second')
  fire('third')
  await execute(current)
  assert.deepEqual(answers[1][0].eventContext, {
    earlier: 1,
    current: 1,
    later: 1,
    rowOrder: ['later', 'current', 'earlier'],
  })
  for (let i = 0; i < 5; i++) fire('later' + i)
  await execute(current)
  assert.deepEqual(answers[2][0].eventContext, {
    earlier: 1,
    current: 1,
    later: 6,
    rowOrder: Array(5).fill('later'),
  })
  assert.equal(answers[2][0].rows.length, 5)
  assert.equal(JSON.stringify(answers).includes(sample.name), false)
  await studio.previewFlow(f, input)
  assert.equal(answers[3][0].eventContext, undefined)
  assert.deepEqual((await studio.query('changes.rows'))[0], sample)
})

test('工作区工具只允许逐项授权，不能伪造工具或越权读取', async (t) => {
  const { studio } = setup(t, () => ({ tool: 'workspace:bash', input: { command: 'pwd' } }))
  const sample = (dshTools: string[]) => ({ ...flow, nodes: [code, { ...model, dshTools }] })
  await assert.rejects(studio.previewFlow(sample(['read']), input), /未授权/)
  await assert.rejects(studio.previewFlow(sample(['unknown']), input), /未知工作区工具/)
  const reader = setup(t, () => ({ tool: 'workspace:read', input: { file_path: '../outside' } }))
  await assert.rejects(reader.studio.previewFlow(sample(['read']), input), /相对路径/)
})
test('工作区六个工具共用隔离目录，只接收授权变量，达到限额后收回', async (t) => {
  const { existsSync } = await import('node:fs')
  if (!existsSync('/usr/bin/bwrap')) return t.skip('需要 Bubblewrap')
  const file_path = 'note.txt'
  const steps: [string, Row, string][] = [
    ['write', { file_path, content: '初稿' }, 'OK'],
    ['edit', { file_path, old_string: '初稿', new_string: '完成' }, 'OK'],
    ['glob', { pattern: '*.txt' }, './note.txt'],
    ['grep', { pattern: '完成' }, 'note.txt:1:完成'],
    ['read', { file_path }, '完成'],
    ['bash', { command: 'cat input.json' }, JSON.stringify({ score: 31 })],
  ]
  const { studio } = setup(t, (q) => {
    const i = q.results.length
    if (i) {
      const last = q.results[i - 1].rows[0]
      assert.equal(last.exitCode, 0, String(last.stderr))
      assert.ok(String(last.stdout).includes(steps[i - 1][2]))
      assert.ok(!String(last.stdout).includes(input.subject))
    }
    if (i === steps.length) {
      assert.deepEqual(q.tools, [])
      return { value: '完成' }
    }
    return { tool: 'workspace:' + steps[i][0], input: steps[i][1] }
  })
  const sample = { ...flow, nodes: [code, { ...model, tools: [], dshTools: steps.map((s) => s[0]) }] }
  const result = await studio.previewFlow(sample, input)
  assert.equal(result.values?.decision, '完成')
  assert.equal(result.calls, 7)
})
