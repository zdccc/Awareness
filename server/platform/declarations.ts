import { pluginManifest } from '../../plugins/reference/manifest'
import type { Bundle } from './registry'
import type { Fields } from '../../shared/platform'
function data(contract: string, fields: Fields, array = false) {
  const row = {
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(fields).map(([k, f]) => [
        k,
        {
          type: f.type,
          title: f.title,
          ...(f.values ? { enum: f.values } : {}),
          ...(f.type === 'string' ? { maxLength: 8000, ...(!f.optional ? { minLength: 1 } : {}) } : {}),
          modelReadable: f.modelReadable === true,
        },
      ])
    ),
    required: Object.keys(fields).filter((k) => !fields[k].optional),
    additionalProperties: false,
  }
  return { contract, schema: array ? { type: 'array', items: row } : row }
}
export function manifests(b: Bundle, role?: string) {
  const meta = { apiVersion: 1, title: b.title, version: b.version }
  const result = []
  const sources = [
    ...(b.sources ?? []).map((s) => ({
      name: s.id,
      kind: 'event',
      description: s.title,
      push: true,
      pull: !!s.poll,
      output: data(s.id + '.v1', s.fields),
    })),
    ...(b.queries ?? []).map((q) => ({
      name: q.id,
      kind: 'query',
      description: q.title,
      read: true,
      input: data(q.id + '.in.v1', q.input ?? {}),
      output: data(q.id + '.out.v1', q.fields, true),
    })),
  ]
  if (role !== 'process' && sources.length)
    result.push(pluginManifest.parse({ ...meta, id: b.id + '.source', kind: 'source', ports: sources }))
  const operations = [...(b.actions ?? []), ...(b.workflows ?? [])].map((o) => ({
    name: o.id,
    kind: 'operation',
    description: o.title,
    input: data(o.id + '.in.v1', o.fields),
    output: data(o.id + '.out.v1', o.output),
    policy: o.policy,
    effect: o.effect ?? 'write',
    mode: 'sync',
    preview: false,
    submit: true,
    lookup: !!o.receiptQuery,
    ...(o.receiptQuery ? { receiptQuery: o.receiptQuery } : {}),
    cancel: false,
  }))
  if (operations.length)
    result.push(
      pluginManifest.parse({
        ...meta,
        id: b.id + '.process',
        kind: 'process',
        ports: operations,
        ...(role === 'process' && sources.length ? { receiptQueries: sources } : {}),
      })
    )
  return result
}
