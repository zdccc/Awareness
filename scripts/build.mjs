import { builderPlugin } from './langgraph-builder.mjs'
import { build } from 'esbuild'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
const common = { platform: 'node', target: 'node24', packages: 'external', bundle: true, format: 'esm' }
import { readFile } from 'node:fs/promises'
const fixtures = process.argv.includes('--fixtures')
const output = fixtures ? '.local/test-build' : 'dist'
const providers = JSON.parse(
  await readFile(
    fixtures ? 'tests/fixtures/providers.json' : 'profiles/awareness/providers.json',
    'utf8'
  )
)
const webPackage = JSON.parse(await readFile('plugins/web/package.json', 'utf8'))
await mkdir(output + '/native', { recursive: true })
await Promise.all([
  ...Object.entries(providers).flatMap(([key, roles]) =>
    roles.map((role) =>
      build({
        ...common,
        stdin: {
          contents:
            "import {defineProvider} from './server/platform/provider';import factory from './plugins/bundles/" +
            key +
            "';export default defineProvider('@awareness/" +
            role +
            '-' +
            key +
            "','" +
            role +
            "',factory)",
          loader: 'ts',
          resolveDir: process.cwd(),
        },
        outfile: output + '/native/' + role + '-' + key + '.mjs',
      })
    )
  ),
  build({
    ...common,
    entryPoints: ['plugins/workflow-runtime/host.ts'],
    outfile: output + '/native/workflow-runtime.mjs',
  }),
  build({ ...common, entryPoints: ['server/api.ts'], outfile: output + '/api.mjs' }),
  build({
    ...common,
    entryPoints: [fixtures ? 'tests/fixtures/demo-platform.ts' : 'server/main.ts'],
    outfile: output + '/platform.mjs',
  }),
  ...['web', 'studio', 'workflow-studio', 'plugin-builder'].map(async (key) => {
    const root = output + '/' + key
    const name = '@awareness/' + key
    await mkdir(root + '/lib', { recursive: true })
    if (key === 'plugin-builder') {
      await copyFile('plugins/plugin-builder/sdk.d.ts', root + '/lib/sdk.d.ts')
      await build({
        ...common,
        entryPoints: ['plugins/plugin-builder/runner.mjs'],
        outfile: root + '/lib/runner.mjs',
      })
    }
    const pkg = structuredClone(webPackage)
    pkg.name = name
    if (key !== 'web') pkg.dsh.client.inject.push('@awareness/web')
    await writeFile(root + '/package.json', JSON.stringify(pkg, null, 2))
    await build({
      ...common,
      entryPoints: ['plugins/' + key + '/host.ts'],
      outfile: root + '/lib/index.js',
    })
    const result = await build({
      plugins: key === 'workflow-studio' ? [builderPlugin()] : [],
      metafile: key === 'workflow-studio',
      entryPoints: [
        'plugins/' +
          key +
          '/client.' +
          (['workflow-studio', 'plugin-builder'].includes(key) ? 'tsx' : 'ts'),
      ],
      bundle: true,
      minify: true,
      platform: 'browser',
      format: 'cjs',
      jsx: 'automatic',
      target: 'es2022',
      external: ['react', 'react-dom', '@deepseek-ai/cordis'],
      define: {
        'process.env.NODE_ENV': '"production"',
        'process.env.AWARENESS_TEST_FIXTURES': JSON.stringify(fixtures ? '1' : '0'),
      },
      outfile: 'client.js',
      write: false,
    })
    if (key === 'workflow-studio') {
      const modules = Object.keys(result.metafile.inputs).filter((path) =>
        path.includes('/vendor/langgraph-builder-')
      )
      const required = [
        'components/index.tsx',
        'components/Flow.tsx',
        'nodes/CustomNode.tsx',
        'nodes/SourceNode.tsx',
        'nodes/EndNode.tsx',
        'edges/SelfConnectingEdge.tsx',
        'contexts/ButtonTextContext.tsx',
        'contexts/EdgeLabelContext.tsx',
      ]
      for (const part of required) {
        if (!modules.some((path) => path.endsWith('/' + part)))
          throw Error('未打包 LangGraph Builder 组件 ' + part)
      }
      await writeFile(
        root + '/lib/builder.json',
        JSON.stringify({ source: 'https://github.com/langchain-ai/langgraph-builder', modules }, null, 2)
      )
    }
    const content = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext))?.text ?? ''
    const scheme =
      key === 'web'
        ? 'body[data-ds-dark-theme] .awareness-panel {color-scheme:dark} body:not([data-ds-dark-theme]) .awareness-panel {color-scheme:light} '
        : ''
    const css = JSON.stringify(scheme + '@scope (.awareness-panel) {\n' + content('.css') + '\n}')
    const registration =
      'window.__ModuleLoader__.load({id:' +
      JSON.stringify(name) +
      ',factory:require=>{var module={exports:{}};var exports=module.exports;\n' +
      content('.js') +
      '\nreturn module.exports},meta:()=>({stylesheets:{"' +
      key +
      '.css":{text:()=>' +
      css +
      '}}})});'
    await writeFile(root + '/lib/client.js', registration)
  }),
])
// 使用官方 Web 启动壳和渲染器。当前锁定版本的 YAML loader 在模块初始化时构造
// JS 表达式求值函数。浏览器无需解释配置，构建时禁用该分支，保持 CSP 禁止 eval。
const { cp } = await import('node:fs/promises')
const { createRequire } = await import('node:module')
const { dirname, join } = await import('node:path')
const shell = join(
  dirname(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-web-frontend/package.json')),
  'dist'
)
const sourceHtml = await readFile(join(shell, 'index.html'), 'utf8')
const entry = sourceHtml.match(/src="\.\/(assets\/index-[\w-]+\.js)"/)?.[1]
const sheet = sourceHtml.match(/href="\.\/(assets\/index-[\w-]+\.css)"/)?.[1]
if (!entry || !sheet) throw Error('需要检查 Harness Web 壳的资源清单')
const script = await readFile(join(shell, entry), 'utf8')
const evaluate = 'new Function("ctx","expr",`\n  with (ctx) {\n    return eval(expr)\n  }\n`)'
const safe = script.replace(evaluate, '(()=>{throw new Error("Web 客户端不支持动态 YAML 表达式")})')
if (safe.includes('new Function(')) throw Error('需要检查新版 Harness Web 的配置表达式加载方式')
await mkdir(output + '/web/shell/assets', { recursive: true })
await Promise.all([
  writeFile(output + '/web/shell/' + entry, safe),
  copyFile(join(shell, sheet), output + '/web/shell/' + sheet),
  cp(join(shell, 'assets/fonts'), output + '/web/shell/assets/fonts', { recursive: true }),
  ...[
    'favicon.svg',
    'favicon-dark.svg',
    'apple-touch-icon.png',
    'manifest.webmanifest',
    'icon-192.png',
    'icon-512.png',
    'icon-maskable-512.png',
  ].map((file) => copyFile(join(shell, file), join(output + '/web/shell', file))),
  writeFile(
    output + '/web/shell/index.html',
    sourceHtml.replace('<html lang="en">', '<html lang="zh-CN">')
  ),
])
