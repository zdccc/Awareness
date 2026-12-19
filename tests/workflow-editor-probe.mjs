// 使用独立 DSH_HOME、临时端口与本地模拟数据。需先运行 npm run build。
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { resolve, join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
const temp = mkdtempSync(join(tmpdir(), 'awareness-editor-probe-'))
process.on('exit', () => rmSync(temp, { recursive: true, force: true }))
const home = join(temp, 'harness')
const profile = join(home, 'profiles/awareness')
const mods = join(profile, 'node_modules/@awareness')
const mod = join(mods, 'editor-probe')
mkdirSync(join(mod, 'lib'), { recursive: true })
for (const f of ['package.json', 'platform.mjs', 'api.mjs'])
  copyFileSync('profiles/awareness/' + f, join(profile, f))
symlinkSync(resolve('dist/web'), join(mods, 'web'), 'dir')
for (const k of ['studio', 'workflow-studio']) symlinkSync(resolve('dist', k), join(mods, k), 'dir')
symlinkSync(resolve('dist/native'), join(profile, 'native'), 'dir')
const name = '@awareness/editor-probe'
const pkg = JSON.parse(readFileSync('plugins/web/package.json', 'utf8'))
writeFileSync(join(mod, 'package.json'), JSON.stringify({ ...pkg, name }))
writeFileSync(join(mod, 'lib/index.js'), "export const name='editor-probe';export function apply(){}")
writeFileSync(
  join(profile, 'cordis.patch.yml'),
  readFileSync('profiles/awareness/cordis.patch.yml', 'utf8') +
    "\n    - id: workflow-probe\n      name: '@awareness/editor-probe'\n"
)
const { writeProviders } = await import('../scripts/profile.mjs')
writeProviders(profile)
const compiled = await build({
  entryPoints: ['tests/fixtures/workflow-editor-probe.jsx'],
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'cjs',
  jsx: 'automatic',
  target: 'es2022',
  external: ['react', 'react-dom', '@deepseek-ai/cordis'],
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: 'client.js',
  write: false,
})
const content = (s) => compiled.outputFiles.find((f) => f.path.endsWith(s)).text
const style = JSON.stringify('@scope (.canvas-probe) {\n' + content('css') + '\n}')
const script =
  'window.__ModuleLoader__.load({id:' +
  JSON.stringify(name) +
  ',factory:require=>{var module={exports:{}};var exports=module.exports;\n' +
  content('js') +
  '\nreturn module.exports},meta:()=>({stylesheets:{"probe.css":{text:()=>' +
  style +
  '}}})});'
writeFileSync(join(mod, 'lib/client.js'), script)
const server = createServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const port = server.address().port
server.close()
const entry = join(home, 'runtime/awareness-' + port + '.url')
const env = {
  ...process.env,
  DSH_HOME: home,
  PORT: String(port),
  AWARENESS_WEB: '1',
  AWARENESS_DATA: temp,
}
const child = spawn(resolve('node_modules/.bin/dsh'), ['--profile', 'awareness'], {
  env,
  stdio: 'ignore',
})
let browser
const errors = []
try {
  const origin = 'http://localhost:' + port
  let ok = false
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break
    if (existsSync(entry)) {
      const res = await fetch(origin + '/api/health')
        .then((r) => r.json())
        .catch(() => null)
      if (res?.clients?.includes(name)) {
        ok = true
        break
      }
    }
    await sleep(100)
  }
  assert.ok(ok, 'DSH 未加载独立编排器模块')
  console.log('DSH module ready', name, Buffer.byteLength(script))
  if (existsSync('.local/browser/fonts.conf')) {
    env.LD_LIBRARY_PATH =
      resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH || '')
    env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
  }
  browser = await chromium.launch({ env })
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 }, locale: 'zh-CN' })
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error')
      errors.push(
        m
          .text()
          .replace(/https?:[^\s]+/g, 'url')
          .slice(0, 190)
      )
  })
  const login = await page.context().request.get(readFileSync(entry, 'utf8').trim(), { maxRedirects: 0 })
  assert.equal(login.status(), 303)
  await page.goto(origin)
  await page.locator('body').waitFor()
  await page.goto(origin + '/#/wfprobe')
  const panel = page.locator('.canvas-probe')
  const event = panel.locator('.react-flow__node[data-id="0"]')
  await event.waitFor()
  await panel.locator('.react-flow__edge').nth(5).waitFor()
  await page
    .getByRole('button', { name: '继续', exact: true })
    .click({ timeout: 1800 })
    .catch(() => {})
  await page.waitForTimeout(250)
  const nodes = await panel.locator('.react-flow__node').count()
  const links = await panel.locator('.react-flow__edge').count()
  assert.equal(nodes, 5)
  assert.equal(links, 6)
  const box = await event.boundingBox()
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 45, y + 20, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(120)
  const moved = Number(await panel.getAttribute('data-x')) > 10
  assert.ok(moved)
  await page.goto(origin + '/#/studio/flows')
  await panel.waitFor({ state: 'detached' })
  await page.getByRole('heading', { name: '工作流编排', exact: true }).first().waitFor()
  await page.goto(origin + '/#/wfprobe')
  await event.waitFor()
  console.log({ nodes, links, moved, remounted: true, errors })
  assert.equal(errors.length, 0)
} finally {
  if (errors.length) console.log(errors.slice(0, 3))
  await browser?.close()
  if (child.exitCode === null && child.signalCode === null) {
    const exit = once(child, 'exit')
    child.kill('SIGTERM')
    await exit
  }
}
