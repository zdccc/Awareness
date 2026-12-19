import type { Context } from '@deepseek-ai/cordis'
import type {} from '../../server/main'
import type {} from '@deepseek-ai/dsh-client-connection'
export const name = 'awareness-studio'
export const inject = ['awareness', 'connection']
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}
export function apply(ctx: Context) {
  const { studio } = ctx.awareness
  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: '/api/studio',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
          return json({ error: '仅支持 JSON' }, 415)
        try {
          const data = await request.arrayBuffer()
          if (data.byteLength > 64000) return json({ error: '配置超过 64 KB' }, 413)
          await ctx.awareness.ready
          const command = JSON.parse(new TextDecoder().decode(data))
          if (['catalog', 'diagnostics', 'info', 'flow', 'agent'].includes(command?.type))
            await studio.refreshModels?.()
          const result = await studio.exclusive(() => {
            if (command.type === 'flow') {
              const editor = ctx.get('awarenessFlowDesigner')
              if (!editor) throw Error('工作流编排器未启用')
              command.flow = editor.compile(command.flow)
            }
            return studio.command(command)
          })
          return json({ result })
        } catch (e) {
          return json({ error: e instanceof Error ? e.message : '平台操作失败' }, 400)
        }
      },
    })
  )
}
