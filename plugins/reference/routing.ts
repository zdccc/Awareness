import { z } from 'zod'
import { id, ref, type Schema, type OperationInfo } from './manifest'

export const field = z
  .string()
  .min(1)
  .max(96)
  .refine((k) => !(k in Object.prototype))
const path = z.array(field).min(1).max(16)
const scalar = z.union([z.string(), z.number(), z.boolean()])
const binding = z.union([z.strictObject({ path }), z.strictObject({ literal: scalar })])
const condition = z.discriminatedUnion('op', [
  z.strictObject({ path, op: z.literal('eq'), value: scalar }),
  z.strictObject({ path, op: z.literal('in'), value: z.array(scalar).min(1) }),
  z.strictObject({ path, op: z.enum(['gte', 'lt']), value: z.number() }),
])
const choice = z.union([id, z.literal('$skip')])
const outcome = z.union([choice, z.literal('$manual')])
const destination = z.union([outcome, z.literal('$model')])
const routing = z.strictObject({
  rules: z.array(z.strictObject({ id, all: z.array(condition).min(1), then: destination })),
  otherwise: destination,
  model: z
    .strictObject({
      instruction: z.string().trim().min(1),
      fields: z.array(path).min(1),
      choices: z.array(choice).min(1),
    })
    .optional(),
})
export const workflow = z.strictObject({
  id,
  routing: routing.optional(),
  steps: z
    .array(
      z.strictObject({
        branch: id.optional(),
        operation: ref,
        arguments: z.record(field, binding),
      })
    )
    .min(1),
})
type Workflow = z.infer<typeof workflow>
type ModelConfig = NonNullable<NonNullable<Workflow['routing']>['model']>
type Predicate = z.infer<typeof condition>
type Step = Workflow['steps'][number]
const answer = z.strictObject({ branch: outcome, reason: z.string().trim().min(1).max(500) })
type Candidate = Pick<OperationInfo, 'name' | 'description' | 'effect' | 'policy'> & {
  plugin: string
  version: string
}
export type ModelRequest = {
  instruction: string
  facts: { path: string[]; value: unknown }[]
  choices: { branch: string; operations: Candidate[] }[]
}
export type Decide = (request: ModelRequest, signal: AbortSignal) => Promise<unknown>

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function read(root: unknown, path: string[]): unknown {
  let value = root
  for (const part of path) {
    if (!record(value) || !Object.hasOwn(value, part)) throw Error('字段不存在 ' + path.join('.'))
    value = value[part]
  }
  return value
}

// 只把必填的、结构可确定的字段用于静态连线。插件的完整约束仍在运行时校验。
function property(schema: Schema, key: string): Schema {
  const fields = schema.properties
  if (!record(fields) || !Object.hasOwn(fields, key) || !record(fields[key]))
    throw Error('未声明字段 ' + key)
  return fields[key] as Schema
}
function required(schema: Schema): string[] {
  return z.array(z.string()).parse(schema.required ?? [])
}
function at(schema: Schema, path: string[]): Schema {
  for (const part of path) {
    const child = property(schema, part)
    if (!required(schema).includes(part)) throw Error('字段可能缺失 ' + path.join('.'))
    schema = child
  }
  return schema
}
function accepts(schema: Schema, value: unknown) {
  if (schema.type === 'integer') return Number.isInteger(value)
  return schema.type === typeof value
}
function compatible(from: Schema, to: Schema): boolean {
  if (!from.type || !to.type) return false
  if (from.type !== to.type) return from.type === 'integer' && to.type === 'number'
  if (from.type === 'array')
    return record(from.items) && record(to.items) && compatible(from.items as Schema, to.items as Schema)
  if (from.type !== 'object') return true
  if (required(to).some((k) => !required(from).includes(k))) return false
  for (const key of Object.keys(from.properties ?? {})) {
    if (!record(to.properties) || !Object.hasOwn(to.properties, key)) {
      if (to.additionalProperties === false) return false
    } else if (!compatible(property(from, key), property(to, key))) return false
  }
  return true
}

export function checkStep(step: Step, input: Schema, events: Schema[]) {
  for (const key of required(input))
    if (!Object.hasOwn(step.arguments, key)) throw Error('缺少处置参数 ' + key)
  for (const [key, expr] of Object.entries(step.arguments)) {
    if (!record(input.properties) || !Object.hasOwn(input.properties, key))
      throw Error('未声明的处置参数 ' + key)
    const target = property(input, key)
    if (
      'literal' in expr
        ? !accepts(target, expr.literal)
        : events.some((event) => !compatible(at(event, expr.path), target))
    )
      throw Error('处置参数类型不匹配 ' + key)
  }
}

export function checkRouting(flow: Workflow, events: Schema[]) {
  const route = flow.routing
  if (flow.steps.some((s) => !!s.branch !== !!route)) throw Error('分支名与路由必须同时声明')
  if (!route) return
  const { rules, otherwise, model } = route
  const destinations = [...rules.map((r) => r.then), otherwise]
  if (new Set(rules.map((r) => r.id)).size !== rules.length) throw Error('规则名重复')
  if (destinations.includes('$model') !== !!model) throw Error('模型路由与模型配置不匹配')
  if (model && new Set(model.choices).size !== model.choices.length) throw Error('模型分支重复')
  const branches = new Set(flow.steps.map((s) => s.branch!))
  const used = new Set([...destinations, ...(model?.choices ?? [])])
  for (const name of used)
    if (!name.startsWith('$') && !branches.has(name)) throw Error('未声明的分支 ' + name)
  for (const name of branches) if (!used.has(name)) throw Error('分支未被引用 ' + name)
  for (const event of events) {
    for (const rule of rules)
      for (const cond of rule.all) {
        const schema = at(event, cond.path)
        const values = cond.op === 'in' ? cond.value : [cond.value]
        if (values.some((v) => !accepts(schema, v))) throw Error('条件类型不匹配 ' + cond.path.join('.'))
      }
    for (const path of model?.fields ?? []) {
      const schema = at(event, path)
      if (
        schema.modelReadable !== true ||
        !['string', 'boolean', 'integer', 'number'].includes(String(schema.type))
      )
        throw Error('字段未开放给模型 ' + path.join('.'))
    }
  }
}
function matches(cond: Predicate, data: unknown) {
  const value = read(data, cond.path)
  switch (cond.op) {
    case 'eq':
      return cond.value === value
    case 'in':
      return cond.value.some((v) => v === value)
    case 'gte':
      return typeof value === 'number' && value >= cond.value
    case 'lt':
      return typeof value === 'number' && value < cond.value
  }
}
export function select(flow: Workflow, data: unknown) {
  const rule = flow.routing?.rules.find((r) => r.all.every((c) => matches(c, data)))
  return { rule: rule?.id, branch: rule?.then ?? flow.routing?.otherwise }
}
export function bind(step: Step, data: unknown) {
  return Object.fromEntries(
    Object.entries(step.arguments).map(([k, expr]) => [
      k,
      'literal' in expr ? expr.literal : read(data, expr.path),
    ])
  )
}

// 模型只选已编排的路径，处理函数、凭据、事件全文及参数映射均留在宿主。
export async function choose(
  model: ModelConfig,
  data: unknown,
  operations: (branch: string) => Candidate[],
  decide: Decide,
  timeoutMs: number
) {
  const choices = [...model.choices, '$manual'].map((branch) => ({
    branch,
    operations: operations(branch),
  }))
  const request = {
    instruction: model.instruction,
    facts: model.fields.map((path) => ({ path, value: read(data, path) })),
    choices,
  }
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(Error('timeout'))
        controller.abort()
      }, timeoutMs)
    })
    const result = answer.parse(
      await Promise.race([decide(structuredClone(request), controller.signal), deadline])
    )
    if (!choices.some((c) => c.branch === result.branch)) throw Error('分支不可选')
    return result
  } catch {
    return { branch: '$manual', reason: controller.signal.aborted ? '模型超时' : '模型失败或选择无效' }
  } finally {
    clearTimeout(timer)
  }
}
