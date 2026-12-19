import {
  mapFields,
  visualFlow,
  ensure,
  type Catalog,
  type Page,
  type Question,
  type Row,
  type Widget,
} from '../../shared/platform'

// 离线生成适配器只参考已启用的能力与页面模板，不执行用户输入的程序。
type Brief = { kind: 'page' | 'flow'; catalog: Catalog; templates: Page[]; tags: string[] }
function match(prompt: string, title: string) {
  let n = 0
  for (let i = 1; i < title.length; i++) if (prompt.includes(title.slice(i - 1, i + 1))) n++
  return n
}
function label(prompt: string, fallback: string) {
  return prompt.match(/[「“"](.{1,28}?)[」”"]/)?.[1] ?? fallback
}
export function design(request: Extract<Question, { prompt: string }>) {
  const { prompt } = request
  if (request.kind === 'summary') {
    const { total, sample } = request.context as { total: number; sample: Row[] }
    if (!total) return '当前筛选范围内没有记录。'
    const top = sample.map((s) => Object.values(s).slice(0, 2).join(' · ')).join('，')
    return (
      '当前范围内共 ' +
      total +
      ' 条记录。前 ' +
      sample.length +
      ' 条为 ' +
      top +
      '。建议先复核影响较高或仍待确认的事项。'
    )
  }
  const { catalog: c, templates, kind, tags } = request.context as Brief
  if (kind === 'flow') {
    const ops = [...c.workflows, ...c.actions]
    const hits = ops.map((op) => ({ op, score: match(prompt, op.title) })).filter((x) => x.score > 0)
    const best = hits.sort((a, b) => b.score - a.score)[0]?.op
    ensure(best, '请在描述中指定一个已登记的动作或流程名称')
    const targets = hits
      .map((x) => x.op)
      .filter((o) => Object.keys(o.fields).every((k) => best.fields[k]?.type === o.fields[k].type))
      .slice(0, 6)
    targets.sort((a, b) => prompt.indexOf(a.title.slice(-2)) - prompt.indexOf(b.title.slice(-2)))
    const flow = visualFlow('preview', label(prompt, best.title + '流程'))
    flow.fields = best.fields
    flow.mode = /固定|顺序|可视化/.test(prompt) ? 'graph' : 'model'
    flow.instructions = prompt
    flow.policy = 'review'
    flow.steps = targets.map((op, i) => ({
      id: 'step' + i,
      target: op.id,
      when:
        /高影响|高风险/.test(prompt) && 'severity' in flow.fields && i === targets.length - 1
          ? 'urgent'
          : 'always',
      args: mapFields(flow.fields, op.fields),
    }))
    return flow
  }
  const template = templates.sort((a, b) => match(prompt, b.title) - match(prompt, a.title))[0]
  const tag = tags.find((t) => prompt.includes(t))
  const queries = c.queries.slice().sort((a, b) => match(prompt, b.title) - match(prompt, a.title))
  const widgets: Widget[] = []
  const add = (w: Widget) => widgets.push({ ...w, id: 'tile' + widgets.length })
  let main = queries[0]?.id
  if (template && match(prompt, template.title.replace(/看板|页面/g, '')) > 0) {
    main = template.widgets.find((w) => w.query)?.query ?? main
    for (const w of template.widgets) {
      if (w.view === 'ui.button') continue
      if (w.view === 'ui.line' && !/趋势|变化|月|天/.test(prompt)) continue
      if (w.view === 'ui.table' && /所有|全部/.test(prompt)) add({ ...w, filter: '', title: '全部记录' })
      else add(w)
    }
  } else {
    const q = queries[0]
    ensure(q, '未启用数据接口')
    add({ id: 'total', title: '记录总数', width: 1, view: 'ui.metric', query: q.id })
    const key = Object.keys(q.fields).find(
      (k) => q.fields[k].type === 'string' && prompt.includes(q.fields[k].title)
    )
    if (key)
      add({
        id: 'group',
        title: q.fields[key].title + '分布',
        view: 'ui.bars',
        field: key,
        width: 2,
        query: q.id,
      })
    add({ id: 'list', title: q.title, width: 3, view: 'ui.table', query: q.id })
  }
  if (/摘要|建议|简报|AI/i.test(prompt) && main)
    add({ id: 'summary', title: 'AI 摘要与建议', query: main, view: 'ui.summary', width: 3 })
  for (const w of widgets)
    if (tag && c.queries.find((q) => q.id === w.query)?.input?.tag) w.params = { tag }
  return {
    title: label(
      prompt,
      (tag ?? '') +
        (template && template.widgets[0]?.query === main
          ? template.title
          : (queries[0]?.title ?? '数据') + '看板')
    ),
    widgets,
  }
}
