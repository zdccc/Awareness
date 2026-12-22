import type { Agent, Flow, Page, Run, Row, ViewKind, Fields, Board } from './platform'

export type AppSpec = {
  bindings?: { source: string; flow: string }[]
  id: string
  title: string
  plugins: string[]
  pages: string[]
  agents: string[]
  writable: boolean
  summary: boolean
  tag: string
  request: 'material' | 'audit' | 'ticket' | ''
  reviewer: 'owner' | 'duty'
}
export type Definition = {
  spec: AppSpec
  pages: Page[]
  agents: Agent[]
  flows: Flow[]
  targets: string[]
  versions: Record<string, string>
}
export type Release = Definition & { version: number; at: number }
export type Publication = {
  id: string
  revision: number
  enabled: boolean
  draft?: Definition
  releases: Release[]
}
export type AppRef = { id: string; version: number }
export type AppListItem = AppRef & {
  title: string
  pages: { id: string; title: string }[]
  pending: number
  writable: boolean
  request: AppSpec['request']
  reviewer: AppSpec['reviewer']
}
export type AppAdmin = {
  id: string
  revision: number
  enabled: boolean
  config: AppSpec
  draft: boolean
  errors: string[]
  history: { version: number; at: number; spec: AppSpec }[]
  changes: string[]
}
export type Screen = {
  title: string
  board: Board
  widgets: {
    id: string
    title: string
    width: 1 | 2 | 3
    kind: ViewKind
    field?: string
    fields?: Fields
    text?: string
    page?: string
    action?: string
    solution?: boolean
  }[]
}
export type BusinessRun = Pick<Run, 'id' | 'at' | 'state' | 'title' | 'app'> & {
  summary: string
  review?: { title: string; input: Row; labels?: Record<string, string> }
}
export const requests = { material: '申请补充材料', audit: '申请人工审计', ticket: '提交问题单' }
export function newSpec(id: string, title: string): AppSpec {
  return {
    id,
    title,
    plugins: [],
    pages: [],
    agents: [],
    writable: true,
    summary: false,
    tag: '',
    request: '',
    reviewer: 'duty',
  }
}
export function changes(before: Definition | undefined, after: Definition) {
  if (!before) return ['首次发布']
  const a = before.spec,
    b = after.spec
  const diff = (left: unknown, right: unknown) => JSON.stringify(left) !== JSON.stringify(right)
  return [
    diff(a.bindings ?? [], b.bindings ?? []) && '事件触发',
    a.title !== b.title && '应用名称',
    diff(a.plugins, b.plugins) && '接入插件',
    diff(before.pages, after.pages) && '页面与菜单',
    diff(before.agents, after.agents) && '智能体与订阅',
    (diff(before.flows, after.flows) || diff(before.targets, after.targets)) && '流程绑定',
    diff(before.versions, after.versions) && '插件版本',
    (a.summary !== b.summary ||
      a.tag !== b.tag ||
      a.request !== b.request ||
      a.reviewer !== b.reviewer) &&
      '应用选项',
    a.writable !== b.writable && '操作权限',
  ].filter(Boolean) as string[]
}
