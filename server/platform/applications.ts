import { checkSourceAccess } from './calculations'
import { queryIds } from '../../shared/platform'
import type { AppHost } from './app-host'
import { compatible } from '../../shared/connections'
import { createHash, randomUUID } from 'node:crypto'
import type { Engine } from '../engine'
import type { Studio } from './studio'
import {
  type Agent,
  type Flow,
  type Page,
  type Row,
  completed,
  ensure,
  validKey,
} from '../../shared/platform'
import {
  changes,
  newSpec,
  requests,
  type AppAdmin,
  type AppSpec,
  type BusinessRun,
  type Publication,
  type Definition,
  type Release,
  type Screen,
  type AppListItem,
} from '../../shared/applications'

// 配置库的编辑不会改变应用版本。发布和订阅切换共用一个同步提交点。
export class Applications {
  private docs: Publication[]
  private host?: AppHost
  // 发布时锁定依赖版本。更新插件前列出正在使用该版本的应用。
  usingPlugin(id: string, version: string) {
    return this.docs
      .flatMap((doc) => {
        const release = this.deployed(doc)
        return doc.enabled && release?.versions[id] === version
          ? [release.spec.title + ' (' + doc.id + ' v' + release.version + ')']
          : []
      })
      .sort()
  }
  installed() {
    return this.host?.list() ?? []
  }
  async activate(host: AppHost) {
    this.host = host
    for (const d of this.docs) if (d.enabled && d.releases.length) await host.install(d.releases[0])
  }
  private deployed(d: Publication) {
    const current = d.releases[0]
    return current && this.host ? this.host.resolve(d.id, current.version) : current
  }
  async change(c: any) {
    if (!this.host || !['applicationEnabled', 'applicationPublish'].includes(c.type))
      return this.manage(c)
    const prev = this.doc(c.id)
    ensure(prev.revision === c.revision, '应用已被更新，请重新打开')
    const old = prev.releases[0]
    let staged: Release | undefined
    if (c.type === 'applicationPublish') {
      ensure(prev.draft, '请先保存应用草稿')
      this.validate(prev.draft)
      ensure(changes(old, prev.draft).length, '与线上版本相同')
      staged = { ...prev.draft, version: (old?.version ?? 0) + 1, at: this.studio.now() }
    } else if (c.enabled === true && !prev.enabled) {
      ensure(old, '应用未发布')
      this.validate(old)
      staged = old
    }
    if (staged) await this.host.install(staged)
    let meta: AppAdmin
    try {
      meta = this.manage(c, staged)
    } catch (e) {
      if (staged) await this.host.remove(prev.id, staged.version)
      throw e
    }
    if (old && (!meta.enabled || (staged && old.version !== staged.version)))
      await this.host.remove(prev.id, old.version)
    if (staged && !meta.enabled) await this.host.remove(prev.id, staged.version)
    return meta
  }

  constructor(
    private studio: Studio,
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
    if (engine && !this.docs.length) this.bootstrap()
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
  private bootstrap() {
    const s = this.studio
    const agents = s.allAgents(),
      pages = s.allPages().flatMap((p) => (p.published ? [p.id] : []))
    const defaults = [
      ['risk', '安全风险看护'],
      ['customer', '客户反馈'],
    ]
    for (const [id, title] of defaults) {
      const spec = newSpec(id, title)
      const risk = id === 'risk'
      spec.pages = pages.filter((p) => p === id + '.board')
      spec.agents = agents
        .filter((a) => (risk ? a.id.startsWith('intake.') : a.id === 'care.agent'))
        .map((a) => a.id)
      spec.plugins = [...s.registry.packages.keys()].filter(
        (p) =>
          p === 'components' ||
          (risk
            ? p === 'risk' || p === 'response' || p.startsWith('adapter.')
            : ['care', 'customer'].includes(p))
      )
      if (risk) spec.request = 'material'
      if (!spec.pages.length) continue
      const def = this.capture(spec)
      this.docs.push({ id, enabled: true, revision: 1, releases: [{ ...def, version: 1, at: s.now() }] })
    }
    // 保留升级前额外的页面、订阅和已有在途记录。
    const rest = pages.filter((p) => !this.docs.some((d) => d.releases[0].spec.pages.includes(p)))
    const extra = agents.filter((a) => !this.docs.some((d) => d.releases[0].spec.agents.includes(a.id)))
    if (rest.length || extra.length) {
      const def = this.capture({
        ...newSpec('workspace', '已有工作台'),
        pages: rest,
        agents: extra.map((a) => a.id),
        plugins: [...s.registry.packages.keys()],
      })
      this.docs.push({
        id: 'workspace',
        enabled: true,
        revision: 1,
        releases: [{ ...def, version: 1, at: s.now() }],
      })
    }
    for (const run of s.runs) {
      if (!run.agent || run.app) continue
      const doc = this.docs.find((d) => d.releases[0].spec.agents.includes(run.agent!))
      if (doc) run.app = { id: doc.id, version: 1 }
    }
    s.bus.transaction(() => {
      s.bus.save('runs', s.runs)
      s.bus.save('apps', this.docs)
    })
  }
  private capture(input: AppSpec): Definition {
    ensure(
      input &&
        validKey(input.id) &&
        typeof input.title === 'string' &&
        !!input.title.trim() &&
        input.title.length <= 48,
      '请填写应用名称'
    )
    const list = (ids: string[]) => {
      ensure(
        Array.isArray(ids) &&
          ids.length <= 80 &&
          new Set(ids).size === ids.length &&
          ids.every(validKey),
        '选择了无效或重复的能力'
      )
      return [...ids]
    }
    const { id, title, plugins, pages, agents, writable, tag, request, reviewer, summary } = input
    ensure(
      typeof writable === 'boolean' &&
        typeof summary === 'boolean' &&
        typeof tag === 'string' &&
        tag.length <= 32 &&
        ['owner', 'duty'].includes(reviewer) &&
        (request === '' || (id === 'risk' && Object.hasOwn(requests, request))),
      '应用配置有误'
    )
    const spec: AppSpec = {
      id,
      title: title.trim(),
      plugins: list(plugins),
      pages: list(pages),
      agents: list(agents),
      writable,
      summary,
      tag,
      request,
      reviewer,
    }
    const links = input.bindings ?? []
    ensure(Array.isArray(links) && links.length <= 24, '事件触发最多配置 24 条')
    spec.bindings = links.map(({ source, flow }) => {
      ensure(validKey(source) && validKey(flow), '请选择事件源和工作流')
      return { source, flow }
    })
    const s = this.studio
    const library = s.allPages()
    const boards: Page[] = spec.pages.map((id) => {
      const p = library.find((v) => v.id === id)?.published
      ensure(p, '找不到已保存的页面模板 ' + id)
      const page = structuredClone(p)
      if (id === 'risk.board') {
        for (const w of page.widgets)
          if (tag && ['risk.solutions', 'risk.trend'].includes(w.query)) w.params = { ...w.params, tag }
        if (summary && !page.widgets.some((w) => w.view === 'ui.summary'))
          page.widgets.splice(Math.min(3, page.widgets.length), 0, {
            id: 'release.summary',
            title: '研判摘要',
            view: 'ui.summary',
            width: 3,
            query: 'risk.solutions',
            params: tag ? { tag } : {},
          })
      }
      return page
    })
    const subscribers: Agent[] = spec.agents.map((id) => {
      const a = s.allAgents().find((v) => v.id === id)
      ensure(a, '智能体不可用 ' + id)
      return structuredClone(a)
    })
    for (const { source, flow } of spec.bindings) {
      const src = s.registry.get('sources', source)
      const f = s.allFlows().find((x) => x.id === flow)
      ensure(f, '未登记的编排工作流 ' + flow)
      ensure(compatible(src.fields, f.fields), '事件字段与工作流输入不匹配 ' + f.title)
      ensure(
        !subscribers.some((a) => a.enabled && a.topics.includes(src.topic) && a.flows.includes(flow)),
        '同一事件已触发该工作流，请勿重复绑定'
      )
      // 直连与智能体共用投递队列，显式绑定的流程无须模型再做选择。
      const key =
        'bind.' +
        createHash('sha256')
          .update(JSON.stringify([source, flow]))
          .digest('hex')
          .slice(0, 24)
      subscribers.push({
        id: key,
        title: f.title,
        enabled: true,
        topics: [src.topic],
        flows: [flow],
        queries: [],
        model: 'local',
        instructions: '按事件绑定运行',
        threshold: 0,
      })
    }
    const targets = new Set<string>(),
      flows: Flow[] = []
    const add = (target: string) => {
      if (targets.has(target)) return
      targets.add(target)
      const flow = s.allFlows().find((f) => f.id === target)
      if (flow) {
        flows.push(structuredClone(flow))
        flow.steps.forEach((step) => add(step.target))
      }
    }
    for (const p of boards) for (const w of p.widgets) if (w.target) add(w.target)
    for (const a of subscribers) for (const target of a.flows) add(target)
    if (request) add('response.request')
    const versions = Object.fromEntries(
      spec.plugins.map((p) => [p, s.registry.packages.get(p)?.version ?? ''])
    )
    return { spec, pages: boards, agents: subscribers, flows, targets: [...targets], versions }
  }
  private dependencies(r: Definition) {
    const reg = this.studio.registry
    for (const [id, v] of Object.entries(r.versions))
      ensure(
        reg.packages.get(id)?.version === v && !reg.disabled.has(id),
        '插件已停用或版本不匹配 ' + id
      )
  }
  private validate(r: Definition) {
    const s = this.studio,
      reg = s.registry
    ensure(r.pages.length > 0, '请至少选择一个页面')
    ensure(
      !r.spec.pages.some((id) => ['inbox', 'solution', 'solutions', 'tasks'].includes(id)),
      '页面编号与系统菜单冲突'
    )
    if (r.spec.id === 'risk') ensure(r.spec.plugins.includes('risk'), '请接入解决方案风险看护插件')
    this.dependencies(r)
    const check = (id: string) => {
      const owner = reg.owner(id)
      if (owner)
        ensure(
          r.spec.plugins.includes(owner),
          '请接入「' + reg.packages.get(owner)?.title + '」 · ' + id
        )
    }
    const scoped = { ...r, version: 0, at: 0 }
    s.deployment.run(scoped, () => {
      for (const p of r.pages) {
        s.validatePage(p)
        for (const w of p.widgets) {
          check(w.view)
          if (w.query) check(w.query)
          if (w.page) ensure(r.spec.pages.includes(w.page), '关联页面未加入应用 ' + w.page)
        }
      }
      for (const binding of r.spec.bindings ?? []) {
        const src = reg.get('sources', binding.source)
        const f = r.flows.find((f) => f.id === binding.flow)
        if (f && f.mode !== 'graph' && (f.modelFields || f.mode === 'hybrid'))
          ensure(
            f.modelFields?.every(
              (k) =>
                k === 'lookup.count' ||
                f.nodes?.some((n) => n.variable === k) ||
                src.fields[k]?.modelReadable === true
            ),
            '来源未允许模型读取该字段'
          )
        ensure(f && compatible(src.fields, f.fields), '请检查事件和工作流的字段匹配')
      }
      for (const a of r.agents) {
        check(a.id)
        for (const t of a.topics) {
          if (t === completed) continue
          const source = reg.list('sources').find((src) => src.topic === t)
          ensure(source, '事件源不可用 ' + t)
          check(source.id)
          for (const id of a.flows) {
            const f = r.flows.find((flow) => flow.id === id)
            if (f) checkSourceAccess(f, source.fields, reg)
          }
        }
        for (const q of a.queries) {
          reg.get('queries', q)
          check(q)
        }
        for (const f of a.flows) ensure(s.workflowIds().includes(f), '请检查智能体流程 ' + f)
      }
      for (const f of r.flows) {
        s.validateFlow(f)
        if (f.lookup) check(f.lookup)
        for (const id of queryIds(f)) check(id)
      }
      for (const t of r.targets) {
        s.operation(t)
        check(t)
      }
      if (r.spec.request)
        ensure(
          r.pages.some((p) =>
            p.widgets.some(
              (w) => w.query === 'risk.solutions' && reg.get('views', w.view).kind === 'table'
            )
          ),
          '行操作需要绑定解决方案风险表格'
        )
    })
  }
  private errors(r: Definition | undefined) {
    if (!r) return ['请先保存草稿']
    try {
      this.validate(r)
      return []
    } catch (e) {
      return [(e as Error).message]
    }
  }
  async preview(c: any) {
    const d = this.doc(c.id)
    ensure(d.revision === c.revision, '草稿已变更，请刷新')
    const r = d.draft ?? d.releases[0]
    this.validate(r)
    return this.screen(r, c.page)
  }
  private doc(id: string) {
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
  private meta(doc: Publication): AppAdmin {
    const r = doc.draft ?? doc.releases[0]
    return {
      id: doc.id,
      enabled: doc.enabled,
      revision: doc.revision,
      config: r.spec,
      draft: !!doc.draft,
      errors: this.errors(r),
      changes: changes(doc.releases[0], r),
      history: doc.releases.map(({ version, at, spec }) => ({ version, at, spec })),
    }
  }
  info() {
    return this.docs.map((d) => this.meta(d))
  }
  manage(c: any, stage?: Release) {
    const prev = this.docs.find((d) => d.id === c.id)
    ensure((prev?.revision ?? 0) === c.revision, '应用已被更新，请重新打开')
    ensure(prev || c.type === 'applicationDraft', '应用不存在')
    const doc: Publication = prev
      ? { ...prev, releases: [...prev.releases] }
      : { id: c.id, revision: 0, enabled: true, releases: [] }
    let note = ''
    switch (c.type) {
      case 'applicationDraft': {
        ensure(c.spec?.id === c.id, '应用编号不符')
        doc.draft = this.capture(c.spec)
        note = '保存应用草稿'
        break
      }
      case 'applicationRestore': {
        const old = doc.releases.find((r) => r.version === c.version)
        ensure(old, '版本不存在')
        const { pages, agents, spec, targets, versions, flows } = old
        doc.draft = { pages, agents, spec, targets, versions, flows }
        note = '从 v' + c.version + ' 恢复草稿'
        break
      }
      case 'applicationPublish': {
        ensure(doc.draft, '请先保存应用草稿')
        this.validate(doc.draft)
        ensure(changes(doc.releases[0], doc.draft).length, '与线上版本相同')
        const version = (doc.releases[0]?.version ?? 0) + 1
        doc.releases.unshift(stage ?? { ...doc.draft, version, at: this.studio.now() })
        delete doc.draft
        note = '发布应用 v' + version
        break
      }
      case 'applicationEnabled': {
        ensure(doc.releases.length && typeof c.enabled === 'boolean', '请先发布应用')
        if (c.enabled) this.validate(doc.releases[0])
        doc.enabled = c.enabled
        note = c.enabled ? '启用应用' : '停用应用'
        break
      }
      default:
        throw Error('未知应用操作')
    }
    doc.revision++
    const next = prev ? this.docs.map((d) => (d.id === doc.id ? doc : d)) : [...this.docs, doc]
    this.studio.bus.transaction(() => {
      this.studio.bus.save('apps', next)
      this.studio.log(note + ' · ' + doc.id)
    })
    this.docs = next
    return this.meta(doc)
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
              ? { title: node?.title ?? frame.target, input: frame.input }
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
