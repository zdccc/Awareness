import {
  type Assessment,
  type Evidence,
  type Scenario,
  type Solution,
  type State,
  kinds,
} from '../../shared/model'
import type { PluginHost } from '../host'
import type { Knowledge, ScopeFacts } from './local-model'
export type Input = {
  kind: Scenario
  service: string
  version: string
  note: string
  impact: number
  id?: string
  order?: number
}

export type Investigation = {
  sid: string
  trigger: string
  solution: () => ScopeFacts
  records: () => Promise<Evidence[]>
  knowledge?: () => Promise<Knowledge>
}

// 每次运行只提供当前方案及其服务版本的只读能力，工具参数不可改变授权范围。
export async function assess(
  host: PluginHost,
  s: State,
  sol: Solution,
  trigger: string,
  now: number
): Promise<Assessment> {
  const services = sol.services.map((id) => s.services.find((v) => v.id === id)!)
  const rules = s.rules.filter((r) => r.enabled && sol.tags.includes(r.tag))
  const refs: Evidence[] = []
  async function collect(sources: Scenario[]) {
    const events = s.events.filter(
      (e) =>
        sources.includes(e.kind) &&
        e.outcome !== '范围不符' &&
        s.plugins[e.kind] &&
        e.solutions.includes(sol.id) &&
        services.some((v) => v.id === e.service && v.version === e.version)
    )
    const rows = await Promise.all(events.slice(0, 5).map((e) => host.call(e.kind, e)))
    refs.push(...rows)
    return rows
  }
  const result = await host.call('agent', {
    sid: sol.id,
    trigger,
    solution() {
      for (const v of services)
        refs.push({
          source: kinds.release,
          ref: v.ref,
          detail: v.name + ' ' + v.version + ' · ' + v.change,
        })
      return { name: sol.name, services, rules, floor: sol.floor, tags: sol.tags }
    },
    records: () => collect(['issue', 'report']),
    knowledge:
      s.plugins.wiki || s.plugins.kb
        ? async () => {
            const wiki = s.plugins.wiki
              ? await host.call('wiki', { id: 'W-' + sol.id, note: sol.intro })
              : undefined
            if (wiki) refs.push(wiki)
            return {
              available: !!wiki,
              intro: wiki?.detail ?? '',
              entries: await collect(['wiki', 'kb']),
            }
          }
        : undefined,
  })
  return {
    at: now,
    trigger,
    tags: [...sol.tags],
    level: result.level,
    priority: result.priority,
    reason: result.reason,
    gap: result.gap,
    rules: rules.map((x) => x.tag + ' · v' + x.version + ' · ' + x.description),
    version: services.map((v) => v.version).join(' / '),
    refs,
    state: '暂定',
    harness: result.harness,
  }
}
