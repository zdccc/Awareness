import { randomUUID } from 'node:crypto'
import { mapFields, visualFlow, ensure, validKey, type Widget } from '../../shared/platform'
import { newSpec } from '../../shared/applications'
import { compatible, dependencies } from '../../shared/connections'
import type { Studio } from './studio'

// 快速组装只创建可编辑的模板与草稿。投递订阅和业务执行均在发布后开始。
export function compose(
  s: Studio,
  c: { title: string; source: string; process: string; query: string }
) {
  ensure(
    s.apps && typeof c.title === 'string' && c.title.trim() && c.title.length <= 40,
    '请填写应用名称'
  )
  ensure(validKey(c.source) && validKey(c.process) && validKey(c.query), '请选择数据源、流程与页面查询')
  const src = s.registry.get('sources', c.source)
  const query = s.registry.get('queries', c.query)
  ensure(
    !Object.values(query.input ?? {}).some((f) => !f.optional),
    '该查询需要参数，请在页面设计器中配置'
  )
  const action = [...s.registry.list('workflows'), ...s.registry.list('actions')].find(
    (x) => x.id === c.process
  )
  ensure(
    action && action.id !== 'response.request' && compatible(src.fields, action.fields),
    '输入字段不匹配，请在工作流编排中手动映射'
  )
  const id = 'app-' + randomUUID().slice(0, 12)
  const name = c.title.trim()
  const flow = visualFlow(id + '.flow', name + ' · 事件处理')
  flow.fields = src.fields
  flow.inputFrom = src.id
  flow.steps = [
    { id: 'first', target: action.id, when: 'always', args: mapFields(flow.fields, action.fields) },
  ]
  const widgets: Widget[] = [
    { id: 'count', view: 'ui.metric', query: query.id, title: '记录总数', width: 1 },
    { id: 'details', view: 'ui.table', query: query.id, title: query.title, width: 3 },
  ]
  const group = Object.entries(query.fields).find(([, f]) => f.type === 'string')
  if (group)
    widgets.splice(1, 0, {
      id: 'group',
      view: 'ui.bars',
      query: query.id,
      title: group[1].title + '分布',
      field: group[0],
      width: 2,
    })
  else widgets[0].width = 3
  const provider = s.registry
    .discover('process')
    .find(
      (p) => p.enabled && [...p.capabilities.actions, ...p.capabilities.workflows].includes(action.id)
    )
  const receipts = provider?.capabilities.queries.find((id) => id === action.receiptQuery)
  if (
    receipts &&
    receipts !== query.id &&
    !Object.values(s.registry.get('queries', receipts).input ?? {}).some((f) => !f.optional)
  )
    widgets.push({ id: 'receipts', view: 'ui.table', query: receipts, title: '流程受理记录', width: 3 })
  const page = { id: id + '.board', title: name + ' · 总览', widgets }
  const spec = newSpec(id, name)
  spec.pages = [page.id]
  spec.bindings = [{ source: src.id, flow: flow.id }]
  const prevFlows = s.flows.slice(),
    prevPages = s.pages.slice()
  try {
    return s.bus.transaction(() => {
      s.saveFlow(flow)
      s.savePage(page, true, 0)
      spec.plugins = dependencies(spec, s.info('catalog'))
      return s.apps!.manage({ type: 'applicationDraft', id, revision: 0, spec })
    })
  } catch (e) {
    s.flows.splice(0, s.flows.length, ...prevFlows)
    s.pages.splice(0, s.pages.length, ...prevPages)
    throw e
  }
}
