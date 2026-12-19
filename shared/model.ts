export const levels = ['低风险', '中风险', '高风险', '极高风险'] as const
export const kinds = {
  release: '发版电子流',
  report: '复核报告',
  issue: '问题单更新',
  wiki: '业务知识更新',
  inventory: '解决方案清单',
  kb: '内部知识库',
  agent: '感知 Agent',
  flow: '处置编排',
  ticket: '问题跟踪',
  audit: '人工审计',
  material: '补充资料',
}
export type PluginId = keyof typeof kinds
export const actions = ['material', 'ticket', 'audit'] as const
export type Action = (typeof actions)[number]
export const scenarios = {
  release: '发版通过',
  issue: '新增未结事项',
  report: '补充复核报告',
  wiki: '业务说明修订',
  kb: '知识条目更新',
}
export type Scenario = keyof typeof scenarios
export type Policy = 'auto' | 'review' | 'deny'
export const policyLabels = { auto: '自动提交', review: '需要审批', deny: '禁止提交' }
export type Rule = {
  id: string
  tag: string
  effect: 'priority' | 'context' | 'review' | 'deny'
  description: string
  enabled: boolean
  version: number
}
export const effectLabels = {
  priority: '提升处置优先级',
  context: '补查业务范围',
  review: '收紧为人工审批',
  deny: '禁止外部提交',
}
export type Evidence = { ref: string; source: string; detail: string }
export type RuntimeInfo = {
  webServer: string
  authenticatedApi: boolean
  clients: string[]
  runtime: string
  version: string
  profile: string
  agentLoop: boolean
  sessions: boolean
  tools: boolean
}
export type SessionSummary = {
  sessionId: string
  modelSteps: number
  completed: boolean
  tools: string[]
  results: number
  errors: number
}
export type HarnessTrace = {
  sessionId: string
  provider: string
  model: string
  tools: string[]
  elapsedMs: number
  plan: 'follow-up' | 'observe'
}
export type Assessment = {
  harness?: HarnessTrace
  at: number
  level: number
  priority: string
  state: '暂定' | '已确认' | '待判定'
  reason: string
  gap: string
  refs: Evidence[]
  rules: string[]
  tags: string[]
  version: string
  trigger: string
}
export type Solution = {
  restrictions?: Partial<Record<Action, 'review' | 'deny'>>
  id: string
  name: string
  owner: string
  intro: string
  tags: string[]
  services: string[]
  level: number
  floor: number
  history: Assessment[]
  revision: number
}
export type Service = {
  id: string
  name: string
  version: string
  order: number
  impact: number
  missing: boolean
  change: string
  ref: string
  episode: number
}
export type Observation = {
  id: string
  at: number
  kind: Scenario
  service: string
  version: string
  note: string
  impact: number
  order: number
  solutions: string[]
  outcome: string
}
export type TaskState =
  | '待审批'
  | '办理中'
  | '已完成'
  | '已拒绝'
  | '待核实'
  | '已取消'
  | '已失效'
  | '受阻'
  | '待提交'
  | '人工待办'
export type Task = {
  application?: { id: string; version: number; assignee: string; operation: string }
  id: string
  sid: string
  service: string
  version: string
  episode: number
  action: Action
  state: TaskState
  owner: string
  assignee: string
  policy: Policy
  reason: string
  external?: string
  key: string
  created: number
  changed: number
  rev: number
  timeline: { at: number; msg: string }[]
  flowVer: number
  node: string
  run: string
  links: string[]
  due: number
}
export type Stage = { id: string; type: Action | 'trigger'; x: number; y: number }
export type Link = { from: string; to: string; condition: 'always' | 'gap' | 'covered' }
export type Graph = { version: number; nodes: Stage[]; edges: Link[] }
export type Log = {
  id: string
  at: number
  sid?: string
  kind: 'event' | 'agent' | 'task' | 'config' | 'human'
  title: string
  detail: string
}
export type State = {
  revision: number
  seq: number
  solutions: Solution[]
  services: Service[]
  events: Observation[]
  tasks: Task[]
  logs: Log[]
  plugins: Record<PluginId, boolean>
  rules: Rule[]
  policies: Record<Action, Policy>
  graphs: Graph[]
  pending: string[]
  auto: boolean
  next: number
  started: number
  fault: boolean
}
export const done = (t: Task) => ['已完成', '已拒绝', '已取消', '已失效'].includes(t.state)
export const current = (s: Solution) => s.history[0]!
export const colors = ['#16b58f', '#f5ae37', '#fa7348', '#eb485e']
export const palette = ['#ee4759', '#ff7849', '#efa62a', '#14b28b']
export const sev = (n: number) => levels[n] || '待判定'
export const HOUR = 3600000
export const day = 24 * HOUR
export function initialGraph(): Graph {
  return {
    version: 1,
    nodes: [
      { id: 'start', type: 'trigger', x: 30, y: 185 },
      { id: 's1', type: 'material', x: 300, y: 75 },
      { id: 's2', type: 'ticket', x: 300, y: 300 },
      { id: 's3', type: 'audit', x: 610, y: 75 },
    ],
    edges: [
      { from: 'start', to: 's1', condition: 'gap' },
      { from: 'start', to: 's2', condition: 'always' },
      { from: 's1', to: 's3', condition: 'gap' },
    ],
  }
}
export function policy(s: State, sol: Solution, a: Action): Policy {
  const restrictions = s.rules.filter((r) => r.enabled && sol.tags.includes(r.tag)).map((r) => r.effect)
  const scope = sol.restrictions?.[a]
  if (s.policies[a] === 'deny' || scope === 'deny' || restrictions.includes('deny')) return 'deny'
  if (s.policies[a] === 'review' || scope === 'review' || restrictions.includes('review'))
    return 'review'
  return 'auto'
}
