import type { Context } from '@deepseek-ai/cordis'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { BusinessRuntime, PublishedApplications } from '../../server/platform/business-runtime'
import { Registry, type Bundle } from '../../server/platform/registry'
import type { Role } from '../../server/platform/provider'
import { HarnessModels } from '../../server/platform/harness-models'
import { isolatedDeclaration } from '../plugin-builder/runtime'
import type { Release as Plugin } from '../plugin-builder/contract'
import type { Publication, Release } from '../../shared/applications'
import { dshDefault, ensure, validKey, type Policy } from '../../shared/platform'
import components from '../bundles/components'

export type Assets = {
  key: string
  plugins: { spec: Plugin; code: string }[]
  policies: Record<string, Policy>
  schedules: { source: string; seconds: number }[]
}
type Native = (env: {
  storage: DatabaseSync
  publish: BusinessRuntime['publish']
}) => Bundle & { kind: Role }

// 每个安装包只运行一个应用。它不注册全局平台服务，也不向宿主开放编辑入口。
export function application(release: Release, assets: Assets, native: Native[]) {
  const { key } = assets
  const id = release.spec.id
  ensure(validKey(id) && /^[a-z][a-z0-9_.-]*$/.test(key), '应用编号无效')
  return {
    name: '@awareness/app-' + key,
    inject: ['connection', 'llm'],
    async apply(ctx: Context, config: { dataDir: string }) {
      mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })
      const db = new DatabaseSync(join(config.dataDir, 'application.sqlite'))
      let runtime: BusinessRuntime | undefined
      ctx.effect(() => async () => {
        await runtime?.idle()
        db.close()
      })
      db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000')
      const registry = new Registry()
      const models = new HarnessModels(ctx)
      const studio = new BusinessRuntime(registry, db, (model, q) =>
        models.ask(model === 'local' ? dshDefault : model, q)
      )
      runtime = studio
      if (Object.hasOwn(release.versions, 'components')) registry.mount(components())
      for (const { spec, code } of assets.plugins) {
        const { kind, ...decl } = isolatedDeclaration(spec, { 'index.js': code }, db)
        registry.provide(kind + '-' + spec.id, kind, decl)
      }
      for (const [i, load] of native.entries()) {
        const { kind, ...decl } = load({ storage: db, publish: studio.publish.bind(studio) })
        registry.provide('native-' + i, kind, decl)
      }
      for (const [plugin, version] of Object.entries(release.versions))
        ensure(registry.packages.get(plugin)?.version === version, '应用缺少所需版本 ' + plugin)
      ensure(registry.packages.size === Object.keys(release.versions).length, '存在未声明的业务依赖')
      Object.assign(studio.rules, assets.policies)
      const old = studio.bus.load<Publication[]>('apps', [])[0]
      ensure(!old || old.id === id, '数据目录已被其他应用占用')
      // 旧审批继续按原流程恢复，并受新版本的授权和依赖版本检查约束。
      const history = old?.releases.filter((r) => r.version !== release.version) ?? []
      studio.bus.save('apps', [
        { id, revision: release.version, enabled: true, releases: [release, ...history] },
      ])
      const apps = new PublishedApplications(studio)
      const planned = new Map(assets.schedules.map((item) => [item.source, item.seconds]))
      for (const job of [...studio.schedules])
        if (!planned.has(job.source)) studio.schedule(job.source, 0)
      for (const [source, seconds] of planned)
        if (!studio.schedules.some((j) => j.source === source && j.seconds === seconds))
          studio.schedule(source, seconds)
      await studio.recover()
      const root = '/api/dsh-app/' + key
      // 使用宿主默认的 owner 鉴权，业务路由只允许本应用的页面与操作。
      for (const route of ['apps', 'events'])
        ctx.effect(() =>
          ctx.connection.fetch.register({
            path: root + '/' + route,
            methods: ['POST'],
            requestBody: 'buffered',
            fetch: async (request) => {
              const reply = (value: unknown, status = 200) =>
                Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
              try {
                if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
                  return reply({ error: '仅支持 JSON' }, 415)
                const body = await request.arrayBuffer()
                if (body.byteLength > (route === 'events' ? 64000 : 16000))
                  return reply({ error: '请求过大' }, 413)
                const c = JSON.parse(new TextDecoder().decode(body))
                const result = await studio.exclusive(async () => {
                  if (route === 'events') {
                    ensure(validKey(c.source) && registry.available(c.source), '应用未接入该数据源')
                    const receipt = studio.publish(c.source, c.key, c.input)
                    await studio.tick()
                    return receipt
                  }
                  ensure(c.type === 'list' || c.id === id, '应用编号不匹配')
                  return apps.business(c)
                })
                return reply({ result })
              } catch (e) {
                return reply({ error: e instanceof Error ? e.message : '应用操作失败' }, 400)
              }
            },
          })
        )
      let busy = false
      ctx.effect(() => {
        const timer = setInterval(() => {
          if (busy) return
          busy = true
          void studio
            .exclusive(() => studio.tick())
            .catch(console.error)
            .finally(() => {
              busy = false
            })
        }, 3000)
        return () => clearInterval(timer)
      })
    },
  }
}
