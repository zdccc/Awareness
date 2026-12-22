import { build } from 'esbuild'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { buildClient } from './client-build.mjs'
import { applicationRuntime } from './application-runtime.mjs'

// 只从指定的源码入口构建，不扫描用户 profile、业务数据或原有 dist 文件。
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const web = JSON.parse(await readFile('plugins/web/package.json', 'utf8'))
const entries = {
  platform: 'plugins/platform/host.ts',
  api: 'server/api.ts',
  components: 'plugins/platform/components.ts',
  graph: 'plugins/workflow-runtime/host.ts',
  studio: 'plugins/studio/host.ts',
  designer: 'plugins/workflow-studio/host.ts',
  builder: 'plugins/plugin-builder/host.ts',
}
const manifest = {
  name: '@awareness/platform',
  version: pkg.version,
  type: 'module',
  description: 'Awareness 业务插件、工作流、页面设计与应用发布',
  engines: { ...pkg.engines, dsh: '0.3.0-rc.2 || 0.3.0-rc.4' },
  exports: {
    '.': './lib/platform.mjs',
    './client': './lib/client.js',
    './package.json': './package.json',
    './cordis.patch.yml': './cordis.patch.yml',
    ...Object.fromEntries(
      Object.keys(entries)
        .filter((k) => k !== 'platform')
        .map((k) => ['./' + k, './lib/' + k + '.mjs'])
    ),
  },
  dsh: { bundle: { patch: './cordis.patch.yml' }, client: web.dsh.client },
}
const out = resolve('dist')
await mkdir(out, { recursive: true })
const root = await mkdtemp(join(out, 'package-'))
const lib = join(root, 'lib')
try {
  await mkdir(join(lib, 'compiler'), { recursive: true })
  await applicationRuntime(lib)
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  await copyFile('plugins/platform/cordis.patch.yml', join(root, 'cordis.patch.yml'))
  await copyFile('plugins/platform/README.md', join(root, 'README.md'))
  await copyFile('plugins/plugin-builder/sdk.d.ts', join(lib, 'sdk.d.ts'))
  // 沙箱仅挂载编译所需的文件，不依赖启动目录、宿主 node_modules 或用户的全局 tsc。
  const ts = 'node_modules/typescript'
  await copyFile(join(ts, 'LICENSE.txt'), join(lib, 'compiler/LICENSE.txt'))
  for (const file of await readdir(join(ts, 'lib'))) {
    if (file === '_tsc.js' || /^lib\..*\.d\.ts$/.test(file))
      await copyFile(join(ts, 'lib', file), join(lib, 'compiler', file))
  }
  const [, client, host] = await Promise.all([
    // 沙箱只接收这一个执行文件，不能与宿主入口共享编译分片。
    build({
      entryPoints: ['plugins/plugin-builder/runner.mjs'],
      outfile: join(lib, 'runner.mjs'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
    }),
    buildClient('platform', root, 'plugins/platform/client.ts'),
    build({
      entryPoints: entries,
      outdir: lib,
      outExtension: { '.js': '.mjs' },
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      splitting: true,
      metafile: true,
      // DSH / Cordis 只从宿主解析，避免产生第二套服务实例。
      external: ['@deepseek-ai/*'],
      define: { __AWARENESS_INSTALLED__: 'true' },
      banner: {
        js: "import {createRequire as __createRequire} from 'node:module'; const require = __createRequire(import.meta.url);",
      },
    }),
  ])
  // 只收集实际参与构建的 npm 包所附的许可与声明。
  const packages = new Set()
  for (const input of [...Object.keys(client.inputs), ...Object.keys(host.metafile.inputs)]) {
    const match = input.match(/^(.*?node_modules\/(?:@[^/]+\/)?[^/]+)\//)
    if (match) packages.add(match[1])
  }
  const notices = [
    'LangGraph Builder · https://github.com/langchain-ai/langgraph-builder · 版本及组件见 lib/builder.json',
  ]
  for (const dir of [...packages].sort()) {
    const { name, version, license } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    notices.push([name, version, license].filter(Boolean).join(' '))
    for (const file of await readdir(dir)) {
      if (/^(?:license|notice|copying)(\.(?:md|txt))?$/i.test(file))
        notices.push(await readFile(join(dir, file), 'utf8'))
    }
  }
  await writeFile(join(root, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n'))
  const filename = execFileSync(
    'npm',
    ['pack', '--ignore-scripts', '--silent', '--pack-destination', out],
    { cwd: root, encoding: 'utf8' }
  ).trim()
  console.log(join(out, filename))
} finally {
  await rm(root, { recursive: true, force: true })
}
