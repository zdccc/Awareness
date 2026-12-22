import { Service, type Context } from '@deepseek-ai/cordis'
import { ensure, type PluginInfo, type Row } from '../../shared/platform'
import type { Bundle } from './registry'
import type { Sources } from './sources'
import type { Role } from './provider'

export type Declaration = PluginInfo & {
  // 仅受信任的原生提供方可显式提供自包含 ESM 工厂。绝不扫描宿主目录收集代码。
  standaloneModule?: string
} & (
    | ({ kind: 'source' } & Pick<Bundle, 'sources' | 'queries'>)
    | ({ kind: 'process' } & Pick<Bundle, 'actions' | 'workflows' | 'flows' | 'queries'>)
    | ({ kind: 'agent' } & Pick<Bundle, 'agents'>)
    | ({ kind: 'component' } & Pick<Bundle, 'views' | 'pages'>)
  )
declare module '@deepseek-ai/cordis' {
  interface Context {
    awarenessPlugins: AwarenessPlugins
  }
}

// Cordis 会将 this.ctx 绑定到调用服务的 DSH 插件。身份与释放都属于调用方。
export class AwarenessPlugins extends Service {
  constructor(
    ctx: Context,
    private readonly runtime: Sources
  ) {
    super(ctx, 'awarenessPlugins')
  }
  register(input: Declaration) {
    const provider = this.ctx.fiber.runtime?.name
    ensure(provider, '需要具名的 DSH 插件')
    const { kind, standaloneModule, ...definition }: Bundle & { kind: Role; standaloneModule?: string } =
      input
    const { registry } = this.runtime
    let attached = false
    this.ctx.effect(() => {
      const detach = registry.provide(provider, kind, definition, standaloneModule)
      attached = true
      return () => {
        attached = false
        detach()
      }
    })
    const ids = new Set(definition.sources?.map((s) => s.id) ?? [])
    return {
      publish: (id: string, key: string, data: Row) => {
        ensure(
          attached && kind === 'source' && ids.has(id) && registry.owner(id) === definition.id,
          '仅可从当前插件发布已声明的事件'
        )
        return this.runtime.publish(id, key, data)
      },
    }
  }
  list(kind?: Role) {
    return this.runtime.registry.discover(kind)
  }
}
