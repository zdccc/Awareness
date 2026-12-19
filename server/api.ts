import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from './main'
import type {} from './web-events'
import { readFileSync } from 'node:fs'
import { sessionSummary } from './sessions'
import { publishEntry } from './entry'

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

export default {
  name: 'awareness-api',
  inject: [
    'awareness',
    'webServer',
    'connection',
    'connection.authentication',
    'sessionPersistence',
    'agentLoop',
    'tools',
    'sessions',
  ],
  apply(ctx: Context) {
    const entryReady = publishEntry(ctx)
    const { engine, studio } = ctx.awareness
    const version = JSON.parse(
      readFileSync('node_modules/@deepseek-ai/dsh/package.json', 'utf8')
    ).version
    const port = ctx.webServer.port
    const hosts = new Set(['localhost:' + port, '127.0.0.1:' + port])
    ctx.on(
      'webserver/request',
      async (req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('Referrer-Policy', 'no-referrer')
        const host = req.headers.host
        if (
          !host ||
          !hosts.has(host) ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)
        ) {
          res.writeHead(403)
          res.end()
          return
        }
        await next()
      },
      true
    )

    // 唯一允许匿名读取的业务路由。仅提供运行态，不回传业务数据和登录入口。
    ctx.effect(() =>
      ctx.webServer.register({
        kind: 'exact',
        path: '/api/health',
        auth: 'anonymous',
        resource: async () =>
          json({
            ok: entryReady(),
            app: 'Awareness',
            version,
            clients: (await ctx.serial('awareness/client')) ?? [],
            runtime: 'deepseek-harness',
            profile: 'awareness',
            mode: engine ? 'mock' : 'core',
            modelConfigured: !!studio.modelName?.(),
            workflowEngine: 'langgraph',
            management: process.env.AWARENESS_STUDIO !== '0',
            webServer: '@deepseek-ai/dsh-host-webserver',
            authenticatedApi: entryReady() && !!ctx.connection.authentication,
            agentLoop: !!ctx.agentLoop,
            sessions: !!ctx.sessions && !!ctx.sessionPersistence,
            tools: !!ctx.tools,
          }),
      })
    )

    // Connection 的精确路由默认仅向已认证的 owner 开放。
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: '/api/state',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const rev = new URL(request.url).searchParams.get('rev')
          if (!engine)
            return json(
              rev === '0'
                ? { unchanged: true }
                : {
                    mode: 'core',
                    revision: 0,
                    solutions: [],
                    services: [],
                    events: [],
                    tasks: [],
                    pending: [],
                    logs: [],
                  }
            )
          return json(rev === String(engine.data.revision) ? { unchanged: true } : engine.data)
        },
      })
    )
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: '/api/command',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
            return json({ error: '仅支持 JSON' }, 415)
          try {
            // DSH 会话附件使用宿主上限，业务指令保留独立的 32 KB 限制。
            const body = await request.arrayBuffer()
            if (body.byteLength > 32000) return json({ error: '内容过长' }, 413)
            const input = JSON.parse(new TextDecoder().decode(body))
            if (input?.application) return json({ error: '应用操作需由已发布页面触发' }, 400)
            if (!engine) return json({ error: '未安装对应的领域插件' }, 404)
            const message = await engine.command(input)
            return json({ message, state: engine.data })
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : '执行失败' }, 400)
          }
        },
      })
    )

    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: '/api/apps',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
              return json({ error: '仅支持 JSON' }, 415)
            const body = await request.arrayBuffer()
            if (body.byteLength > 16000) return json({ error: '请求过大' }, 413)
            const command = JSON.parse(new TextDecoder().decode(body))
            await ctx.awareness.ready
            if (!studio.apps) return json({ error: '应用服务未就绪' }, 503)
            const result = await studio.exclusive(() => studio.apps!.business(command))
            return json({ result })
          } catch (e) {
            return json({ error: e instanceof Error ? e.message : '应用操作失败' }, 400)
          }
        },
      })
    )
    // 保留原有的按 ID 查询路径。只允许读取本平台研判记录已关联的会话。
    ctx.effect(() =>
      ctx.webServer.register({
        kind: 'prefix',
        path: '/api/sessions',
        auth: 'required',
        resource: async (request, peer) => {
          if (peer?.principal.kind !== 'owner') return json({ error: '无权读取会话' }, 403)
          const id = new URL(request.url).pathname.slice('/api/sessions/'.length)
          if (
            !id ||
            !engine ||
            !engine.data.solutions.some((sol) => sol.history.some((a) => a.harness?.sessionId === id))
          )
            return json({ error: '没有关联的会话' }, 404)
          return json(await sessionSummary(ctx, id))
        },
      })
    )
  },
}
