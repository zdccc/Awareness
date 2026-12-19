import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {} from '@deepseek-ai/dsh-workspace'
import { DEFAULT_WORKSPACE_DIRECTORY } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-modules'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '../../server/web-events'
import { loginHelp } from './login'

export const name = 'awareness-web'
export const inject = ['clientModules', 'webServer', 'connection', 'workspaceRegistry']

export async function apply(ctx: Context) {
  // DSH 只在工作区与会话均为空时自动初始化。升级或先无界面运行的实例可能已有研判会话。
  // 仅在首次建立工作区目录时补登记，保留已选工作区和用户后续的移除操作。
  const home = process.env.DSH_HOME
  if (!home) throw Error('需要 Awareness 专用 DSH_HOME')
  const directory = join(home, 'workspaces', 'deepseek-harness', DEFAULT_WORKSPACE_DIRECTORY)
  if (!ctx.workspaceRegistry.list().length && !existsSync(directory)) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    await ctx.workspaceRegistry.create(directory)
  }

  const port = ctx.webServer.port
  if (port === undefined) throw Error('Harness Web Server 未就绪')
  ctx.on('awareness/client', () => ctx.clientModules.graph().entries.map((e) => e.id))

  // 官方 frontend-static 负责页面和静态文件。只为当前页面的引导脚本附加 CSP nonce。
  const current = new AsyncLocalStorage<string>()
  ctx.effect(() =>
    ctx.webServer.tapIndex((html) => {
      const nonce = current.getStore()
      return nonce ? html.replace(/<script(?=\s|>)/g, '<script nonce="' + nonce + '"') : html
    })
  )
  ctx.on('webserver/request', async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== '/' && url.pathname !== '/index.html') return next()
    const nonce = randomBytes(18).toString('base64')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'nonce-" +
        nonce +
        "'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'"
    )
    // 只替换浏览器导航的 401 提示。授权决定仍由 Harness 作出，
    // 正常访问和官方登录回调都继续走原有中间件和静态页面。
    if (
      req.method === 'GET' &&
      req.headers.accept?.includes('text/html') &&
      !url.searchParams.has('token')
    ) {
      const result = ctx.bail(
        ctx.webServer,
        'webserver/authorize',
        {
          headers: req.headers,
          method: req.method,
          url,
          transport: 'http',
          socket: req.socket,
        },
        'required'
      )
      if (result?.kind === 'deny' && result.status === 401) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(loginHelp(port, nonce))
        return
      }
    }
    await current.run(nonce, next)
  })
}
