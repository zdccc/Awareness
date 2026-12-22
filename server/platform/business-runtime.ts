import { randomUUID } from 'node:crypto'
import type { Engine } from '../engine'
import { Runtime } from './runtime'
import { deadline } from './sources'
import {
  ensure,
  validKey,
  type Board,
  type Page,
  type Widget,
  type Row,
  type StudioData,
} from '../../shared/platform'
import type {
  Publication,
  Release,
  Definition,
  Screen,
  AppListItem,
  BusinessRun,
} from '../../shared/applications'

// 管理面预览和独立业务插件共享运行时。此处不依赖构建器、仓库、编辑器或管理接口。
export class BusinessRuntime extends Runtime {
  readonly audit: StudioData['audit'] = this.bus.load('audit', [])
  private filtered(w: Widget, rows: Row[]) {
    if (!w.filter) return rows
    const field = w.filter
    return rows.filter((r) =>
      w.op === 'gte'
        ? Number(r[field]) >= Number(w.match)
        : w.op === 'contains'
          ? String(r[field] ?? '').includes(w.match!)
          : String(r[field]) === w.match
    )
  }
  async board(p: Page): Promise<Board> {
    ensure(Array.isArray(p.widgets) && p.widgets.length <= 24, '组件过多')
    const results: Board = Object.create(null)
    const queries = new Map<string, Promise<Row[]>>()
    await Promise.all(
      p.widgets.map(async (w) => {
        ensure(validKey(w.id), '组件编号无效')
        try {
          const kind = this.registry.get('views', w.view).kind
          if (kind === 'text' || kind === 'button') {
            results[w.id] = { rows: [] }
            return
          }
          const key = JSON.stringify([w.query, w.params])
          if (!queries.has(key)) queries.set(key, deadline(this.query(w.query, w.params), 5000))
          const rows = this.filtered(w, await queries.get(key)!)
          const material = (results[w.id] = {
            rows: rows.slice(0, kind === 'table' || kind === 'feed' ? 100 : 5000),
            value: '',
          })
          if (kind === 'metric')
            material.value = String(
              w.field ? rows.reduce((sum, v) => sum + Number(v[w.field!] || 0), 0) : rows.length
            )
          if (kind === 'summary')
            material.value = String(
              await deadline(
                this.ask('local', {
                  kind: 'summary',
                  prompt: w.title,
                  context: { total: rows.length, sample: rows.slice(0, 4) },
                }),
                10000
              )
            )
        } catch (e) {
          results[w.id] = { rows: [], error: e instanceof Error ? e.message : '数据不可用' }
        }
      })
    )
    return results
  }
  log(message: string) {
    this.audit.unshift({ at: this.now(), message })
    this.audit.length = Math.min(this.audit.length, 250)
    this.bus.save('audit', this.audit)
  }
}
export class PublishedApplications<T extends BusinessRuntime> {
  protected docs: Publication[]
  constructor(
    protected studio: T,
    private engine?: Engine
  ) {
    this.prepareRequestTable()
    if (engine)
      engine.authorizeApplication = (task) => {
        const ref = task.application!
        const live = this.resolve(ref.id)
        ensure(live.spec.writable && live.spec.request === task.action, '申请权限已变更，请重新核对')
        for (const op of ['response.request', 'response.' + task.action])
          ensure(studio.effective(studio.operation(op)) !== 'deny', '流程授权已撤销')
      }
    this.docs = studio.bus.load<Publication[]>('apps', [])
    studio.published = (id, v) => this.resolve(id, v)
    studio.checkGrant = (r, target, agent, root) => {
      const live = this.resolve(r.spec.id)
      ensure(r.targets.includes(target) && live.targets.includes(target), '应用已撤销流程或动作授权')
      if (agent)
        ensure(
          live.agents.some((a) => a.id === agent && a.enabled && a.flows.includes(root ?? target)),
          '智能体授权已撤销'
        )
    }
    studio.subscribers = (topic) =>
      this.docs.flatMap((doc) => {
        const r = this.deployed(doc)
        if (!doc.enabled || !r) return []
        return r.agents
          .filter((a) => a.enabled && a.topics.includes(topic))
          .map((a) => doc.id + ':' + r.version + ':' + a.id)
      })
  }
  protected deployed(d: Publication) {
    return d.releases[0]
  }
  protected dependencies(r: Definition) {
    const reg = this.studio.registry
    for (const [id, v] of Object.entries(r.versions))
      ensure(
        reg.packages.get(id)?.version === v && !reg.disabled.has(id),
        '插件已停用或版本不匹配 ' + id
      )
  }
  protected doc(id: string) {
    const doc = this.docs.find((d) => d.id === id)
    ensure(doc, '应用不存在')
    return doc
  }
  private resolve(id: string, version?: number) {
    const d = this.doc(id)
    const live = this.deployed(d)
    ensure(live, '应用未发布或已停用')
    const r =
      version === undefined || version === live.version
        ? live
        : d.releases.find((r) => r.version === version)
    ensure(d.enabled && r, '应用未发布或已停用')
    this.dependencies(r)
    return r
  }
  private list(r: Release): AppListItem {
    const { id, title, writable, request, reviewer } = r.spec
    const pending = this.studio.runs.filter((run) => run.app?.id === id && run.state === 'review').length
    return {
      id,
      title,
      version: r.version,
      writable,
      request,
      reviewer,
      pending,
      pages: r.pages.map(({ id, title }) => ({ id, title })),
    }
  }
  private page(r: Definition, id: string) {
    const page = r.pages.find((p) => p.id === id)
    ensure(page, '页面不属于此应用')
    return page
  }
  async screen(r: Definition, id: string): Promise<Screen> {
    const p = this.page(r, id),
      s = this.studio
    const board = await s.board(p)
    const widgets = p.widgets.map((w) => {
      const kind = s.registry.get('views', w.view).kind
      const fields = kind === 'table' ? s.registry.get('queries', w.query).fields : undefined
      const action =
        kind === 'button' && w.target
          ? s.deployment.run({ ...r, version: 0, at: 0 }, () => s.operation(w.target!).title)
          : undefined
      return {
        id: w.id,
        title: w.title,
        width: w.width,
        kind,
        fields,
        field: w.field,
        page: w.page,
        text: w.text,
        action,
        solution: kind === 'table' && w.query === 'risk.solutions',
      }
    })
    return { title: p.title, board, widgets }
  }
  private history(id: string): BusinessRun[] {
    const idForApp = id
    return this.studio.runs
      .filter((r) => r.app?.id === id)
      .map((r) => {
        const { id, title, state, at, app, result } = r
        const frame = r.todo[0]
        const node =
          this.doc(idForApp)
            .releases.find((v) => v.version === app?.version)
            ?.flows.find((f) => f.id === frame?.target) ??
          this.studio.registry.list('actions').find((f) => f.id === frame?.target) ??
          this.studio.registry.list('workflows').find((f) => f.id === frame?.target)
        return {
          id,
          title,
          state,
          at,
          app,
          summary: String(
            result.summary ?? (state === 'unknown' ? '结果待核实，请联系管理员并提供运行编号。' : '')
          ),
          review:
            state === 'review' && frame
              ? {
                  title: node?.title ?? frame.target,
                  input: frame.input,
                  labels: Object.fromEntries(
                    Object.entries(node?.fields ?? {}).map(([key, field]) => [key, field.title])
                  ),
                }
              : undefined,
        }
      })
  }
  async business(c: any): Promise<unknown> {
    const s = this.studio
    if (c.type === 'list')
      return this.docs.flatMap((d) => {
        const r = this.deployed(d)
        return d.enabled && r ? [this.list(r)] : []
      })
    const app = this.resolve(c.id)
    ensure(app.version === c.version, '应用已有新版本，请重新打开')
    if (c.type === 'screen') return this.screen(app, c.page)
    if (c.type === 'history') return this.history(c.id)
    ensure(app.spec.writable, '当前应用仅可查看')
    if (c.type === 'riskCommand') {
      ensure(this.engine && app.spec.id === 'risk', '没有业务权限')
      const input = c.input
      ensure(
        input && ['task', 'tag', 'confirm', 'assess'].includes(input.type) && !input.application,
        '没有操作权限'
      )
      if (input.type === 'task')
        ensure(
          ['approve', 'reject', 'claim', 'complete', 'reconcile'].includes(input.op),
          '不支持该操作'
        )
      const message = await this.engine.command(input)
      return { message, state: this.engine.data }
    }
    if (c.type === 'decision') {
      ensure(
        typeof c.yes === 'boolean' && s.runs.some((r) => r.id === c.run && r.app?.id === c.id),
        '该审批不属于此应用'
      )
      await s.approve(c.run, c.yes)
      s.log('应用审批 · ' + c.id + ' · ' + c.run)
      return true
    }
    ensure(c.type === 'invoke', '未知应用操作')
    const page = this.page(app, c.page)
    const w = page.widgets.find((w) => w.id === c.widget)
    ensure(w, '操作未绑定')
    let target: string, input: Row
    const kind = s.registry.get('views', w.view).kind
    if (kind === 'button') {
      ensure(w.target, '未绑定流程')
      target = w.target
      input = w.input ?? {}
    } else {
      ensure(kind === 'table' && w.query === 'risk.solutions' && app.spec.request, '没有可用的行操作')
      ensure(
        (await s.board({ id: page.id, title: page.title, widgets: [w] }))[w.id]?.rows.some(
          (row) => row.sid === c.sid
        ),
        '该方案不在页面数据范围内'
      )
      if (this.engine) {
        const state = this.engine.data
        const sol = state.solutions.find((x) => x.id === c.sid)
        const service = state.services.find((x) => x.id === c.service && sol?.services.includes(x.id))
        ensure(service && service.version === c.serviceVersion, '服务已变化，请重新选择版本')
        ensure(s.effective(s.operation('response.' + app.spec.request)) !== 'deny', '该处置动作已禁止')
      }
      target = 'response.request'
      input = { sid: c.sid, service: c.service, version: c.serviceVersion }
    }
    ensure(validKey(c.key), '操作编号无效')
    ensure(app.targets.includes(target), '未授权工作流')
    const key = 'app-' + randomUUID()
    const token = JSON.stringify([c.id, c.version, c.page, c.widget, input, c.key])
    const old = s.storage.prepare('SELECT run FROM app_requests WHERE token=?').get(token)
    if (old) return { id: old.run, duplicate: true }
    s.storage.prepare('INSERT INTO app_requests VALUES(?,?)').run(token, key)
    const result = await s.deployment.run(app, () => s.startFlow(target, input, key))
    s.log('应用操作 · ' + app.spec.title + ' v' + app.version + ' · ' + result.id)
    return { id: key, state: result.state, summary: result.result.summary ?? result.trace.at(-1) }
  }
  private prepareRequestTable() {
    this.studio.storage.exec(
      'CREATE TABLE IF NOT EXISTS app_requests(token TEXT PRIMARY KEY,run TEXT NOT NULL)'
    )
  }
}
