import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { field, standardOutput } from '../shared/platform'
import { Registry } from '../server/platform/registry'
import { Studio } from '../server/platform/studio'
import { Applications } from '../server/platform/applications'
import { AwarenessPlugins } from '../server/platform/discovery'
import components from '../plugins/bundles/components'
import type { AppAdmin, Screen } from '../shared/applications'

const input = { subject: '入库', count: 5 }
const source = { id: 'stock', title: '库存变更', description: '发出变更', version: '1' }
const processDef = { id: 'register', title: '登记', description: '登记变更', version: '1' }
const fields = { subject: field('主题'), count: field('数量', 'number') }
async function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE receipts(id TEXT PRIMARY KEY,data TEXT NOT NULL)')
  t.after(() => db.close())
  return async (policy: 'review' | 'auto' = 'review', different = false) => {
    const ctx = new Context()
    const s = new Studio(new Registry(), db, async () => {
      throw Error('直连不调用模型')
    })
    s.registry.mount(components())
    new AwarenessPlugins(ctx, s)
    const a = await ctx.plugin({
      name: 'inventory-source',
      inject: ['awarenessPlugins'],
      apply(scope: Context) {
        scope.awarenessPlugins.register({
          ...source,
          kind: 'source',
          sources: [{ id: 'stock', title: '变更', topic: 'stock.received', fields }],
          queries: [
            {
              id: 'stock.records',
              title: '记录',
              fields,
              read: (_, c) => c.records('stock').map((row) => row.data),
            },
          ],
        })
      },
    })
    const b = await ctx.plugin({
      name: 'inventory-process',
      inject: ['awarenessPlugins'],
      apply(scope: Context) {
        scope.awarenessPlugins.register({
          ...processDef,
          kind: 'process',
          workflows: [
            {
              id: 'register',
              title: '登记',
              fields: different ? { ...fields, count: field('计数') } : fields,
              output: standardOutput,
              receiptQuery: 'register.records',
              policy,
              execute(row, { key }) {
                db.prepare('INSERT OR IGNORE INTO receipts VALUES(?,?)').run(key, JSON.stringify(row))
                return { summary: key }
              },
            },
          ],
          queries: [
            {
              id: 'register.records',
              title: '回执',
              fields: { ...fields, receiptId: field('回执') },
              read: () =>
                db
                  .prepare('SELECT * FROM receipts')
                  .all()
                  .map((row) => ({ ...JSON.parse(String(row.data)), receiptId: row.id })),
            },
          ],
        })
      },
    })
    t.after(async () => {
      await b.dispose()
      await a.dispose()
    })
    s.apps = new Applications(s)
    return s
  }
}
const design = {
  type: 'compose',
  source: source.id,
  process: processDef.id,
  query: 'stock.records',
  title: '库存',
}
test('接入、编排、预览、发布、订阅、审批、回执与重启恢复', async (t) => {
  const boot = await setup(t),
    s = await boot()
  const a = (await s.command(design)) as AppAdmin
  assert.deepEqual(a.errors, [])
  assert.equal(s.subscribers('stock.received').length, 0)
  assert.equal(s.runs.length, 0)
  assert.equal(
    (await s.apps!.preview({ id: a.id, revision: 1, page: a.config.pages[0] })).board.count.value,
    '0'
  )
  await s.command({ type: 'applicationPublish', id: a.id, revision: 1 })
  const trigger = async () => s.command({ type: 'publishEvent', id: source.id, input, key: 'once' })
  await trigger()
  await trigger()
  assert.equal(s.runs.length, 1)
  assert.equal(s.runs[0].state, 'review')
  await assert.rejects(s.command({ type: 'approve', id: s.runs[0].id, yes: true }), /应用待办/)
  const diagnostic = s.info('diagnostics')
  assert.deepEqual(diagnostic.events[0].data, {})
  assert.deepEqual(diagnostic.runs[0].todo, [])
  assert.deepEqual(diagnostic.runs[0].result, {})
  const next = await boot()
  assert.equal(next.subscribers('stock.received').length, 1)
  const app = { id: a.id, version: 1 }
  await next.apps!.business({ ...app, type: 'decision', run: s.runs[0].id, yes: true })
  assert.equal(next.runs[0].state, 'done')
  const screen = (await next.apps!.business({
    ...app,
    type: 'screen',
    page: a.config.pages[0],
  })) as Screen
  assert.equal(screen.board.count.value, '1')
  assert.equal(screen.board.receipts.rows.length, 1)
  assert.equal(screen.board.receipts.rows[0].count, 5)
  assert.ok(String(screen.board.receipts.rows[0].receiptId).startsWith(s.runs[0].id))
  const catalog = (await next.command({ type: 'catalog' })) as any
  assert.deepEqual(catalog.events, [])
  assert.deepEqual(catalog.runs, [])
})
test('拒绝不兼容映射、无效输入和重复接入，失败不留模板', async (t) => {
  const s = await (await setup(t))('review', true)
  await assert.rejects(s.command({ type: 'connect', spec: source }), /DSH/)
  const current = s.registry.packages.get(source.id)!
  assert.throws(() => s.registry.provide('inventory-source', 'source', current), /重复/)
  assert.throws(
    () =>
      s.registry.provide('wrong', 'source', {
        ...source,
        id: 'invalid',
        queries: [{ id: 'broken', title: 'bad', fields: {} } as never],
      }),
    /查询缺少/
  )
  assert.equal(s.registry.discover('source').length, 1)
  await assert.rejects(s.command(design))
  assert.equal(s.flows.length, 0)
  assert.equal(s.pages.length, 0)
  assert.equal(s.apps!.info().length, 0)
})

test('自动受理、版本切换与移除事件绑定', async (t) => {
  const s = await (await setup(t))('auto')
  const a = (await s.command(design)) as AppAdmin
  const { id, config } = a
  const run = (key: string) => s.command({ type: 'publishEvent', id: source.id, input, key })
  await assert.rejects(
    s.command({
      type: 'applicationDraft',
      id,
      revision: a.revision,
      spec: { ...config, bindings: [...config.bindings!, ...config.bindings!] },
    }),
    /重复绑定/
  )
  const live = (await s.command({ type: 'applicationPublish', id, revision: a.revision })) as AppAdmin
  const draft = (await s.command({
    type: 'applicationDraft',
    id,
    revision: live.revision,
    spec: { ...config, bindings: [] },
  })) as AppAdmin
  await run('before')
  assert.equal(s.runs[0].state, 'done')
  assert.equal(s.runs[0].app?.version, 1)
  await s.command({ type: 'applicationPublish', id, revision: draft.revision })
  await run('after')
  assert.equal(s.runs.length, 1)
  assert.equal(s.subscribers('stock.received').length, 0)
})
