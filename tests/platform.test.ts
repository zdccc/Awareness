import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Registry, type Bundle } from '../server/platform/registry'
import { Bus } from '../server/platform/bus'
import { field } from '../shared/platform'

const fields = { score: field('评分', 'number') }
const pack: Bundle = {
  id: 'demo',
  title: '演示',
  version: '1',
  description: '',
  sources: [{ id: 'review', topic: 'review.received', title: '评价', fields, example: { score: 3 } }],
  queries: [{ id: 'scores', title: '评分', fields, read: () => [{ score: 3 }] }],
}
test('P0 插件冲突原子拒绝，能力授权与卸载', async () => {
  const r = new Registry(),
    dispose = r.mount(pack)
  assert.throws(() => r.mount({ ...pack, id: 'other' }))
  assert.equal(r.describe().length, 1)
  const read = { records: () => [] }
  assert.deepEqual(await r.query('scores', {}, read), [{ score: 3 }])
  await assert.rejects(r.query('scores', {}, read, []))
  dispose()
  assert.throws(() => r.get('queries', 'scores'))
})
test('P0 事件持久化、字段校验、幂等、隔离重试', async () => {
  const db = new DatabaseSync(':memory:'),
    r = new Registry()
  let time = 123
  r.mount(pack)
  const bus = new Bus(db, r, () => time)
  assert.throws(() => bus.publish('review', 'r1', { score: '1' }, []))
  assert.throws(() => bus.publish('review', 'r1', { score: 2, foo: 1 }, []))
  bus.publish('review', 'r1', { score: 2 }, ['a', 'b', 'b'])
  assert.ok(bus.publish('review', 'r1', { score: 2 }, ['a']).duplicate)
  assert.throws(() => bus.publish('review', 'r1', { score: 1 }, []))
  assert.throws(() =>
    bus.transaction(() => {
      bus.publish('review', 'r2', { score: 1 }, ['a'])
      throw Error()
    })
  )
  assert.equal(bus.records().length, 1)
  const again = new Bus(db, r, () => time)
  const seen: string[] = []
  await again.drain(async (_, id) => {
    seen.push(id)
    if (id === 'a') throw Error('离线')
  })
  assert.equal(again.jobs().length, 2)
  assert.equal(again.due(), false)
  time += 4000
  await again.drain(async (_, id) => {
    seen.push(id)
  })
  assert.deepEqual(seen.sort(), ['a', 'a', 'b'])
  assert.ok(again.jobs().every((j) => j.status === 'done'))
  db.close()
})
