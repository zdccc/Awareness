import {
  type Calculation,
  type Fields,
  type Flow,
  type NodeQuestion,
  type Row,
  type Run,
  dshDefault,
  ensure,
  modelRoute,
  nodeFields,
  object,
  workspaceTools,
  validKey,
  validate,
} from '../../shared/platform'
import { ordered } from '../../shared/flow-graph'
import type { Runtime } from './runtime'
import type { Registry } from './registry'
import { deadline } from './sources'
import { compileRule } from './rule-code'

import { runWorkspaceTool, withWorkspace } from './workspace-tools'

const template = /{{\s*([a-zA-Z][a-zA-Z0-9_.-]*)\s*}}/g
type ModelNode = Extract<Calculation, { kind: 'model' }>
function selection(values: string[], max: number) {
  ensure(
    Array.isArray(values) &&
      values.length <= max &&
      new Set(values).size === values.length &&
      values.every(validKey),
    '节点变量或工具列表无效'
  )
}
function checkQuery(fields: Fields, input: Fields) {
  for (const [key, f] of Object.entries(input)) {
    const src = fields[key]
    ensure(
      src ? src.type === f.type && (!src.optional || f.optional) : f.optional,
      '查询参数无法从上游读取 ' + key
    )
  }
}

export function checkNodes(flow: Flow, registry: Registry, draft: boolean) {
  if (flow.nodes === undefined) return
  ensure(Array.isArray(flow.nodes) && flow.nodes.length <= 12, '节点列表无效')
  ensure(
    flow.nodes.every((n) => n && validKey(n.id)),
    '节点编号无效'
  )
  ordered(flow.nodes, draft)
  const keys = new Set(Object.keys(flow.fields))
  const ids = new Set(flow.steps.map((s) => s.id))
  for (const [i, n] of flow.nodes.entries()) {
    const fields = nodeFields(flow, i)
    ensure(
      n &&
        validKey(n.id) &&
        !ids.has(n.id) &&
        typeof n.title === 'string' &&
        n.title.trim() &&
        n.title.length <= 100,
      '无效或重复的节点'
    )
    ids.add(n.id)
    ensure(
      validKey(n.variable) && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(n.variable) && !keys.has(n.variable),
      '输出变量应以字母开头且不能重名 ' + n.variable
    )
    keys.add(n.variable)
    ensure(['string', 'number', 'boolean'].includes(n.type), '输出变量类型无效')
    if (n.position)
      ensure(Number.isFinite(n.position.x) && Number.isFinite(n.position.y), '节点坐标无效')
    if (n.kind === 'model') {
      ensure(
        ['local', 'conservative', dshDefault].includes(n.model) ||
          modelRoute(n.model) ||
          (draft && !n.model),
        '请选择处理模型'
      )
      ensure(
        typeof n.prompt === 'string' && n.prompt.length <= 4000 && (draft || n.prompt.trim()),
        '请填写 1 到 4000 字的提示词'
      )
      selection(n.inputs, 73)
      selection(n.tools, 8)
      if (n.dshTools !== undefined) {
        selection(n.dshTools, workspaceTools.length)
        ensure(
          n.dshTools.every((id) => workspaceTools.some((t) => t.id === id)),
          '未知工作区工具'
        )
      }
      if (!draft) {
        for (const id of n.tools) registry.get('queries', id)
        for (const k of n.inputs) ensure(fields[k]?.modelReadable === true, '模型无权读取变量 ' + k)
        for (const [, key] of n.prompt.matchAll(template))
          ensure(n.inputs.includes(key), '请勾选提示词使用的变量 ' + key)
      }
    } else if (n.kind === 'code') {
      ensure(
        typeof n.share === 'boolean' && typeof n.code === 'string' && n.code.length <= 3000,
        '规则代码或授权无效'
      )
      if (!draft) {
        const rule = compileRule(n.code, fields)
        if (n.share)
          for (const k of rule.refs)
            ensure(fields[k].modelReadable === true, '规则引用了模型不可读的变量 ' + k)
      }
    } else {
      ensure(
        n.kind === 'query' &&
          typeof n.share === 'boolean' &&
          typeof n.column === 'string' &&
          typeof n.query === 'string',
        '无效的查询节点'
      )
      if (!draft) {
        const q = registry.get('queries', n.query)
        checkQuery(fields, q.input ?? {})
        if (n.column) {
          const field = q.fields[n.column]
          ensure(validKey(n.column) && field?.type === n.type, '查询返回字段无效')
          ensure(!n.share || field.modelReadable === true, '查询结果不允许提供给模型')
        } else ensure(n.type === 'number', '查询条数必须为数值')
      }
    }
  }
}

// 对应用绑定的原始事件再次校验。派生值由 checkNodes 按依赖顺序检查。
export function checkSourceAccess(f: Flow, source: Fields, registry: Registry) {
  if (!f.nodes?.length) return
  const fields = Object.fromEntries(
    Object.entries(f.fields).map(([k, v]) => [
      k,
      { ...v, modelReadable: v.modelReadable === true && source[k]?.modelReadable === true },
    ])
  )
  checkNodes({ ...f, fields }, registry, false)
}

function assertQuery(rt: Runtime, flow: Flow, node: Calculation, id: string) {
  const app = rt.deployment.getStore()
  if (app)
    ensure(
      rt
        .published?.(app.spec.id)
        .flows.some(
          (f) =>
            f.id === flow.id &&
            f.nodes?.some(
              (n) =>
                n.id === node.id &&
                n.kind === node.kind &&
                (n.kind === 'query' ? n.query === id : n.kind === 'model' && n.tools.includes(id))
            )
        ),
      '应用已撤销查询授权'
    )
}

async function processModel(rt: Runtime, flow: Flow, n: ModelNode, row: Row, r: Run) {
  const input = Object.fromEntries(n.inputs.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]))
  const run = (dir?: string) => modelLoop(rt, flow, n, input, r, dir)
  return n.dshTools?.length ? withWorkspace(input, run) : run()
}
async function modelLoop(rt: Runtime, flow: Flow, n: ModelNode, input: Row, r: Run, dir?: string) {
  const instructions = n.prompt.replace(template, (_, k: string) => JSON.stringify(input[k] ?? null))
  ensure(instructions.length <= 24000, '填入变量后的提示词过长')
  const results: NodeQuestion['results'] = []
  const remaining = new Set(n.tools)
  const local = workspaceTools
    .filter((t) => n.dshTools?.includes(t.id))
    .map((t) => ({ ...t, id: 'workspace:' + t.id }))
  let queries = 0,
    calls = 0
  for (;;) {
    const tools: NodeQuestion['tools'] =
      queries >= 2
        ? []
        : [...remaining].map((key) => {
            const { id, title, input } = rt.registry.get('queries', key)
            return { id, title, input: input ?? {} }
          })
    if (calls < 6) tools.push(...local)
    r.modelCalls = (r.modelCalls ?? 0) + 1
    const response = await deadline(
      rt.ask(n.model, {
        kind: 'node',
        instructions,
        output: n.type,
        input,
        tools,
        results: [...results],
      }),
      rt.decisionTimeout
    )
    ensure(object(response), '模型节点未返回 JSON 对象')
    if (!Object.hasOwn(response, 'tool')) {
      ensure(
        Object.hasOwn(response, 'value') && Object.keys(response).length === 1,
        '模型应只返回 value'
      )
      return response.value
    }
    const id = response.tool
    ensure(
      typeof id === 'string' &&
        tools.some((t) => t.id === id) &&
        Object.keys(response).every((k) => k === 'tool' || k === 'input'),
      '模型请求了未授权、重复或超出次数的工具'
    )
    if (dir && local.some((t) => t.id === id)) {
      const name = id.slice('workspace:'.length)
      const row = await runWorkspaceTool(dir, name, response.input)
      calls++
      results.push({ tool: id, count: 1, rows: [row] })
      r.trace.push(n.title + ' · ' + name + ' · 退出码 ' + row.exitCode)
      continue
    }
    queries++
    assertQuery(rt, flow, n, id)
    remaining.delete(id)
    const q = rt.registry.get('queries', id)
    const params = response.input ?? {}
    validate(q.input ?? {}, params)
    const { rows, origins } = await deadline(
      rt.registry.queryWithOrigins(id, params, { records: rt.bus.records }, n.tools),
      8000
    )
    const visible = rows
      .slice(0, 5)
      .map((row) =>
        Object.fromEntries(Object.entries(row).filter(([k]) => q.fields[k]?.modelReadable === true))
      )
    ensure(JSON.stringify(visible).length <= 24000, '工具返回数据过长')
    const result: NodeQuestion['results'][number] = { tool: id, count: rows.length, rows: visible }
    const event = r.event
    if (event !== undefined && origins.some((id) => id !== undefined)) {
      const context: NonNullable<typeof result.eventContext> = {
        earlier: 0,
        current: 0,
        later: 0,
        rowOrder: [],
      }
      origins.forEach((origin, i) => {
        const relation =
          origin === undefined
            ? 'unknown'
            : origin === event
              ? 'current'
              : origin < event
                ? 'earlier'
                : 'later'
        if (relation !== 'unknown') context[relation]++
        if (i < visible.length) context.rowOrder.push(relation)
      })
      result.eventContext = context
    }
    results.push(result)
    const detail = result.eventContext ? ' · 早于本次事件 ' + result.eventContext.earlier + ' 条' : ''
    r.trace.push(n.title + ' · 只读工具 ' + q.title + ' · ' + rows.length + ' 条' + detail)
  }
}

export async function runNodes(rt: Runtime, flow: Flow, input: Row, r: Run) {
  checkNodes(flow, rt.registry, false)
  const values: Row = {}
  for (const n of ordered(flow.nodes ?? [])) {
    const i = flow.nodes!.findIndex((current) => current.id === n.id)
    const allowed = nodeFields(flow, i)
    const row = {
      ...input,
      ...Object.fromEntries(Object.entries(values).filter(([k]) => Object.hasOwn(allowed, k))),
    }
    let value: unknown
    if (n.kind === 'code') {
      value = compileRule(n.code, allowed).run(row)
    } else if (n.kind === 'query') {
      assertQuery(rt, flow, n, n.query)
      const q = rt.registry.get('queries', n.query)
      const params = Object.fromEntries(
        Object.keys(q.input ?? {})
          .filter((k) => Object.hasOwn(row, k))
          .map((k) => [k, row[k]])
      )
      const rows = await deadline(rt.query(q.id, params, [q.id]), 8000)
      value = n.column ? rows[0]?.[n.column] : rows.length
      ensure(value !== undefined, '查询未返回字段 ' + n.column)
    } else value = await processModel(rt, flow, n, row, r)
    const result = { [n.variable]: value }
    validate({ [n.variable]: { type: n.type, title: n.title + ' 的输出类型或内容' } }, result)
    Object.assign(values, result)
    r.trace.push(n.title + ' · 输出 ' + n.variable)
  }
  return values
}
