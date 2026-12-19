import { field, standardOutput as output } from '../../../shared/platform'
import { actions, kinds } from '../../../shared/model'
import type { Factory } from '../../../server/platform/registry'
import { domain, subjects as fields } from '../../lib/risk'

const response: Factory = ({ ctx }) => ({
  id: 'response',
  title: '风险处置',
  version: '1.0',
  description: '复用原有方案、标签和流程的审批限制与任务去重。',
  actions: actions.map((action) => ({
    id: 'response.' + action,
    title: kinds[action],
    fields,
    output,
    policy: 'auto',
    async execute({ sid, service }) {
      const engine = domain(ctx)
      const id = await engine.command({ type: 'create', sid, service, action })
      const task = engine.data.tasks.find((t) => t.id === id)
      return { summary: '业务任务 ' + id + ' · ' + task?.state + '，请在风险看护的处置任务中跟进。' }
    },
  })),
  workflows: [
    {
      id: 'response.request',
      title: '提交方案申请',
      policy: 'auto',
      fields: { ...fields, version: field('服务版本') },
      output,
      async execute({ sid, service, version }, { app, key }) {
        const studio = ctx.get('awareness')?.studio
        if (!app || !studio?.published) throw Error('请由已发布应用发起')
        const spec = studio.published(app.id, app.version).spec
        const engine = domain(ctx)
        const sol = engine.data.solutions.find((x) => x.id === sid)
        if (!spec.request || !sol) throw Error('请检查方案和申请类型')
        const operation = studio.operation('response.' + spec.request)
        if (studio.effective(operation) === 'deny') throw Error('该动作已禁止')
        const assignee = spec.reviewer === 'owner' ? sol.owner : '值班负责人'
        const id = await engine.command({
          type: 'create',
          sid,
          service,
          action: spec.request,
          expectedVersion: version,
          rev: sol.revision,
          application: { ...app, assignee, operation: key },
        })
        const task = engine.data.tasks.find((t) => t.id === id)
        return { summary: '业务任务 ' + id + ' · ' + task?.state + ' · ' + task?.assignee }
      },
    },
    {
      id: 'response.run',
      title: '启动方案处置流程',
      fields,
      output,
      policy: 'review',
      async execute({ sid, service }) {
        return { summary: String(await domain(ctx).command({ type: 'run', sid, service })) }
      },
    },
  ],
})
export default response
