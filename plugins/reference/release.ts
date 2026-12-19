import { z } from 'zod'
import { provide } from './protocol'
import { releasePorts } from './release-contract'
const config = z.strictObject({ project: z.string().min(1) })
export default provide({
  apiVersion: 1,
  kind: 'source',
  id: 'devops',
  title: '电子流',
  version: '1.0.0',
  config,
  setup({ project }) {
    return releasePorts(
      {
        target: { service: 's1', version: '2.5' },
        approvalOrder: 7,
        changes: [{ title: '新增合作方批量导出', area: '报表' }],
        evidence: [{ kind: 'report', ref: 'artifact:' + project + '/report-7' }],
      },
      '2026-01-01T00:00:00Z'
    )
  },
})
