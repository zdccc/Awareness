import type { Application } from './protocol'
const source = { plugin: 'devops', version: '1.0.0' }
export const draft: Application = {
  kind: 'application',
  apiVersion: 1,
  id: 'release-watch',
  title: '版本复核',
  version: '1.0.0',
  triggers: [
    { event: { ...source, port: 'approved', contract: 'devops.approved.v1' }, workflow: 'review' },
  ],
  workflows: [
    {
      id: 'review',
      steps: [
        {
          operation: {
            plugin: 'materials',
            version: '1.0.0',
            port: 'request',
            contract: 'materials.request.v1',
          },
          arguments: {
            target: { path: ['target'] },
            reason: { literal: '请核实本次变更的报告覆盖范围' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'overview',
      title: '版本总览',
      params: { service: 's1' },
      query: { ...source, port: 'releases', contract: 'devops.releases.v1' },
    },
  ],
}
