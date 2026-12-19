import { test, type TestContext } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import * as core from '../plugins/reference/core'
import * as studio from '../plugins/reference/studio'
import release from '../plugins/reference/release'
import materials from '../plugins/reference/material'
import {
  pluginManifest,
  application,
  type Decide,
  type ModelRequest,
} from '../plugins/reference/protocol'

async function example(t: TestContext) {
  const root = new Context()
  const kernel = await root.plugin(core)
  const source = await root.plugin(release, { project: 'private-devops' })
  const process = await root.plugin(materials, { queue: 'private-queue' })
  const admin = await root.plugin(studio)
  let ctx!: Context
  const observer = await root.plugin({
    name: 'test-routing',
    inject: ['awarenessCatalog', 'awarenessStudio'],
    apply(context: Context) {
      ctx = context
    },
  })
  t.after(async () => {
    for (const p of [observer, admin, process, source, kernel]) await p.dispose()
  })
  const catalog = ctx.awarenessCatalog
  const manager = ctx.awarenessStudio
  const app = application.parse(JSON.parse(await readFile('docs/examples/release-watch.json', 'utf8')))
  const [item] = (
    await catalog.pull('devops', 'approved', undefined, {
      signal: AbortSignal.timeout(2000),
      traceId: 'demo',
    })
  ).items
  return { catalog, manager, app, item, process }
}

test('管理面公开的能力清单可完整序列化，拒绝错误能力、重复项与额外属性', async (t) => {
  const { manager } = await example(t)
  const [source] = manager.list('source')
  const [process] = manager.list('process')
  const json = JSON.stringify([source, process])
  assert.deepEqual(
    JSON.parse(json),
    JSON.parse(await readFile('docs/examples/capabilities.json', 'utf8'))
  )
  assert.doesNotMatch(json, /private-devops|private-queue|artifact:/)
  assert.deepEqual(
    JSON.parse(json).map((m: unknown) => pluginManifest.parse(m)),
    [source, process]
  )
  assert.deepEqual(
    source.ports.map((p) => p.kind),
    ['event', 'query', 'query']
  )
  assert.throws(() => pluginManifest.parse({ ...process, ports: source.ports }))
  assert.throws(() => pluginManifest.parse({ ...source, ports: [...source.ports, source.ports[0]] }))
  assert.throws(() => pluginManifest.parse({ ...process, config: {} }))
  assert.throws(() =>
    pluginManifest.parse({ ...process, ports: [{ ...process.ports[0], lookup: false }] })
  )
  source.ports[0].description = '本地编辑'
  assert.notEqual(manager.list('source')[0].ports[0].description, '本地编辑')
})

test('同一电子流在不同草稿中命中强制复核或排除规则，均零模型调用，首条规则优先', async (t) => {
  const { catalog, manager, app, item } = await example(t)
  const route = app.workflows[0].routing!
  route.rules[0].all = [
    { path: ['approvalOrder'], op: 'gte', value: 7 },
    { path: ['target', 'service'], op: 'eq', value: 's1' },
  ]
  route.rules[1].all = [{ path: ['approvalOrder'], op: 'lt', value: 8 }]
  let count = 0
  const decide = async () => {
    count++
    return { branch: '$skip', reason: '不应调用' }
  }
  const fixed = await manager.preview(app, item, { decide })
  assert.equal(fixed.modelCalls, 0)
  assert.equal(fixed.trace[0].rule, 'mandatory')
  assert.equal(fixed.plans[0].policy, 'review')
  assert.deepEqual(fixed.plans[0].input, {
    target: { service: 's1', version: '2.5' },
    reason: '请核实本次变更的报告覆盖范围',
  })
  route.rules[0].all[0].value = 8
  const excluded = await manager.preview(app, item, { decide })
  assert.equal(excluded.trace[0].branch, '$skip')
  assert.deepEqual(excluded.plans, [])
  assert.equal(count, 0)
  assert.deepEqual(catalog.live(), [])
  // 去掉模型节点后，纯规则应用可在没有模型适配器的环境独立运行。
  delete route.model
  route.otherwise = 'request'
  route.rules = []
  catalog.mount(manager.compile(app))
  assert.deepEqual(catalog.plan(app.id, item), fixed.plans)
})

test('模型只能读已选字段，单次选择多个预先声明的步骤，参数和审批策略由宿主决定', async (t) => {
  const { catalog, manager, app, item } = await example(t)
  const flow = app.workflows[0]
  const extra = structuredClone(flow.steps[0])
  extra.arguments.reason = { literal: '另核实合作范围' }
  flow.steps.push(extra)
  catalog.mount(manager.compile(app))
  assert.throws(() => catalog.plan(app.id, item), /planEvent/)
  const requests: ModelRequest[] = []
  const result = await catalog.planEvent(app.id, item, {
    decide: async (request) => {
      requests.push(request)
      return { branch: 'request', reason: '摘要包含新的对外数据交换' }
    },
  })
  assert.equal(requests.length, 1)
  const [request] = requests
  assert.deepEqual(request.facts, [{ path: ['changeSummary'], value: '新增合作方批量导出' }])
  assert.doesNotMatch(JSON.stringify(request), /private-|order-7|另核实合作范围|2\.5/)
  assert.deepEqual(
    request.choices.map((c) => c.branch),
    ['request', '$skip', '$manual']
  )
  const op = request.choices[0].operations[0]
  assert.equal(op.plugin, 'materials')
  assert.equal(op.name, 'request')
  assert.equal(op.policy, 'review')
  assert.ok(!('input' in op) && !('output' in op))
  assert.equal(result.modelCalls, 1)
  assert.equal(result.trace[0].via, 'model')
  assert.deepEqual(
    result.plans.map((p) => p.policy),
    ['review', 'review']
  )
  assert.deepEqual(result.plans[1].input, {
    target: { service: 's1', version: '2.5' },
    reason: '另核实合作范围',
  })
})

test('字段、基础类型、模型可见范围和分支引用在发布前逐项校验', async (t) => {
  const { manager, app } = await example(t)
  const flow = app.workflows[0],
    route = flow.routing!,
    step = flow.steps[0]
  step.arguments.target = { path: ['missing'] }
  assert.throws(() => manager.compile(app), /未声明字段/)
  step.arguments.target = { path: ['approvalOrder'] }
  assert.throws(() => manager.compile(app), /参数类型/)
  step.arguments.target = { path: ['target'] }
  route.rules[0].all = [{ path: ['target', 'service'], op: 'gte', value: 7 }]
  assert.throws(() => manager.compile(app), /条件类型/)
  route.rules[0].all = [{ path: ['target', 'service'], op: 'eq', value: 's4' }]
  route.model!.fields = [['target', 'version']]
  assert.throws(() => manager.compile(app), /未开放给模型/)
  route.model!.fields = [['changeSummary']]
  route.model!.choices = ['other']
  assert.throws(() => manager.compile(app), /未声明的分支/)
  delete route.model
  assert.throws(() => manager.compile(app), /模型配置/)
})

test('模型无权限、异常、超时或返回非法指令时标记人工核实，绝不生成处置计划', async (t) => {
  const { catalog, app, item } = await example(t)
  app.workflows[0].routing!.model!.choices = ['request']
  catalog.mount(app)
  const noModel = await catalog.planEvent(app.id, item)
  assert.equal(noModel.modelCalls, 0)
  assert.equal(noModel.trace[0].branch, '$manual')
  let aborted = false
  const bad: Decide[] = [
    async () => ({ branch: 'request', reason: '尝试修改审批', policy: 'auto' }),
    async () => ({ branch: 'request', reason: '尝试修改参数', input: { target: 'other' } }),
    async () => ({ branch: '$skip', reason: '不在候选范围' }),
    async () => ({ branch: 'other', reason: '未定义' }),
    async () => {
      throw Error('不可用')
    },
    async (_req, signal) =>
      new Promise(() => {
        signal.addEventListener('abort', () => {
          aborted = true
        })
      }),
  ]
  for (const decide of bad) {
    const result = await catalog.planEvent(app.id, item, { decide, timeoutMs: 20 })
    assert.equal(result.trace[0].branch, '$manual')
    assert.equal(result.modelCalls, 1)
    assert.deepEqual(result.plans, [])
  }
  assert.ok(aborted)
})

test('同一事件多个工作流共享调用上限，零预算不触发模型，插件卸载使在途计划失效', async (t) => {
  const { catalog, app, item, process } = await example(t)
  app.workflows.push({ ...app.workflows[0], id: 'other' })
  app.triggers.push({ ...app.triggers[0], workflow: 'other' })
  catalog.mount(app)
  let count = 0
  const decide = async () => {
    count++
    return { branch: '$skip', reason: '明确无关' }
  }
  const result = await catalog.planEvent(app.id, item, { decide })
  assert.equal(result.modelCalls, 1)
  assert.deepEqual(
    result.trace.map((d) => d.branch),
    ['$skip', '$manual']
  )
  const disabled = await catalog.planEvent(app.id, item, { decide, maxModelCalls: 0 })
  assert.deepEqual(
    disabled.trace.map((d) => d.branch),
    ['$manual', '$manual']
  )
  assert.equal(count, 1)
  await assert.rejects(
    catalog.planEvent(app.id, item, {
      decide: async () => {
        await process.dispose()
        return { branch: 'request', reason: '已卸载' }
      },
    }),
    /插件已变更/
  )
})
