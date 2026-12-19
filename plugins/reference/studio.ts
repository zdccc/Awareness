import type { Context } from '@deepseek-ai/cordis'
import type { Application, Catalog } from './protocol'
declare module '@deepseek-ai/cordis' {
  interface Context {
    awarenessStudio: {
      list: Catalog['list']
      preview: Catalog['preview']
      compile: (draft: unknown) => Application
    }
  }
}
// 管理面服务端最小入口。真实 Web 端另配 dsh.client。
export const name = 'awareness-studio'
export const inject = ['awarenessCatalog']
export function apply(ctx: Context) {
  const catalog = ctx.awarenessCatalog
  ctx.provide('awarenessStudio', {
    list: (kind) => catalog.list(kind),
    preview: (...args) => catalog.preview(...args),
    compile: (draft) => catalog.check(draft),
  })
}
