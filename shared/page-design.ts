import type { Page, PackageInfo } from './platform'

export type DesignMessage = { role: 'user' | 'assistant'; text: string }
export type DesignAnswer = { reply: string; page?: Page }
export function designPlugins(packages: PackageInfo[]) {
  return packages.filter(
    ({ enabled, capabilities: c }) =>
      enabled && (c.queries.length || c.sources.length || c.workflows.length || c.actions.length)
  )
}
