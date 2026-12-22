import { build } from 'esbuild'
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildClient } from './client-build.mjs'

// 在构建平台时预编译应用模板。发布时不需要编译器、源仓库或网络连接。
export async function applicationRuntime(output) {
  const dir = join(output, 'application')
  await mkdir(join(dir, 'lib'), { recursive: true })
  const common = { bundle: true, platform: 'node', format: 'esm', target: 'node24', minify: true }
  const [host, client] = await Promise.all([
    build({
      ...common,
      entryPoints: ['plugins/application/host.ts'],
      outfile: join(dir, 'runtime.mjs'),
      external: ['@deepseek-ai/*'],
      metafile: true,
      define: { __AWARENESS_INSTALLED__: 'true', __APPLICATION_RUNTIME__: 'true' },
      banner: {
        js: "import {createRequire as __createRequire} from 'node:module'; const require = __createRequire(import.meta.url);",
      },
    }),
    buildClient('application', dir, 'plugins/application/client.tsx'),
    build({
      ...common,
      entryPoints: ['plugins/plugin-builder/runner.mjs'],
      outfile: join(dir, 'runner.mjs'),
    }),
  ])
  const packages = new Set()
  for (const path of [...Object.keys(host.metafile.inputs), ...Object.keys(client.inputs)]) {
    const match = path.match(/^(.*?node_modules\/(?:@[^/]+\/)?[^/]+)\//)
    if (match) packages.add(match[1])
  }
  const notices = []
  for (const pkg of [...packages].sort()) {
    const { name, version, license } = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'))
    notices.push([name, version, license].filter(Boolean).join(' '))
    for (const file of await readdir(pkg)) {
      if (/^(?:license|notice|copying)(\.(?:md|txt))?$/i.test(file))
        notices.push(await readFile(join(pkg, file), 'utf8'))
    }
  }
  await writeFile(join(dir, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n'))
  const web = JSON.parse(await readFile('plugins/web/package.json', 'utf8'))
  const pkg = JSON.parse(await readFile('package.json', 'utf8'))
  await writeFile(
    join(dir, 'metadata.json'),
    JSON.stringify({
      engines: { ...pkg.engines, dsh: '0.3.0-rc.2 || 0.3.0-rc.4' },
      dsh: { bundle: { patch: './cordis.patch.yml' }, client: web.dsh.client },
    })
  )
}
