import type { Context } from '@deepseek-ai/cordis'
import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { Release } from '../../shared/applications'
import { ensure, validKey } from '../../shared/platform'

declare module '@deepseek-ai/cordis' {
  interface Context {
    awarenessApplications: AppHost
  }
}
// 发布包使用固定入口。页面、条件和能力引用只出现在版本清单中。
const entry = `import release from './manifest.json' with {type:'json'}
export const name='@awareness/app-'+release.spec.id
export const inject=['awarenessApplications','awarenessGraph']
export function apply(ctx){
 ctx.effect(()=>ctx.awarenessApplications.register(release))
}
`
export class AppHost {
  private loaded = new Map<string, Release>()
  private fibers = new Map<string, { dispose(): unknown }>()
  constructor(
    private ctx: Context,
    private directory: string
  ) {}
  register(release: Release) {
    const key = release.spec.id + ':' + release.version
    ensure(!this.loaded.has(key), '重复装载应用 ' + key)
    this.loaded.set(key, release)
    return () => {
      if (this.loaded.get(key) === release) this.loaded.delete(key)
    }
  }
  list() {
    return Array.from(this.loaded.values(), (r) => ({
      name: '@awareness/app-' + r.spec.id,
      version: r.version,
    }))
  }
  resolve(id: string, version: number) {
    return this.loaded.get(id + ':' + version)
  }
  async install(release: Release) {
    const {
      spec: { id },
      version,
    } = release
    ensure(validKey(id) && Number.isSafeInteger(version) && version > 0, '应用版本无效')
    const dir = join(this.directory, id, 'v' + version)
    mkdirSync(dir, { recursive: true })
    const pkg = {
      name: '@awareness/app-' + id.toLowerCase(),
      version: version + '.0.0',
      private: true,
      type: 'module',
      exports: { '.': './index.mjs', './package.json': './package.json' },
    }
    const manifest = JSON.stringify(release)
    for (const [file, text] of Object.entries({
      'package.json': JSON.stringify(pkg),
      'manifest.json': manifest,
      'index.mjs': entry,
    })) {
      const tmp = join(dir, '.' + randomUUID())
      writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
      renameSync(tmp, join(dir, file))
    }
    const key = id + ':' + version
    const url = pathToFileURL(join(dir, 'index.mjs'))
    const plugin = await import(url.href)
    const fiber = await this.ctx.plugin(plugin)
    if (JSON.stringify(this.loaded.get(key)) !== manifest) {
      await fiber.dispose()
      throw Error('应用插件未就绪或版本内容不一致 ' + id)
    }
    this.fibers.set(key, fiber)
  }
  async remove(id: string, version: number) {
    const key = id + ':' + version
    const fiber = this.fibers.get(key)
    if (fiber) {
      await fiber.dispose()
      this.fibers.delete(key)
    }
  }
}
