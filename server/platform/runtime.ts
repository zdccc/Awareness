import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { type Registry } from './registry'
import { checkNodes, runNodes, checkSourceAccess } from './calculations'
import { ordered, editableEdges } from '../../shared/flow-graph'
import { drive } from '../../plugins/workflow-runtime/host'
import { ruleFields, selectSteps, type FlowPreview } from '../../shared/platform'
import { Sources, deadline } from './sources'
import {
  dshDefault,
  modelRoute,
  type Agent,
  type Ask,
  type Flow,
  type Envelope,
  type Row,
  type Run,
  type Policy,
  type Operation,
  type Frame,
  type FieldTest,
  type Fields,
  type DecisionRequest,
  type Plan,
  standardOutput,
  ensure,
  object,
  validKey,
  validateFields,
  validate,
  completed,
  policies,
  effectivePolicy,
} from '../../shared/platform'

function visibleInput(data: Row, fields: Fields, keys?: string[]) {
  return Object.fromEntries(
    Object.entries(data).filter(
      ([k]) => fields[k]?.modelReadable === true && (!keys || keys.includes(k))
    )
  )
}
function title(value: unknown) {
  ensure(
    typeof value === 'string' && value.trim() && value.length <= 100,
    '名称长度应为 1 到 100 个字符'
  )
}
function list(value: string[], options: string[], max = 20) {
  ensure(
    Array.isArray(value) &&
      value.length <= max &&
      new Set(value).size === value.length &&
      value.every((id) => options.includes(id)),
    '选择了未授权、已停用或重复的能力'
  )
}
function config(value: Agent | Flow) {
  ensure(validKey(value.id), '编号需要以英文字母开头')
  title(value.title)
  ensure(
    (['local', 'conservative', dshDefault].includes(value.model) || !!modelRoute(value.model)) &&
      typeof value.instructions === 'string' &&
      value.instructions.trim() &&
      value.instructions.length <= 2000,
    '请填写处理指令并选择有效的模型配置'
  )
}
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Release } from '../../shared/applications'

export class Runtime extends Sources {
  // 版本上下文仅随本次运行传播，管理面的编辑器仍读取能力库。
  readonly deployment = new AsyncLocalStorage<Release>()
  published?: (id: string, version?: number) => Release
  checkGrant?: (release: Release, target: string, agent?: string, root?: string) => void

  readonly agents: Agent[]
  readonly flows: Flow[]
  readonly rules: Record<string, Policy>
  readonly runs: Run[]
  driver: typeof drive = drive
  private serial = Promise.resolve()
  constructor(
    r: Registry,
    readonly storage: DatabaseSync,
    readonly ask: Ask,
    now?: () => number
  ) {
    super(r, storage, now)
    this.agents = this.bus.load('agents', [])
    this.flows = this.bus.load('flows', [])
    this.rules = this.bus.load('rules', {})
    this.runs = this.bus.load('runs', [])
    for (const run of this.runs)
      if (run.state === 'running' && (!run.engine || run.inFlight)) {
        run.state = 'unknown'
        run.trace.push('运行时中断，需核实执行结果，不自动重提')
      }
    this.bus.save('runs', this.runs)
    this.subscribers = (topic) =>
      this.allAgents()
        .filter((a) => a.enabled && a.topics.includes(topic))
        .map((a) => a.id)
  }
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.serial.then(fn)
    this.serial = next.then(
      () => {},
      () => {}
    )
    return next
  }
  async idle() {
    await this.serial
  }
  allAgents(): Agent[] {
    const pinned = this.deployment.getStore()
    if (pinned) return pinned.agents
    const custom = new Set(this.agents.map((a) => a.id))
    return [
      ...this.agents.filter((a) => !this.registry.owner(a.id) || this.registry.available(a.id)),
      ...this.registry.list('agents').filter((a) => !custom.has(a.id)),
    ]
  }
  allFlows(): Flow[] {
    const pinned = this.deployment.getStore()
    if (pinned) return pinned.flows
    const ids = new Set(this.flows.map((f) => f.id))
    const defaults: Flow[] = []
    for (const [id, b] of this.registry.packages)
      if (!this.registry.disabled.has(id))
        defaults.push(...(b.flows ?? []).filter((f) => !ids.has(f.id)))
    return [
      ...this.flows.filter(
        (f) => !this.flowOwner(f.id) || !this.registry.disabled.has(this.flowOwner(f.id)!)
      ),
      ...defaults,
    ]
  }
  private flowOwner(id: string) {
    return [...this.registry.packages].find(([, b]) => b.flows?.some((f) => f.id === id))?.[0]
  }
  workflowIds() {
    return [...this.registry.list('workflows'), ...this.allFlows()].map((f) => f.id)
  }
  topics() {
    return [...this.registry.list('sources').map((s) => s.topic), completed]
  }
  saveAgent(a: Agent) {
    config(a)
    ensure(
      (!this.registry.owner(a.id) || this.registry.list('agents').some((x) => x.id === a.id)) &&
        !this.workflowIds().includes(a.id),
      '能力编号已占用'
    )
    ensure(
      typeof a.enabled === 'boolean' &&
        Number.isInteger(a.threshold) &&
        a.threshold >= 0 &&
        a.threshold <= 3,
      '阈值应在 0 到 3 之间'
    )
    list(a.topics, this.topics())
    list(
      a.queries,
      this.registry.list('queries').map((q) => q.id)
    )
    list(a.flows, this.workflowIds())
    ensure(a.topics.length, '至少订阅一个事件')
    this.upsert('agents', this.agents, a)
  }
  validateFlow(f: Flow) {
    this.checkFlow(f, false)
  }
  // 草稿只保留编辑状态，不参与运行、试跑、发布或子流程选择。
  protected validateDraft(f: Flow) {
    this.checkFlow(f, true)
  }
  private checkFlow(f: Flow, draft: boolean) {
    config(f)
    if (f.inputFrom !== undefined) ensure(validKey(f.inputFrom), '输入来源编号无效')
    ensure(
      (!this.registry.owner(f.id) || (this.registry.available(f.id) && this.flowOwner(f.id))) &&
        !this.agents.some((a) => a.id === f.id),
      '能力编号已占用'
    )
    ensure(
      ['model', 'graph', 'hybrid'].includes(f.mode) && Object.hasOwn(policies, f.policy),
      '无效流程类型或策略'
    )
    validateFields(f.fields)
    ensure(
      Array.isArray(f.steps) &&
        (draft || f.steps.length > 0 || !!f.nodes?.length) &&
        f.steps.length + (f.nodes?.length ?? 0) <= 12,
      '流程应包含 1 到 12 步'
    )
    checkNodes(f, this.registry, draft)
    if (f.builderEdges !== undefined) {
      ensure(object(f.builderEdges), '连线样式无效')
      const ids = editableEdges(f)
      for (const [id, style] of Object.entries(f.builderEdges))
        ensure(
          ids.has(id) &&
            object(style) &&
            Object.keys(style).every((k) => ['label', 'color', 'animated'].includes(k)) &&
            (style.label === undefined ||
              (typeof style.label === 'string' && style.label.length <= 60)) &&
            (style.color === undefined ||
              (typeof style.color === 'string' && /^#[0-9a-f]{6}$/i.test(style.color))) &&
            (style.animated === undefined || typeof style.animated === 'boolean'),
          '连线样式无效'
        )
    }
    const fields = ruleFields(f)
    if (f.lookup !== undefined) {
      ensure(validKey(f.lookup), '无效的补充查询')
      const q = this.registry.get('queries', f.lookup)
      for (const [k, def] of Object.entries(q.input ?? {})) {
        const field = f.fields[k]
        ensure(
          (!field && def.optional) ||
            (field && field.type === def.type && (!field.optional || def.optional)),
          '查询参数无法从工作流输入读取 ' + k
        )
      }
    }
    if (f.mode === 'hybrid' || (f.mode === 'model' && f.modelFields !== undefined)) {
      ensure(
        Array.isArray(f.modelFields) && (draft || f.mode === 'model' || f.modelFields.length),
        '请选择允许模型读取的字段'
      )
      list(
        f.modelFields,
        Object.keys(fields).filter((k) => fields[k].modelReadable),
        73
      )
    }
    if (!draft && f.mode === 'hybrid') {
      ensure(
        f.steps.some((s) => s.when === 'model'),
        '混合流程需要模型候选节点'
      )
      ensure(!f.steps.some((s) => s.when === 'always'), '始终执行会遮挡模型分支，请指定条件')
    }
    function checkCondition(c?: FieldTest) {
      ensure(
        c && Object.hasOwn(fields, c.field) && typeof c.value === fields[c.field].type,
        '条件字段或类型不匹配'
      )
      ensure(
        c.op === 'eq' ||
          (c.op === 'contains' && typeof c.value === 'string' && c.value.length > 0) ||
          (['gte', 'lt'].includes(c.op) && typeof c.value === 'number' && Number.isFinite(c.value)),
        '无效条件运算符'
      )
    }
    if (f.skipIf !== undefined) {
      ensure(f.mode === 'hybrid', '跳过条件仅适用于混合流程')
      checkCondition(f.skipIf)
    }
    const keys = new Set<string>()
    for (const step of f.steps) {
      ensure(
        validKey(step.id) &&
          !keys.has(step.id) &&
          [
            'always',
            'normal',
            'urgent',
            'field',
            ...(f.mode !== 'model' ? ['after'] : []),
            ...(f.mode === 'hybrid' ? ['model'] : []),
          ].includes(step.when) &&
          object(step.args),
        '节点配置无效'
      )
      if (step.when === 'after')
        ensure(step.after && keys.has(step.after), '请将前序节点放在当前步骤之前')
      ensure(
        step.detached === undefined || step.detached === false || (draft && step.detached === true),
        '请先连接处置节点'
      )
      keys.add(step.id)
      if (step.position)
        ensure(Number.isFinite(step.position.x) && Number.isFinite(step.position.y), '节点坐标无效')
      if (step.when === 'field') checkCondition(step.condition)
      const target = this.operation(step.target)
      for (const [key, v] of Object.entries(step.args)) {
        const def = target.fields[key]
        ensure(Object.hasOwn(target.fields, key), '节点参数未声明 ' + key)
        if (typeof v === 'string' && v.startsWith('$')) {
          const source = v.slice(1)
          ensure(
            Object.hasOwn(fields, source) &&
              fields[source].type === def.type &&
              (!fields[source].optional || def.optional),
            '输入映射不兼容 ' + key
          )
        } else if (!draft || v !== '') validate({ [key]: def }, { [key]: v })
      }
      for (const [key, def] of Object.entries(target.fields))
        if (!draft && !def.optional) ensure(Object.hasOwn(step.args, key), '缺少参数 ' + key)
    }
    const visit = (id: string, path: string[]) => {
      ensure(!path.includes(id) && path.length < 6, '不允许循环调用或过深嵌套')
      const child = id === f.id ? f : this.allFlows().find((i) => i.id === id)
      child?.steps.forEach((s) => visit(s.target, [...path, id]))
    }
    visit(f.id, [])
  }
  saveFlow(f: Flow) {
    this.validateFlow(f)
    this.upsert('flows', this.flows, { ...f, output: standardOutput })
  }
  private upsert<T extends { id: string }>(key: string, items: T[], value: T) {
    const index = items.findIndex((i) => i.id === value.id)
    if (index < 0) items.push(structuredClone(value))
    else items[index] = structuredClone(value)
    this.bus.save(key, items)
  }
  operation(id: string): Operation {
    const flow = this.allFlows().find((f) => f.id === id)
    if (flow) return flow
    const kind = this.registry.list('actions').some((a) => a.id === id) ? 'actions' : 'workflows'
    return this.registry.get(kind, id)
  }
  restrict(id: string, policy: Policy) {
    this.operation(id)
    ensure(Object.hasOwn(policies, policy), '策略无效')
    this.rules[id] = policy
    this.bus.save('rules', this.rules)
  }
  effective(op: Operation): Policy {
    return effectivePolicy(op.policy, this.rules[op.id])
  }
  decisionTimeout = 12000
  private async decide(model: string, req: DecisionRequest): Promise<Plan> {
    const plan = await deadline(this.ask(model, req), this.decisionTimeout)
    ensure(
      object(plan) &&
        Object.keys(plan).every((k) => k === 'targets' || k === 'reason') &&
        typeof plan.reason === 'string' &&
        plan.reason.length <= 1600 &&
        Array.isArray(plan.targets),
      '模型输出无效'
    )
    list(plan.targets, req.available, 4)
    return { reason: plan.reason, targets: plan.targets }
  }
  private saveRun(r: Run) {
    r.updated = this.now()
    this.bus.save('runs', this.runs)
  }
  private begin(id: string, title: string, depth: number) {
    const r: Run = {
      id,
      title,
      depth,
      at: this.now(),
      updated: this.now(),
      todo: [],
      steps: 0,
      state: 'running',
      trace: [],
      result: {},
    }
    const app = this.deployment.getStore()
    if (app) r.app = { id: app.spec.id, version: app.version }
    this.runs.unshift(r)
    if (this.runs.length > 300)
      this.runs.splice(
        300,
        this.runs.length - 300,
        ...this.runs.slice(300).filter((x) => x.state === 'review' || x.state === 'unknown')
      )
    this.saveRun(r)
    return r
  }
  private frame(target: string, data: Row, path: string[] = []): Frame {
    ensure(path.length < 6 && !path.includes(target), '流程递归或超出深度')
    const op = this.operation(target)
    const input = Object.fromEntries(
      Object.keys(op.fields)
        .filter((k) => Object.hasOwn(data, k))
        .map((k) => [k, data[k]])
    )
    validate(op.fields, input)
    return { target, input, path, fingerprint: JSON.stringify(op) }
  }
  async startFlow(id: string, input: Row, key: string = randomUUID()) {
    ensure(this.workflowIds().includes(id), '只能启动已登记的工作流')
    validate(this.operation(id).fields, input)
    ensure(validKey(key) || /^[a-f0-9-]{36}$/.test(key), '运行编号无效')
    const old = this.runs.find((r) => r.id === key)
    if (old) {
      const scope = this.deployment.getStore()
      ensure(old.app?.id === scope?.spec.id && old.app?.version === scope?.version, '运行编号已占用')
      return old
    }
    const r = this.begin(key, this.operation(id).title, 0)
    r.todo = [this.frame(id, input)]
    return this.advance(r)
  }
  async approve(id: string, yes: boolean): Promise<Run> {
    const ref = this.runs.find((r) => r.id === id)?.app
    if (ref && yes && this.published) {
      const release = this.published(ref.id, ref.version)
      const run = this.runs.find((r) => r.id === id)!
      if (run.state === 'review' && run.todo.length)
        this.checkGrant?.(release, run.todo[0].target, run.agent, run.todo[0].path[0])
      return this.deployment.run(release, () => this.resume(id, yes))
    }
    return this.resume(id, yes)
  }
  private async resume(id: string, yes: boolean) {
    const r = this.runs.find((r) => r.id === id)
    ensure(r && r.state === 'review' && r.todo.length, '审批已处理或不存在')
    if (yes) this.operation(r.todo[0].target)
    // 首次升级兼容历史待办。新任务只能从对应的图检查点恢复。
    if (!r.engine) {
      if (!yes) {
        r.state = 'denied'
        r.trace.push('管理员已拒绝')
        this.saveRun(r)
        return r
      }
      r.todo[0].approved = true
      r.trace.push('管理员已批准 ' + r.todo[0].target)
      return this.advance(r)
    }
    return this.advance(r, yes)
  }
  private authorize(r: Run) {
    const frame = r.todo[0],
      op = this.operation(frame.target)
    const app = this.deployment.getStore()
    if (app) this.checkGrant?.(app, frame.target, r.agent, frame.path[0])
    if (r.agent) {
      const agent = this.allAgents().find((a) => a.id === r.agent)
      ensure(
        agent?.enabled && agent.flows.includes(frame.path[0] ?? frame.target),
        '智能体或其流程授权已撤销'
      )
    }
    ensure(frame.fingerprint === JSON.stringify(op), '节点已更改，请重新运行')
    validate(op.fields, frame.input)
    return op
  }
  private gate(r: Run) {
    if (!r.todo.length || r.state === 'denied') return 'stop' as const
    const op = this.authorize(r)
    const policy = this.effective(op)
    if (policy === 'deny') {
      r.state = 'denied'
      r.trace.push(op.title + ' · 策略禁止')
      return 'stop' as const
    }
    if (policy === 'review' && !r.todo[0].approved) {
      r.state = 'review'
      r.trace.push(op.title + ' · 等待审批')
      return 'review' as const
    }
    ensure(++r.steps <= 40, '超出运行步数')
    r.state = 'running'
    return this.allFlows().some((f) => f.id === op.id) ? ('branch' as const) : ('submit' as const)
  }
  async previewFlow(flow: Flow, input: Row): Promise<FlowPreview> {
    this.validateFlow(flow)
    validate(flow.fields, input)
    const trial: Run = {
      id: 'preview',
      at: 0,
      updated: 0,
      depth: 0,
      title: flow.title,
      state: 'running',
      trace: [],
      result: {},
      steps: 0,
      todo: [{ input: structuredClone(input), target: flow.id, path: [] }],
    }
    await this.branch(trial, flow)
    return {
      ...(flow.nodes?.length && { values: trial.result }),
      trace: trial.trace,
      calls: trial.modelCalls ?? 0,
      steps: trial.todo
        .filter((x) => !x.visited)
        .map((x) => {
          const o = this.operation(x.target)
          return { id: o.id, title: o.title, policy: this.effective(o) }
        }),
    }
  }
  private async branch(r: Run, draft?: Flow) {
    const frame = r.todo.shift()!
    const flow = draft ?? this.allFlows().find((f) => f.id === frame.target)!
    if (flow.lookup) {
      const app = this.deployment.getStore()
      if (app)
        ensure(
          this.published?.(app.spec.id).flows.some((f) => f.id === flow.id && f.lookup === flow.lookup),
          '应用已撤销查询授权'
        )
      const q = this.registry.get('queries', flow.lookup)
      const args = Object.fromEntries(
        Object.keys(q.input ?? {})
          .filter((k) => Object.hasOwn(frame.input, k))
          .map((k) => [k, frame.input[k]])
      )
      const rows = await deadline(this.query(q.id, args, [q.id]), 8000)
      frame.input['lookup.count'] = rows.length
      r.trace.push('查询 ' + q.title + ' · ' + rows.length + ' 条')
    }
    if (flow.nodes?.length) {
      frame.computed ??= await runNodes(this, flow, frame.input, r)
      Object.assign(frame.input, frame.computed)
      if (draft) r.result = frame.computed
      else if (!flow.steps.length) {
        const last = ordered(flow.nodes).at(-1)!
        r.result = { summary: String(frame.computed[last.variable]) }
        r.modelResult = ruleFields(flow)[last.variable].modelReadable ? r.result : {}
      }
      if (!flow.steps.length) return
    }
    const selected = selectSteps(flow, frame.input)
    if (selected.skipped) {
      r.trace.push(flow.title + ' · 命中跳过条件，本次无需处置')
      return
    }
    let steps = selected.steps
    const hybrid = flow.mode === 'hybrid'
    if (selected.model && steps.length) {
      steps = steps.filter((s) => !frame.visited?.includes(s.id))
      if (!steps.length) return
      const input = visibleInput(frame.input, ruleFields(flow), flow.modelFields)
      if (hybrid && (r.hybridCalls ?? 0) >= 1) {
        r.trace.push('混合工作流调用预算用完，需人工核实')
        r.state = 'unknown'
        return
      }
      if (hybrid) r.hybridCalls = 1
      r.modelCalls = (r.modelCalls ?? 0) + 1
      let decision: Plan
      try {
        decision = await this.decide(flow.model, {
          kind: 'decide',
          instructions: flow.instructions,
          input,
          threshold: 0,
          available: steps.map((s) => s.id),
          choices: steps.map((s) => ({ id: s.id, title: this.operation(s.target).title })),
          evidence: hybrid ? {} : { last: [r.modelResult ?? {}] },
          history: hybrid ? [] : (frame.visited ?? []).slice(-8),
        })
      } catch (e) {
        if (!hybrid) throw e
        r.trace.push('模型不可用或选择无效，需人工核实，未提交')
        r.state = 'unknown'
        return
      }
      r.trace.push(flow.title + ' · 模型选择 · ' + decision.reason)
      const chosen = decision.targets.map((id) => steps.find((s) => s.id === id)!)
      if (!hybrid && chosen.length && chosen.length < steps.length)
        r.todo.unshift({
          ...frame,
          input: Object.fromEntries(
            Object.entries(frame.input).filter(
              ([k]) => k !== 'lookup.count' && !Object.hasOwn(frame.computed ?? {}, k)
            )
          ),
          visited: [...(frame.visited ?? []), ...decision.targets],
        })
      steps = chosen
    } else r.trace.push(flow.title + ' · 静态规则命中 ' + steps.length + ' 个节点')
    if (flow.mode !== 'model') {
      const chosen = new Set(steps.map((s) => s.id))
      steps = flow.steps.filter((s) => {
        if (s.when === 'after' && s.after && chosen.has(s.after)) chosen.add(s.id)
        return chosen.has(s.id)
      })
    }
    const children = steps.map((s) => {
      const args: Row = {}
      for (const [k, v] of Object.entries(s.args)) {
        const value = typeof v === 'string' && v.startsWith('$') ? frame.input[v.slice(1)] : v
        if (value !== undefined) args[k] = value
      }
      return this.frame(s.target, args, [...frame.path, flow.id])
    })
    r.todo.unshift(...children)
  }
  private async advance(r: Run, answer?: boolean) {
    const persist = (value: Run) => {
      Object.assign(r, structuredClone(value))
      if (!value.inFlight) delete r.inFlight
      this.saveRun(r)
    }
    try {
      r.state = 'running'
      r.engine = 'langgraph'
      if (answer === undefined) this.saveRun(r)
      const { result, checkpoint } = await this.driver(
        this.storage,
        r,
        {
          check: (run) => (run.state === 'unknown' ? 'stop' : this.gate(run)),
          branch: (run) => this.branch(run),
          saved: persist,
          submit: async (run) => {
            const op = this.authorize(run)
            const frame = run.todo[0]
            ensure(
              this.effective(op) === 'auto' || (this.effective(op) === 'review' && frame.approved),
              '授权已变更'
            )
            const target =
              this.registry.list('actions').find((x) => x.id === op.id) ??
              this.registry.get('workflows', op.id)
            const key = run.id + '-' + run.steps
            run.inFlight = key
            run.trace.push('执行 ' + target.title + ' · ' + key)
            persist(run)
            const output = await deadline(
              this.eventDepth.run(run.depth + 1, async () =>
                target.execute(structuredClone(frame.input), {
                  key,
                  signal: AbortSignal.timeout(12000),
                  app: run.app,
                })
              ),
              12000
            )
            validate(target.output, output)
            run.result = output
            run.modelResult = visibleInput(output, target.output)
            run.trace.push(String(output.summary ?? JSON.stringify(output)).slice(0, 400))
            run.todo.shift()
            delete run.inFlight
          },
        },
        answer
      )
      if (result.state === 'running') result.state = 'done'
      this.bus.transaction(() => {
        checkpoint()
        persist(result)
        if (r.state === 'done' && r.depth < 6)
          this.bus.append(
            'platform',
            completed,
            r.id,
            {
              runId: r.id,
              subject: r.title,
              severity: 0,
              detail: String(r.result.summary ?? r.trace.at(-1) ?? '完成').slice(0, 800),
            },
            this.subscribers(completed),
            r.depth + 1
          )
      })
    } catch (e) {
      r.state = r.inFlight ? 'unknown' : 'failed'
      r.trace.push(e instanceof Error ? e.message : '运行失败')
      this.saveRun(r)
    }
    return r
  }
  async recover() {
    for (const r of this.runs.filter(
      (x) => x.engine === 'langgraph' && x.state === 'running' && !x.inFlight
    )) {
      try {
        const release = r.app && this.published?.(r.app.id, r.app.version)
        ensure(!r.app || release, '应用版本未就绪')
        if (release) await this.deployment.run(release, () => this.advance(r))
        else await this.advance(r)
      } catch (e) {
        r.state = 'unknown'
        r.trace.push('恢复失败，待核实')
        this.saveRun(r)
      }
    }
  }
  async deliver(e: Envelope, subscriber: string) {
    if (this.published && subscriber.includes(':')) {
      const [id, version, agent] = subscriber.split(':')
      const release = this.published(id, Number(version))
      const current = this.published(id).agents.find((a) => a.id === agent)
      const pinned = release.agents.find((a) => a.id === agent)
      ensure(
        current?.enabled &&
          pinned &&
          current.topics.includes(e.topic) &&
          pinned.queries.every((q) => current.queries.includes(q)),
        '订阅或读取权限已撤销'
      )
      return this.deployment.run(release, () => this.dispatch(e, agent, subscriber))
    }
    return this.dispatch(e, subscriber, subscriber)
  }
  private async dispatch(e: Envelope, id: string, subscriber: string) {
    const a = this.allAgents().find((a) => a.id === id)
    ensure(a?.enabled && a.topics.includes(e.topic), '订阅未启用')
    ensure(e.depth < 6, '已达到事件链深度上限')
    const key = 'event-' + e.id + '-' + subscriber.replaceAll(':', '-')
    if (this.runs.some((r) => r.id === key)) return
    const evidence: Record<string, Row[]> = {}
    for (const q of a.queries) {
      const fields = this.registry.get('queries', q).fields
      evidence[q] = (await deadline(this.query(q, {}, a.queries), 8000))
        .slice(0, 5)
        .map((row) => visibleInput(row, fields))
    }
    list(a.flows, this.workflowIds())
    const bound = this.deployment
      .getStore()
      ?.spec.bindings?.some(
        (b) => a.id.startsWith('bind.') && b.source === e.source && b.flow === a.flows[0]
      )
    const plan = bound
      ? { targets: [a.flows[0]], reason: '按发布的事件绑定直接执行工作流' }
      : await this.decide(a.model, {
          kind: 'decide',
          instructions: a.instructions,
          available: a.flows,
          choices: a.flows.map((id) => ({ id, title: this.operation(id).title })),
          input:
            e.topic === completed
              ? visibleInput(e.data, {
                  subject: { title: '流程', type: 'string', modelReadable: true },
                  severity: { title: '等级', type: 'number', modelReadable: true },
                })
              : visibleInput(e.data, this.registry.get('sources', e.source).fields),
          threshold: a.threshold,
          evidence,
          history: [],
        })
    if (e.topic !== completed) {
      const source = this.registry.get('sources', e.source)
      for (const id of plan.targets) {
        const flow = this.allFlows().find((f) => f.id === id)
        if (flow) checkSourceAccess(flow, source.fields, this.registry)
      }
    }
    const todo = plan.targets.map((target) => this.frame(target, e.data))
    const r = this.begin(key, a.title, e.depth)
    r.modelCalls = bound ? 0 : 1
    r.agent = id
    r.event = e.id
    r.trace.push('订阅 ' + e.topic + ' #' + e.id, plan.reason)
    r.todo = todo
    if (!todo.length) {
      r.state = 'done'
      r.result = { summary: plan.reason }
      this.saveRun(r)
      return
    }
    await this.advance(r)
  }
  async tick() {
    await this.poll()
    if (this.bus.due()) await this.bus.drain((event, id) => this.deliver(event, id))
  }
}
