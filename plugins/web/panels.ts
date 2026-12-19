import type { ComponentType } from 'react'
import type { Studio, studioNav } from '../../ui/studio'
import type { FlowView } from '../workflow-studio/client'
export type Panels = {
  builder?: ComponentType<import('../plugin-builder/client').BuilderProps>
  studio?: { Studio: typeof Studio; nav: typeof studioNav }
  flows?: ComponentType<Parameters<typeof FlowView>[0]>
}
export function createPanels() {
  let state: Panels = {}
  const listeners = new Set<() => void>()
  const update = (next: Panels) => {
    state = next
    listeners.forEach((fn) => fn())
  }
  return {
    read: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    register: (part: Panels) => {
      update({ ...state, ...part })
      return () => {
        const next = { ...state }
        for (const k of Object.keys(part) as (keyof Panels)[]) if (next[k] === part[k]) delete next[k]
        update(next)
      }
    },
  }
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    awarenessPanels: ReturnType<typeof createPanels>
  }
}
