import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { Context } from '@deepseek-ai/cordis'
import * as core from '../plugins/reference/core'
import * as studio from '../plugins/reference/studio'
import release from '../plugins/reference/release'
import materials from '../plugins/reference/material'

// 生成物只带固定入口和管理面校验过的 JSON。另起 DSH 进程，不安装管理面。
test('应用发布物能由独立 DSH profile 直接加载', async (t) => {
  const draft = JSON.parse(await readFile('docs/examples/release-watch.json', 'utf8'))
  const home = await mkdtemp(join(tmpdir(), 'awareness-profile-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const profile = join(home, 'profiles', 'reference')
  await mkdir(profile, { recursive: true })
  const root = new Context()
  const kernel = await root.plugin(core)
  const source = await root.plugin(release, { project: 'internal-project' })
  const processPlugin = await root.plugin(materials, { queue: 'MOCK' })
  const admin = await root.plugin(studio)
  let published = ''
  const compiler = await root.plugin({
    name: 'publish',
    inject: ['awarenessStudio'],
    apply(ctx: Context) {
      published = JSON.stringify(ctx.awarenessStudio.compile(draft))
    },
  })
  assert.ok(published)
  for (const fiber of [compiler, admin, processPlugin, source, kernel]) await fiber.dispose()
  await writeFile(join(profile, 'manifest.json'), published)
  await writeFile(
    join(profile, 'package.json'),
    JSON.stringify({
      name: 'awareness-ref',
      private: true,
      type: 'module',
      dsh: { profile: { bundles: [] } },
    })
  )
  const modules = ['core', 'release', 'partner', 'material']
  const options = { platform: 'node', format: 'esm', bundle: true, target: 'node24' } as const
  await build({
    ...options,
    entryPoints: modules.map((m) => 'plugins/reference/' + m + '.ts'),
    outdir: profile,
    outExtension: { '.js': '.mjs' },
  })
  await build({
    ...options,
    outfile: join(profile, 'application.mjs'),
    stdin: {
      contents: `import {defineApplication} from './plugins/reference/protocol.ts'
 import manifest from './manifest.json' with {type:'json'}
 export default defineApplication(manifest)`,
      resolveDir: process.cwd(),
    },
    external: ['./manifest.json'],
  })
  await writeFile(
    join(profile, 'inspect.mjs'),
    `
 export const name='inspect'
 export const inject=['awarenessCatalog']
 export function apply(ctx){
  const catalog=ctx.awarenessCatalog
  // profile 的多个独立条目可按不同顺序完成加载。
  const timer=setInterval(()=>{
  if(catalog.list('source').length!==2||!catalog.list('process').length||!catalog.live().length)return
  clearInterval(timer)
  const live=catalog.live()[0]
  const call={signal:AbortSignal.timeout(2000),traceId:'dsh-test'}
  Promise.all([
    catalog.pull('devops','approved',undefined,call),
    catalog.pull('partner','approved',undefined,call),
    catalog.readPage(live.id,'overview',call)
  ]).then(async ([internal,other,rows])=>{
   const item=internal.items[0]
   let calls=0
   const decide=async request=>{
    calls++
    if(request.facts.length!==1||request.facts[0].value!=='新增合作方批量导出')throw Error('facts')
    return {branch:'request',reason:'建议核实报告覆盖范围'}
   }
   const {plans:plan,modelCalls}=await catalog.planEvent(live.id,item,{decide})
   const fixed=await catalog.planEvent(live.id,{...item,key:'fixed',data:{...item.data,target:{service:'s2',version:'1.0'}}},{decide})
   if(modelCalls!==1||calls!==1||fixed.modelCalls!==0||fixed.plans[0]?.input.target.service!=='s2')return
   const ignored=catalog.plan(live.id,other.items[0])
   if(live.id==='release-watch'&&live.ready&&plan[0]?.plugin==='materials'&&plan[0].policy==='review'
     &&plan[0].input.target.version==='2.5'&&ignored.length===0&&rows.status==='ok'&&rows.data[0].target.version==='2.5'
     &&rows.data[0].evidence[0].ref==='artifact:internal-project/report-7')console.log('REF_PROFILE_READY')
  })
  },25)
  ctx.effect(()=>()=>clearInterval(timer))
 }
 `
  )
  const entries = [...modules, 'application', 'inspect'].map((m) => ({
    id: 'ref-' + m,
    name: './' + m + '.mjs',
    ...(m === 'core' ? {} : { inject: ['awarenessCatalog'] }),
    ...(m === 'release' ? { config: { project: 'internal-project' } } : {}),
    ...(m === 'partner' ? { config: { repository: 'partner-repo' } } : {}),
    ...(m === 'material' ? { config: { queue: 'MOCK' } } : {}),
  }))
  await writeFile(join(profile, 'cordis.patch.yml'), JSON.stringify([{ insert: entries }]))
  const child = spawn(resolve('node_modules/.bin/dsh'), ['--profile', 'reference'], {
    env: { ...process.env, DSH_HOME: home, AWARENESS_DATA: join(home, 'data') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const exit = new Promise<void>((ok, fail) => {
    child.on('error', fail)
    child.on('close', () => ok())
  })
  const timer = setTimeout(() => child.kill('SIGTERM'), 12000)
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      log += chunk.toString()
      if (log.includes('REF_PROFILE_READY')) child.kill('SIGTERM')
    })
  try {
    await exit
  } finally {
    clearTimeout(timer)
  }
  assert.match(log, /REF_PROFILE_READY/, log.slice(-1200))
})
