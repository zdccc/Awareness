import type { Context } from '@deepseek-ai/cordis'
import { DatabaseSync } from 'node:sqlite'
import {
  actions,
  current,
  done,
  HOUR,
  kinds,
  policy,
  policyLabels,
  scenarios,
  sev,
  type Action,
  type Graph,
  type Log,
  type PluginId,
  type Service,
  type Solution,
  type State,
  type Task,
} from '../shared/model'
import { PluginHost } from './host'
import { assess, type Input } from './plugins/risk'
import { seed } from './seed'
export function check(x: unknown, msg: string): asserts x {
  if (!x) throw Error(msg)
}
const valid = (v: unknown, n = 100) => typeof v === 'string' && !!v.trim() && v.length <= n
export function validate(g: Graph) {
  check(g.nodes.length >= 2 && g.nodes.length <= 12, '请保留触发器和至少一个动作，最多 12 个节点')
  const ids = new Set(g.nodes.map((n) => n.id))
  check(
    ids.size === g.nodes.length &&
      g.nodes.filter((n) => n.type === 'trigger' && n.id === 'start').length === 1,
    '需要唯一触发器'
  )
  for (const n of g.nodes)
    check(
      valid(n.id, 50) &&
        Number.isFinite(n.x) &&
        Number.isFinite(n.y) &&
        (n.id === 'start' || actions.includes(n.type as Action)),
      '节点无效'
    )
  for (const e of g.edges)
    check(
      ids.has(e.from) &&
        ids.has(e.to) &&
        e.to !== 'start' &&
        ['always', 'gap', 'covered'].includes(e.condition),
      '连线或条件无效'
    )
  const seen = new Set<string>()
  function visit(id: string) {
    check(!seen.has(id), '不能形成环路或多个入口')
    seen.add(id)
    for (const e of g.edges.filter((e) => e.from === id)) visit(e.to)
  }
  visit('start')
  check(seen.size === ids.size, '请连接全部节点，避免孤立或循环分支')
}
export class Engine {
  db: DatabaseSync
  readonly host: PluginHost
  data: State
  onCommit?: (before: State, after: State) => void
  authorizeApplication?: (t: Task) => void
  private queue = Promise.resolve()
  constructor(
    ctx: Context,
    path: string,
    public clock = () => Date.now()
  ) {
    this.host = new PluginHost(ctx)
    this.db = new DatabaseSync(path)
    this.db.exec(
      'PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS demo(id INTEGER PRIMARY KEY, data TEXT NOT NULL)'
    )
    const row = this.db.prepare('SELECT data FROM demo WHERE id=1').get()
    this.data = row ? JSON.parse(String(row.data)) : seed(this.clock())
    this.data.started = this.clock()
  }
  async start() {
    await this.host.start(this.data.plugins)
    this.save(this.data)
  }
  save(s: State) {
    this.db.exec('SAVEPOINT domain_save')
    try {
      this.db
        .prepare('INSERT INTO demo VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
        .run(JSON.stringify(s))
      this.onCommit?.(this.data, s)
      this.db.exec('RELEASE domain_save')
      this.data = s
    } catch (e) {
      this.db.exec('ROLLBACK TO domain_save; RELEASE domain_save')
      throw e
    }
  }
  async command(c: any) {
    const job = this.queue.then(async () => {
      if (c.type === 'tick' && !this.ready()) return
      const s = structuredClone(this.data)
      try {
        const result = await this.perform(s, c)
        s.revision++
        this.save(s)
        return result
      } catch (e) {
        if (c.type === 'plugin' && Object.hasOwn(kinds, c.id))
          await this.host.enable(c.id, this.data.plugins[c.id as PluginId])
        throw e
      }
    })
    this.queue = job.then(
      () => {},
      () => {}
    )
    return job
  }
  async close() {
    await this.queue
    this.db.close()
  }
  ready() {
    const s = this.data,
      now = this.clock()
    return (
      (s.auto && now >= s.next) ||
      s.tasks.some((t) => t.state === '待审批' && now >= t.due) ||
      (s.pending.length > 0 && s.plugins.agent && s.plugins.inventory)
    )
  }
  log(s: State, kind: Log['kind'], title: string, detail: string, sid?: string) {
    s.logs.unshift({ id: 'L' + ++s.seq, at: this.clock(), kind, title, detail, sid })
    s.logs.length = Math.min(s.logs.length, 600)
  }
  step(t: Task, state: Task['state'], msg: string) {
    t.state = state
    t.changed = this.clock()
    t.timeline.unshift({ at: t.changed, msg })
  }
  async send(s: State, t: Task) {
    const sol = s.solutions.find((x) => x.id === t.sid)!
    check(sol.revision === t.rev, '方案已变化，需重新研判')
    if (t.application) this.authorizeApplication?.(t)
    const p = policy(s, sol, t.action)
    check(p !== 'deny' && p === t.policy, '当前策略不允许，请重新研判')
    check(s.plugins.flow && s.plugins[t.action], '流程或任务插件已停用')
    if (t.action === 'material') {
      const shared = s.tasks.find(
        (x) =>
          x.sid !== t.sid &&
          x.action === t.action &&
          x.service === t.service &&
          x.version === t.version &&
          x.episode === t.episode &&
          x.owner === t.owner &&
          x.state === '办理中' &&
          x.external &&
          x.policy === t.policy
      )
      if (shared) {
        t.external = shared.external
        this.step(t, '办理中', '复用兼容补资料工单 ' + t.external)
        return
      }
    }
    const receipt = await this.host.call(t.action, { id: ++s.seq })
    t.external = receipt.external
    if (s.fault) {
      s.fault = false
      this.step(t, '待核实', '模拟回执丢失，暂停重提，等待查单')
    } else this.step(t, '办理中', '模拟受理方确认 · ' + receipt.external)
  }
  async create(
    s: State,
    sol: Solution,
    v: Service,
    act: Action,
    node = '',
    run = '',
    flowVer = 0,
    application?: Task['application']
  ) {
    check(actions.includes(act), '未知任务')
    const key = [sol.id, v.id, v.episode, act].join('/')
    const pol = policy(s, sol, act)
    const prev = s.tasks.find(
      (x) =>
        x.key === key && x.state !== '已失效' && (node !== '' || !['已取消', '已拒绝'].includes(x.state))
    )
    if (prev?.state === '受阻' && pol !== 'deny' && s.plugins.flow && s.plugins[act]) {
      this.step(prev, '已失效', '插件已恢复，按新申请处理')
    } else if (prev) {
      if (node && prev.state === '办理中' && !prev.node) {
        prev.node = node
        prev.run = run
        prev.flowVer = flowVer
      }
      this.log(s, 'task', '已关联原事项', sol.name + ' · ' + prev.id, sol.id)
      return prev
    }
    const at = this.clock()
    const t: Task = {
      id: 'T-' + ++s.seq,
      sid: sol.id,
      service: v.id,
      version: v.version,
      episode: v.episode,
      action: act,
      state: '待提交',
      owner: sol.owner,
      application,
      assignee: application?.assignee ?? '值班负责人',
      policy: pol,
      reason: current(sol).gap || current(sol).reason,
      key,
      created: at,
      changed: at,
      rev: sol.revision,
      timeline: [{ at, msg: '依据 ' + v.ref + ' 生成建议 · ' + kinds[act] }],
      flowVer,
      node,
      run,
      links: [sol.id],
      due: at + HOUR * 24,
    }
    s.tasks.unshift(t)
    if (pol === 'deny' || !s.plugins.flow || !s.plugins[act])
      this.step(t, '受阻', pol === 'deny' ? '当前策略禁止提交' : '流程插件已停用')
    else if (pol === 'review' || application) this.step(t, '待审批', '等待' + t.assignee + '审批')
    else await this.send(s, t)
    this.log(s, 'task', kinds[act] + ' · ' + t.state, sol.name + ' · ' + t.id, sol.id)
    return t
  }
  async branch(s: State, sol: Solution, v: Service, g: Graph, from: string, run: string) {
    if (!s.plugins.flow) return
    await this.host.call('flow', {
      graph: g,
      id: from,
      gap: v.missing,
      submit: async (node) => {
        const task = await this.create(s, sol, v, node.type as Action, node.id, run, g.version)
        return task.state === '已完成'
      },
    })
  }
  async assess(s: State, sol: Solution, trigger: string, auto = true) {
    if (!s.plugins.agent || !s.plugins.inventory) {
      if (!s.pending.includes(sol.id)) s.pending.push(sol.id)
      return
    }
    s.pending = s.pending.filter((x) => x !== sol.id)
    const a = await assess(this.host, s, sol, trigger, this.clock())
    sol.history.unshift(a)
    sol.level = a.level
    for (const ev of s.events.filter((e) => e.outcome === '待研判' && e.solutions.includes(sol.id))) {
      if (ev.solutions.every((id) => !s.pending.includes(id))) ev.outcome = '已研判'
    }
    this.log(
      s,
      'agent',
      '完成风险研判',
      sol.name + ' · ' + sev(a.level) + ' · ' + trigger + ' · DSH ' + a.harness?.sessionId,
      sol.id
    )
    if (auto && a.harness?.plan === 'follow-up' && s.plugins.flow && sol.level >= 2) {
      for (const v of s.services.filter((v) => sol.services.includes(v.id) && v.impact >= 2)) {
        await this.branch(s, sol, v, s.graphs[0]!, 'start', 'RUN-' + ++s.seq)
      }
    }
  }
  invalidate(s: State, sol: Solution) {
    sol.revision++
    for (const t of s.tasks.filter(
      (t) => t.sid === sol.id && ['待审批', '人工待办', '受阻', '待提交'].includes(t.state)
    ))
      this.step(t, '已失效', '输入或策略更新，原申请停止，需按新依据处理')
  }
  async ingest(s: State, c: Input) {
    check(Object.hasOwn(scenarios, c.kind) && s.plugins[c.kind], '来源未启用')
    const v = s.services.find((x) => x.id === c.service)
    check(v, '找不到服务')
    check(
      valid(c.version, 40) &&
        valid(c.note, 500) &&
        Number.isInteger(c.impact) &&
        c.impact >= 0 &&
        c.impact <= 3,
      '请检查版本、说明和影响范围'
    )
    const id = c.id || 'R-' + ++s.seq
    check(valid(id, 64), '来源编号无效')
    const old = s.events.find((x) => x.id === id)
    if (old) {
      check(
        old.service === c.service &&
          old.kind === c.kind &&
          old.note === c.note &&
          old.version === c.version &&
          old.impact === c.impact &&
          (c.order == null || old.order === c.order),
        '相同编号的内容冲突'
      )
      return '已去重 · ' + id
    }
    check(s.plugins.inventory, '请启用解决方案清单')
    const order = c.order ?? v.order + 1
    check(Number.isSafeInteger(order), '通过顺序无效')
    const related = await this.host.call('inventory', { solutions: s.solutions, service: v.id })
    const e = {
      id,
      at: this.clock(),
      kind: c.kind,
      service: v.id,
      version: c.version,
      note: c.note,
      impact: c.impact,
      order,
      solutions: related,
      outcome: '已研判',
    }
    await this.host.call(c.kind, e)
    s.events.unshift(e)
    if (c.kind === 'release') {
      if (order <= v.order) e.outcome = order === v.order ? '顺序冲突' : '历史记录'
      else
        Object.assign(v, {
          version: c.version,
          order,
          impact: c.impact,
          missing: c.impact >= 2,
          change: c.note,
          ref: id,
          episode: v.episode + 1,
        })
    } else if (c.version !== v.version) e.outcome = '范围不符'
    else if (c.kind === 'report') {
      v.impact = c.impact
      v.missing = false
    } else if (c.kind === 'issue') {
      if (!v.missing) v.episode++
      v.impact = Math.max(v.impact, c.impact)
      v.missing = true
    }
    this.log(s, 'event', scenarios[c.kind], v.name + ' · ' + id, related[0])
    if (e.outcome === '已研判') {
      for (const sol of s.solutions.filter((x) => related.includes(x.id))) {
        this.invalidate(s, sol)
        await this.assess(s, sol, scenarios[c.kind])
      }
      if (!s.plugins.agent) e.outcome = '待研判'
    }
    return id + ' · ' + e.outcome + ' · 关联 ' + related.length + ' 个方案'
  }
  async task(s: State, c: any) {
    const t = s.tasks.find((t) => t.id === c.id)
    check(t && !done(t), '任务不存在或已结束')
    const sol = s.solutions.find((x) => x.id === t.sid)!
    const v = s.services.find((x) => x.id === t.service)!
    switch (c.op) {
      case 'approve':
      case 'reject':
        check(
          t.state === '待审批' && (!c.assignee || t.assignee === c.assignee) && t.due > this.clock(),
          '审批已过期或已处理'
        )
        if (c.op === 'reject') this.step(t, '已拒绝', '审批人拒绝申请')
        else {
          this.step(t, '待提交', t.assignee + ' · 审批通过')
          await this.send(s, t)
        }
        break
      case 'reconcile':
        check(t.state === '待核实' && t.external, '无需查单')
        this.step(t, '办理中', '模拟受理记录已核实，关联原单 ' + t.external)
        break
      case 'claim':
        check(t.state === '人工待办', '无需接手')
        t.assignee = '人工接手人'
        t.due = this.clock() + HOUR
        this.step(t, '待审批', '值班人员已接手')
        break
      case 'cancel':
        check(t.state !== '待核实', '请先核实受理记录')
        this.step(
          t,
          '已取消',
          t.external && s.tasks.some((x) => x !== t && x.external === t.external && !done(x))
            ? '解除当前关联，其他任务继续办理'
            : '已确认取消'
        )
        break
      case 'complete':
        check(t.state === '办理中', '仅可办结已受理任务')
        this.step(t, '已完成', '模拟受理方已办结 · 结果待独立复核')
        if (
          v.version === t.version &&
          v.episode === t.episode &&
          t.node &&
          !s.pending.includes(sol.id)
        ) {
          const graph = s.graphs.find((x) => x.version === t.flowVer)
          if (graph) await this.branch(s, sol, v, graph, t.node, t.run)
        }
        break
      default:
        throw Error('未知操作')
    }
    this.log(s, 'task', kinds[t.action] + ' · ' + t.state, sol.name + ' · ' + t.id, sol.id)
    return t.state
  }
  async perform(s: State, c: any) {
    const now = this.clock()
    switch (c.type) {
      case 'ingest':
        return this.ingest(s, c)
      case 'task':
        return this.task(s, c)
      case 'tick':
        for (const t of s.tasks.filter((t) => t.state === '待审批' && now >= t.due)) {
          const turn = t.assignee === '值班负责人'
          t.assignee = turn ? '值班主管' : '人工待办'
          t.due = now + 24 * HOUR
          this.step(t, turn ? '待审批' : '人工待办', '审批超时，提醒并转交至' + t.assignee)
          this.log(s, 'task', '审批超时 · ' + t.assignee, t.id, t.sid)
        }
        if (s.auto && now >= s.next) {
          s.next = now + 5 * 60000
          if (s.plugins.release && s.plugins.inventory) {
            const v = s.services[(Math.floor(now / 300000) % s.solutions.length) * 2]!
            await this.ingest(s, {
              kind: 'release',
              service: v.id,
              version: '3.' + (v.order + 1),
              impact: (v.order + 1) % 4,
              note: '自动演示 · 服务发布记录与交付范围更新',
            })
          }
        }
        if (s.pending.length && s.plugins.inventory && s.plugins.agent) {
          for (const sol of s.solutions.filter((x) => s.pending.includes(x.id)))
            await this.assess(s, sol, '恢复待办')
        }
        return
      case 'auto':
        s.auto = !!c.value
        s.next = now + 300000
        this.log(s, 'config', s.auto ? '开启定时演示' : '停止定时演示', '每 5 分钟模拟一条发版')
        return
      case 'fault':
        s.fault = !!c.value
        this.log(
          s,
          'config',
          s.fault ? '启用回执丢失模拟' : '关闭回执丢失模拟',
          '只影响下一次新受理的任务'
        )
        return
      case 'plugin': {
        check(Object.hasOwn(kinds, c.id) && typeof c.value === 'boolean', '未知插件')
        const key = c.id as PluginId
        await this.host.enable(key, c.value)
        s.plugins[key] = c.value
        this.log(s, 'config', kinds[key] + (c.value ? '已启用' : '已停用'), '插件状态更新')
        return
      }
      case 'graph': {
        const g: Graph = structuredClone(c.graph)
        validate(g)
        check(s.graphs[0]!.version === g.version, '流程已有新版，请刷新')
        g.version++
        s.graphs.unshift(g)
        this.log(s, 'config', '发布工作流 v' + g.version, g.nodes.length + ' 个节点')
        return '已发布 v' + g.version
      }
      case 'policy': {
        const act = c.action as Action
        check(actions.includes(act) && ['review', 'auto', 'deny'].includes(c.value), '无效策略')
        s.policies[act] = c.value
        for (const t of s.tasks.filter(
          (t) => t.action === act && ['受阻', '待审批', '人工待办'].includes(t.state)
        ))
          this.step(t, '已失效', '策略变更，需重新申请')
        this.log(s, 'config', '更新提交策略', kinds[act])
        return
      }
      case 'rule': {
        const r = s.rules.find((x) => x.id === c.id)
        if (r) {
          r.enabled = !r.enabled
          r.version++
        } else {
          check(
            valid(c.tag, 16) &&
              valid(c.description, 200) &&
              ['context', 'priority', 'review', 'deny'].includes(c.effect),
            '无效的规则'
          )
          s.rules.push({
            id: 'rule' + ++s.seq,
            tag: c.tag,
            description: c.description,
            effect: c.effect,
            version: 1,
            enabled: true,
          })
        }
        const tag = r?.tag || c.tag
        for (const sol of s.solutions.filter((x) => x.tags.includes(tag))) {
          this.invalidate(s, sol)
          await this.assess(s, sol, '规则更新')
        }
        this.log(s, 'config', '标签规则已更新', tag)
        return
      }
    }
    const sol = s.solutions.find((x) => x.id === c.sid)
    check(sol, '请选择解决方案')
    if (c.rev != null) check(c.rev === sol.revision, '数据已更新，请重新打开')
    switch (c.type) {
      case 'scope': {
        const action = c.action as Action
        check(
          actions.includes(action) && ['inherit', 'review', 'deny'].includes(c.value),
          '无效的方案策略'
        )
        sol.restrictions ??= {}
        if (c.value === 'inherit') delete sol.restrictions[action]
        else sol.restrictions[action] = c.value
        this.invalidate(s, sol)
        this.log(
          s,
          'config',
          '调整方案提交限制',
          sol.name + ' · ' + kinds[action] + ' · ' + policyLabels[policy(s, sol, action)],
          sol.id
        )
        await this.assess(s, sol, '授权变更')
        return
      }
      case 'tag': {
        check(valid(c.tag, 16), '标签需要 1–16 个字符')
        if (!!c.add === sol.tags.includes(c.tag)) return '标签未变化'
        if (c.add) {
          check(sol.tags.length < 10, '最多 10 个标签')
          sol.tags.push(c.tag)
        } else sol.tags = sol.tags.filter((x) => x !== c.tag)
        this.invalidate(s, sol)
        this.log(s, 'human', c.add ? '添加标签' : '移除标签', sol.name + ' · ' + c.tag, sol.id)
        await this.assess(s, sol, '标签变更')
        return
      }
      case 'confirm':
        check(
          !s.pending.includes(sol.id) && current(sol).state === '暂定' && current(sol).at === c.at,
          '研判已更新，请刷新'
        )
        sol.history.unshift({ ...current(sol), state: '已确认', at: now, trigger: '人工确认' })
        this.log(s, 'human', '人工确认等级', sol.name + ' · ' + sev(sol.level), sol.id)
        return
      case 'assess':
        await this.assess(s, sol, '手动研判')
        return s.pending.includes(sol.id) ? '已排队，等待恢复' : '研判完成'
      case 'create':
      case 'run': {
        check(!s.pending.includes(sol.id), '请等待重新研判')
        const v = s.services.find((x) => x.id === c.service && sol.services.includes(x.id))
        check(v, '服务与方案不匹配')
        if (c.type === 'create') {
          if (c.application) check(v.version === c.expectedVersion, '服务已更新，请重新确认')
          return (await this.create(s, sol, v, c.action, '', '', 0, c.application)).id
        }
        check(s.plugins.flow, '处置编排已停用')
        await this.branch(s, sol, v, s.graphs[0]!, 'start', 'RUN-' + ++s.seq)
        this.log(s, 'task', '执行已发布流程', sol.name + ' · v' + s.graphs[0]!.version, sol.id)
        return '已执行 · 已有关联任务自动去重'
      }
      default:
        throw Error('操作不支持')
    }
  }
}
