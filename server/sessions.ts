import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { SessionSummary } from '../shared/model'

// 仅暴露事件统计及工具名，原始 prompt、工具参数和业务材料留在本地。
export async function sessionSummary(ctx: Context, id: string): Promise<SessionSummary> {
  const reader = await ctx.sessionPersistence.open(SessionId(id), 'read')
  try {
    const { events } = await reader.read()
    const totals: SessionSummary = {
      sessionId: id,
      modelSteps: 0,
      completed: false,
      tools: [],
      results: 0,
      errors: 0,
    }
    for (const event of events) {
      switch (event.type) {
        case 'assistant/message':
          totals.modelSteps++
          break
        case 'tool/call':
          totals.tools.push(event.data.name)
          break
        case 'tool/result':
          totals.results++
          if (event.data.message.isError) totals.errors++
          break
        case 'turn/end':
          totals.completed = event.data.reason.kind === 'completed'
          break
      }
    }
    return totals
  } finally {
    await reader.close()
  }
}
