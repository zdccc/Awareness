import { ensure, type Operation } from '../../shared/platform'
import { designPlugins } from '../../shared/page-design'
import type { Studio } from './studio'

// 仅提供声明和工作流结构，不带事件样本、运行记录、凭据或插件实现。
export function designContext(studio: Studio, ids: string[], flowIds: string[]) {
  const registry = studio.registry
  const plugins = designPlugins(registry.describe()).filter((p) => ids.includes(p.id))
  const flows = studio.allFlows().filter((f) => flowIds.includes(f.id) && studio.effective(f) !== 'deny')
  ensure(
    plugins.length === ids.length && flows.length === flowIds.length,
    '插件或工作流已变更，请重新选择上下文'
  )
  const included = ({ id }: { id: string }) => ids.includes(registry.owner(id) ?? '')
  const all = registry.catalog()
  const contract = (o: Operation) => ({
    id: o.id,
    title: o.title,
    fields: o.fields,
    output: o.output,
    policy: studio.effective(o),
    receiptQuery: o.receiptQuery,
  })
  const catalog = {
    sources: all.sources
      .filter(included)
      .map(({ id, title, topic, fields }) => ({ id, title, topic, fields })),
    queries: all.queries
      .filter(included)
      .map(({ id, title, fields, input }) => ({ id, title, fields, input })),
    workflows: all.workflows
      .filter(included)
      .filter((o) => o.id !== 'response.request' && studio.effective(o) !== 'deny')
      .map(contract),
    actions: all.actions.filter(included).map(contract),
    views: all.views.filter((v) => v.kind !== 'summary' || studio.canDraft?.()),
  }
  return {
    catalog,
    plugins: plugins.map(({ id, title, version, description, capabilities: c }) => ({
      id,
      title,
      version,
      description,
      sources: c.sources,
      queries: c.queries,
      workflows: c.workflows,
      actions: c.actions,
    })),
    flows: flows.map((f) => ({
      ...contract(f),
      inputFrom: f.inputFrom,
      mode: f.mode,
      lookup: f.lookup,
      nodes: f.nodes?.map((n) => ({
        kind: n.kind,
        title: n.title,
        variable: n.variable,
        type: n.type,
        ...(n.kind === 'query'
          ? { query: n.query, column: n.column }
          : n.kind === 'model'
            ? { queries: n.tools }
            : {}),
      })),
      steps: f.steps.map((s) => ({ target: s.target, when: s.when, after: s.after })),
    })),
  }
}
