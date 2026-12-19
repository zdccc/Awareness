import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { Registry } from '../server/platform/registry'
import { Sources } from '../server/platform/sources'
import { AwarenessPlugins } from '../server/platform/discovery'
import customer from '../plugins/bundles/customer'
test('P1 采集计划、订阅、重启恢复、插件停用和查询过滤', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-sources-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'db')
  let time = 100
  const r = new Registry()
  r.mount(customer({ ctx: new Context(), publish: () => ({ id: 1, duplicate: false }) }))
  const db = new DatabaseSync(file)
  const src = new Sources(r, db, () => time)
  src.subscribers = () => ['observer']
  src.schedule('customer.inbox', 10)
  time += 10001
  await Promise.all([src.poll(), src.poll()])
  assert.equal((await src.query('customer.recent', { channel: '定时采集' })).length, 1)
  assert.equal((await src.query('customer.recent', { channel: '热线' })).length, 0)
  assert.equal(src.bus.jobs()[0].subscriber, 'observer')
  src.setEnabled('customer', false)
  db.close()
  const again = new DatabaseSync(file)
  const next = new Sources(r, again, () => time)
  time += 20000
  await next.poll()
  await assert.rejects(next.query('customer.recent'))
  next.setEnabled('customer', true)
  await next.poll()
  assert.equal((await next.query('customer.recent')).length, 2)
  next.schedule('customer.inbox', 0)
  assert.equal(next.schedules.length, 0)
  again.close()
})
test('DSH 负责插件生命周期，仅凭文件名或数据表不能产生能力，注销后旧发布句柄失效', async (t) => {
  const ctx = new Context()
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const src = new Sources(new Registry(), db)
  new AwarenessPlugins(ctx, src)
  src.bus.save('connections', [{ id: 'old', kind: 'source' }])
  assert.deepEqual(ctx.awarenessPlugins.list(), [])
  const listeners: ReturnType<AwarenessPlugins['register']>[] = []
  const plugin = {
    name: '@team/orders',
    inject: ['awarenessPlugins'],
    apply(c: Context) {
      listeners.push(
        c.awarenessPlugins.register({
          kind: 'source',
          id: 'orders',
          title: '订单',
          description: '变更',
          version: '1',
          sources: [{ id: 'orders.inbox', title: '变更', topic: 'orders.changed', fields: {} }],
          queries: [{ id: 'orders.list', title: '列表', fields: {}, read: () => [{}] }],
        })
      )
    },
  }
  const fiber = await ctx.plugin(plugin)
  assert.deepEqual(
    ctx.awarenessPlugins.list('source').map((x) => x.provider),
    [plugin.name]
  )
  assert.deepEqual(ctx.awarenessPlugins.list('process'), [])
  const reader = await ctx.plugin({
    name: 'reader',
    inject: ['awarenessPlugins'],
    apply(c: Context) {
      c.awarenessPlugins.register({
        kind: 'source',
        id: 'reader',
        title: '只查询',
        description: '',
        version: '1',
        queries: [{ id: 'reader.find', title: '只读', fields: {}, read: () => [] }],
      })
    },
  })
  assert.equal(ctx.awarenessPlugins.list('source').length, 2)
  assert.deepEqual(await src.query('orders.list'), [{}])
  assert.throws(() => listeners[0].publish('reader.find', '1', {}), /当前插件/)
  listeners[0].publish('orders.inbox', '1', {})
  await fiber.dispose()
  assert.equal(src.registry.available('orders.list'), false)
  await assert.rejects(src.query('orders.list'))
  const again = await ctx.plugin(plugin)
  assert.throws(() => listeners[0].publish('orders.inbox', '2', {}), /当前插件/)
  listeners[1].publish('orders.inbox', '2', {})
  await again.dispose()
  await reader.dispose()
  assert.deepEqual(ctx.awarenessPlugins.list(), [])
})
