import type {} from '@deepseek-ai/dsh-app-boot'
import { installed } from '../shared/installation'
import type { Context } from '@deepseek-ai/cordis'
import type { Engine } from './engine'
import { HarnessModels } from './platform/harness-models'
import { dshDefault, type Ask } from '../shared/platform'
import { DatabaseSync } from 'node:sqlite'
import { AppPublisher } from './platform/app-package'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { AwarenessPlugins } from './platform/discovery'
import { Applications } from './platform/applications'
import { Studio } from './platform/studio'
import { Registry } from './platform/registry'

declare module '@deepseek-ai/cordis' {
  interface Context {
    awareness: { dir: string; engine?: Engine; studio: Studio; ready?: Promise<void> }
    awarenessModel: { title: string; ask: Ask }
  }
}

// 仅隔离测试构建会提供领域引擎。默认 profile 不导入演示模块，也不创建示例数据表。
type Fixture = (
  ctx: Context,
  path: string
) => {
  engine: Engine
  ask: Ask
  attach: (studio: Studio) => void
}

export function platform(fixture?: Fixture) {
  return {
    name: 'awareness-core',
    inject: ['awarenessGraph', 'sessionPersistence', 'agents', 'agentLoop', 'sessions', 'tools', 'llm'],
    async apply(ctx: Context, config?: { dataDir?: string }) {
      if (installed && !config?.dataDir) throw Error('缺少 Awareness 数据目录，请检查插件配置')
      const dir = resolve(config?.dataDir || process.env.AWARENESS_DATA || '.local/data')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const path = resolve(dir, 'awareness.sqlite')
      const example = fixture?.(ctx, path)
      const engine = example?.engine
      const db = engine?.db ?? new DatabaseSync(path)
      if (!engine) {
        db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL')
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='demo'").get()) {
          db.close()
          throw Error('该目录包含旧演示库。请先归档旧目录或通过 AWARENESS_DATA 指定独立的核心数据目录。')
        }
      }
      const model = () => ctx.get('awarenessModel')
      const native = new HarnessModels(ctx)
      const ask: Ask =
        example?.ask ??
        ((id, q) => {
          if (id.startsWith('dsh:')) return native.ask(id, q)
          const legacy = model()
          if (legacy) return legacy.ask(id, q)
          if (id === 'local' && (q.kind === 'decide' || q.kind === 'node'))
            return native.ask(dshDefault, q)
          throw Error('尚未接入模型服务')
        })
      const studio = new Studio(new Registry(), db, ask, undefined, resolve(dir, 'authored'))
      const legacyTitle = () => (example ? '本地模拟' : model()?.title)
      studio.modelOptions = () => {
        const title = legacyTitle()
        const available = example ? [] : native.options()
        return title
          ? [
              ...available,
              { id: 'local', title: title + ' · 标准' },
              { id: 'conservative', title: title + ' · 仅最高影响' },
            ]
          : available
      }
      studio.modelName = () => legacyTitle() ?? native.options()[0]?.title
      studio.canDraft = () => !!legacyTitle()
      if (!example) {
        studio.refreshModels = () => native.refresh()
        studio.decisionTimeout = 60000
      }
      ctx.effect(() => async () => {
        await studio.idle()
        if (engine) await engine.close()
        else db.close()
      })
      await engine?.start()
      studio.driver = ctx.awarenessGraph
      new AwarenessPlugins(ctx, studio)
      let loaded = false
      const ready = Promise.resolve(ctx.get('loader')?.await()).then(async () => {
        studio.apps = new Applications(
          studio,
          engine,
          engine ? undefined : new AppPublisher(studio, resolve(dir, 'applications'))
        )
        example?.attach(studio)
        if (!example) void native.refresh().catch(() => {})
        await studio.recover()
        loaded = true
      })
      ready.catch((e) => console.error('应用装载失败', e))
      ctx.provide('awareness', { dir, engine, studio, ready })
      ctx.effect(() => {
        let busy = false
        const timer = setInterval(() => {
          if (!loaded) return
          if (!busy) {
            busy = true
            studio
              .exclusive(() => studio.tick())
              .catch(console.error)
              .finally(() => {
                busy = false
              })
          }
          if (engine?.ready()) engine.command({ type: 'tick' }).catch(console.error)
        }, 3000)
        return () => clearInterval(timer)
      })
    },
  }
}
export default platform()
