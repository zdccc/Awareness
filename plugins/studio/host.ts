import { apiRoot } from '../../shared/installation'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '../../server/main'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import { readFileSync } from 'node:fs'
export const name = 'awareness-studio'
export const inject = ['awareness', 'connection']
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}
export function apply(ctx: Context) {
  const { studio } = ctx.awareness
  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: apiRoot + '/application-package',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          await ctx.awareness.ready
          if (!studio.apps) return json({ error: '应用服务未就绪' }, 503)
          const params = new URL(request.url).searchParams
          const { name, path } = studio.apps.archive(
            params.get('id') ?? '',
            Number(params.get('version'))
          )
          return new Response(readFileSync(path), {
            headers: {
              'Content-Type': 'application/gzip',
              'Content-Disposition': 'attachment; filename="' + name + '"',
              'Cache-Control': 'no-store',
            },
          })
        } catch (e) {
          return json({ error: e instanceof Error ? e.message : '生成独立插件失败' }, 400)
        }
      },
    })
  )
  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: apiRoot + '/studio',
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
          if (command?.type === 'applicationInstall') {
            const manager = ctx.get('pluginManager')
            if (!manager || !studio.apps)
              throw Error('当前宿主无法安装，请下载独立插件后使用 DSH CLI 安装')
            const { path, expected } = studio.apps.archive(command.id, command.version, true)
            const state = await manager.installBundle(path, { expected })
            if (!['applied', 'restart-required'].includes(state.application))
              throw Error('DSH 未能启用插件，请检查宿主的 pnpm 环境及是否已安装同名插件')
            return json({ result: { restart: state.application === 'restart-required' } })
          }
          if (
            ['catalog', 'diagnostics', 'info', 'flow', 'agent', 'pageDesign', 'flowDesign'].includes(
              command?.type
            )
          )
            await studio.refreshModels?.()
          // 对话设计只生成候选配置，等待模型时无需阻塞业务事件和审批。
          if (command?.type === 'flowDesign' && !ctx.get('awarenessFlowDesigner'))
            throw Error('工作流编排器未启用')
          if (command?.type === 'pageDesign' || command?.type === 'flowDesign')
            return json({ result: await studio.command(command) })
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
