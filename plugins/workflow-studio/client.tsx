import type { Context } from '@deepseek-ai/cordis'
import type {} from '../web/panels'
import type { ContextType } from 'react'
import { StudioCtx } from '../../ui/studio/common'
import { Flows } from '../../ui/studio/flows'
export const inject = ['awarenessPanels']
export function FlowView({ value, id }: { value: ContextType<typeof StudioCtx>; id?: string }) {
  return (
    <StudioCtx.Provider value={value}>
      <Flows id={id} />
    </StudioCtx.Provider>
  )
}
export function apply(ctx: Context) {
  ctx.effect(() => ctx.awarenessPanels.register({ flows: FlowView }))
}
