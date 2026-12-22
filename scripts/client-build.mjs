import { builderPlugin } from './langgraph-builder.mjs'
import { build } from 'esbuild'
import { writeFile } from 'node:fs/promises'

export async function buildClient(key, root, entry, fixtures = false) {
  const app = key === 'application'
  const installed = key === 'platform' || app
  const withGraph = key === 'platform' || key === 'workflow-studio'
  const name = '@awareness/' + key
  const result = await build({
    plugins: withGraph ? [builderPlugin()] : [],
    metafile: withGraph || app,
    entryPoints: [entry],
    bundle: true,
    minify: true,
    platform: 'browser',
    format: 'cjs',
    jsx: 'automatic',
    target: 'es2022',
    external: ['react', 'react-dom', '@deepseek-ai/cordis'],
    define: {
      __AWARENESS_INSTALLED__: JSON.stringify(installed),
      __DSH_APPLICATION__: app ? '__APP_INPUT__' : 'undefined',
      __APPLICATION_RUNTIME__: JSON.stringify(app),
      'process.env.NODE_ENV': '"production"',
      'process.env.AWARENESS_TEST_FIXTURES': JSON.stringify(fixtures ? '1' : '0'),
    },
    outfile: 'client.js',
    write: false,
  })
  if (withGraph) {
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
    key === 'web' || installed
      ? 'body[data-ds-dark-theme] .awareness-panel {color-scheme:dark} body:not([data-ds-dark-theme]) .awareness-panel {color-scheme:light} '
      : ''
  const scope = app ? '[data-dsh-panel="dsh-app-__APP_KEY__"]' : '.awareness-panel'
  const css = JSON.stringify(
    scheme.replaceAll('.awareness-panel', scope) + '@scope (' + scope + ') {\n' + content('.css') + '\n}'
  )
  const registration =
    'window.__ModuleLoader__.load({id:' +
    JSON.stringify(app ? '@awareness/app-__APP_KEY__' : name) +
    ',factory:require=>{var module={exports:{}};var exports=module.exports;\n' +
    (app ? 'const __APP_INPUT__=__APP_METADATA__;\n' : '') +
    content('.js') +
    '\nreturn module.exports},meta:()=>({stylesheets:{"' +
    key +
    '.css":{text:()=>' +
    css +
    '}}})});'
  await writeFile(root + '/lib/client.js', registration)
  return result.metafile
}
