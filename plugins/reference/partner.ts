import { z } from 'zod'
import { provide } from './protocol'
import { releasePorts } from './release-contract'

// 合作方使用独立的发布系统。两套系统共用领域契约，可以各自启停。
export default provide({
  apiVersion: 1,
  kind: 'source',
  id: 'partner',
  title: '合作方电子流',
  version: '1.0.0',
  config: z.strictObject({ repository: z.string().min(1) }),
  setup({ repository }) {
    return releasePorts(
      {
        target: { service: 's1', version: '3.1' },
        approvalOrder: 7,
        changes: [{ title: '新增发货通知', area: '订单' }],
        evidence: [{ kind: 'report', ref: 'artifact:' + repository + '/delivery' }],
      },
      '2026-01-02T00:00:00Z'
    )
  },
})
