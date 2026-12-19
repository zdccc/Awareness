import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { WebEntryUrl } from '@deepseek-ai/dsh-host-webserver'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// 仅将官方进程登录入口交给同一 WSL 用户的启动脚本，避免在服务日志打印令牌。
export function publishEntry(ctx: Context) {
  const port = ctx.webServer.port
  if (port === undefined || !process.env.DSH_HOME) throw Error('未配置 Harness 端口或 DSH_HOME')
  const origin = 'http://localhost:' + port
  const dir = join(process.env.DSH_HOME, 'runtime')
  const path = join(dir, 'awareness-' + port + '.url')
  let ready = false
  let active = true
  ctx.effect(() => () => {
    active = false
    rmSync(path, { force: true })
  })
  void Promise.resolve(ctx.get('loader')?.await())
    .then(() => ctx.awareness.ready)
    .then(() => {
      if (!active) return
      const entries: WebEntryUrl[] = []
      ctx.emit(ctx.webServer, 'webserver/entry-url', origin, entries)
      const entry = entries.find((item) => item.open)
      if (!entry) throw Error('未加载 Harness 登录插件')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const temp = path + '.' + process.pid
      writeFileSync(temp, entry.url + '\n', { mode: 0o600, flag: 'wx' })
      renameSync(temp, path)
      ready = true
      const tip = process.env.AWARENESS_WEB === '0' ? '无界面模式' : '首次登录请运行 ./start.sh --open'
      console.log('Awareness · DeepSeek Harness · ' + origin + ' · ' + tip)
    })
    .catch(() => {
      if (active) console.error('无法准备 Harness 登录入口，请检查 profile、数据目录与权限。')
    })
  return () => active && ready
}
