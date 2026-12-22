import { compose } from './compose'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  ensure,
  validKey,
  validate,
  viewLabels,
  type StudioData,
  type Ask,
  type Page,
  type PageDoc,
  type Flow,
} from '../../shared/platform'
import { BusinessRuntime } from './business-runtime'
import { Repository } from './repository'
import { designPage } from './page-design'
import { designFlow } from './flow-design'
import type { Registry } from './registry'
import { deadline } from './sources'

const text = (v: unknown, n = 80) => typeof v === 'string' && !!v.trim() && v.length <= n
export class Studio extends BusinessRuntime {
  readonly repository: Repository
  modelName?: () => string | undefined
  modelOptions?: () => import('../../shared/platform').ModelOption[]
  refreshModels?: () => Promise<void>
  canDraft?: () => boolean
  apps?: import('./applications').Applications
  readonly pages: PageDoc[]
  readonly drafts: Flow[]
  constructor(reg: Registry, db: DatabaseSync, ask: Ask, clock?: () => number, authored?: string) {
    super(reg, db, ask, clock)
    this.repository = new Repository(db, authored)
    this.pages = this.bus.load('pages', [])
    this.drafts = this.bus.load('drafts', [])
  }
  override async idle() {
    await super.idle()
    await this.repository.idle()
  }
  allPages() {
    const pages: PageDoc[] = structuredClone(this.pages)
    for (const [owner, b] of this.registry.packages)
      if (!this.registry.disabled.has(owner))
        for (const page of b.pages ?? []) {
          const value = pages.find((d) => d.id === page.id)
          if (!value) pages.push({ id: page.id, version: 1, published: page })
          else if (!value.published) {
            value.published = page
            value.version = 1
          }
        }
    return pages
  }
  info(mode: 'catalog' | 'diagnostics' | 'info' = 'info'): StudioData {
    return {
      repository: this.repository.status(),
      plugins: this.registry.discover(),
      applications: this.apps?.info(),
      catalog: this.registry.catalog(),
      packages: this.registry.describe(),
      runtime: {
        engine: 'LangGraph.js',
        model: this.modelName?.(),
        models: this.modelOptions?.(),
        canDraft: this.canDraft?.(),
        applications: this.apps?.installed() ?? [],
      },
      flows: this.allFlows(),
      events:
        mode === 'catalog'
          ? []
          : this.bus.records(undefined, 60).map((e) => (mode === 'info' ? e : { ...e, data: {} })),
      rules: this.rules,
      agents: this.allAgents(),
      runs:
        mode === 'catalog'
          ? []
          : this.runs
              .slice(0, 120)
              .concat(this.runs.slice(120).filter((r) => r.state === 'review'))
              .map((r) => (mode === 'info' || !r.app ? r : { ...r, trace: [], todo: [], result: {} })),
      schedules: this.schedules,
      jobs: mode === 'catalog' ? [] : this.bus.jobs(),
      pages: this.allPages(),
      drafts: this.drafts,
      audit: mode === 'info' ? this.audit : [],
    }
  }
  validatePage(p: Page, publish = true) {
    ensure(
      validKey(p.id) &&
        text(p.title) &&
        Array.isArray(p.widgets) &&
        p.widgets.length <= 24 &&
        (!publish || p.widgets.length),
      '页面需有名称，发布时需包含 1 到 24 个组件'
    )
    const ids = new Set()
    for (const w of p.widgets) {
      ensure(
        validKey(w.id) && !ids.has(w.id) && text(w.title) && [1, 2, 3].includes(w.width),
        '无效或重复的组件'
      )
      ids.add(w.id)
      const kind = this.registry.get('views', w.view).kind
      ensure(
        Object.hasOwn(viewLabels, kind) &&
          typeof w.query === 'string' &&
          [w.filter, w.match, w.field, w.target, w.page, w.text].every(
            (v) => v === undefined || (typeof v === 'string' && v.length <= 1500)
          ),
        '组件属性无效'
      )
      if (!publish) continue
      if (w.page)
        ensure(
          this.allPages().some((x) => x.id === w.page && x.published),
          '跳转页面未发布'
        )
      if (kind === 'button') {
        ensure(!!w.target && this.workflowIds().includes(w.target), '请选择工作流')
        validate(this.operation(w.target).fields, w.input ?? {})
      } else if (kind !== 'text') {
        const q = this.registry.get('queries', w.query)
        validate(q.input ?? {}, w.params ?? {})
        if (kind === 'bars' || kind === 'line' || w.field)
          ensure(
            w.field &&
              Object.hasOwn(q.fields, w.field) &&
              (kind !== 'line' || q.fields[w.field].type === 'number'),
            '请选择适配的图表字段'
          )
        if (w.filter)
          ensure(
            Object.hasOwn(q.fields, w.filter) &&
              text(w.match) &&
              ['equals', 'contains', 'gte'].includes(w.op ?? 'equals'),
            '请输入有效筛选条件'
          )
      }
    }
  }
  savePage(page: Page, publish: boolean, version: number) {
    this.validatePage(page, publish)
    const current = this.allPages().find((d) => d.id === page.id)
    ensure((current?.version ?? 0) === version, '页面已变更，请重新打开')
    const doc = { ...current, id: page.id, version }
    if (publish) {
      doc.published = structuredClone(page)
      delete doc.draft
      doc.version++
    } else doc.draft = structuredClone(page)
    const i = this.pages.findIndex((d) => d.id === page.id)
    if (i >= 0) this.pages[i] = doc
    else this.pages.unshift(doc)
    this.bus.save('pages', this.pages)
  }
  async draft(kind: string, prompt: string): Promise<Page | Flow> {
    ensure(
      (kind === 'page' || kind === 'flow') && text(prompt, 800),
      '请用 1 到 800 个字描述需要生成的内容'
    )
    const catalog = this.registry.catalog()
    const templates = [...this.registry.packages]
      .filter(([id]) => !this.registry.disabled.has(id))
      .flatMap(([, b]) => b.pages ?? [])
    const tags = [...new Set(templates.flatMap((p) => p.keywords ?? []))]
    const output = await deadline(
      this.ask('local', { kind: 'draft', prompt, context: { catalog, kind, templates, tags } }),
      12000
    )
    ensure(output && typeof output === 'object', '模型输出无效')
    const id = 'draft-' + randomUUID()
    if (kind === 'page') {
      const p = { ...output, id } as Page
      this.validatePage(p)
      this.savePage(p, false, 0)
      this.log('AI 页面草稿 · ' + p.title)
      return p
    }
    const flow = { ...output, id, policy: 'review' } as Flow
    this.validateFlow(flow)
    this.drafts.unshift(flow)
    this.bus.save('drafts', this.drafts)
    this.log('AI 流程草稿 · ' + flow.title)
    return flow
  }
  private deleteFlow(flow: Flow, draft: boolean) {
    ensure(validKey(flow?.id) && typeof draft === 'boolean', '请指定要删除的草稿或模板')
    const id = flow.id
    const items = draft ? this.drafts : this.flows
    const index = items.findIndex((item) => item.id === id)
    if (!draft) {
      ensure(!this.registry.owner(id), '插件提供的工作流不能直接删除')
      ensure(!this.drafts.some((d) => d.id === id), '请先处理该模板的未发布草稿')
    }
    ensure(
      index >= 0 && JSON.stringify(items[index]) === JSON.stringify(flow),
      '流程已变更或删除，请刷新后重试'
    )
    if (!draft) {
      const parent = [...this.drafts, ...this.flows, ...this.allFlows()].find((f) =>
        f.steps.some((s) => s.target === id)
      )
      ensure(!parent, '请先解除工作流「' + parent?.title + '」中的引用')
      const agent = [...this.agents, ...this.allAgents()].find((a) => a.flows.includes(id))
      ensure(!agent, '请先解除智能体「' + agent?.title + '」中的引用')
      const page = this.allPages()
        .flatMap((p) => [p.draft, p.published])
        .find((p) => p?.widgets.some((w) => w.target === id))
      ensure(!page, '请先解除页面「' + page?.title + '」中的引用')
      const app = this.apps?.usingFlow(id)
      ensure(!app, '请先解除应用「' + app + '」中的引用并重新发布')
      ensure(
        !this.runs.some(
          (r) =>
            ['running', 'review', 'unknown'].includes(r.state) &&
            r.todo.some((frame) => frame.target === id || frame.path.includes(id))
        ),
        '该工作流仍有未完成的任务'
      )
    }
    this.bus.save(
      draft ? 'drafts' : 'flows',
      items.filter((_, i) => i !== index)
    )
    items.splice(index, 1)
  }
  async command(c: any): Promise<unknown> {
    if (c?.type === 'pageDesign') return designPage(this, c)
    if (c?.type === 'flowDesign') return designFlow(this, c)
    if (c?.destination !== undefined) this.repository.checkDestination(c.destination)
    if (c?.type === 'repositoryConfigure') {
      this.repository.configure(c.remote)
      return true
    }
    if (c?.type === 'repositorySync') {
      this.repository.sync()
      return true
    }
    if (c?.type === 'pluginPublish') {
      this.repository.publishPlugin(c)
      return true
    }
    if (c?.type === 'applicationSync') {
      ensure(this.apps, '应用服务未加载')
      this.apps.sync(c.id, c.version)
      return true
    }
    if (c?.type === 'applicationPreview') {
      ensure(this.apps, '应用服务未加载')
      return this.apps.preview(c)
    }
    if (typeof c?.type === 'string' && c.type.startsWith('application')) {
      ensure(this.apps, '应用服务未加载')
      return this.apps.manage(c)
    }
    if (
      (c?.type === 'flow' || c?.type === 'previewFlow') &&
      this.modelOptions &&
      Array.isArray(c.flow?.nodes)
    ) {
      for (const n of c.flow.nodes)
        if (n?.kind === 'model')
          ensure(
            this.modelOptions().some((m) => m.id === n.model),
            '模型节点所选模型不可用，请重新选择'
          )
    }
    const selected =
      c?.type === 'agent' && c.agent?.enabled
        ? c.agent.model
        : c?.type === 'flow' && c.flow?.mode !== 'graph'
          ? c.flow?.model
          : undefined
    if (typeof selected === 'string' && selected.startsWith('dsh:') && this.modelOptions)
      ensure(
        this.modelOptions().some((m) => m.id === selected),
        '所选 DSH 模型不可用，请重新选择'
      )
    switch (c?.type) {
      case 'compose':
        return compose(this, c)
      case 'connect':
        throw Error('请在 DSH 中加载 source 或 process 类型插件，管理面只读取已声明的能力')
      case 'catalog':
        return { ...this.info('catalog'), audit: c.audit ? this.audit : [] }
      case 'diagnostics':
        return this.info('diagnostics')
      case 'info':
        return this.info()
      case 'query':
        return this.query(c.id, c.input ?? {})
      case 'previewFlow':
        return this.previewFlow(c.flow, c.input)
      case 'preview':
        this.validatePage(c.page)
        return this.board(c.page)
      case 'board': {
        const p = this.allPages().find((d) => d.id === c.id)?.published
        ensure(p, '页面未发布')
        return this.board(p)
      }
      case 'publishEvent': {
        const receipt = this.publish(c.id, c.key ?? randomUUID(), c.input)
        this.log(c.id + ' · 事件 #' + receipt.id + (receipt.duplicate ? ' 已去重' : ' 已接收'))
        await this.tick()
        return receipt
      }
      case 'retry':
        this.bus.retry(c.event, c.subscriber)
        await this.tick()
        break
      case 'schedule':
        this.schedule(c.id, c.seconds)
        break
      case 'package':
        this.setEnabled(c.id, c.enabled)
        break
      case 'agent':
        this.saveAgent(c.agent)
        break
      case 'deleteFlow':
        this.deleteFlow(c.flow, c.draft)
        break
      case 'flowDraft': {
        this.validateDraft(c.flow)
        const drafts = [structuredClone(c.flow), ...this.drafts.filter((d) => d.id !== c.flow.id)]
        this.bus.save('drafts', drafts)
        this.drafts.splice(0, this.drafts.length, ...drafts)
        break
      }
      case 'flow':
        this.saveFlow(c.flow)
        this.drafts.splice(0, this.drafts.length, ...this.drafts.filter((d) => d.id !== c.flow.id))
        this.bus.save('drafts', this.drafts)
        break
      case 'rule':
        this.restrict(c.id, c.policy)
        break
      case 'run': {
        const run = await this.startFlow(c.id, c.input, c.key)
        this.log('手动运行 ' + run.title + ' · ' + run.id)
        return run
      }
      case 'approve':
        ensure(!this.runs.some((r) => r.id === c.id && r.app), '请在应用待办中办理')
        ensure(typeof c.yes === 'boolean', '审批无效')
        await this.approve(c.id, c.yes)
        break
      case 'page':
        ensure(typeof c.publish === 'boolean', '操作无效')
        this.savePage(c.page, c.publish, c.version)
        break
      case 'draft':
        return this.draft(c.kind, c.prompt)
      default:
        throw Error('未知平台操作')
    }
    const names: Record<string, string> = {
      package: c.enabled ? '启用插件' : '停用插件',
      schedule: '更新采集计划',
      retry: '重试投递',
      agent: '保存智能体',
      flow: '保存流程模板',
      flowDraft: '保存工作流草稿',
      deleteFlow: c.draft ? '删除工作流草稿' : '删除流程模板',
      rule: '调整授权',
      approve: c.yes ? '通过审批' : '拒绝审批',
      page: c.publish ? '保存页面模板' : '保存草稿',
    }
    this.log(
      names[c.type] + ' · ' + (c.id ?? c.agent?.title ?? c.page?.title ?? c.flow?.title ?? c.subscriber)
    )
    return true
  }
}
