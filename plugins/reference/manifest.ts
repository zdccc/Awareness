import { z } from 'zod'

// 可在编排器中独立解析的公开格式。这里只描述可组合能力，不携带处理函数和连接配置。
export const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,95}$/)
const text = z.string().trim().min(1)
export const meta = z.strictObject({
  apiVersion: z.literal(1),
  id,
  title: text,
  version: text,
})
export const ref = z.strictObject({ plugin: id, version: text, port: id, contract: id })
const data = z.strictObject({ contract: id, schema: z.record(z.string(), z.json()) })
const common = { name: id, description: text, output: data }
const event = z
  .strictObject({
    ...common,
    kind: z.literal('event'),
    push: z.boolean(),
    pull: z.boolean(),
  })
  .refine((p) => p.push || p.pull, '事件缺少交付方式')
const query = z.strictObject({
  ...common,
  kind: z.literal('query'),
  input: data,
  read: z.literal(true),
})
const operation = z
  .strictObject({
    ...common,
    kind: z.literal('operation'),
    input: data,
    submit: z.literal(true),
    policy: z.enum(['auto', 'review', 'deny']),
    mode: z.enum(['sync', 'async']),
    effect: z.enum(['none', 'write']),
    preview: z.boolean(),
    lookup: z.boolean(),
    receiptQuery: id.optional(),
    cancel: z.boolean(),
  })
  .refine((p) => (p.mode === 'async' ? p.lookup : !p.cancel), '执行方式与跟踪能力不兼容')

export const pluginManifest = z
  .discriminatedUnion('kind', [
    meta.extend({
      kind: z.literal('source'),
      ports: z.array(z.discriminatedUnion('kind', [event, query])).min(1),
    }),
    meta.extend({
      kind: z.literal('process'),
      ports: z.array(operation).min(1),
      receiptQueries: z.array(query).optional(),
    }),
  ])
  .refine((d) => new Set(d.ports.map((p) => p.name)).size === d.ports.length, '能力名重复')

export type PluginManifest = z.infer<typeof pluginManifest>
export type Capability = PluginManifest['ports'][number]
export type OperationInfo = Extract<Capability, { kind: 'operation' }>
export type Schema = Capability['output']['schema']
