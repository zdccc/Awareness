import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatAnswer } from '../server/plugins/chat-model'
import { seed } from '../server/seed'
import { sev } from '../shared/model'

test('官方会话里的模拟查询读取当前业务快照，不改写审批与风险', () => {
  const state = seed(Date.now())
  const before = structuredClone(state)
  const count = state.solutions.filter((s) => s.level >= 2).length
  const waiting = state.tasks.filter((t) => t.state === '待审批').length
  assert.ok(chatAnswer(state, '哪些是高风险方案？').includes(count + ' 个为高风险及以上'))
  assert.ok(chatAnswer(state, '请通过审批').includes(waiting + ' 项待审批'))
  const solution = state.solutions[0]
  assert.ok(chatAnswer(state, solution.name).includes(sev(solution.level)))
  assert.deepEqual(state, before)
  state.solutions[0].level = 0
  assert.ok(chatAnswer(state, solution.name).includes('低风险'))
})
test('非业务问题给出本地演示范围提示', () => {
  assert.match(chatAnswer(seed(Date.now()), '你好'), /只读查询演示数据/)
})
