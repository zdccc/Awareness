import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-loop'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-store'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { sessionSummary } from '../sessions'
import type { HarnessTrace } from '../../shared/model'
import type { Decision } from './local-model'
import type { Investigation } from './risk'

const output = {
  schema: { type: 'string' as const },
  render: (_: unknown, value: string) => [{ type: 'text' as const, text: value }],
}
const route = { provider: 'awareness-mock', model: 'local-v1' }

export async function agent(
  ctx: Context,
  investigation: Investigation
): Promise<Decision & { harness: HarnessTrace }> {
  const sessionId = SessionId(randomUUID())
  const started = Date.now()
  const calls: string[] = []
  let proposal: Decision | undefined
  let failure: Error | undefined
  let aborted = false
  const handle = await ctx.agents.create({
    sessionId,
    agentOptions: route,
    setup(scope) {
      const record = (name: string, value: unknown) => {
        calls.push(name)
        return JSON.stringify({ source: name, value })
      }
      function read(name: string, description: string, load: () => unknown) {
        scope.tools.register(
          defineTool({
            name,
            description,
            parameters: {},
            output,
            async execute() {
              if (aborted || proposal || calls.includes(name)) throw Error('工具调用已结束或重复')
              try {
                return record(name, await load())
              } catch (error) {
                failure = error instanceof Error ? error : Error(String(error))
                throw failure
              }
            },
          })
        )
      }
      read('read_solution', '读取当前方案的服务版本、变更摘要和生效标签规则。', investigation.solution)
      read(
        'read_records',
        '查阅上述版本的报告和问题单，空结果代表没有匹配的记录。',
        investigation.records
      )
      if (investigation.knowledge)
        read('read_knowledge', '查询当前方案的 Wiki 说明与知识库记录。', investigation.knowledge)
      scope.tools.register(
        defineTool({
          name: 'submit_assessment',
          description: '根据已读取的证据提交一次暂定风险和跟进建议。此工具不执行外部操作。',
          parameters: {
            level: { type: 'number', required: true, description: '风险等级，0 到 3 的整数' },
            priority: { type: 'string', required: true, description: 'P1、P2 或 P3' },
            reason: { type: 'string', required: true, description: '引用业务事实的依据摘要' },
            gap: { type: 'string', required: true, description: '待核实项，完整时留空' },
            plan: {
              type: 'string',
              required: true,
              description: 'follow-up 建议跟进或 observe 继续观察',
            },
          },
          output,
          async execute({ level, priority, reason, gap, plan }) {
            if (
              aborted ||
              proposal ||
              !calls.includes('read_solution') ||
              !calls.includes('read_records') ||
              (investigation.knowledge && !calls.includes('read_knowledge'))
            )
              throw Error('证据不完整或重复提交')
            if (
              !Number.isInteger(level) ||
              level < 0 ||
              level > 3 ||
              !['P1', 'P2', 'P3'].includes(priority) ||
              !reason.trim() ||
              reason.length > 3000 ||
              gap.length > 1000 ||
              (plan !== 'follow-up' && plan !== 'observe')
            )
              throw Error('无效的研判建议')
            proposal = { level, priority, reason, gap, plan }
            return record('submit_assessment', { accepted: true })
          },
        })
      )
    },
  })
  const agent = handle.agent
  const timeout = setTimeout(() => {
    aborted = true
    agent.cancel({ kind: 'user' })
  }, 10000)
  try {
    agent.followup(
      createUserMessage({
        content: [
          {
            type: 'text',
            text: JSON.stringify({ solution: investigation.sid, trigger: investigation.trigger }),
          },
        ],
        source: { kind: 'user' },
      })
    )
    await agent.whenIdle()
    if (aborted) throw Error('研判超时')
    if (failure) throw failure
    const flushed = await ctx.sessions.flush(agent.session)
    if (!flushed) throw Error('Harness 会话未落盘')
    if (!proposal) throw Error('Harness 未提交有效研判')
    const saved = await sessionSummary(ctx, sessionId)
    if (
      !saved.completed ||
      saved.errors ||
      saved.results !== calls.length ||
      saved.tools.join(',') !== calls.join(',')
    )
      throw Error('Harness 会话未正常结束或工具结果不完整')
    return {
      ...proposal,
      harness: {
        sessionId,
        ...route,
        tools: saved.tools,
        plan: proposal.plan,
        elapsedMs: Date.now() - started,
      },
    }
  } finally {
    clearTimeout(timeout)
    await handle.dispose()
  }
}
