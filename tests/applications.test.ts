import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { testContext } from './context'
import { Engine } from '../server/engine'
import { Registry } from '../server/platform/registry'
import { Studio } from '../server/platform/studio'
import { Applications } from '../server/platform/applications'
import { createModel } from '../server/platform/intelligence'
import { design } from '../server/platform/designer'
import risk from '../plugins/bundles/risk'
import response from '../plugins/bundles/response'
import release from '../plugins/bundles/release'
import care from '../plugins/bundles/care'
import customer from '../plugins/bundles/customer'
import components from '../plugins/bundles/components'
import type { Screen } from '../shared/applications'
async function setup(t: TestContext) {
  const ctx = await testContext(t)
  const engine = new Engine(ctx, ':memory:')
  await engine.start()
  t.after(() => engine.close())
  const s = new Studio(new Registry(), engine.db, createModel(ctx, design))
  ctx.provide('awareness', { engine, studio: s })
  for (const factory of [components, risk, response, release, customer, care])
    s.registry.mount(factory({ ctx, publish: s.publish.bind(s) }))
  s.apps = new Applications(s, engine)
  const a = s.apps
  return { s, a, engine }
}
test('应用草稿、预览、依赖校验、版本冲突和回退', async (t) => {
  const { s, a, engine } = await setup(t)
  const r = a.info()[0]
  assert.deepEqual(r.errors, [])
  const first = {
    type: 'applicationDraft',
    id: r.id,
    revision: 1,
    spec: { ...r.config, summary: true, plugins: [] },
  }
  const draft = a.manage(first)
  assert.ok(draft.errors.length)
  assert.throws(() => a.manage({ type: 'applicationPublish', id: r.id, revision: 2 }))
  assert.throws(() => a.manage(first))
  const next = a.manage({ ...first, revision: 2, spec: { ...r.config, summary: true } })
  assert.deepEqual(next.errors, [])
  const screen = { type: 'screen', id: r.id, page: 'risk.board', version: 1 }
  assert.equal(((await a.business(screen)) as Screen).widgets.length, 6)
  assert.equal((await a.preview({ ...screen, revision: 3 })).widgets.length, 7)
  const submit = { type: 'applicationPublish', id: r.id, revision: 3 }
  a.manage(submit)
  await assert.rejects(a.business(screen))
  const again = new Applications(s, engine)
  assert.equal(((await again.business({ ...screen, version: 2 })) as Screen).widgets.length, 7)
  again.manage({ ...submit, type: 'applicationRestore', version: 1, revision: 4 })
  again.manage({ ...submit, revision: 5 })
  assert.equal(((await again.business({ ...screen, version: 3 })) as Screen).widgets.length, 6)
})
test('订阅归属、配置库和应用版本隔离，审批沿用发布时流程', async (t) => {
  const { s, a } = await setup(t)
  assert.deepEqual(a.info()[1].errors, [])
  const src = s.registry.get('sources', 'customer.inbox')
  s.publish(src.id, 'a', src.example!)
  const f = s.allFlows()[0]
  s.saveFlow({ ...f, instructions: '仅观察' })
  const d = a.info()[1]
  a.manage({ type: 'applicationDraft', id: d.id, revision: 1, spec: d.config })
  a.manage({ type: 'applicationPublish', id: d.id, revision: 2 })
  await s.tick()
  const r = s.runs[0]
  assert.equal(r.state, 'review')
  assert.equal(r.app?.version, 1)
  await assert.rejects(a.business({ id: 'risk', version: 1, type: 'decision', run: r.id, yes: true }))
  await a.business({ id: d.id, version: 2, type: 'decision', run: r.id, yes: true })
  assert.equal(r.state, 'done')
  s.publish(src.id, 'b', src.example!)
  await s.tick()
  assert.equal(s.runs[0].app?.version, 2)
  assert.equal(s.runs[0].state, 'done')
  a.manage({ type: 'applicationEnabled', id: d.id, revision: 3, enabled: false })
  assert.equal(s.subscribers(src.topic).length, 0)
  assert.equal(s.subscribers('release.approved').length, 1)
})
test('行操作在服务端解析，校验范围、版本、去重和真实业务审批记录', async (t) => {
  const { a, engine } = await setup(t)
  const scr = (await a.business({
    id: 'risk',
    version: 1,
    page: 'risk.board',
    type: 'screen',
  })) as Screen
  const sid = scr.board.records.rows[0].sid
  const sol = engine.data.solutions.find((s) => s.id === sid)!
  const service = engine.data.services.find((s) => sol.services.includes(s.id))!
  const c = {
    type: 'invoke',
    id: 'risk',
    version: 1,
    key: 'sample',
    page: 'risk.board',
    widget: 'records',
    sid,
    service: service.id,
    serviceVersion: service.version,
  }
  await assert.rejects(a.business({ ...c, sid: 'other' }))
  await assert.rejects(a.business({ ...c, widget: 'high' }))
  const run = (await a.business(c)) as any
  assert.equal(run.state, 'done', run.summary)
  assert.equal(((await a.business(c)) as any).id, run.id)
  const task = engine.data.tasks.find(
    (t) => t.sid === sid && t.service === service.id && t.action === 'material'
  )!
  assert.ok(task)
  if (task.application) assert.equal(task.state, '待审批')
})
test('业务接口不能更改配置，只读版拒绝写入，审批时重新检查最新授权', async (t) => {
  const { a, s, engine } = await setup(t)
  const meta = a.info()[0]
  const app = { id: 'risk', version: 1 }
  const call = { type: 'riskCommand', ...app }
  await assert.rejects(a.business({ ...call, input: { type: 'plugin', id: 'agent', value: false } }))
  const page = (await a.business({ ...app, type: 'screen', page: 'risk.board' })) as Screen
  const sid = page.board.records.rows[0].sid
  const sol = engine.data.solutions.find((x) => x.id === sid)!
  const v = engine.data.services.find((x) => sol.services.includes(x.id))!
  const invoke = {
    ...app,
    type: 'invoke',
    page: 'risk.board',
    widget: 'records',
    key: 'case-17',
    sid,
    service: v.id,
    serviceVersion: v.version,
  }
  await assert.rejects(a.business({ ...invoke, serviceVersion: 'outdated' }))
  await a.business(invoke)
  const task = engine.data.tasks.find((t) => t.application)!
  assert.equal(task.state, '待审批')
  const approve = { type: 'task', id: task.id, op: 'approve', assignee: task.assignee }
  s.restrict('response.material', 'deny')
  await assert.rejects(a.business({ ...call, input: approve }))
  s.restrict('response.material', 'auto')
  a.manage({
    type: 'applicationDraft',
    id: 'risk',
    revision: 1,
    spec: { ...meta.config, writable: false },
  })
  a.manage({ type: 'applicationPublish', id: 'risk', revision: 2 })
  await assert.rejects(a.business({ ...invoke, version: 2 }))
  await assert.rejects(a.business({ ...call, version: 2, input: approve }))
  await assert.rejects(engine.command(approve))
  assert.equal(engine.data.tasks.find((t) => t.id === task.id)?.state, '待审批')
})
test('新增应用的按钮只能按已发布绑定执行，模板变更不污染线上版本', async (t) => {
  const { a, s } = await setup(t)
  const p = {
    id: 'service.panel',
    title: '回访',
    widgets: [
      {
        id: 'start',
        title: '申请',
        width: 1 as const,
        query: '',
        view: 'ui.button',
        target: 'care.brief',
        input: { subject: '回访', severity: 2 },
      },
    ],
  }
  s.savePage(p, true, 0)
  const spec = { ...a.info()[1].config, id: 'voice', pages: [p.id], agents: [], title: '回访' }
  a.manage({ type: 'applicationDraft', spec, id: spec.id, revision: 0 })
  await assert.rejects(a.business({ type: 'screen', id: spec.id, version: 1, page: p.id }))
  a.manage({ type: 'applicationPublish', id: spec.id, revision: 1 })
  p.widgets[0].input.subject = '新版'
  s.savePage(p, true, 1)
  const result = (await a.business({
    type: 'invoke',
    id: spec.id,
    page: p.id,
    version: 1,
    widget: 'start',
    target: 'care.case',
    input: { subject: '外部值' },
    key: 'k',
  })) as any
  assert.equal(result.state, 'done')
  assert.match(result.summary, /回访/)
  assert.doesNotMatch(result.summary, /新版|外部值/)
  assert.deepEqual(s.subscribers('customer.received'), ['customer:1:care.agent'])
})
