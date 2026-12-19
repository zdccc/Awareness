import { installProviders } from './fixtures/declared-plugins.mjs'
import { join } from 'node:path'
import { readFileSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
import { launchTestProfile } from './fixtures/dsh-profile.mjs'
const { start, stop, api, post, inspect, dir } = await launchTestProfile(true)
try {
  installProviders(dir, { review: true })
  await start(true)
  const catalog = await post({ type: 'catalog' })
  const roles = new Set(catalog.packages.flatMap((p) => p.providers.map((p) => p.role)))
  for (const role of ['source', 'process', 'agent', 'component']) assert.ok(roles.has(role), role)
  assert.ok(
    catalog.packages
      .find((p) => p.id === 'adapter.release')
      .manifests.some((m) => m.kind === 'source' && m.ports.some((p) => p.kind === 'event'))
  )
  assert.equal(catalog.runtime.engine, 'LangGraph.js')
  assert.ok(catalog.runtime.applications.some((r) => r.name === '@awareness/app-risk'))
  const source = 'customer.inbox'
  const src = catalog.catalog.sources.find((s) => s.id === source)
  const processID = 'review.form'
  assert.ok(
    catalog.plugins.find((p) => p.kind === 'process' && p.provider === '@test/process-review.form')
  )
  const draft = await post({
    type: 'compose',
    title: '隔离复核',
    source,
    query: 'customer.recent',
    process: processID,
  })
  const id = draft.id
  const flow = (await post({ type: 'catalog' })).flows.find(
    (f) => f.id === draft.config.bindings[0].flow
  )
  const first = flow.steps[0]
  flow.mode = 'hybrid'
  flow.lookup = 'customer.recent'
  flow.modelFields = ['severity', 'detail']
  flow.steps = [
    { ...first, when: 'field', condition: { field: 'severity', op: 'gte', value: 2 } },
    { ...first, id: 'other', when: 'model' },
  ]
  await post({ type: 'flow', flow })
  const low = { ...src.example, severity: 1 }
  const a = await post({ type: 'previewFlow', flow, input: src.example })
  const b = await post({ type: 'previewFlow', flow, input: low })
  assert.deepEqual([a.calls, b.calls], [0, 1])
  assert.equal(b.steps[0].policy, 'review')
  assert.ok(b.trace.some((t) => t.includes('查询')))
  const saved = await post({
    type: 'applicationDraft',
    id,
    spec: draft.config,
    revision: draft.revision,
  })
  await post({ type: 'applicationPublish', id, revision: saved.revision })
  const manifest = JSON.parse(readFileSync(join(dir, 'applications', id, 'v1/manifest.json'), 'utf8'))
  assert.equal(manifest.flows[0].mode, 'hybrid')
  const event = { type: 'publishEvent', key: 'repeat', id: source, input: low }
  await post(event)
  await post(event)
  const app = { id, version: 1 }
  const history = () => post({ type: 'history', ...app }, false)
  const rows = await history()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].state, 'review')
  const run = rows[0].id
  const count = () =>
    inspect((db) => db.prepare('SELECT count(*) AS n FROM workflow_checkpoints WHERE id=?').get(run).n)
  await stop()
  assert.equal(
    inspect((db) => db.prepare('SELECT COUNT(*) AS n FROM fixture_receipts').get().n),
    0
  )
  assert.equal(count(), 1)
  console.log('插件发现、动态接入、静态 0 次、模型 1 次、试跑无写入、应用打包、事件去重与中断通过')
  await start(false)
  assert.ok(!(await api.post('/api/studio', { data: { type: 'catalog' } })).ok())
  assert.equal((await history())[0].state, 'review')
  const decision = { type: 'decision', ...app, run, yes: true }
  await post(decision, false)
  assert.equal((await history())[0].state, 'done')
  await assert.rejects(post(decision, false), /审批/)
  await stop()
  assert.equal(count(), 0)
  assert.equal(
    inspect(
      (db) => db.prepare('SELECT COUNT(*) AS n FROM fixture_receipts WHERE process=?').get(processID).n
    ),
    1
  )
  const record = inspect((db) =>
    JSON.parse(db.prepare("SELECT value FROM studio_store WHERE id='runs'").get().value).find(
      (x) => x.id === run
    )
  )
  assert.equal(record.modelCalls, 1)
  assert.equal(record.trace.filter((t) => t.includes('模型选择')).length, 1)
  assert.equal(record.trace.filter((t) => t.startsWith('执行 ')).length, 1)
  assert.equal(record.engine, 'langgraph')
  console.log('重启 DSH、不加载管理面、审批恢复、无模型重放、重复批准被拒绝、唯一回执通过')
} finally {
  await stop()
  rmSync(dir, { recursive: true, force: true })
}
