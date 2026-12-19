import type { Context } from '@deepseek-ai/cordis'
import type { Engine } from '../../server/engine'
import type {} from '../../server/main'
import { kinds, type Scenario } from '../../shared/model'
import { field, standardOutput } from '../../shared/platform'
import type { Factory } from '../../server/platform/registry'

export function domain(ctx: Context): Engine {
  const service = ctx.get('awareness')
  if (!service?.engine) throw Error('风险看护服务未就绪')
  return service.engine
}
export const subjects = { sid: field('方案编号'), service: field('服务编号') }
export const evidenceFields = {
  service: field('服务编号'),
  version: field('版本'),
  note: { ...field('内容'), modelReadable: true },
  impact: { ...field('影响等级', 'number'), modelReadable: true, values: [0, 1, 2, 3] },
}
const conf: Record<Scenario, [string, string]> = {
  release: ['release.approved', '服务发版后变更了合作方报表范围'],
  report: ['report.updated', '已补充当前版本复核材料'],
  issue: ['issue.changed', '新增待确认的业务问题'],
  wiki: ['wiki.updated', '业务流程和责任人发生变化'],
  kb: ['knowledge.updated', '新增产品知识条目'],
}

export function connector(kind: Scenario): Factory {
  return ({ ctx }) => {
    const engine = () => domain(ctx)
    const title = kinds[kind],
      id = 'source.' + kind,
      topic = conf[kind][0],
      target = 'ingest.' + kind
    return {
      id: 'adapter.' + kind,
      title,
      description: '将' + title + '的服务版本事件关联到解决方案。',
      version: '1.0',
      sources: [
        {
          id,
          topic,
          title,
          fields: evidenceFields,
          example: {
            service: 'v4',
            version: kind === 'release' ? '2.5' : '2.4',
            note: conf[kind][1],
            impact: kind === 'release' ? 2 : 1,
          },
        },
      ],
      queries: [
        {
          id: 'records.' + kind,
          title: title + '记录',
          input: { service: field('服务编号', 'string', true) },
          fields: { ...evidenceFields, outcome: field('状态') },
          read: ({ service }) =>
            engine()
              .data.events.filter((e) => e.kind === kind && (!service || e.service === service))
              .slice(0, 200)
              .map(({ service, version, note, impact, outcome }) => ({
                service,
                version,
                note,
                impact,
                outcome,
              })),
        },
      ],
      workflows: [
        {
          id: target,
          title: '接收' + title,
          policy: 'auto',
          fields: evidenceFields,
          output: standardOutput,
          async execute(data, { key }) {
            const summary = await engine().command({
              ...data,
              type: 'ingest',
              id: 'studio-' + key.slice(0, 55),
              kind,
            })
            return { summary: String(summary) }
          },
        },
      ],
      agents: [
        {
          id: 'intake.' + kind,
          title: title + '接入',
          enabled: true,
          topics: [topic],
          queries: [],
          flows: [target],
          model: 'local',
          threshold: 0,
          instructions: '接收合规事件，交给领域插件按版本关联和研判。',
        },
      ],
    }
  }
}
