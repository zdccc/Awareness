// 服务端和浏览器共享的可序列化协议，规则代码只由服务端受限解释器处理。
import { ancestors, wired } from './flow-graph'
export type Scalar = string | number | boolean
export type Row = Record<string, Scalar>
export type Field = {
  title: string
  type: 'string' | 'number' | 'boolean'
  optional?: boolean
  values?: Scalar[]
  modelReadable?: boolean
  format?: 'datetime'
}
export type Fields = Record<string, Field>
export type Policy = 'auto' | 'review' | 'deny'
export type Contract = { id: string; title: string; fields: Fields }
export type Source = Contract & { topic: string; example?: Row; pollable?: boolean }
export type Query = Contract & { input?: Fields }
export type Operation = Contract & {
  receiptQuery?: string
  effect?: 'none' | 'write'
  policy: Policy
  output: Fields
}
export type PluginInfo = { id: string; title: string; version: string; description: string }
export type Envelope = {
  id: number
  source: string
  topic: string
  key: string
  at: number
  data: Row
  depth: number
}
export type Kind = 'sources' | 'queries' | 'actions' | 'workflows' | 'agents' | 'views'
export type ViewKind = 'metric' | 'table' | 'bars' | 'line' | 'summary' | 'button' | 'feed' | 'text'
export const viewLabels: Record<ViewKind, string> = {
  metric: '指标卡',
  table: '数据表格',
  bars: '分组柱状图',
  line: '趋势图',
  summary: 'AI 摘要',
  button: '工作流按钮',
  feed: '事件列表',
  text: '文本',
}
export type View = { id: string; title: string; kind: ViewKind }
export type Widget = {
  id: string
  view: string
  title: string
  query: string
  params?: Row
  width: 1 | 2 | 3
  field?: string
  filter?: string
  match?: string
  op?: 'equals' | 'contains' | 'gte'
  target?: string
  input?: Row
  page?: string
  text?: string
}
export type Page = { id: string; title: string; widgets: Widget[]; keywords?: string[] }
export type Agent = {
  id: string
  title: string
  enabled: boolean
  topics: string[]
  queries: string[]
  flows: string[]
  instructions: string
  model: string
  threshold: number
}
export type FieldTest = { field: string; op: 'eq' | 'gte' | 'lt' | 'contains'; value: Scalar }
export function matchesField(c: FieldTest, row: Row) {
  const x = row[c.field]
  if (c.op === 'eq') return x === c.value
  if (c.op === 'contains')
    return typeof x === 'string' && typeof c.value === 'string' && x.includes(c.value)
  return (
    typeof x === 'number' && typeof c.value === 'number' && (c.op === 'gte' ? x >= c.value : x < c.value)
  )
}
export type Step = {
  detached?: boolean
  id: string
  target: string
  after?: string
  when: 'always' | 'urgent' | 'normal' | 'field' | 'model' | 'after'
  args: Row
  condition?: FieldTest
  position?: { x: number; y: number }
}
export type Calculation = {
  from?: string[]
  id: string
  title: string
  variable: string
  type: Field['type']
  position?: { x: number; y: number }
} & (
  | { kind: 'code'; code: string; share: boolean }
  | {
      kind: 'model'
      model: string
      prompt: string
      inputs: string[]
      tools: string[]
      dshTools?: string[]
    }
  | { kind: 'query'; query: string; column: string; share: boolean }
)
export type NodeQuestion = {
  kind: 'node'
  instructions: string
  output: Field['type']
  input: Row
  tools: Pick<Query, 'id' | 'title' | 'input'>[]
  results: {
    tool: string
    count: number
    rows: Row[]
    eventContext?: {
      earlier: number
      current: number
      later: number
      rowOrder: ('earlier' | 'current' | 'later' | 'unknown')[]
    }
  }[]
}
export function nodeFields(flow: Flow, until?: number) {
  const fields: Fields = { ...flow.fields }
  if (flow.lookup) fields['lookup.count'] = { ...field('查询记录数', 'number'), modelReadable: true }
  const nodes = wired(flow.nodes ?? [])
  const visible = until !== undefined && nodes[until] ? ancestors(nodes, nodes[until].id) : undefined
  for (const n of nodes) {
    if (visible && !visible.has(n.id)) continue
    if (validKey(n.variable))
      fields[n.variable] = {
        title: n.title + ' · ' + n.variable,
        type: n.type,
        modelReadable: n.kind === 'model' || n.share,
      }
  }
  return fields
}
export function queryIds(flow: Flow) {
  return (flow.nodes ?? []).flatMap((n) =>
    n.kind === 'model' ? n.tools : n.kind === 'query' && n.query ? [n.query] : []
  )
}
export type Flow = Operation & {
  builderEdges?: Record<string, { color?: string; label?: string; animated?: boolean }>
  nodes?: Calculation[]
  // 仅记录设计时套用的字段来源，实际触发由应用订阅决定。
  inputFrom?: string
  mode: 'model' | 'graph' | 'hybrid'
  lookup?: string
  skipIf?: FieldTest
  modelFields?: string[]
  instructions: string
  steps: Step[]
  model: string
}
export function ruleFields(flow: Flow): Fields {
  return nodeFields(flow)
}
export function selectSteps(flow: Flow, input: Row) {
  const urgent = Number(input.severity ?? input.impact ?? 0) >= 2
  const matches = flow.steps.filter((s) => {
    if (s.when === 'field' && s.condition) return matchesField(s.condition, input)
    return s.when === 'always' || s.when === (urgent ? 'urgent' : 'normal')
  })
  const skipped =
    flow.mode === 'hybrid' && !matches.length && !!flow.skipIf && matchesField(flow.skipIf, input)
  const fallback = flow.mode === 'hybrid' && !matches.length && !skipped
  return {
    skipped,
    model: fallback || flow.mode === 'model',
    steps: fallback ? flow.steps.filter((s) => s.when === 'model') : matches,
  }
}
export type FlowPreview = {
  values?: Row
  calls: number
  trace: string[]
  steps: { id: string; title: string; policy: Policy }[]
}
export type Catalog = {
  sources: Source[]
  queries: Query[]
  actions: Operation[]
  workflows: Operation[]
  agents: Agent[]
  views: View[]
}
export type PluginKind = 'source' | 'process' | 'agent' | 'component'
export type DiscoveredPlugin = PluginInfo & {
  kind: PluginKind
  provider: string
  enabled: boolean
  capabilities: PackageInfo['capabilities']
}
export type PackageInfo = PluginInfo & {
  providers?: { provider: string; role: string }[]
  manifests?: import('../plugins/reference/manifest').PluginManifest[]
  enabled: boolean
  capabilities: Record<Kind | 'pages' | 'flows', string[]>
}
export function ensure(condition: unknown, msg: string): asserts condition {
  if (!condition) throw Error(msg)
}
export const validKey = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/.test(s) && !(s in Object.prototype)
export const field = (title: string, type: Field['type'] = 'string', optional = false): Field => ({
  title,
  type,
  optional,
})
export function object(v: unknown): v is Record<string, unknown> {
  return (
    !!v &&
    typeof v === 'object' &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
  )
}
export function validateFields(fields: Fields) {
  ensure(object(fields) && Object.keys(fields).length <= 60, '无效字段定义')
  for (const [key, f] of Object.entries(fields)) {
    ensure(
      validKey(key) &&
        f &&
        typeof f.title === 'string' &&
        !!f.title.trim() &&
        ['string', 'number', 'boolean'].includes(f.type),
      '无效字段 ' + key
    )
    if (f.values)
      ensure(Array.isArray(f.values) && f.values.every((v) => typeof v === f.type), '枚举定义错误')
  }
}
export function validate(fields: Fields, data: unknown): asserts data is Row {
  ensure(object(data), '输入必须是对象')
  for (const k of Object.keys(data)) ensure(Object.hasOwn(fields, k), '未声明字段 ' + k)
  for (const [k, f] of Object.entries(fields)) {
    const v = data[k]
    if (v === undefined && f.optional) continue
    ensure(
      typeof v === f.type &&
        (typeof v !== 'number' || Number.isFinite(v)) &&
        (typeof v !== 'string' || (v.length <= 8000 && (f.optional || v.trim().length > 0))) &&
        (!f.values || f.values.includes(v as Scalar)),
      '请检查字段 ' + f.title
    )
  }
}
export const standardInput: Fields = {
  subject: field('事项'),
  severity: { ...field('影响等级', 'number'), modelReadable: true },
  detail: { ...field('说明', 'string', true), modelReadable: true },
}
export const standardOutput: Fields = { summary: field('执行结论') }
export const defaultModel = 'local'
export type Frame = {
  computed?: Row
  target: string
  input: Row
  path: string[]
  visited?: string[]
  approved?: boolean
  fingerprint?: string
}
export type Run = {
  hybridCalls?: number
  engine?: 'langgraph'
  modelCalls?: number
  modelResult?: Row
  inFlight?: string
  app?: import('./applications').AppRef
  id: string
  at: number
  updated: number
  event?: number
  agent?: string
  depth: number
  title: string
  state: 'running' | 'review' | 'done' | 'denied' | 'failed' | 'unknown'
  trace: string[]
  todo: Frame[]
  result: Row
  steps: number
}
export const workspaceTools: Required<Pick<Query, 'id' | 'title' | 'input'>>[] = [
  { id: 'bash', title: '执行命令', input: { command: field('Bash 命令') } },
  { id: 'read', title: '读取文件', input: { file_path: field('相对路径') } },
  {
    id: 'write',
    title: '写入文件',
    input: { file_path: field('相对路径'), content: field('完整文本') },
  },
  {
    id: 'edit',
    title: '替换文本',
    input: {
      file_path: field('相对路径'),
      old_string: field('唯一的原文'),
      new_string: field('新文本'),
    },
  },
  { id: 'glob', title: '查找文件', input: { pattern: field('文件名通配符') } },
  { id: 'grep', title: '搜索内容', input: { pattern: field('正则表达式') } },
]
export type ModelOption = { id: string; title: string }
export const dshDefault = 'dsh:default'
export function modelKey(provider: string, model: string) {
  return 'dsh:' + encodeURIComponent(provider) + '/' + encodeURIComponent(model)
}
export function modelRoute(key: string) {
  if (typeof key !== 'string' || key.length > 1024 || !key.startsWith('dsh:')) return
  const parts = key.slice(4).split('/')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return
  try {
    const [provider, model] = parts.map(decodeURIComponent)
    if (modelKey(provider, model) === key) return { provider, model }
  } catch {
    return
  }
}
export type Plan = { targets: string[]; reason: string }
export type DecisionRequest = {
  kind: 'decide'
  instructions: string
  input: Row
  available: string[]
  choices?: { id: string; title: string }[]
  threshold: number
  history: string[]
  evidence: Record<string, Row[]>
}
export type Question =
  | NodeQuestion
  | DecisionRequest
  | { kind: 'draft' | 'summary' | 'pageDesign' | 'flowDesign'; prompt: string; context: unknown }
export type Ask = (model: string, req: Question) => Promise<unknown>
export function effectivePolicy(policy: Policy, restriction?: Policy): Policy {
  const p = [policy, restriction]
  return p.includes('deny') ? 'deny' : p.includes('review') ? 'review' : 'auto'
}
export const policies: Record<Policy, string> = {
  auto: '自动执行',
  review: '人工审批',
  deny: '禁止执行',
}
export const runStates: Record<Run['state'], string> = {
  running: '执行中',
  review: '待审批',
  done: '已完成',
  denied: '已拒绝',
  failed: '失败',
  unknown: '待核实',
}
export const completed = 'platform.workflow.completed'
export type StudioData = {
  repository?: import('./repository').RepositoryStatus
  runtime?: {
    engine: string
    model?: string
    models?: ModelOption[]
    canDraft?: boolean
    applications: { name: string; version: number }[]
  }
  plugins: DiscoveredPlugin[]
  applications?: import('./applications').AppAdmin[]
  catalog: Catalog
  packages: PackageInfo[]
  flows: Flow[]
  events: Envelope[]
  rules: Record<string, Policy>
  agents: Agent[]
  runs: Run[]
  schedules: { source: string; seconds: number; next: number; error?: string }[]
  jobs: { event: number; subscriber: string; attempt: number; status: string; error: string }[]
  pages: PageDoc[]
  drafts: Flow[]
  audit: { at: number; message: string }[]
}
export type PageDoc = { id: string; draft?: Page; published?: Page; version: number }
export type Material = { rows: Row[]; value?: string; error?: string }
export type Board = Record<string, Material>
export function blankInput(fields: Fields) {
  const row: Row = {}
  for (const [k, f] of Object.entries(fields))
    if (!f.optional)
      row[k] = f.values?.[0] ?? (f.type === 'number' ? 0 : f.type === 'boolean' ? false : '')
  return row
}
export function visualFlow(id: string, title: string): Flow {
  return {
    id,
    title,
    mode: 'graph',
    instructions: '按照已配置的步骤执行',
    model: 'local',
    fields: standardInput,
    output: standardOutput,
    steps: [],
    policy: 'auto',
  }
}
export function mapFields(source: Fields, target: Fields) {
  const args = blankInput(target)
  for (const [k, f] of Object.entries(target))
    if (source[k]?.type === f.type && (f.optional || !source[k].optional)) args[k] = '$' + k
  return args
}
