import { z } from 'zod'

export type Call = { signal: AbortSignal; traceId: string }
export type Model = { contract: string; schema: z.ZodType }
type Output = { description: string; output: Model }
type InputOutput = Output & { input: Model }

// 事件端口只提供来源事实。插件 ID、端口名与契约由宿主写入。
const text = z.string().trim().min(1)
const instant = z.iso.datetime({ offset: true })
const change = z.strictObject({ key: text, revision: text, occurredAt: instant, data: z.json() })
export type Change = z.infer<typeof change>
export type EventItem = Change & { plugin: string; port: string; contract: string }
export type Ack =
  | { status: 'accepted' | 'duplicate'; observationId: string }
  | { status: 'conflict' | 'retry'; reason: string }
export type Batch<T> = { items: T[]; nextCursor?: string }
type Pull = (cursor: string | undefined, call: Call) => Promise<Batch<Change>>
type Subscribe = (
  emit: (item: Change) => Promise<Ack>,
  call: Call
) => Promise<() => void | Promise<void>>
export type EventPort = Output & { kind: 'event' } & (
    { pull: Pull; subscribe?: Subscribe } | { pull?: Pull; subscribe: Subscribe }
  )

// 数据结构由插件声明，分页、新鲜度和缺口用统一外层表示。
const page = { data: z.json(), asOf: instant, revision: text.optional(), nextCursor: text.optional() }
const result = z.discriminatedUnion('status', [
  z.strictObject({ ...page, status: z.literal('ok') }),
  z.strictObject({ ...page, status: z.literal('partial'), gaps: z.array(text).min(1) }),
  z.strictObject({
    status: z.enum(['denied', 'unavailable', 'not_found', 'revision_missing']),
    reason: text,
  }),
])
export type QueryResult = z.infer<typeof result>
export type QueryPort = InputOutput & {
  kind: 'query'
  read: (input: unknown, call: Call) => Promise<QueryResult>
}
export type SourcePort = EventPort | QueryPort

export type Submit = Call & { idempotencyKey: string }
const receipt = z.discriminatedUnion('state', [
  z.strictObject({ state: z.enum(['accepted', 'running']), externalId: text }),
  z.strictObject({ state: z.literal('completed'), externalId: text.optional(), output: z.json() }),
  z.strictObject({ state: z.literal('not_accepted'), reason: text }),
  z.strictObject({ state: z.literal('failed'), externalId: text.optional(), reason: text }),
  z.strictObject({ state: z.literal('cancelled'), externalId: text }),
  z.strictObject({ state: z.literal('unknown'), reason: text }),
])
export type Receipt = z.infer<typeof receipt>
const preview = z.strictObject({ summary: text, scope: z.array(text) })
export type Operation = InputOutput & {
  kind: 'operation'
  policy: 'auto' | 'review' | 'deny'
  mode: 'sync' | 'async'
  effect: 'none' | 'write'
  preview?: (input: unknown, call: Call) => Promise<z.infer<typeof preview>>
  submit: (input: unknown, call: Submit) => Promise<Receipt>
  // 超时可能连外部单号都没有，此时用同一个幂等键核实。
  lookup?: (externalId: string | undefined, call: Submit) => Promise<Receipt>
  cancel?: (externalId: string, call: Submit & { cancelKey: string; reason: string }) => Promise<Receipt>
}
export type Port = SourcePort | Operation

export function validatePort(p: Port) {
  text.parse(p.description)
  const optional =
    p.kind === 'event'
      ? [p.pull, p.subscribe]
      : p.kind === 'operation'
        ? [p.preview, p.lookup, p.cancel]
        : []
  if (optional.some((fn) => fn !== undefined && typeof fn !== 'function'))
    throw Error('插件能力必须由函数实现')
  if (p.kind === 'event') {
    if (typeof p.pull !== 'function' && typeof p.subscribe !== 'function')
      throw Error('事件缺少采集实现')
  } else if (p.kind === 'query') {
    if (typeof p.read !== 'function') throw Error('查询缺少读取实现')
  } else {
    if (
      !['auto', 'review', 'deny'].includes(p.policy) ||
      !['sync', 'async'].includes(p.mode) ||
      !['none', 'write'].includes(p.effect) ||
      typeof p.submit !== 'function'
    )
      throw Error('处置契约不完整')
    if (p.mode === 'async' && typeof p.lookup !== 'function') throw Error('异步处置需要查单实现')
    if (p.cancel && p.mode !== 'async') throw Error('仅异步处置允许申请取消')
  }
}

export function features(p: Port) {
  switch (p.kind) {
    case 'event':
      return { push: !!p.subscribe, pull: !!p.pull }
    case 'query':
      return { read: true }
    case 'operation':
      return {
        submit: true,
        policy: p.policy,
        mode: p.mode,
        effect: p.effect,
        preview: !!p.preview,
        lookup: !!p.lookup,
        cancel: !!p.cancel,
      }
  }
}

export function normalize(plugin: string, port: string, p: EventPort, raw: Change): EventItem {
  const item = change.parse(raw)
  p.output.schema.parse(item.data)
  return { ...item, plugin, port, contract: p.output.contract }
}

export async function query(p: QueryPort, input: unknown, call: Call): Promise<QueryResult> {
  const params = p.input.schema.parse(input)
  call.signal.throwIfAborted()
  let raw: QueryResult
  try {
    raw = await p.read(params, call)
  } catch {
    call.signal.throwIfAborted()
    return { status: 'unavailable', reason: '读取来源失败' }
  }
  const value = result.parse(raw)
  if ('data' in value) p.output.schema.parse(value.data)
  return value
}

function checkedReceipt(p: Operation, value: unknown, externalId?: string) {
  const r = receipt.parse(value)
  if (p.mode === 'sync' && (r.state === 'accepted' || r.state === 'running'))
    throw Error('同步操作需返回最终结果')
  if (externalId && 'externalId' in r && r.externalId && externalId !== r.externalId)
    throw Error('回执单号不匹配')
  if (r.state === 'completed') p.output.schema.parse(r.output)
  return r
}

// 只有宿主执行器在完成授权后才使用这些处理函数。插件返回的状态不代表审批结果。
export function executor(p: Operation, check = () => {}) {
  return {
    preview:
      p.preview &&
      (async (input: unknown, call: Call) => {
        check()
        call.signal.throwIfAborted()
        return preview.parse(await p.preview!(p.input.schema.parse(input), call))
      }),
    async submit(input: unknown, call: Submit): Promise<Receipt> {
      const params = p.input.schema.parse(input)
      text.parse(call.idempotencyKey)
      check()
      call.signal.throwIfAborted()
      try {
        return checkedReceipt(p, await p.submit(params, call))
      } catch (e) {
        if (p.effect === 'none' && p.mode === 'sync') throw e
        // 可能已送达。网络异常、无法解析的回执都不能证明对方没有受理。
        return { state: 'unknown', reason: '缺少有效受理回执，请核实原请求' }
      }
    },
    lookup:
      p.lookup &&
      (async (externalId: string | undefined, call: Submit): Promise<Receipt> => {
        text.parse(call.idempotencyKey)
        check()
        call.signal.throwIfAborted()
        return checkedReceipt(p, await p.lookup!(externalId, call), externalId)
      }),
    cancel:
      p.cancel &&
      (async (
        externalId: string,
        call: Submit & { cancelKey: string; reason: string }
      ): Promise<Receipt> => {
        text.parse(externalId)
        text.parse(call.idempotencyKey)
        text.parse(call.cancelKey)
        text.parse(call.reason)
        if (call.cancelKey === call.idempotencyKey) throw Error('取消申请需要独立编号')
        check()
        call.signal.throwIfAborted()
        try {
          return checkedReceipt(p, await p.cancel!(externalId, call), externalId)
        } catch {
          return { state: 'unknown', reason: '取消结果待核实' }
        }
      }),
  }
}
