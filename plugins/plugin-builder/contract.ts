import { z } from 'zod'
import { ensure, validKey, validateFields } from '../../shared/platform'

const title = z.string().trim().min(1).max(100)
const fields = z
  .record(
    z.string().refine(validKey),
    z.strictObject({
      title,
      type: z.enum(['string', 'number', 'boolean']),
      optional: z.boolean().optional(),
      modelReadable: z.boolean().optional(),
    })
  )
  .refine((obj) => Object.keys(obj).length > 0 && Object.keys(obj).length <= 40)
const meta = {
  id: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,45}$/)
    .refine(validKey),
  title,
  description: z.string().trim().min(1).max(500),
  fields,
}
const queryPort = z.strictObject({
  id: z.string().refine(validKey),
  title,
  fields,
  input: fields.optional(),
})
export const registration = z.strictObject({
  id: meta.id,
  title,
  description: meta.description,
  version: z.string(),
  network: z.boolean().optional(),
  kind: z.enum(['source', 'process']),
  sources: z
    .array(
      z.strictObject({
        id: meta.id,
        title,
        topic: z
          .string()
          .refine(validKey)
          .refine((t) => !t.startsWith('platform.')),
        fields,
        pollable: z.boolean(),
      })
    )
    .max(1),
  queries: z.array(queryPort).max(12),
  workflows: z
    .array(
      z.strictObject({
        id: meta.id,
        title,
        policy: z.enum(['review', 'deny']),
        fields,
        output: fields,
        receiptQuery: z.string().refine(validKey).optional(),
      })
    )
    .max(1)
    .optional(),
})
const codeMeta = {
  ...meta,
  mode: z.literal('typescript'),
  network: z.boolean(),
  queries: z.array(queryPort),
}
export const definition = z.union([
  z.strictObject({
    ...codeMeta,
    kind: z.literal('source'),
    topic: z.string().optional(),
    pollable: z.boolean(),
  }),
  z.strictObject({
    ...codeMeta,
    kind: z.literal('process'),
    policy: z.enum(['review', 'deny']),
    output: fields,
    receiptQuery: z.string().optional(),
  }),
  z.strictObject({
    ...meta,
    kind: z.literal('source'),
    mode: z.enum(['events', 'http']),
    topic: z
      .string()
      .refine(validKey)
      .refine((t) => !t.startsWith('platform.')),
    queryTitle: title,
  }),
  z.strictObject({
    ...meta,
    kind: z.literal('process'),
    mode: z.enum(['ledger', 'http']),
    policy: z.enum(['review', 'deny']),
    output: fields.optional(),
  }),
])
export type Spec = z.infer<typeof definition>
export type Release = Spec & { version: string }
export type Checks = {
  assertions: number
  covered: string[]
  session: string
  tools: string[]
  attempts: number
  model: string
}
export type Code = { source: string; tests: string }
export type Proposal = {
  reply: string
  draft: Spec | null
  base: number
  affected: string[]
  ticket?: string
  code?: Code
  checks?: Checks
}
export type Revision = { seq: number; plugin: Release }
export type Remote = { url: string; branch: string }
export type Snapshot = {
  history: Revision[]
  remote: Remote | null
  pending: number
  commit: string
  problem: string
}
export type Message = { role: 'user' | 'assistant'; text: string }
import type {
  AskUserQuestionItem,
  AskUserQuestionAnswerItem,
} from '@deepseek-ai/dsh-user-questions/types'
export type Questions = { key: string; items: AskUserQuestionItem[] }
export type Answers = AskUserQuestionAnswerItem[]
export type Workspace = {
  permission?: string
  preset?: string
  pending?: Questions
  id: string
  kind: 'source' | 'process' | 'auto'
  target: string
  model: string
  updated: number
  messages: Message[]
  files: { name: string; size: number }[]
  activity: string[]
  busy: boolean
  error?: string
  proposal?: Proposal
  deployed?: string
}
const id = z.string().uuid()
export const uploadLimit = 1024 ** 3
export const filename = z
  .string()
  .trim()
  .min(1)
  .max(140)
  .refine((s) => !s.startsWith('.') && !/[\\/\x00-\x1f\x7f]/.test(s))
export const turn = z.strictObject({
  type: z.literal('chat'),
  id,
  model: z.string().min(1).max(500),
  text: z.string().trim().min(1).max(12000),
  auto: z.boolean().default(false),
})
export const remote = z.strictObject({
  url: z
    .string()
    .trim()
    .regex(
      /^(?:https:\/\/github\.com\/|git@github\.com:)[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/
    ),
  branch: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,99}$/)
    .refine(
      (v) =>
        v !== 'HEAD' &&
        !v.includes('..') &&
        v.split('/').every((s) => s && !s.startsWith('.') && !s.endsWith('.') && !s.endsWith('.lock'))
    ),
})
export const command = z.discriminatedUnion('type', [
  turn,
  z.strictObject({
    type: z.literal('answer'),
    id,
    key: z.string().uuid(),
    answers: z.array(
      z.strictObject({
        id: z.string(),
        selected: z.array(z.string()),
        custom: z.string().max(12000).optional(),
      })
    ),
  }),
  z.strictObject({ type: z.literal('code'), seq: z.number().int().positive() }),
  z.strictObject({
    type: z.literal('open'),
    kind: z.enum(['source', 'process', 'auto']),
    target: z.string().default(''),
  }),
  z.strictObject({ type: z.literal('workspace'), id }),

  z.strictObject({ type: z.literal('workspaces') }),
  z.strictObject({ type: z.literal('close'), id }),
  z.strictObject({ type: z.literal('stop'), id }),

  z.strictObject({ type: z.literal('remove'), id, name: filename }),
  z.strictObject({ type: z.literal('status') }),
  z.strictObject({ type: z.literal('sync') }),
  z.strictObject({ type: z.literal('configure'), remote: remote.nullable() }),
  z.strictObject({
    type: z.literal('deploy'),
    id,
    ticket: z.string().uuid(),
    base: z.number().int().nonnegative(),
    affected: z.array(z.string()).optional(),
  }),
])

export function checkSpec(spec: Spec, prior?: Release) {
  validateFields(spec.fields)
  if (spec.mode === 'typescript') {
    const ids = new Set([spec.id])
    for (const q of spec.queries) {
      ensure(
        !ids.has(q.id) && q.id.startsWith(spec.id + '.'),
        '查询 ID 必须唯一且以 ' + spec.id + '. 开头'
      )
      ids.add(q.id)
      validateFields(q.fields)
      if (q.input) validateFields(q.input)
    }
    if (spec.kind === 'process' && spec.receiptQuery)
      ensure(
        spec.queries.some((q) => q.id === spec.receiptQuery),
        '回执查询未声明'
      )
  }
  if (spec.kind === 'process') {
    ensure(
      spec.mode === 'ledger' ? !spec.output : !!spec.output,
      '本地登记由平台生成回执，HTTP 流程必须声明输出'
    )
    if (spec.output) validateFields(spec.output)
  }
  if (prior) {
    ensure(
      prior.id === spec.id &&
        prior.kind === spec.kind &&
        (prior.mode === spec.mode || spec.mode === 'typescript'),
      '更新不允许修改插件 ID、类型或接入方式'
    )
    if (spec.mode === 'typescript') {
      const priorQueries =
        prior.mode === 'typescript'
          ? prior.queries
          : prior.kind === 'source' || prior.mode === 'ledger'
            ? [{ id: prior.id + '.records', fields: prior.fields, input: undefined }]
            : []
      for (const old of priorQueries) {
        const q = spec.queries.find((q) => q.id === old.id)
        ensure(q, '不能移除已发布的查询 ' + old.id)
        compatible(old.fields, q.fields)
        compatible(old.input ?? {}, q.input ?? {})
      }
      if (prior.kind === 'process' && spec.kind === 'process') {
        const receipt =
          prior.mode === 'typescript'
            ? prior.receiptQuery
            : prior.mode === 'ledger'
              ? prior.id + '.records'
              : undefined
        if (receipt) ensure(spec.receiptQuery === receipt, '不能移除已有回执接口')
        if (prior.mode === 'ledger')
          compatible({ summary: { title: '回执', type: 'string' } }, spec.output)
      }
    }
    if (prior.kind === 'source' && spec.kind === 'source')
      ensure(prior.topic === spec.topic, '更新不允许改变已发布的事件主题')
    if (prior.kind === 'process' && spec.kind === 'process') {
      ensure(prior.policy !== 'deny' || spec.policy === 'deny', '更新不允许放宽拒绝策略')
      if (prior.output && spec.output) compatible(prior.output, spec.output)
    }
    compatible(prior.fields, spec.fields)
  }
}
function compatible(old: Spec['fields'], next: Spec['fields']) {
  for (const [k, f] of Object.entries(old)) {
    const n = next[k]
    ensure(
      n && n.type === f.type && !!n.optional === !!f.optional,
      '已发布字段不能删除或改变类型和必填性 ' + k
    )
    ensure(f.modelReadable || !n.modelReadable, '不能扩大已发布字段的模型可读范围 ' + k)
  }
  for (const [k, f] of Object.entries(next)) ensure(old[k] || f.optional, '新增字段必须可选 ' + k)
}
