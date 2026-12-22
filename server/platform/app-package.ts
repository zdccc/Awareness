import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { create } from 'tar'
import type { Assets } from '../../plugins/application/host'
import type { Release as Plugin } from '../../plugins/plugin-builder/contract'
import type { Definition, Release } from '../../shared/applications'
import { ensure, validKey } from '../../shared/platform'
import type { Studio } from './studio'

export function packageKey(id: string) {
  ensure(validKey(id), '应用编号无效')
  return id.toLowerCase() === id
    ? id
    : id.toLowerCase() + '-' + createHash('sha256').update(id).digest('hex').slice(0, 10)
}
function template(file: string) {
  return readFileSync(new URL('./application/' + file, import.meta.url), 'utf8')
}
type Files = Record<string, string>

// 只读取当前版本锁定的可执行代码。临时工作区、凭据、样本和运行记录均不参与打包。
export class AppPublisher {
  constructor(
    private studio: Studio,
    private directory: string
  ) {}
  private collect(r: Definition, build: boolean) {
    const plugins: Assets['plugins'] = []
    const modules: string[] = []
    const s = this.studio
    const read = s.storage.prepare(
      'SELECT spec,' +
        (build ? 'files' : 'NULL AS files') +
        " FROM builder_versions WHERE id=? AND spec->>'version'=? ORDER BY seq DESC LIMIT 1"
    )
    for (const [id, version] of Object.entries(r.versions)) {
      if (id === 'components' && version === '1.0') continue
      const row = read.get(id, version)
      if (row) {
        const spec: Plugin = JSON.parse(String(row.spec))
        ensure(
          spec.id === id && spec.version === version && spec.mode === 'typescript',
          '请用插件助手重新部署 ' + id + ' 后再发布'
        )
        if (build) {
          const code = JSON.parse(String(row.files))['index.js']
          ensure(typeof code === 'string' && code.trim(), '插件缺少运行代码 ' + id)
          plugins.push({ spec, code })
        }
        continue
      }
      const parts = s.registry.portable(id)
      ensure(
        s.registry.packages.get(id)?.version === version && parts.length,
        '缺少可独立打包的插件 ' + id + ' v' + version
      )
      for (const part of parts) {
        ensure(
          part.standaloneModule?.trim(),
          '插件 ' + part.provider + ' 未声明独立运行模块，无法打包。请更换插件或提供 standaloneModule。'
        )
        modules.push(part.standaloneModule!)
      }
    }
    return { plugins, modules }
  }
  check(r: Definition) {
    this.collect(r, false)
  }
  private files(r: Release) {
    const {
      spec: { id, title },
      version,
    } = r
    const key = packageKey(id)
    const { plugins, modules } = this.collect(r, true)
    const { rules, schedules } = this.studio
    const assets: Assets = {
      key,
      plugins,
      policies: Object.fromEntries(Object.entries(rules).filter(([op]) => r.targets.includes(op))),
      schedules: schedules
        .filter((j) => Object.hasOwn(r.versions, j.source))
        .map(({ source, seconds }) => ({ source, seconds })),
    }
    const name = '@awareness/app-' + key
    const pkg = {
      name,
      version: version + '.0.0',
      private: true,
      type: 'module',
      description: title,
      exports: {
        '.': './index.mjs',
        './client': './client.js',
        './package.json': './package.json',
        './cordis.patch.yml': './cordis.patch.yml',
      },
      ...JSON.parse(template('metadata.json')),
    }
    const entry = [
      "import { application } from './runtime.mjs'",
      "import release from './manifest.json' with {type:'json'}",
      "import assets from './assets.json' with {type:'json'}",
      ...modules.map((_, i) => 'import factory' + i + " from './native-" + i + ".mjs'"),
      'export default application(release,assets,[' +
        modules.map((_, i) => 'factory' + i).join(',') +
        '])',
    ]
    const patch = [
      '- insert:',
      '    - id: dsh-app-' + key,
      "      name: '" + name + "'",
      '      inject: [connection, llm]',
      '      config:',
      "        dataDir: !!js \"dshHomePath('applications',ctx.profileContext.name,'" + key + '\')"',
    ]
    const files: Files = {
      'package.json': JSON.stringify(pkg, null, 2) + '\n',
      'manifest.json': JSON.stringify(r, null, 2) + '\n',
      'assets.json': JSON.stringify(assets, null, 2) + '\n',
      'cordis.patch.yml': patch.join('\n') + '\n',
      'index.mjs': entry.join('\n') + '\n',
      'runtime.mjs': template('runtime.mjs'),
      'runner.mjs': template('runner.mjs'),
      'client.js': template('lib/client.js')
        .replaceAll('__APP_KEY__', () => key)
        .replace('__APP_METADATA__', () => JSON.stringify({ id, key, title })),
      'THIRD_PARTY_NOTICES.txt': template('THIRD_PARTY_NOTICES.txt'),
      'README.md':
        [
          '# ' + title + ' · v' + version,
          '在目标 DSH Web 中运行 `dsh plugin --profile web add /absolute/path/to/application.tgz`，或将参数替换为本目录的绝对路径。用已登录的浏览器从 DSH 侧栏打开应用。',
          '运行环境为 Linux / WSL、Node.js 24.24.0、DSH Web rc.2 或 rc.4。隔离代码需要 bubblewrap 和 prlimit。模型与工具权限由目标 DSH 提供。',
          '应用数据位于 DSH 主目录下的 applications/<profile>/' +
            key +
            '。安装包不含历史业务数据。避免对同一数据源同时启用多份定时采集。',
          '通过宿主认证后向 `/api/dsh-app/' +
            key +
            '/events` POST JSON，传入 source、唯一的 key 和符合源字段的 input。重复 key 会在该数据源内去重。',
          ...plugins.flatMap(({ spec }) =>
            spec.mode === 'typescript' && spec.network
              ? [
                  '请在宿主配置 `AWARENESS_PLUGIN_' +
                    spec.id.replaceAll('-', '_').toUpperCase() +
                    '_URL`。',
                ]
              : []
          ),
        ].join('\n\n') + '\n',
    }
    modules.forEach((source, i) => {
      files['native-' + i + '.mjs'] = source
    })
    return files
  }
  private archive(r: Release, files: Files) {
    const name = 'awareness-app-' + packageKey(r.spec.id) + '-' + r.version + '.0.0.tgz'
    const folder = join(this.directory, r.spec.id, 'v' + r.version)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const staging = mkdtempSync(join(folder, '.pack-'))
    const path = join(folder, name)
    try {
      for (const [file, value] of Object.entries(files)) {
        ensure(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(file), '发布包文件名无效')
        writeFileSync(join(staging, file), value, { flag: 'wx', mode: 0o600 })
      }
      create(
        {
          cwd: staging,
          file: join(staging, name),
          prefix: 'package',
          portable: true,
          noMtime: true,
          gzip: true,
          sync: true,
        },
        Object.keys(files).sort()
      )
      if (!existsSync(path) || !readFileSync(path).equals(readFileSync(join(staging, name))))
        renameSync(join(staging, name), path)
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
    return { name, path }
  }
  publish(r: Release) {
    const files = this.files(r)
    this.archive(r, files)
    this.studio.repository.recordApp(r, files)
  }
  export(r: Release, checkPolling = false) {
    // 从锁定的文件重建，避免运行中的插件升级影响旧版本。历史仅有注册入口的包按原声明补打。
    const files = this.studio.repository.application(r.spec.id, r.version) ?? this.files(r)
    const assets: Assets = JSON.parse(files['assets.json'])
    if (checkPolling)
      ensure(
        !assets.schedules.some((job) => this.studio.schedules.some((s) => s.source === job.source)),
        '该应用已有采集计划，请先停用本地应用，避免重复执行'
      )
    const { name, path } = this.archive(r, files)
    return {
      name,
      path,
      expected: { name: '@awareness/app-' + assets.key, version: r.version + '.0.0' },
    }
  }
}
