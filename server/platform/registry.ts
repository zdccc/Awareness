import { groups, type Role } from './provider'
import { manifests } from './declarations'
import type { Context } from '@deepseek-ai/cordis'
import {
  type Agent,
  type DiscoveredPlugin,
  type Catalog,
  type Envelope,
  type Kind,
  type Operation,
  type PackageInfo,
  type PluginInfo,
  type Query,
  type Row,
  type Source,
  type View,
  type Page,
  type Flow,
  ensure,
  validKey,
  validate,
  validateFields,
  viewLabels,
} from '../../shared/platform'

export type Maybe<T> = Promise<T> | T
export type Read = { records: (source: string) => Envelope[] }
export type Execution = {
  key: string
  signal: AbortSignal
  app?: import('../../shared/applications').AppRef
}
export type Bundle = PluginInfo & {
  sources?: (Source & { poll?: (time: number) => Maybe<Row> })[]
  queries?: (Query & { read: (input: Row, ctx: Read) => Maybe<Row[]> })[]
  actions?: (Operation & { execute: (input: Row, ctx: Execution) => Maybe<Row> })[]
  workflows?: (Operation & { execute: (input: Row, ctx: Execution) => Maybe<Row> })[]
  agents?: Agent[]
  views?: View[]
  pages?: Page[]
  flows?: Flow[]
}
export type Services = {
  ctx: Context
  publish: (source: string, key: string, data: Row) => { id: number; duplicate: boolean }
}
export type Factory = (services: Services) => Bundle

export const categories: Kind[] = ['sources', 'queries', 'actions', 'workflows', 'agents', 'views']
const declarations = [...categories, 'pages', 'flows'] as const
function capabilities(b: Bundle) {
  return Object.fromEntries(
    declarations.map((k) => [k, (b[k] ?? []).map((x) => x.id)])
  ) as PackageInfo['capabilities']
}
export class Registry {
  private parts = new Map<
    string,
    { provider: string; role: string; b: Bundle; standaloneModule?: string }
  >()
  portable(id: string) {
    return [...this.parts.values()]
      .filter((p) => p.b.id === id)
      .map(({ provider, role, standaloneModule }) => ({ provider, role, standaloneModule }))
  }
  private removeGroup = new Map<string, () => void>()
  providers(id: string) {
    return [...this.parts.values()]
      .filter((p) => p.b.id === id)
      .map(({ provider, role }) => ({ provider, role }))
  }
  discover(kind?: Role): DiscoveredPlugin[] {
    return [...this.parts.values()]
      .filter((p) => !kind || p.role === kind)
      .map(({ provider, role, b }) => ({
        provider,
        kind: role as Role,
        id: b.id,
        title: b.title,
        version: b.version,
        description: b.description,
        enabled: !this.disabled.has(b.id),
        capabilities: capabilities(b),
      }))
      .sort((a, b) => a.provider.localeCompare(b.provider))
  }
  provide(provider: string, role: string, b: Bundle, standaloneModule?: string) {
    ensure(
      typeof provider === 'string' && provider.trim() && Object.hasOwn(groups, role),
      '未知 DSH 插件类型'
    )
    const allowed: readonly string[] = groups[role as Role]
    ensure(
      declarations.some((k) => b[k]?.length && allowed.includes(k)),
      '插件未提供对应类型的能力'
    )
    for (const k of declarations)
      if (b[k]?.length) {
        // 处置流程可同时提供回执查询。
        ensure(
          allowed.includes(k) || (role === 'process' && k === 'queries'),
          '插件类型与能力不匹配 ' + k
        )
      }
    for (const op of [...(b.actions ?? []), ...(b.workflows ?? [])])
      if (op.receiptQuery !== undefined)
        ensure(
          b.queries?.some((q) => q.id === op.receiptQuery),
          '回执查询必须由同一处置插件声明'
        )
    ensure(!this.parts.has(provider), '重复的 DSH 插件 ' + provider)
    ensure(
      ![...this.parts.values()].some((p) => p.b.id === b.id && p.role === role),
      '同一组的插件类型重复'
    )
    manifests(b, role)
    const rebuild = () => {
      const parts = [...this.parts.values()].filter((p) => p.b.id === b.id)
      const combined: Bundle = {
        id: b.id,
        title: b.title,
        version: b.version,
        description: b.description,
      }
      for (const part of parts) {
        ensure(part.b.version === combined.version, '同一组插件版本不一致')
        for (const k of declarations)
          if (part.b[k]?.length) {
            Object.assign(combined, { [k]: [...(combined[k] ?? []), ...part.b[k]!] })
          }
      }
      this.removeGroup.get(b.id)?.()
      this.removeGroup.delete(b.id)
      if (parts.length) this.removeGroup.set(b.id, this.mount(combined))
    }
    this.parts.set(provider, { provider, role, b, standaloneModule })
    try {
      rebuild()
    } catch (e) {
      this.parts.delete(provider)
      rebuild()
      throw e
    }
    return () => {
      if (this.parts.delete(provider)) rebuild()
    }
  }
  readonly packages = new Map<string, Bundle>()
  readonly disabled = new Set<string>()
  private owners = new Map<string, string>()
  private topics = new Set<string>()
  mount(bundle: Bundle) {
    ensure(
      validKey(bundle.id) && bundle.title && bundle.version && !this.packages.has(bundle.id),
      '插件编号重复或无效 ' + bundle.id
    )
    const names = new Set<string>(),
      topics = new Set<string>()
    for (const kind of declarations)
      for (const item of bundle[kind] ?? []) {
        ensure(
          validKey(item.id) && item.title && !this.owners.has(item.id) && !names.has(item.id),
          '能力编号冲突或无效 ' + item.id
        )
        names.add(item.id)
        if ('fields' in item) validateFields(item.fields)
        if ('output' in item) {
          validateFields(item.output)
          ensure(['auto', 'review', 'deny'].includes(item.policy), '操作缺少授权策略')
        }
        if (kind === 'actions' || kind === 'workflows')
          ensure(
            'output' in item &&
              'fields' in item &&
              'execute' in item &&
              typeof item.execute === 'function',
            '操作缺少输入、输出或实现'
          )
        if (kind === 'queries')
          ensure(
            'fields' in item && 'read' in item && typeof item.read === 'function',
            '查询缺少字段或实现'
          )
        if ('read' in item && item.input) validateFields(item.input)
        if ('kind' in item) ensure(Object.hasOwn(viewLabels, item.kind), '未知展示组件')
      }
    for (const source of bundle.sources ?? []) {
      ensure(
        validKey(source.topic) &&
          !this.topics.has(source.topic) &&
          !topics.has(source.topic) &&
          !source.topic.startsWith('platform.'),
        '事件主题冲突或保留 ' + source.topic
      )
      topics.add(source.topic)
      validateFields(source.fields)
      ensure(source.poll === undefined || typeof source.poll === 'function', '无效的采集接口')
      if (source.example !== undefined) validate(source.fields, source.example)
    }
    manifests(bundle)
    this.packages.set(bundle.id, bundle)
    for (const id of names) this.owners.set(id, bundle.id)
    for (const topic of topics) this.topics.add(topic)
    return () => {
      if (this.packages.get(bundle.id) !== bundle) return
      this.packages.delete(bundle.id)
      names.forEach((id) => this.owners.delete(id))
      topics.forEach((topic) => this.topics.delete(topic))
    }
  }
  owner(id: string) {
    return this.owners.get(id)
  }
  available(id: string) {
    const owner = this.owner(id)
    return !!owner && !this.disabled.has(owner)
  }
  list<K extends Kind>(kind: K): NonNullable<Bundle[K]>[number][] {
    const rows = [] as NonNullable<Bundle[K]>[number][]
    for (const [id, b] of this.packages)
      if (!this.disabled.has(id)) for (const item of b[kind] ?? []) rows.push(item)
    return rows
  }
  get<K extends Kind>(kind: K, id: string): NonNullable<Bundle[K]>[number] {
    const value = this.list(kind).find((i) => i.id === id)
    ensure(value, '未登记或已停用的能力 ' + id)
    return value
  }
  catalog(): Catalog {
    const catalog = Object.fromEntries(
      categories.map((k) => [
        k,
        this.list(k).map((i) => ({ ...i, ...('poll' in i ? { pollable: !!i.poll } : {}) })),
      ])
    )
    return JSON.parse(JSON.stringify(catalog))
  }
  describe(): PackageInfo[] {
    return [...this.packages.values()].map(({ id, title, version, description }) => ({
      id,
      title,
      version,
      description,
      enabled: !this.disabled.has(id),
      providers: this.providers(id),
      manifests: this.removeGroup.has(id)
        ? [...this.parts.values()].filter((p) => p.b.id === id).flatMap((p) => manifests(p.b, p.role))
        : manifests(this.packages.get(id)!),
      capabilities: capabilities(this.packages.get(id)!),
    }))
  }
  async query(id: string, params: Row, context: Read, allow?: string[]) {
    return structuredClone(await this.readRows(id, params, context, allow))
  }
  // 只为原样返回的事件数据标记来源。先识别记录，再复制，避免同内容的不同事件被误判。
  async queryWithOrigins(id: string, params: Row, context: Read, allow: string[]) {
    const origins = new WeakMap<Row, number>()
    const rows = await this.readRows(
      id,
      params,
      {
        records(source) {
          const events = context.records(source)
          for (const e of events) origins.set(e.data, e.id)
          return events
        },
      },
      allow
    )
    return { rows: structuredClone(rows), origins: rows.map((row) => origins.get(row)) }
  }
  private async readRows(id: string, params: Row, context: Read, allow?: string[]) {
    ensure(!allow || allow.includes(id), '未授权查询 ' + id)
    const q = this.get('queries', id)
    validate(q.input ?? {}, params)
    const rows = await q.read(structuredClone(params), context)
    ensure(Array.isArray(rows) && rows.length <= 5000, '查询结果超出限制')
    for (const row of rows) validate(q.fields, row)
    return rows
  }
}
