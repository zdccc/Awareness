import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  validatePort,
  features,
  normalize,
  query,
  executor,
  type Call,
  type EventItem,
  type Ack,
  type Batch,
  type SourcePort,
  type Operation,
  type Port,
  type Model,
} from './capabilities'
export type {
  Call,
  EventItem,
  QueryResult,
  Receipt,
  SourcePort,
  Operation,
  Port,
  Model,
} from './capabilities'

// 协议验证样例。DSH 直接加载各模块，目录只登记已加载插件提供的能力。
import { id, meta, ref, pluginManifest, type PluginManifest, type OperationInfo } from './manifest'
import { field, workflow, checkStep, checkRouting, select, bind, choose, type Decide } from './routing'
export { id, pluginManifest } from './manifest'
export type { Decide, ModelRequest } from './routing'
export type Meta = z.infer<typeof meta>
type Registration = Meta &
  (
    | { kind: 'source'; ports: Record<string, SourcePort> }
    | { kind: 'process'; ports: Record<string, Operation> }
  )
export type Definition<C> = Meta & { config: z.ZodType<C> } & (
    | { kind: 'source'; setup(config: C, ctx: Context): Record<string, SourcePort> }
    | { kind: 'process'; setup(config: C, ctx: Context): Record<string, Operation> }
  )
export const application = meta.extend({
  kind: z.literal('application'),
  triggers: z.array(z.strictObject({ event: ref, workflow: id })),
  workflows: z.array(workflow),
  pages: z
    .array(
      z.strictObject({ id, title: z.string().min(1), query: ref, params: z.record(field, z.json()) })
    )
    .min(1),
})
export type Application = z.infer<typeof application>
function asJson(model: Model) {
  return { contract: id.parse(model.contract), schema: z.toJSONSchema(model.schema) }
}
function describe(d: Registration) {
  const { apiVersion, id, title, version, kind } = d
  return pluginManifest.parse({
    apiVersion,
    id,
    title,
    version,
    kind,
    ports: Object.entries(d.ports).map(([name, p]) => ({
      name,
      kind: p.kind,
      description: p.description,
      ...features(p),
      ...(p.kind === 'event' ? {} : { input: asJson(p.input) }),
      output: asJson(p.output),
    })),
  })
}
type Plan = z.infer<typeof ref> &
  Pick<Operation, 'policy' | 'mode' | 'effect'> & {
    workflow: string
    input: unknown
  }
type Decision = {
  workflow: string
  rule?: string
  via: 'static' | 'model' | 'fallback'
  branch?: string
  reason?: string
}
type Options = { decide?: Decide; maxModelCalls?: number; timeoutMs?: number }

export class Catalog {
  private definitions = new Map<string, { manifest: PluginManifest; ports: Record<string, Port> }>()
  private applications = new Map<string, Application>()
  register(d: Registration) {
    const key = id.parse(d.id)
    meta.parse({ apiVersion: d.apiVersion, id: d.id, title: d.title, version: d.version })
    if (this.definitions.has(key)) throw Error('插件重复 ' + key)
    const ports = Object.entries(d.ports)
    if (!ports.length || !['source', 'process'].includes(d.kind)) throw Error('插件接口不完整')
    for (const [name, p] of ports) {
      id.parse(name)
      if (d.kind === 'source' ? !['event', 'query'].includes(p.kind) : p.kind !== 'operation')
        throw Error('插件类型与能力不符')
      validatePort(p)
    }
    const entry = {
      manifest: describe(d),
      ports: Object.fromEntries(ports.map(([name, port]) => [name, Object.freeze({ ...port })])),
    }
    this.definitions.set(key, entry)
    return () => {
      if (this.definitions.get(key) === entry) this.definitions.delete(key)
    }
  }
  list(kind: Registration['kind']) {
    return Array.from(this.definitions.values())
      .filter((d) => d.manifest.kind === kind)
      .map((d) => structuredClone(d.manifest))
  }
  private port(plugin: string, port: string): Port {
    const d = this.definitions.get(plugin)
    if (!d || !Object.hasOwn(d.ports, port)) throw Error('插件能力不可用 ' + plugin + '/' + port)
    return d.ports[port]
  }
  async pull(
    plugin: string,
    port: string,
    cursor: string | undefined,
    call: Call
  ): Promise<Batch<EventItem>> {
    const p = this.port(plugin, port)
    if (p.kind !== 'event' || !p.pull) throw Error('未声明增量采集')
    call.signal.throwIfAborted()
    const batch = await p.pull(cursor, call)
    if (this.port(plugin, port) !== p) throw Error('采集期间插件已变更')
    if (batch.items.length && (!batch.nextCursor || batch.nextCursor === cursor))
      throw Error('非空批次需推进游标')
    return {
      items: batch.items.map((row) => normalize(plugin, port, p, row)),
      nextCursor: batch.nextCursor,
    }
  }
  async subscribe(plugin: string, port: string, emit: (event: EventItem) => Promise<Ack>, call: Call) {
    const p = this.port(plugin, port)
    if (p.kind !== 'event' || !p.subscribe) throw Error('未声明推送')
    call.signal.throwIfAborted()
    let active = true
    const stop = await p.subscribe(async (item) => {
      if (!active) throw Error('订阅已停止')
      call.signal.throwIfAborted()
      if (this.port(plugin, port) !== p) throw Error('订阅已失效')
      return emit(normalize(plugin, port, p, item))
    }, call)
    return async () => {
      if (active) {
        active = false
        await stop()
      }
    }
  }
  async read(plugin: string, port: string, input: unknown, call: Call) {
    const p = this.port(plugin, port)
    if (p.kind !== 'query') throw Error('未声明查询')
    const result = await query(p, input, call)
    if (this.port(plugin, port) !== p) throw Error('查询期间插件已变更')
    return result
  }
  process(plugin: string, port: string) {
    const p = this.port(plugin, port)
    if (p.kind !== 'operation') throw Error('未声明处置操作')
    return executor(p, () => {
      if (this.port(plugin, port) !== p) throw Error('处置插件已变更')
    })
  }
  private resolve(r: z.infer<typeof ref>, kind: Port['kind']) {
    const d = this.definitions.get(r.plugin)?.manifest
    const p = d?.ports.find((p) => p.name === r.port)
    if (!d || d.version !== r.version || p?.kind !== kind) throw Error('插件或能力版本不可用 ' + r.port)
    if (r.contract !== (p.kind === 'operation' ? p.input.contract : p.output.contract))
      throw Error('数据契约不兼容 ' + r.port)
    return p
  }
  private operationInfo(r: z.infer<typeof ref>): OperationInfo {
    const op = this.resolve(r, 'operation')
    if (op.kind !== 'operation') throw Error('处置能力不存在')
    if (op.policy === 'deny') throw Error('处置能力禁止使用 ' + r.port)
    return op
  }
  check(raw: unknown) {
    const app = application.parse(raw)
    for (const group of [app.workflows, app.pages])
      if (new Set(group.map((v) => v.id)).size !== group.length) throw Error('工作流或页面编号重复')
    const seen = new Set<string>()
    for (const t of app.triggers) {
      const key = [t.event.plugin, t.event.port, t.workflow].join('/')
      if (seen.has(key)) throw Error('同一事件重复绑定工作流 ' + t.workflow)
      seen.add(key)
      if (!app.workflows.some((w) => w.id === t.workflow)) throw Error('工作流未声明')
    }
    for (const flow of app.workflows) {
      const triggers = app.triggers.filter((t) => t.workflow === flow.id)
      if (!triggers.length) throw Error('工作流缺少触发事件 ' + flow.id)
      const events = triggers.map((t) => this.resolve(t.event, 'event').output.schema)
      checkRouting(flow, events)
      for (const step of flow.steps) {
        const op = this.operationInfo(step.operation)
        checkStep(step, op.input.schema, events)
      }
    }
    for (const p of app.pages) {
      this.resolve(p.query, 'query')
      const query = this.port(p.query.plugin, p.query.port)
      if (query.kind === 'query') query.input.schema.parse(p.params)
    }
    return app
  }
  mount(raw: unknown) {
    const manifest = application.parse(raw)
    if (this.applications.has(manifest.id)) throw Error('应用已加载')
    this.applications.set(manifest.id, manifest)
    return () => {
      if (this.applications.get(manifest.id) === manifest) this.applications.delete(manifest.id)
    }
  }
  private active(appId: string) {
    const manifest = this.applications.get(appId)
    if (!manifest) throw Error('应用未加载')
    return this.check(manifest)
  }
  async readPage(appId: string, pageId: string, ctx: Call) {
    const page = this.active(appId).pages.find((p) => p.id === pageId)
    if (!page) throw Error('页面未声明')
    const { plugin, port } = page.query
    return this.read(plugin, port, page.params, ctx)
  }
  private prepare(app: Application, item: EventItem) {
    return app.triggers.flatMap(({ event, workflow }) => {
      if (event.plugin !== item.plugin || event.port !== item.port) return []
      if (event.contract !== item.contract) throw Error('事件契约版本不匹配')
      const data = this.port(event.plugin, event.port).output.schema.parse(item.data)
      const flow = app.workflows.find((w) => w.id === workflow)!
      const steps = (branch?: string) => flow.steps.filter((step) => step.branch === branch)
      const operations = (branch: string) =>
        steps(branch).map(({ operation }) => {
          const { name, description, effect, policy } = this.operationInfo(operation)
          return {
            plugin: operation.plugin,
            version: operation.version,
            name,
            description,
            effect,
            policy,
          }
        })
      const plans = (branch?: string): Plan[] =>
        steps(branch).map((step) => {
          const { plugin, port } = step.operation
          const op = this.port(plugin, port)
          if (op.kind !== 'operation' || op.policy === 'deny') throw Error('处置能力不可用')
          return {
            ...step.operation,
            workflow,
            policy: op.policy,
            mode: op.mode,
            effect: op.effect,
            input: op.input.schema.parse(bind(step, data)),
          }
        })
      return [{ ...select(flow, data), flow, data, operations, plans }]
    })
  }
  // 同步入口只能处理完全确定的分支，禁止绕过模型或人工判断。
  plan(appId: string, item: EventItem) {
    return this.prepare(this.active(appId), item).flatMap(({ branch, plans }) => {
      if (branch === '$model' || branch === '$manual') throw Error('此分支需使用 planEvent')
      return plans(branch)
    })
  }
  async preview(raw: unknown, item: EventItem, options: Options = {}) {
    return this.route(this.check(raw), item, options)
  }
  async planEvent(appId: string, item: EventItem, options: Options = {}) {
    const current = this.applications.get(appId)
    return this.route(this.active(appId), item, options, () => current === this.applications.get(appId))
  }
  // 每个工作流最多选一次分支。计划只表达意图，执行时仍需由宿主重新授权。
  private async route(app: Application, item: EventItem, options: Options, isCurrent = () => true) {
    const max = z
      .int()
      .nonnegative()
      .parse(options.maxModelCalls ?? 1)
    const timeout = z
      .int()
      .positive()
      .max(120000)
      .parse(options.timeoutMs ?? 15000)
    const plans: Plan[] = [],
      trace: Decision[] = []
    const flows = this.prepare(app, item)
    const dependencies = new Map(
      flows
        .flatMap(({ flow }) => [item.plugin, ...flow.steps.map((s) => s.operation.plugin)])
        .map((id) => [id, this.definitions.get(id)])
    )
    let modelCalls = 0
    for (const job of flows) {
      const { flow, data, rule, operations } = job
      const decision: Decision = { workflow: flow.id, rule, branch: job.branch, via: 'static' }
      if (job.branch === '$model') {
        if (!options.decide || modelCalls >= max) {
          decision.via = 'fallback'
          decision.branch = '$manual'
          decision.reason = options.decide ? '模型调用预算已用完' : '未配置模型'
        } else {
          modelCalls++
          decision.via = 'model'
          const result = await choose(flow.routing!.model!, data, operations, options.decide, timeout)
          if (!isCurrent() || [...dependencies].some(([id, d]) => d !== this.definitions.get(id)))
            throw Error('研判期间应用或插件已变更')
          decision.branch = result.branch
          decision.reason = result.reason
        }
      }
      trace.push(decision)
      plans.push(...job.plans(decision.branch))
    }
    return { plans, trace, modelCalls }
  }
  live() {
    return Array.from(this.applications.values(), (manifest) => {
      try {
        this.check(manifest)
        return { id: manifest.id, version: manifest.version, ready: true }
      } catch {
        return { id: manifest.id, version: manifest.version, ready: false }
      }
    })
  }
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    awarenessCatalog: Catalog
  }
}
// DSH 校验配置并调用一次 setup。连接资源通过 ctx.effect 随插件卸载释放。
export function provide<C>(d: Definition<C>) {
  return {
    name: d.id,
    Config: d.config,
    inject: ['awarenessCatalog'],
    apply(ctx: Context, config: C) {
      const { apiVersion, id, title, version } = d
      const meta = { apiVersion, id, title, version }
      const registration: Registration =
        d.kind === 'source'
          ? { ...meta, kind: 'source', ports: d.setup(config, ctx) }
          : { ...meta, kind: 'process', ports: d.setup(config, ctx) }
      ctx.effect(() => ctx.awarenessCatalog.register(registration))
    },
  }
}
export function defineApplication(manifest: Application) {
  return {
    name: manifest.id,
    inject: ['awarenessCatalog'],
    apply(ctx: Context) {
      ctx.effect(() => ctx.awarenessCatalog.mount(manifest))
    },
  }
}
