import { standardInput as fields, standardOutput as output } from '../../../shared/platform'
import type { Factory } from '../../../server/platform/registry'
export default (() => ({
  id: 'care',
  title: '客户关怀',
  description: '示例智能体按事件选择流程，流程按影响程度准备摘要和复核单。',
  version: '1.0',
  agents: [
    {
      id: 'care.agent',
      title: '客户反馈助理',
      enabled: true,
      topics: ['customer.received'],
      queries: ['customer.recent'],
      flows: ['care.triage'],
      instructions: '查阅反馈记录。高影响事项进入客户复核流程，其余仅记录。',
      model: 'local',
      threshold: 2,
    },
  ],
  workflows: [
    {
      id: 'care.brief',
      effect: 'none',
      title: '准备客户摘要',
      fields,
      output,
      policy: 'auto',
      execute: ({ subject, severity }) => ({
        summary: '已整理「' + subject + '」的反馈摘要，影响等级 ' + severity,
      }),
    },
  ],
  actions: [
    {
      id: 'care.case',
      title: '提交客服复核单',
      fields,
      output,
      policy: 'review',
      execute: ({ subject }, { key }) => ({ summary: '模拟受理「' + subject + '」 · CS-' + key }),
    },
    {
      id: 'care.note',
      title: '记录跟进备注',
      fields,
      output,
      policy: 'auto',
      execute: ({ subject }) => ({ summary: '已记录跟进备注 · ' + subject }),
    },
  ],
  flows: [
    {
      id: 'care.triage',
      title: '客户反馈复核',
      mode: 'model',
      policy: 'auto',
      fields,
      output,
      model: 'local',
      instructions: '先整理摘要，再为高影响反馈申请人工复核。',
      steps: [
        {
          id: 'brief',
          target: 'care.brief',
          when: 'always',
          args: { subject: '$subject', severity: '$severity', detail: '$detail' },
        },
        {
          id: 'case',
          target: 'care.case',
          when: 'urgent',
          args: { subject: '$subject', severity: '$severity', detail: '$detail' },
        },
      ],
    },
  ],
})) satisfies Factory
