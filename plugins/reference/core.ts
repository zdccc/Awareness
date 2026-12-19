import type { Context } from '@deepseek-ai/cordis'
import { Catalog } from './protocol'
export const name = 'awareness-catalog'
export function apply(ctx: Context) {
  ctx.provide('awarenessCatalog', new Catalog())
}
