import { followRisk, type RiskPlan } from '../../plugins/workflow-runtime/risk'
import type { Context } from '@deepseek-ai/cordis'
import { type Action, kinds, type PluginId, type Scenario, type Solution } from '../../shared/model'
import { agent } from './agent'

function source(plugin: Scenario) {
  return (_: Context, input: { id: string; note: string }) => ({
    ref: input.id,
    source: kinds[plugin],
    detail: input.note,
  })
}
function submit(plugin: Action) {
  return (_: Context, input: { id: number }) => ({
    external: 'MOCK-' + plugin.slice(0, 2).toUpperCase() + '-' + input.id,
  })
}
function inventory(_: Context, { solutions, service }: { solutions: Solution[]; service: string }) {
  return solutions.filter((s) => s.services.includes(service)).map((s) => s.id)
}
function flow(ctx: Context, input: RiskPlan) {
  return (ctx.get('awarenessRiskFlow') ?? followRisk)(input)
}

// 每个注册项单独挂载到 Cordis。数据源和处置端可分别替换实现。
export const handlers = {
  release: source('release'),
  report: source('report'),
  issue: source('issue'),
  wiki: source('wiki'),
  kb: source('kb'),
  inventory,
  agent,
  flow,
  material: submit('material'),
  audit: submit('audit'),
  ticket: submit('ticket'),
} satisfies Record<PluginId, (ctx: Context, input: never) => unknown>
export type InputOf<K extends PluginId> = Parameters<(typeof handlers)[K]>[1]
export type OutputOf<K extends PluginId> = Awaited<ReturnType<(typeof handlers)[K]>>
