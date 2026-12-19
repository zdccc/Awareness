import { field } from '../../../shared/platform'
import type { Factory } from '../../../server/platform/registry'

const fields = {
  subject: field('反馈主题'),
  channel: field('渠道'),
  severity: { ...field('影响等级', 'number'), modelReadable: true },
  detail: { ...field('反馈内容'), modelReadable: true },
}
const example = {
  subject: '订单进度未更新',
  channel: '客服中心',
  severity: 3,
  detail: '付款后订单仍显示待支付，客户需要确认订单状态。',
}
const feedback: Factory = () => ({
  id: 'customer',
  title: '客户反馈',
  description: '采集客服反馈，按渠道和影响等级查询记录。',
  version: '1.0',
  sources: [
    {
      id: 'customer.inbox',
      title: '客服反馈单',
      topic: 'customer.received',
      fields,
      example,
      poll: (at) => ({ ...example, severity: Math.floor(at / 10000) % 4, channel: '定时采集' }),
    },
  ],
  queries: [
    {
      id: 'customer.recent',
      title: '客户反馈记录',
      fields: { ...fields, time: field('接收时间', 'number') },
      input: { channel: field('渠道', 'string', true) },
      read: ({ channel }, { records }) =>
        records('customer.inbox')
          .filter((e) => !channel || e.data.channel === channel)
          .map((e) => ({ ...e.data, time: e.at })),
    },
  ],
  pages: [
    {
      id: 'customer.board',
      title: '客户反馈看板',
      widgets: [
        { id: 'count', view: 'ui.metric', title: '收到反馈', query: 'customer.recent', width: 1 },
        {
          id: 'impact',
          view: 'ui.metric',
          title: '高影响事项',
          query: 'customer.recent',
          width: 1,
          filter: 'severity',
          op: 'gte',
          match: '2',
        },
        {
          id: 'byChannel',
          view: 'ui.bars',
          title: '反馈渠道',
          query: 'customer.recent',
          width: 1,
          field: 'channel',
        },
        {
          id: 'latest',
          view: 'customer.timeline',
          title: '最近反馈',
          query: 'customer.recent',
          width: 3,
        },
      ],
    },
  ],
  views: [{ id: 'customer.timeline', title: '反馈动态', kind: 'feed' }],
})
export default feedback
