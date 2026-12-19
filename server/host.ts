import type { Context } from '@deepseek-ai/cordis'

import { kinds, type PluginId, type State } from '../shared/model'
import { handlers, type InputOf, type OutputOf } from './plugins'
import { LocalModel } from './plugins/local-model'
type Call = { plugin: PluginId; data: unknown }
declare module '@deepseek-ai/cordis' {
  interface Events {
    'awareness/call'(call: Call): Promise<unknown>
  }
}
export class PluginHost {
  constructor(private readonly ctx: Context) {}
  private active = new Map<PluginId, { dispose(): unknown }>()
  async start(flags: State['plugins']) {
    await this.ctx.plugin({
      name: 'local-provider',
      inject: ['llm'],
      apply(c: Context) {
        c.effect(() => c.llm.registerAdapter(['awareness-mock'], new LocalModel()))
      },
    })
    for (const key of Object.keys(handlers) as PluginId[]) if (flags[key]) await this.enable(key, true)
  }
  async enable<K extends PluginId>(key: K, enabled: boolean) {
    if (this.active.has(key) === enabled) return
    if (!enabled) {
      await this.active.get(key)?.dispose()
      this.active.delete(key)
      return
    }
    const fiber = await this.ctx.plugin({
      name: 'awareness-' + key,
      inject:
        key === 'agent' ? ['llm', 'agents', 'tools', 'sessions', 'agentLoop', 'sessionPersistence'] : [],
      apply(c: Context) {
        c.on('awareness/call', async ({ plugin, data }: Call) => {
          if (plugin === key) {
            const run = handlers[key] as (ctx: Context, input: InputOf<K>) => unknown
            return run(c, data as InputOf<K>)
          }
        })
      },
    })
    this.active.set(key, fiber)
  }
  async call<K extends PluginId>(plugin: K, data: InputOf<K>): Promise<OutputOf<K>> {
    const value = await this.ctx.serial('awareness/call', { plugin, data })
    if (value === undefined) throw Error(kinds[plugin] + '插件未启用')
    return value as OutputOf<K>
  }
}
