import { field, standardOutput, type Row } from '../../../shared/platform'
import { current, day, sev } from '../../../shared/model'
import type { Factory, Bundle } from '../../../server/platform/registry'
import { domain } from '../../lib/risk'
const metrics = {
  subject: field('解决方案'),
  risk: field('当前风险'),
  severity: field('等级', 'number'),
  priority: field('优先级'),
  tags: field('标签', 'string', true),
  owner: field('负责人'),
  pending: field('待审批', 'number'),
  sid: field('编号'),
}
const filter = { tag: field('方案标签', 'string', true) }
const risk: Factory = ({ ctx }): Bundle => {
  const state = () => domain(ctx).data
  function rows(input: Row) {
    const s = state()
    return s.solutions
      .filter((sol) => !input.tag || sol.tags.includes(String(input.tag)))
      .map((sol) => ({
        subject: sol.name,
        risk: sev(sol.level),
        severity: sol.level,
        priority: current(sol).priority,
        tags: sol.tags.join('、'),
        owner: sol.owner,
        pending: s.tasks.filter((t) => t.sid === sol.id && t.state === '待审批').length,
        sid: sol.id,
      }))
      .sort((a, b) => b.severity - a.severity)
  }
  return {
    id: 'risk',
    title: '解决方案风险看护',
    version: '1.0',
    description: '连接既有方案清单和研判记录，展示当前风险与处置进展。',
    sources: [
      {
        id: 'risk.changes',
        title: '风险更新',
        topic: 'risk.updated',
        fields: {
          sid: metrics.sid,
          subject: metrics.subject,
          severity: metrics.severity,
          detail: field('摘要'),
        },
        example: { sid: 'S105', subject: '云台账', severity: 2, detail: '材料有待核实' },
      },
    ],
    queries: [
      { id: 'risk.solutions', title: '解决方案风险', fields: metrics, input: filter, read: rows },
      {
        id: 'risk.trend',
        title: '近 30 天高风险方案趋势',
        fields: { date: field('日期'), count: field('高风险及以上', 'number') },
        input: filter,
        read(input) {
          const solutions = state().solutions.filter(
            (s) => !input.tag || s.tags.includes(String(input.tag))
          )
          const now = Date.now()
          return Array.from({ length: 30 }, (_, i) => {
            const at = now - (29 - i) * day
            return {
              date: new Date(at).toLocaleDateString('zh-CN'),
              count: solutions.filter((s) => (s.history.find((a) => a.at <= at)?.level ?? 0) >= 2)
                .length,
            }
          })
        },
      },
      {
        id: 'risk.services',
        title: '服务版本清单',
        fields: {
          service: field('服务编号'),
          name: field('服务名称'),
          version: field('当前版本'),
          solutions: field('关联方案'),
        },
        read: () =>
          state().services.map((v) => ({
            service: v.id,
            name: v.name,
            version: v.version,
            solutions: state()
              .solutions.filter((s) => s.services.includes(v.id))
              .map((s) => s.name)
              .join('、'),
          })),
      },
    ],
    views: [{ id: 'risk.distribution', title: '风险分布', kind: 'bars' }],
    pages: [
      {
        id: 'risk.board',
        title: '解决方案风险看板',
        keywords: ['重点业务', '基础服务', '重点看护'],
        widgets: [
          {
            id: 'solutions',
            title: '解决方案总数',
            view: 'ui.metric',
            query: 'risk.solutions',
            width: 1,
          },
          {
            id: 'high',
            title: '高风险及以上',
            view: 'ui.metric',
            query: 'risk.solutions',
            filter: 'severity',
            op: 'gte',
            match: '2',
            width: 1,
          },
          {
            id: 'pending',
            title: '待审批任务',
            view: 'ui.metric',
            query: 'risk.solutions',
            field: 'pending',
            width: 1,
          },
          {
            id: 'chart',
            title: '近 30 天高风险方案',
            view: 'ui.line',
            query: 'risk.trend',
            field: 'count',
            width: 2,
          },
          {
            id: 'distribution',
            title: '风险分布',
            view: 'risk.distribution',
            query: 'risk.solutions',
            field: 'risk',
            width: 1,
          },
          {
            id: 'records',
            title: '重点关注',
            view: 'ui.table',
            query: 'risk.solutions',
            filter: 'severity',
            op: 'gte',
            match: '2',
            width: 3,
          },
        ],
      },
    ],
    workflows: [
      {
        id: 'risk.assess',
        title: '重新研判方案',
        policy: 'review',
        fields: { sid: metrics.sid },
        output: standardOutput,
        async execute({ sid }) {
          return { summary: String(await domain(ctx).command({ type: 'assess', sid })) }
        },
      },
    ],
  }
}
export default risk
