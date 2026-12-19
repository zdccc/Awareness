import type { Context } from '@deepseek-ai/cordis'
import type {} from '../main'
import type {} from './discovery'
import type { Bundle, Factory } from './registry'
import { ensure } from '../../shared/platform'
export const groups = {
  source: ['sources', 'queries'],
  process: ['actions', 'workflows', 'flows'],
  agent: ['agents'],
  component: ['pages', 'views'],
} as const
export type Role = keyof typeof groups

// 一个 DSH 入口只提供该类型的能力。历史发布记录的插件编号保留为分组键。
export function defineProvider(name: string, role: Role, create: Factory) {
  return {
    name,
    kind: role,
    inject: ['awareness', 'awarenessPlugins'],
    apply(ctx: Context) {
      let binding: ReturnType<typeof ctx.awarenessPlugins.register> | undefined
      const definition = create({
        ctx,
        publish(source, key, data) {
          ensure(binding, '请在插件完成登记后发布事件')
          return binding.publish(source, key, data)
        },
      })
      const { id, title, version, description } = definition
      const part: Bundle = { id, title, version, description }
      for (const k of groups[role])
        if (definition[k]?.length) Object.assign(part, { [k]: definition[k] })
      ensure(
        groups[role].some((k) => part[k]?.length),
        '插件没有声明对应能力 ' + name
      )
      binding = ctx.awarenessPlugins.register({ kind: role, ...part })
    },
  }
}
