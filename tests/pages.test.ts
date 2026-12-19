import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Registry } from '../server/platform/registry'
import { Studio } from '../server/platform/studio'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import customer from '../plugins/bundles/customer'
import components from '../plugins/bundles/components'
test('P3 页面草稿隔离、版本检查、筛选、数据更新与插件停用', async (t) => {
  const r = new Registry(),
    db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const s = new Studio(r, db, async () => null)
  for (const f of [customer, components]) r.mount(f({ ctx: new Context(), publish: s.publish.bind(s) }))
  const page = structuredClone(s.allPages()[0].published!)
  const title = page.title
  page.title = '反馈列表'
  s.savePage(page, false, 1)
  assert.equal(s.allPages()[0].published?.title, title)
  s.savePage(page, true, 1)
  assert.throws(() => s.savePage(page, true, 1))
  assert.equal(s.allPages()[0].version, 2)
  assert.equal((await s.board(page)).count.value, '0')
  const ex = r.get('sources', 'customer.inbox').example!
  s.publish('customer.inbox', 'x', ex)
  s.publish('customer.inbox', 'y', { ...ex, severity: 0 })
  const data = await s.board(page)
  assert.equal(data.count.value, '2')
  assert.equal(data.impact.value, '1')
  s.setEnabled('customer', false)
  assert.match((await s.board(page)).count.error!, /停用/)
  assert.throws(() =>
    s.savePage({ ...page, widgets: [{ ...page.widgets[0], view: 'arbitrary.script' }] }, true, 2)
  )
})
