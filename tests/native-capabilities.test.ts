import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { Catalog } from '../plugins/reference/protocol'
import type {
  Ack,
  Change,
  EventItem,
  Operation,
  QueryPort,
  EventPort,
} from '../plugins/reference/capabilities'

const call = { traceId: 'test', signal: new AbortController().signal }
const meta = { apiVersion: 1 as const, id: 'test', title: '契约验证', version: '1.0.0' }
const asOf = '2026-01-01T01:00:00Z'
const input = { contract: 'request.v1', schema: z.strictObject({ service: z.string() }) }
const output = { contract: 'result.v1', schema: z.array(z.string()) }
const change: Change = { key: 'event-7', revision: '1', occurredAt: asOf, data: ['s1'] }
const context = { ...call, idempotencyKey: 'submission-17' }

test('只查询的来源区分空页、数据缺口、来源不可用与格式错误', async () => {
  const c = new Catalog()
  const membership: QueryPort = {
    kind: 'query',
    description: '按服务查归属',
    input,
    output,
    async read(raw) {
      switch (input.schema.parse(raw).service) {
        case 'offline':
          throw Error('连接中断')
        case 'access':
          return { status: 'denied', reason: '超出范围' }
        case 'bad':
          return { status: 'ok', data: [3], asOf }
        case 's1':
          return { status: 'partial', data: ['a'], asOf, revision: 'r3', gaps: ['清单尚未同步完整'] }
        default:
          return { status: 'ok', data: [], asOf }
      }
    },
  }
  c.register({ ...meta, kind: 'source', ports: { membership } })
  const read = (service: string) => c.read(meta.id, 'membership', { service }, call)
  assert.deepEqual(await read('other'), { status: 'ok', data: [], asOf })
  assert.equal((await read('s1')).status, 'partial')
  assert.equal((await read('offline')).status, 'unavailable')
  assert.equal((await read('access')).status, 'denied')
  await assert.rejects(read('bad'))
  await assert.rejects(c.pull(meta.id, 'membership', undefined, call))
})

test('纯推送端口按声明校验来源与内容，确认结果传回上游，退订后拒绝投递', async () => {
  const c = new Catalog()
  let push!: (row: Change) => Promise<Ack>
  let stopped = 0
  const port: EventPort = {
    kind: 'event',
    description: '变更',
    output,
    async subscribe(emit) {
      push = emit
      return () => {
        stopped++
      }
    },
  }
  c.register({ ...meta, kind: 'source', ports: { changed: port } })
  const seen: EventItem[] = []
  const stop = await c.subscribe(
    meta.id,
    'changed',
    async (item) => {
      seen.push(item)
      return { status: 'accepted', observationId: 'obs-1' }
    },
    call
  )
  assert.deepEqual(await push(change), { status: 'accepted', observationId: 'obs-1' })
  assert.deepEqual(seen, [{ ...change, plugin: meta.id, port: 'changed', contract: output.contract }])
  await assert.rejects(push({ ...change, data: [5] }))
  await assert.rejects(push({ ...change, plugin: 'other' } as Change))
  await assert.rejects(c.pull(meta.id, 'changed', undefined, call))
  await stop()
  await stop()
  assert.equal(stopped, 1)
  await assert.rejects(push(change))
  assert.equal(seen.length, 1)
})

test('推送和补拉产生相同的事件标识，非空批次必须推进游标', async () => {
  const c = new Catalog()
  let pushed: EventItem | undefined
  c.register({
    ...meta,
    kind: 'source',
    ports: {
      updated: {
        kind: 'event',
        description: '变更',
        output,
        async subscribe(emit) {
          await emit(change)
          return () => {}
        },
        async pull() {
          return { items: [change], nextCursor: '7' }
        },
      },
    },
  })
  const stop = await c.subscribe(
    meta.id,
    'updated',
    async (item) => {
      pushed = item
      return { status: 'accepted', observationId: 'obs-1' }
    },
    call
  )
  const page = await c.pull(meta.id, 'updated', undefined, call)
  assert.deepEqual(page.items[0], pushed)
  await assert.rejects(c.pull(meta.id, 'updated', page.nextCursor, call), /游标/)
  await stop()
})

const base: Operation = {
  kind: 'operation',
  description: '生成材料清单',
  input,
  output,
  policy: 'auto',
  mode: 'sync',
  effect: 'none',
  async submit() {
    return { state: 'completed', output: ['报告'] }
  },
}

test('同步结果校验、异步查单约束与卸载后拒绝调用', async () => {
  const c = new Catalog()
  assert.throws(
    () => c.register({ ...meta, kind: 'process', ports: { work: { ...base, mode: 'async' } } }),
    /查单/
  )
  const dispose = c.register({
    ...meta,
    kind: 'process',
    ports: {
      work: base,
      malformed: {
        ...base,
        async submit() {
          return { state: 'completed', output: 42 }
        },
      },
      mismatch: {
        ...base,
        async submit() {
          return { state: 'accepted', externalId: 'job-1' }
        },
      },
    },
  })
  const h = c.process(meta.id, 'work')
  const params = { service: 's1' }
  assert.deepEqual(await h.submit(params, context), { state: 'completed', output: ['报告'] })
  await assert.rejects(h.submit({}, context))
  await assert.rejects(c.process(meta.id, 'malformed').submit(params, context))
  await assert.rejects(c.process(meta.id, 'mismatch').submit(params, context))
  dispose()
  await assert.rejects(h.submit(params, context))
})

test('受理后丢失回执，用原幂等键查单，取消使用独立编号', async () => {
  const c = new Catalog()
  const requests: string[] = []
  const accept: Operation = {
    ...base,
    mode: 'async',
    effect: 'write',
    policy: 'review',
    async submit(_, ctx) {
      requests.push(ctx.idempotencyKey)
      throw Error('对方已建单，连接中断')
    },
    async lookup(_id, ctx) {
      if (!requests.includes(ctx.idempotencyKey)) return { state: 'unknown', reason: '暂未查到' }
      return { state: 'running', externalId: 'T7' }
    },
    async cancel(externalId) {
      return { state: 'cancelled', externalId }
    },
  }
  c.register({ ...meta, kind: 'process', ports: { work: accept } })
  const h = c.process(meta.id, 'work')
  const first = await h.submit({ service: 's1' }, context)
  assert.equal(first.state, 'unknown')
  assert.equal((await h.lookup!(undefined, { ...context, idempotencyKey: 'other' })).state, 'unknown')
  const known = await h.lookup!(undefined, context)
  assert.equal(known.state, 'running')
  await assert.rejects(h.lookup!('T8', context), /单号/)
  assert.deepEqual(requests, [context.idempotencyKey])
  const cancel = { ...context, cancelKey: 'cancel-17', reason: '用户撤回' }
  await assert.rejects(h.cancel!(known.externalId, { ...cancel, cancelKey: context.idempotencyKey }))
  assert.deepEqual(await h.cancel!(known.externalId, cancel), { state: 'cancelled', externalId: 'T7' })
})
