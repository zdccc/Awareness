import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import * as core from '../plugins/reference/core'
import * as studio from '../plugins/reference/studio'
import partner from '../plugins/reference/partner'
import release from '../plugins/reference/release'
import material from '../plugins/reference/material'
import { defineApplication, type Catalog, type Application } from '../plugins/reference/protocol'
import { draft } from '../plugins/reference/draft'

test('独立 Cordis 插件按类型发现，发布物不携带连接参数，卸载管理面不影响应用', async (t) => {
  const root = new Context()
  const kernel = await root.plugin(core)
  const source = await root.plugin(release, { project: 'internal-project' })
  const other = await root.plugin(partner, { repository: 'partner-repo' })
  const processPlugin = await root.plugin(material, { queue: 'MOCK' })
  const admin = await root.plugin(studio)
  t.after(async () => {
    await other.dispose()
    await processPlugin.dispose()
    await kernel.dispose()
  })
  let catalog!: Catalog
  let app!: Application
  const build = await root.plugin({
    name: 'reference-build',
    inject: ['awarenessCatalog', 'awarenessStudio'],
    apply(ctx: Context) {
      catalog = ctx.awarenessCatalog
      const manager = ctx.awarenessStudio
      assert.deepEqual(
        manager.list('source').map((p) => p.id),
        ['devops', 'partner']
      )
      assert.deepEqual(
        manager.list('process').map((p) => p.id),
        ['materials']
      )
      assert.equal(manager.list('source')[0].ports[0].output.schema.type, 'object')
      assert.throws(() => material.Config.parse({}))
      assert.doesNotMatch(JSON.stringify(manager.list('source')), /internal-project|partner-repo/)
      assert.throws(
        () =>
          manager.compile({
            ...draft,
            triggers: [
              { ...draft.triggers[0], event: { ...draft.triggers[0].event, plugin: 'absent' } },
            ],
          }),
        /能力版本/
      )
      const broken = structuredClone(draft)
      broken.triggers[0].event.contract = 'devops.release.v2'
      assert.throws(() => manager.compile(broken), /契约/)
      assert.throws(() => manager.compile({ ...draft, pages: [{ ...draft.pages[0], params: {} }] }))
      assert.throws(
        () =>
          manager.compile({ ...draft, pages: [{ ...draft.pages[0], query: draft.triggers[0].event }] }),
        /能力版本/
      )
      const missing = structuredClone(draft)
      delete missing.workflows[0].steps[0].arguments.target
      assert.throws(() => manager.compile(missing), /缺少处置参数/)
      app = manager.compile(draft)
    },
  })
  assert.ok(app)
  assert.doesNotMatch(JSON.stringify(app), /internal-project|partner-repo|MOCK/)
  await build.dispose()
  await admin.dispose()
  const active = await root.plugin(defineApplication(app))
  assert.equal(catalog.live()[0].ready, true)
  const call = { signal: AbortSignal.timeout(2000), traceId: 't1' }
  async function rows(id: string) {
    const r = await catalog.readPage(id, 'overview', call)
    assert.equal(r.status, 'ok')
    return r.data
  }
  const batch = await catalog.pull('devops', 'approved', undefined, call)
  const item = batch.items[0]
  assert.doesNotMatch(JSON.stringify(item.data), /artifact:/)
  const ref = { key: item.key, revision: item.revision }
  const detail = await catalog.read(item.plugin, 'detail', ref, call)
  assert.equal(detail.status, 'ok')
  assert.deepEqual(await rows(app.id), [detail.data])
  assert.match(JSON.stringify(detail.data), /artifact:internal-project/)
  const missing = await catalog.read(item.plugin, 'detail', { ...ref, revision: '99' }, call)
  assert.equal(missing.status, 'revision_missing')
  assert.throws(() => catalog.plan(app.id, { ...item, contract: 'mismatch' }), /版本/)
  await assert.rejects(catalog.read(item.plugin, 'detail', { key: item.key }, call))
  await assert.rejects(catalog.pull(item.plugin, 'releases', undefined, call), /增量/)
  assert.equal((await catalog.pull('devops', 'approved', batch.nextCursor, call)).items.length, 0)

  // 两个插件发布同名事件、相同上游单号，应用明确选择来源。
  const partnerApp = structuredClone(app)
  partnerApp.id = 'partner-watch'
  partnerApp.pages[0].query.plugin = 'partner'
  partnerApp.triggers[0].event.plugin = 'partner'
  const second = await root.plugin(defineApplication(partnerApp))
  const [incoming] = (await catalog.pull('partner', 'approved', undefined, call)).items
  assert.equal(incoming.key, item.key)
  assert.equal(incoming.port, item.port)
  assert.notDeepEqual(incoming.data, item.data)
  assert.deepEqual(catalog.plan(app.id, incoming), [])
  assert.deepEqual(catalog.plan(partnerApp.id, item), [])
  assert.equal(catalog.plan(partnerApp.id, incoming).length, 1)
  assert.match(JSON.stringify(await rows(partnerApp.id)), /artifact:partner-repo/)
  assert.throws(() => catalog.plan(app.id, { ...item, data: {} }))
  const [plan] = catalog.plan(app.id, item)
  assert.equal(plan.plugin, 'materials')
  const handler = catalog.process(plan.plugin, plan.port)
  assert.equal(plan.policy, 'review')
  assert.deepEqual(plan.input, {
    target: { service: 's1', version: '2.5' },
    reason: '请核实本次变更的报告覆盖范围',
  })
  // 独立模拟受理方契约测试，不代表真实授权。
  const submit = {
    ...call,
    idempotencyKey: [item.plugin, item.port, item.key, item.revision, app.id, 'step-1'].join(':'),
  }
  const preview = await handler.preview!(plan.input, call)
  assert.deepEqual(preview.scope, ['s1@2.5'])
  assert.equal((await handler.lookup!(undefined, submit)).state, 'unknown')
  const receipt = await handler.submit(plan.input, submit)
  assert.equal(receipt.state, 'accepted')
  assert.deepEqual(await handler.submit(plan.input, submit), receipt)
  const status = await catalog.process(plan.plugin, plan.port).lookup!(receipt.externalId, submit)
  assert.equal(status.state, 'completed')
  await source.dispose()
  assert.deepEqual(
    catalog.list('source').map((p) => p.id),
    ['partner']
  )
  assert.deepEqual(
    catalog.live().map((a) => a.ready),
    [false, true]
  )
  assert.throws(() => catalog.plan(app.id, item))
  await assert.rejects(catalog.readPage(app.id, 'overview', call))
  assert.match(JSON.stringify(await rows(partnerApp.id)), /artifact:partner-repo/)
  const reloaded = await root.plugin(release, { project: 'updated-config' })
  assert.equal(catalog.live().find((a) => a.id === app.id)?.ready, true)
  const updated = await catalog.readPage(app.id, 'overview', call)
  assert.match(JSON.stringify(updated), /artifact:updated-config/)
  await reloaded.dispose()
  await active.dispose()
  await second.dispose()
  assert.deepEqual(catalog.live(), [])
})
