import type { Context } from '@deepseek-ai/cordis'
import type {} from '../../server/main'
import type { Flow } from '../../shared/platform'
declare module '@deepseek-ai/cordis' {
  interface Context {
    awarenessFlowDesigner: { compile: (f: Flow) => Flow }
  }
}
export const name = 'awareness-workflow-studio'
export const inject = ['awareness']
export function apply(ctx: Context) {
  ctx.provide('awarenessFlowDesigner', {
    compile(flow) {
      ctx.awareness.studio.validateFlow(flow)
      return structuredClone(flow)
    },
  })
}
