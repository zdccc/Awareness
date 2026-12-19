import { z } from 'zod'
import { provide } from './protocol'
const config = z.strictObject({ queue: z.string().min(1) })
export const request = z.strictObject({
  target: z.strictObject({ service: z.string(), version: z.string() }),
  reason: z.string().min(1),
})
const result = z.strictObject({ ticket: z.string(), evidence: z.array(z.string()) })
export default provide({
  apiVersion: 1,
  kind: 'process',
  id: 'materials',
  title: '申请补充材料',
  version: '1.0.0',
  config,
  setup({ queue }) {
    // 模拟受理方。真实系统需要持久化幂等键、参数与外部编号的关联。
    const tickets = new Map<string, { id: string; input: z.infer<typeof request> }>()
    return {
      request: {
        kind: 'operation',
        policy: 'review',
        mode: 'async',
        effect: 'write',
        description: '申请指定服务版本的复核材料。受理后跟踪工单，办结时返回材料引用。',
        input: { contract: 'materials.request.v1', schema: request },
        output: { contract: 'materials.received.v1', schema: result },
        async preview(input) {
          const { target, reason } = request.parse(input)
          return {
            summary: '向 ' + queue + ' 申请材料，' + reason,
            scope: [target.service + '@' + target.version],
          }
        },
        async submit(input, { idempotencyKey }) {
          const params = request.parse(input)
          const old = tickets.get(idempotencyKey)
          if (old && JSON.stringify(old.input) !== JSON.stringify(params))
            return { state: 'unknown', reason: '同一编号的申请内容不一致，请核实原单' }
          const ticket = old ?? { id: queue + '-' + (tickets.size + 1), input: params }
          tickets.set(idempotencyKey, ticket)
          return { state: 'accepted', externalId: ticket.id }
        },
        async lookup(externalId, { idempotencyKey }) {
          const ticket = tickets.get(idempotencyKey)
          if (!ticket || (externalId && externalId !== ticket.id))
            return { state: 'unknown', reason: '没有匹配回执' }
          return {
            state: 'completed',
            externalId: ticket.id,
            output: { ticket: ticket.id, evidence: ['artifact:report-8'] },
          }
        },
      },
    }
  },
})
