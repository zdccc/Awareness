import { testContext } from './context'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Engine, validate } from '../server/engine'
import { current, day, initialGraph, policy, type Action } from '../shared/model'

const release = {
  type: 'ingest',
  kind: 'release',
  id: '发布-1',
  service: 'v4',
  version: '2.5',
  note: '合作方批量导出业务上线',
  impact: 2,
  order: 11,
}
function item(e: Engine, action: Action, sid = 'S105', version = '2.5') {
  const t = e.data.tasks.find((t) => t.action === action && t.sid === sid && t.version === version)
  assert.ok(t)
  return t
}
const sol = (e: Engine, sid = 'S105') => e.data.solutions.find((x) => x.id === sid)!
const op = (e: Engine, id: string, op: string) => e.command({ type: 'task', id, op })
async function setup(t: TestContext) {
  let now = Date.now()
  const e = new Engine(await testContext(t), ':memory:', () => now)
  await e.start()
  t.after(() => e.db.close())
  return {
    e,
    advance: (time: number) => {
      now += time
    },
  }
}

test('共享服务发版立即改变两个方案，重复与冲突编号不会二次执行', async (t) => {
  const { e } = await setup(t)
  assert.equal(sol(e).level, 1)
  assert.equal(sol(e, 'S111').level, 1)
  const size = e.data.tasks.length
  const response = await Promise.all([e.command(release), e.command(release)])
  assert.match(String(response[1]), /去重/)
  assert.equal(e.data.tasks.length, size + 4)
  for (const sid of ['S105', 'S111']) {
    assert.equal(sol(e, sid).level, 2)
    assert.equal(current(sol(e, sid)).state, '暂定')
    assert.equal(current(sol(e, sid)).priority, 'P1')
    assert.ok(current(sol(e, sid)).refs.some((r) => r.ref === release.id))
    assert.equal(item(e, 'ticket', sid).state, '待审批')
    assert.equal(item(e, 'material', sid).state, '办理中')
  }
  assert.notEqual(item(e, 'material').external, item(e, 'material', 'S111').external)
  await assert.rejects(e.command({ ...release, impact: 3 }), /冲突/)
  assert.equal(sol(e).level, 2)
})

test('乱序、同顺序冲突和其他版本的报告只能留档', async (t) => {
  const { e } = await setup(t)
  await e.command(release)
  for (const [order, outcome] of [
    [8, '历史记录'],
    [11, '顺序冲突'],
  ] as const) {
    await e.command({ ...release, version: '2.2', order, impact: 0, id: '旧记录' + order })
    assert.equal(e.data.events[0].outcome, outcome)
  }
  await e.command({ ...release, kind: 'report', version: '2.3', impact: 0, id: '其他报告' })
  assert.equal(e.data.events[0].outcome, '范围不符')
  assert.equal(e.data.services.find((v) => v.id === 'v4')!.version, '2.5')
  assert.equal(sol(e).level, 2)
})

test('处置办结与风险复核分开，独立事项保留方案下限', async (t) => {
  const { e } = await setup(t)
  await e.command(release)
  await op(e, item(e, 'material').id, 'complete')
  assert.equal(item(e, 'audit').state, '待审批')
  assert.equal(sol(e).level, 2)
  await e.command({
    ...release,
    id: '复核',
    kind: 'report',
    impact: 0,
    note: '补齐材料，确认影响已消除',
  })
  assert.equal(sol(e).level, 1)
  assert.equal(sol(e, 'S111').level, 1)
  assert.ok(!current(sol(e)).gap)
  assert.ok(current(sol(e)).refs.some((r) => r.ref === '复核'))
  assert.equal(item(e, 'audit').state, '已失效')
  await e.command({ type: 'confirm', sid: 'S105', at: current(sol(e)).at })
  assert.equal(current(sol(e)).state, '已确认')
  await assert.rejects(e.command({ type: 'confirm', sid: 'S105', at: current(sol(e)).at }))
})
test('旧版已受理的申请保留，审批失效，办结不会启动新版本分支', async (t) => {
  const { e } = await setup(t)
  await e.command(release)
  const id = item(e, 'ticket').id,
    material = item(e, 'material').id
  await e.command({ ...release, version: '2.6', id: '发布-2', order: 12 })
  await assert.rejects(op(e, id, 'approve'))
  assert.equal(item(e, 'material').state, '办理中')
  await op(e, material, 'complete')
  assert.ok(e.data.tasks.every((x) => x.sid !== 'S105' || x.action !== 'audit'))
  assert.equal(item(e, 'ticket', 'S105', '2.6').state, '待审批')
})
test('默认权限、方案和标签取最严，旧审批和过期修改不可重放', async (t) => {
  const { e } = await setup(t)
  await e.command({ type: 'scope', sid: 'S105', action: 'material', value: 'review' })
  await e.command(release)
  const orig = item(e, 'material')
  assert.equal(orig.state, '待审批')
  const rev = sol(e).revision
  await e.command({ type: 'tag', sid: 'S105', tag: '限制', add: true, rev })
  await assert.rejects(
    e.command({ type: 'tag', sid: 'S105', tag: '限制', add: false, rev }),
    /数据已更新/
  )
  await e.command({ type: 'rule', tag: '限制', description: '禁止提交', effect: 'deny' })
  assert.equal(policy(e.data, sol(e), 'material'), 'deny')
  await assert.rejects(op(e, orig.id, 'approve'))
  assert.equal(item(e, 'material').state, '受阻')
  assert.equal(item(e, 'material').external, undefined)
  assert.equal(item(e, 'material', 'S111').state, '办理中')
  await e.command({ type: 'policy', action: 'ticket', value: 'deny' })
  await e.command({ type: 'scope', sid: 'S105', action: 'ticket', value: 'review' })
  assert.equal(policy(e.data, sol(e), 'ticket'), 'deny')
})
test('兼容的跨方案材料申请复用回执，取消一个关联不影响另一个', async (t) => {
  const { e } = await setup(t)
  sol(e, 'S111').owner = sol(e).owner
  await e.command(release)
  assert.equal(item(e, 'material').external, item(e, 'material', 'S111').external)
  await op(e, item(e, 'material').id, 'cancel')
  assert.equal(item(e, 'material', 'S111').state, '办理中')
})
test('回执丢失后查单复用原编号，不会重复提交', async (t) => {
  const { e } = await setup(t)
  await e.command({ type: 'fault', value: true })
  await e.command(release)
  const task = item(e, 'material')
  assert.equal(task.state, '待核实')
  await assert.rejects(op(e, task.id, 'cancel'))
  await e.command({ type: 'run', service: 'v4', sid: 'S105' })
  assert.equal(item(e, 'material').id, task.id)
  await op(e, task.id, 'reconcile')
  assert.equal(item(e, 'material').external, task.external)
  assert.equal(item(e, 'material').state, '办理中')
  await assert.rejects(op(e, task.id, 'reconcile'))
})
test('审批超时逐级转交，人工接手前不会提交', async (t) => {
  const { e, advance } = await setup(t)
  await e.command(release)
  const id = item(e, 'ticket').id
  advance(day)
  await assert.rejects(op(e, id, 'approve'), /过期/)
  await e.command({ type: 'tick' })
  assert.equal(item(e, 'ticket').assignee, '值班主管')
  advance(day)
  await e.command({ type: 'tick' })
  assert.equal(item(e, 'ticket').state, '人工待办')
  assert.equal(item(e, 'ticket').external, undefined)
  await op(e, id, 'claim')
  await op(e, id, 'approve')
  assert.ok(item(e, 'ticket').external)
})
test('图校验会拒绝多入口、悬空节点和旧版本发布，运行中的分支沿用原版本', async (t) => {
  const { e } = await setup(t)
  await e.command(release)
  const next = initialGraph()
  next.edges.pop()
  assert.throws(() => validate(next))
  next.edges.push({ from: 's2', to: 's3', condition: 'always' })
  await e.command({ type: 'graph', graph: next })
  await assert.rejects(e.command({ type: 'graph', graph: next }), /新版/)
  next.edges.push({ from: 's3', to: 's1', condition: 'always' })
  assert.throws(() => validate(next))
  await op(e, item(e, 'material').id, 'complete')
  assert.equal(item(e, 'audit').flowVer, 1)
})
test('动态停用插件可阻断接收或执行，恢复后可以重新申请', async (t) => {
  const { e } = await setup(t)
  const flag = (id: string, value: boolean) => e.command({ type: 'plugin', id, value })
  await flag('release', false)
  await assert.rejects(e.command(release))
  await flag('release', true)
  await flag('material', false)
  await e.command(release)
  assert.equal(item(e, 'material').state, '受阻')
  await flag('material', true)
  await e.command({ type: 'assess', sid: 'S105' })
  assert.equal(item(e, 'material').state, '办理中')
  await flag('ticket', false)
  await assert.rejects(op(e, item(e, 'ticket').id, 'approve'))
  assert.equal(item(e, 'ticket').state, '待审批')
})
test('定时模拟无需浏览器，到时才消费一次', async (t) => {
  const { e, advance } = await setup(t),
    count = e.data.events.length
  await e.command({ type: 'auto', value: true })
  assert.equal(e.ready(), false)
  advance(300000)
  assert.ok(e.ready())
  await Promise.all([e.command({ type: 'tick' }), e.command({ type: 'tick' })])
  assert.equal(e.data.events.length, count + 1)
})
test('数据库重启保留暂停状态和待研判记录，恢复后补处理', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awareness-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'state.sqlite')
  let e = new Engine(await testContext(t), path)
  await e.start()
  await e.command({ type: 'plugin', id: 'agent', value: false })
  await e.command(release)
  assert.equal(e.data.events[0].outcome, '待研判')
  e.db.close()
  e = new Engine(await testContext(t), path)
  await e.start()
  assert.equal(e.data.plugins.agent, false)
  assert.deepEqual(e.data.pending, ['S105', 'S111'])
  await e.command({ type: 'plugin', id: 'agent', value: true })
  await e.command({ type: 'tick' })
  assert.equal(e.data.pending.length, 0)
  assert.equal(e.data.events[0].outcome, '已研判')
  assert.equal(sol(e, 'S111').level, 2)
  e.db.close()
})
test('人工拒绝后同一事项重判不再发起申请，新版可重新提出', async (t) => {
  const { e } = await setup(t)
  await e.command(release)
  const id = item(e, 'ticket').id
  await op(e, id, 'reject')
  await e.command({ type: 'assess', sid: 'S105' })
  assert.equal(item(e, 'ticket').id, id)
  assert.equal(item(e, 'ticket').state, '已拒绝')
  await e.command({ ...release, id: '下一版', version: '2.6', order: 12 })
  assert.equal(item(e, 'ticket', 'S105', '2.6').state, '待审批')
})
