import {
  type Assessment,
  type Log,
  type PluginId,
  type Service,
  type Solution,
  type State,
  type Task,
  day,
  initialGraph,
  kinds,
} from '../shared/model'
const names = [
  '统一身份认证',
  '云端数据中台',
  '企业支付中心',
  '智能客服平台',
  '云台账',
  '开放合作平台',
  '订单管理中心',
  '实时消息服务',
  '智能报表中心',
  '移动办公套件',
  '运营简报',
  '资产管理平台',
  '客户关系中心',
  '数据交换平台',
  '电子签约平台',
  '零售业务平台',
  '企业门户',
  '营销活动中心',
  '工单协同中心',
  '文件存储平台',
  '组织管理中心',
  '指标管理平台',
  '资源管理中心',
  '运维值班',
]
const svc = [
  '认证网关',
  '数据汇聚',
  '结算引擎',
  '智能路由',
  '数据导出',
  '合作接口',
  '订单履约',
  '消息投递',
  '报表生成',
  '协同服务',
  '运营分析',
  '资产目录',
  '客户档案',
  '数据交换',
  '签署流程',
  '门店管理',
  '门户导航',
  '活动配置',
  '工单受理',
  '对象存储',
  '成员目录',
  '指标计算',
  '资源调度',
  '值班排班',
]
const desc = [
  '统一管理多端登录及组织成员的身份认证。',
  '连接多业务线，负责运营数据的汇聚与分发。',
  '承载企业客户收付款及月度对账业务。',
  '为一线服务团队分配客户咨询与跟进任务。',
  '提供面向合作方的台账汇总和交付服务。',
  '维护合作伙伴接入流程和业务资料。',
]
const owners = ['林悦', '张衡', '周然', '苏敏', '赵明', '顾晓', '陆晨', '陈默']
const changes = [
  '合并企业账号流程启用，核心业务的复核材料尚未齐备',
  '新增跨区域汇总，当前版本的业务范围说明需要更新',
  '调整月结规则，历史问题仍有待复核项',
  '引入多渠道分流，业务范围发生变化',
  '导出功能沿用内部交付范围，现有材料已覆盖此版本',
  '调整对接流程，材料已同步',
]
export function seed(now: number): State {
  const s: State = {
    started: now,
    revision: 1,
    seq: 2400,
    auto: false,
    fault: false,
    next: 0,
    pending: [],
    solutions: [],
    services: [],
    events: [],
    tasks: [],
    logs: [],
    plugins: Object.fromEntries(Object.keys(kinds).map((k) => [k, true])) as Record<PluginId, boolean>,
    rules: [
      {
        id: 'r1',
        tag: '重点业务',
        effect: 'priority',
        description: '存在未解决事项或材料缺口时，优先安排人工复核。',
        enabled: true,
        version: 1,
      },
      {
        id: 'r2',
        tag: '基础服务',
        effect: 'context',
        description: '结合清单和业务说明，核对服务被哪些方案使用。',
        enabled: true,
        version: 1,
      },
      {
        id: 'r3',
        tag: '重点看护',
        effect: 'review',
        description: '所有新申请在提交前必须获得人工审批。',
        enabled: true,
        version: 1,
      },
    ],
    policies: { material: 'auto', ticket: 'review', audit: 'review' },
    graphs: [initialGraph()],
  }
  const high = [4, 5, 6, 4, 7, 5, 8, 6, 5, 5, 4, 6, 5, 8, 7, 5, 6, 8, 9, 6, 5, 7, 6, 7, 4, 5, 8, 9, 7, 4]
  const medium = [
    7, 8, 5, 9, 8, 6, 7, 10, 8, 9, 10, 6, 8, 9, 6, 7, 8, 10, 8, 9, 10, 12, 9, 8, 7, 9, 10, 9, 7, 10,
  ]
  const lv = (i: number, d: number) =>
    i < high[d]! ? (i < (d % 4 === 0 ? 2 : 1) ? 3 : 2) : i < high[d]! + medium[d]! ? 1 : 0
  for (const [i, name] of names.entries()) {
    const level = lv(i, 29),
      version = i === 4 ? '2.4' : 1 + (i % 4) + '.' + (8 - (i % 7)) + '.' + (i % 3)
    const v: Service = {
      id: 'v' + i,
      name: svc[i]!,
      version,
      order: 10,
      impact: level,
      missing: level >= 2,
      change:
        changes[i] ||
        (level ? '版本更新已通过，跟进既有业务事项' : '版本复核完成，现有材料覆盖当前范围'),
      ref: 'R-' + (1068 - i),
      episode: 1,
    }
    const aux: Service = {
      id: 'm' + i,
      name: svc[i] + '配置',
      version: '1.' + (i % 5) + '.0',
      order: 3,
      impact: 0,
      missing: false,
      change: '常规配置维护',
      ref: 'R-' + (808 - i),
      episode: 1,
    }
    s.services.push(v, aux)
    const sol: Solution = {
      id: 'S' + (101 + i),
      name,
      owner: owners[i % owners.length]!,
      intro: desc[i] || '负责' + svc[i] + '及相关业务的日常运行。',
      tags: [
        i % 3 === 0 ? '基础服务' : i % 3 === 1 ? '重点业务' : '核心业务',
        ...(i < 3 ? ['重点看护'] : []),
      ],
      services: [v.id, aux.id, ...(i === 10 ? ['v4'] : [])],
      level,
      floor: i === 4 ? 1 : 0,
      revision: 1,
      history: [],
    }
    for (let j = 29; j >= 0; j--) {
      const at = now - (29 - j) * day - (i * 19 + 2) * 60000,
        rank = lv(i, j)
      const a: Assessment = {
        at,
        level: rank,
        priority: rank >= 2 || (rank && sol.tags.includes('重点业务')) ? 'P1' : rank ? 'P2' : 'P3',
        state: rank >= 2 ? '暂定' : '已确认',
        reason: j === 29 ? v.change : '根据该日发布记录与复核材料形成的历史判断。',
        gap: rank >= 2 ? '请补充覆盖当前版本的业务复核记录。' : '',
        version: v.version,
        trigger: j === 29 ? '发版通过' : '定期回顾',
        rules: s.rules
          .filter((r) => sol.tags.includes(r.tag))
          .map((r) => r.tag + ' · v1 · ' + r.description),
        tags: [...sol.tags],
        refs: [
          { ref: v.ref, source: '发版电子流', detail: v.name + ' ' + v.version + ' · ' + v.change },
          { ref: 'W-' + (190 + i), source: '业务 Wiki', detail: sol.intro },
          {
            ref: 'P-' + (450 + i),
            source: '问题单系统',
            detail: rank >= 2 ? '已有资料仅对应历史版本，申请复核。' : '现有跟进记录已同步。',
          },
        ],
      }
      sol.history.push(a)
    }
    s.solutions.push(sol)
    s.events.push({
      id: v.ref,
      at: sol.history[0]!.at,
      kind: 'release',
      service: v.id,
      version,
      note: v.change,
      impact: level,
      order: v.order,
      solutions: i === 4 ? [sol.id, 'S111'] : [sol.id],
      outcome: '已研判',
    })
  }
  for (let i = 0; i < 12; i++) {
    const sol = s.solutions[i]!,
      v = s.services[2 * i]!,
      at = now - (i * 31 + 6) * 60000
    const state: Task['state'] = i < 4 ? '待审批' : i < 9 ? '办理中' : '已完成'
    const action = i < 2 ? 'audit' : i < 4 ? 'ticket' : 'material'
    const row: Task = {
      id: 'T-' + (208 - i),
      sid: sol.id,
      service: v.id,
      episode: 1,
      version: v.version,
      action,
      state,
      owner: sol.owner,
      assignee: '值班负责人',
      policy: i < 4 ? 'review' : 'auto',
      reason: v.change,
      key: [sol.id, v.id, 1, action].join('/'),
      created: at,
      changed: at,
      external: i < 4 ? undefined : 'WK-' + (810 - i),
      rev: 1,
      timeline: [
        { at, msg: '根据 ' + v.ref + ' 创建处置建议' },
        { at, msg: state },
      ],
      flowVer: 1,
      node: '',
      run: 'initial-' + i,
      links: [sol.id],
      due: at + day,
    }
    s.tasks.push(row)
  }
  const logs: Array<[Log['kind'], string, string, number]> = [
    ['agent', '完成风险研判', '统一身份认证 · 暂定极高风险', 0],
    ['task', '人工审计等待审批', '统一身份认证 · T-208', 0],
    ['event', '已接收发版电子流', '云端数据中台 · R-1067', 1],
    ['agent', '更新解决方案画像', '企业支付中心 · 高风险', 2],
    ['task', '补资料工单获受理', '云台账 · WK-806', 4],
    ['event', '同步业务知识', '智能客服平台 · 业务 Wiki', 3],
    ['human', '复核结论已确认', '运营简报 · 中风险', 10],
  ]
  s.logs = logs.map(([kind, title, detail, i], k) => ({
    id: 'L' + k,
    at: now - [2, 6, 21, 40, 131, 149, 192][k]! * 60000,
    kind,
    title,
    detail,
    sid: s.solutions[i]!.id,
  }))
  return s
}
