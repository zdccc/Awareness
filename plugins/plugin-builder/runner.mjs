// 在独立的 Linux 命名空间内启动。每次调用只装载一个插件，不继承宿主上下文。
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')
async function receive() {
  return JSON.parse((await input.next()).value)
}
import { validate } from '../../shared/platform'
const loadModule = (path) => import(path)
let serial = 0
async function loadPlugin() {
  const plugin = await loadModule('./index.js?call=' + serial++)
  let spec
  assert.deepEqual(plugin.inject, ['awarenessPlugins'], 'inject 必须是 ["awarenessPlugins"]')
  await plugin.apply({
    awarenessPlugins: {
      register(value) {
        assert.ok(!spec, '只允许注册一次')
        spec = value
      },
    },
  })
  assert.ok(spec, 'apply 必须注册插件')
  assert.equal(plugin.name, '@awareness/' + spec.kind + '-' + spec.id, 'DSH 插件包名错误')
  const sources = spec.sources ?? [],
    queries = spec.queries ?? [],
    ops = spec.workflows ?? []
  for (const q of queries) assert.equal(typeof q.read, 'function', '查询缺少 read')
  for (const o of ops) assert.equal(typeof o.execute, 'function', '流程缺少 execute')
  return { spec, queries, sources, ops }
}
async function run(req) {
  const { spec, queries, sources, ops } = await loadPlugin()
  if (req.action === 'inspect')
    return {
      ...spec,
      sources: sources.map((s) => ({ ...s, pollable: typeof s.poll === 'function' })),
      queries,
    }
  const testing = req.action === 'test'
  const instance = () => (testing ? loadPlugin() : { queries, sources, ops })
  const recorded = new Map()
  const touched = new Set()
  let assertions = 0
  let record
  let requested = false
  const remote = async (method, body) => {
    assert.ok(!requested, '每次调用只允许一次远端请求')
    requested = true
    assert.ok(
      method === 'get'
        ? spec.kind === 'source'
        : spec.kind === 'process' && body && typeof body === 'object' && !Array.isArray(body),
      '远端操作不符合插件权限或请求体类型'
    )
    assert.ok(spec.network, '需在注册时声明 network:true')
    if (testing) {
      if (method === 'post') t.posts.push(body)
      return structuredClone(t.response)
    }
    send({ method, body })
    const reply = await receive()
    if (reply.error) throw Error(reply.error)
    return reply.value
  }
  const get = () => remote('get')
  const receipts = () => structuredClone(t.receipts)
  const t = {
    events: req.events ?? [],
    receipts: req.receipts ?? [],
    response: undefined,
    posts: [],
    equal(a, b, message) {
      assert.deepEqual(a, b, message)
      assertions++
    },
    ok(v, msg) {
      assert.ok(v, msg)
      assertions++
    },
    async read(id, params = {}) {
      requested = false
      const q = (await instance()).queries.find((q) => q.id === id)
      assert.ok(q, '没有查询 ' + id)
      validate(q.input ?? {}, params)
      const rows = await q.read(params, {
        records(source) {
          assert.ok(
            sources.some((s) => s.id === source),
            '未声明的数据源'
          )
          return t.events.map((data) => ({ data }))
        },
        receipts,
        get,
      })
      assert.ok(Array.isArray(rows), 'read 应返回数组')
      for (const row of rows) validate(q.fields, row)
      touched.add(id)
      return rows
    },
    async poll(time = Date.now()) {
      requested = false
      const value = await (await instance()).sources[0].poll(time, { get })
      validate(sources[0].fields, value)
      touched.add('poll')
      return value
    },
    async execute(data, key = 'unit-1') {
      if (recorded.has(key)) return recorded.get(key)
      record = undefined
      requested = false
      const op = (await instance()).ops[0]
      validate(op.fields, data)
      const value = await op.execute(data, {
        key,
        receipts,
        record(row) {
          assert.equal(record, undefined, '每次执行只可登记一条回执')
          record = structuredClone(row)
        },
        post: (body) => remote('post', body),
      })
      validate(op.output, value)
      if (record !== undefined) {
        const q = queries.find((q) => q.id === op.receiptQuery)
        assert.ok(q, '登记回执需要声明 receiptQuery')
        validate(q.fields, record)
        t.receipts.unshift(record)
      }
      touched.add('execute')
      recorded.set(key, value)
      return value
    },
  }
  if (testing) {
    const suite = await loadModule('./index.test.js')
    await suite.test(t)
    assert.ok(assertions > 0, '测试至少应包含一条 t.equal 或 t.ok 断言')
    for (const q of queries) assert.ok(touched.has(q.id), '请测试查询 ' + q.id)
    if (sources[0]?.poll) assert.ok(touched.has('poll'), '请测试 poll')
    if (ops.length) assert.ok(touched.has('execute'), '请测试 execute')
    return { assertions, covered: [...touched] }
  }
  if (req.action === 'read') {
    const events = new Map(t.events.map((row, i) => [row, i]))
    const rows = await t.read(req.query, req.input)
    return { rows, origins: rows.map((row) => events.get(row) ?? null) }
  }
  if (req.action === 'poll') return { value: await t.poll(req.time) }
  if (req.action === 'execute') return { value: await t.execute(req.input, req.key), record }
  throw Error('未知调用')
}
try {
  send({ result: await run(await receive()) })
} catch (error) {
  send({ error: String(error.stack ?? error).slice(0, 2200) })
}
process.exitCode = 0
process.stdin.destroy()
