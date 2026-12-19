import type { Context } from '@deepseek-ai/cordis'
import type {} from '../web/panels'
import { Studio, studioNav } from '../../ui/studio'
export const inject = ['awarenessPanels']
export function apply(ctx: Context) {
  ctx.effect(() => ctx.awarenessPanels.register({ studio: { Studio, nav: studioNav } }))
}
