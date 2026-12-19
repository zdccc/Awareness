import { queryIds, type Fields, type StudioData } from './platform'
import type { AppSpec } from './applications'

export function compatible(source: Fields, expected: Fields) {
  return Object.entries(expected).every(([id, f]) => {
    const from = source[id]
    if (!from) return !!f.optional
    return (
      from.type === f.type &&
      (!from.optional || f.optional) &&
      (!f.values || (!!from.values && from.values.every((x) => f.values!.includes(x))))
    )
  })
}
export function dependencies(spec: AppSpec, d: StudioData) {
  const used = new Set<string>()
  function add(id?: string) {
    if (!id || used.has(id)) return
    used.add(id)
    const flow = d.flows.find((f) => f.id === id)
    if (flow?.lookup) add(flow.lookup)
    if (flow) queryIds(flow).forEach(add)
    flow?.steps.forEach((s) => add(s.target))
  }
  for (const id of spec.pages) {
    const p = d.pages.find((x) => x.id === id)?.published
    for (const w of p?.widgets ?? []) {
      add(w.view)
      add(w.query)
      add(w.target)
    }
  }
  for (const id of spec.agents) {
    add(id)
    const a = d.agents.find((a) => a.id === id)
    a?.topics.forEach((t) => add(d.catalog.sources.find((s) => s.topic === t)?.id))
    a?.queries.forEach(add)
    a?.flows.forEach(add)
  }
  for (const link of spec.bindings ?? []) {
    add(link.source)
    add(link.flow)
  }
  return d.packages
    .filter((p) => Object.values(p.capabilities).some((keys) => keys.some((k) => used.has(k))))
    .map((p) => p.id)
}
