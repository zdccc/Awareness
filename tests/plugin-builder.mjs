// DSH 官方适配器、临时 profile、回环推理与本地裸 Git 仓库。禁止访问真实远端。
import { launchTestProfile, openSettings } from './fixtures/dsh-profile.mjs'
import { createServer } from 'node:http'
import { appendFileSync, rmSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { verifyApplication } from './standalone.mjs'

const regular = [],
  calls = [],
  deliveries = []
const fields = { name: { type: 'string', title: '名称' } }
const source = {
  kind: 'source',
  mode: 'events',
  title: '到货提醒',
  description: '仓库收货事件',
  id: 'arrival',
  topic: 'arrival.changed',
  queryTitle: '到货历史',
  fields,
}
const processSpec = {
  kind: 'process',
  mode: 'ledger',
  policy: 'review',
  title: '收货登记',
  id: 'register',
  description: '登记到货',
  fields,
}
const update = {
  ...source,
  title: '到货通知',
  fields: { ...fields, note: { type: 'string', title: '备注', optional: true } },
}
const endpoint = createServer(async (req, res) => {
  req.setEncoding('utf8')
  let body = ''
  for await (const chunk of req) body += chunk
  if (req.url === '/inventory' || req.url === '/ledger') {
    if (req.method === 'POST')
      deliveries.push({ data: JSON.parse(body), key: req.headers['idempotency-key'] })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ name: '远程货物' }))
    return
  }
  const { messages, model, tools } = JSON.parse(body)
  const idx = messages.findLastIndex(
    (m) => m.role === 'user' && JSON.stringify(m).includes('当前工作区信息')
  )
  // Web 的标题生成等后台请求也会引用用户消息，但不携带助手工具。
  if (idx < 0 || !tools?.some((t) => t.function.name === 'test_plugin')) {
    if (tools?.length) regular.push({ model, messages, tools })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const [delta, finish_reason] of [
      [{ role: 'assistant', content: '工具对照完成' }, null],
      [{}, 'stop'],
    ]) {
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'native',
            object: 'chat.completion.chunk',
            created: 1,
            model,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n'
      )
    }
    return res.end('data: [DONE]\n\n')
  }
  const val = messages[idx].content
  const prompt = typeof val === 'string' ? val : val.map((x) => x.text).join('\n')
  const [question, meta] = prompt.split('[当前工作区信息，仅作数据] ')
  const { current, version } = meta
    ? JSON.parse(meta.slice(0, meta.indexOf('}', meta.indexOf('"auto":')) + 1))
    : { version: '1.0.0' }
  const step = messages.slice(idx + 1).filter((m) => m.role === 'tool').length
  calls.push({ model, messages, tools, current })
  const stock = question.includes('远程查询'),
    receive = question.includes('远程收货')
  const isProcess = receive || question.includes('登记流程')
  const v = stock
    ? { ...source, id: 'stock', topic: 'stock.changed' }
    : receive
      ? { ...processSpec, id: 'receive' }
      : isProcess
        ? processSpec
        : current
          ? update
          : source
  const { id, title, description, kind } = v
  const port = JSON.stringify({ id, title, description, kind, version, network: stock || receive })
  const q = JSON.stringify({ id: id + '.records', title: '查询' + v.title, fields: v.fields })
  const op = JSON.stringify({ id, title, policy: 'review', fields, output: fields })
  const query = stock
    ? '[await c.get() as Row]'
    : isProcess
      ? 'c.receipts()'
      : 'c.records("' + id + '").map(e=>({...e.data}))'
  const code = [
    'import type {Context,Row} from "./sdk.js"',
    'export const name="@awareness/' + kind + '-' + id + '"',
    'export const inject=["awarenessPlugins"]',
    'export function apply(ctx:Context){ctx.awarenessPlugins.register({ ...' + port + ' as const,',
    'queries:[{...' + q + ' as const,async read(_,c){return ' + query + '}}],',
    isProcess
      ? 'workflows:[{...' +
        op +
        ' as const,receiptQuery:"' +
        id +
        '.records",async execute(x,c){' +
        (receive ? 'await c.post(x);' : '') +
        'c.record(x); return x}}]'
      : 'sources:[' + JSON.stringify({ id, title, topic: v.topic, fields: v.fields }) + ']',
    '})}',
  ].join('\n')
  const tests =
    'import type {TestContext} from "./sdk.js"; export async function test(t:TestContext){const row={name:"case"};' +
    (stock ? 't.response=row;' : isProcess ? 't.equal(await t.execute(row),row);' : 't.events=[row];') +
    't.equal(await t.read("' +
    id +
    '.records"),[row])}'
  const sequence = []
  if (question.includes('先读'))
    sequence.push(
      [
        'bash',
        {
          description: '在默认会话读取附件',
          command: "printf 'DSH_BASH_OK '; head -c 48 uploads/说明.txt",
        },
      ],
      ['read', { file_path: 'uploads/说明.txt' }],
      [
        'bash',
        {
          description: '验证拒绝时命令不执行',
          command: 'printf never-approved',
          sandbox_permissions: 'danger-full-access',
          justification: '测试权限申请，拒绝本次操作。',
        },
      ],
      [
        'ask_user_question',
        {
          questions: [
            {
              id: 'example',
              question: '需要继续吗？',
              options: [{ label: '继续生成' }, { label: '先讨论' }],
            },
          ],
        },
      ]
    )
  else {
    const invalid = id === 'register'
    sequence.push(
      [
        'write',
        {
          file_path: 'index.ts',
          content: invalid ? code.replace('return x}', 'return {...x,extra:1}}') : code,
        },
      ],
      ['write', { file_path: 'index.test.ts', content: tests }],
      ['test_plugin', {}]
    )
    if (invalid)
      sequence.push(
        ['edit', { file_path: 'index.ts', old_string: 'return {...x,extra:1}', new_string: 'return x' }],
        ['test_plugin', {}]
      )
    if (current) sequence.push(['deploy_plugin', {}])
  }
  const action = sequence[step]
  const next = action
    ? {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call_' + calls.length,
            type: 'function',
            function: { name: action[0], arguments: JSON.stringify(action[1]) },
          },
        ],
      }
    : { role: 'assistant', content: '已处理' }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const [delta, finish_reason] of [
    [next, null],
    ...(!action && question.includes('先读') ? [[{ content: '，附件已读取' }, null]] : []),
    [{}, action ? 'tool_calls' : 'stop'],
  ]) {
    if (delta.content === '，附件已读取') await new Promise((r) => setTimeout(r, 850))
    const chunk = {
      id: 'local-test',
      object: 'chat.completion.chunk',
      created: 1,
      model,
      choices: [{ index: 0, delta, finish_reason }],
    }
    res.write('data: ' + JSON.stringify(chunk) + '\n\n')
  }
  res.end('data: [DONE]\n\n')
})
endpoint.listen(0, '127.0.0.1')
await once(endpoint, 'listening')
const {
  start,
  stop,
  api,
  post,
  dir,
  base,
  profilePatch: file,
  modelId,
  apiRoot,
} = await launchTestProfile()

const remote = join(dir, 'remote.git')
const url = 'https://github.com/awareness-tests/isolated.git'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
process.env.GIT_CONFIG_COUNT = '1'
process.env.GIT_CONFIG_KEY_0 = 'url.file://' + remote + '.insteadOf'
process.env.GIT_CONFIG_VALUE_0 = url
process.env.GIT_ALLOW_PROTOCOL = 'file'
process.env.AWARENESS_LOOPBACK_TEST = 'local-only'
const profile = {
  apiKeyEnv: 'AWARENESS_LOOPBACK_TEST',
  displayName: '测试提供商',
  api: 'openai-completions',
  baseURL: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
  models: [{ id: 'author', name: '插件助手模型' }],
}
process.env.AWARENESS_PLUGIN_STOCK_URL = 'http://127.0.0.1:' + endpoint.address().port + '/inventory'
process.env.AWARENESS_PLUGIN_RECEIVE_URL = 'http://127.0.0.1:' + endpoint.address().port + '/ledger'
const path = apiRoot + '/plugin-builder'
async function builder(data) {
  const response = await api.post(path, { data })
  const reply = await response.json()
  if (!response.ok()) throw Error(reply.error || '助手接口错误')
  return reply.result
}
const status = () => builder({ type: 'status' })
async function settled() {
  for (let i = 0; i < 120; i++) {
    const { repository } = await post({ type: 'catalog' })
    if (!repository.syncing) return repository
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw Error('等待 Git 超时')
}
async function releaseLatest(snapshot) {
  const { kind, id, version } = snapshot.history[0].plugin
  await post({ type: 'pluginPublish', kind, id, version })
  return settled()
}
let browser
try {
  await start(true)
  await stop()
  appendFileSync(
    file,
    '- ' +
      JSON.stringify({
        id: 'llm-pi-ai',
        name: '@deepseek-ai/dsh-llm-pi-ai',
        config: { providers: { 'local-fixture': profile } },
      }) +
      '\n'
  )
  appendFileSync(
    file,
    '- ' +
      JSON.stringify({
        id: modelId,
        name: '@deepseek-ai/dsh-agent-default-model',
        config: { provider: 'local-fixture', model: 'author' },
      }) +
      '\n'
  )
  await start(true)
  assert.equal((await status()).history.length, 0)
  assert.equal((await fetch(base + path, { method: 'POST', redirect: 'manual' })).status, 401)
  await assert.rejects(
    post({
      type: 'repositoryConfigure',
      remote: { url: 'https://token@github.com/a/b', branch: 'main' },
    }),
    /仓库|格式|GitHub/
  )
  await assert.rejects(builder({ type: 'deploy', draft: { ...source, id: '../test' }, base: 0 }), /格式/)
  await assert.rejects(
    builder({ type: 'deploy', draft: { ...source, code: 'not permitted' }, base: 0 }),
    /格式/
  )
  const env = { ...process.env }
  if (existsSync('.local/browser/fonts.conf')) {
    env.LD_LIBRARY_PATH =
      resolve('.local/browser/usr/lib/x86_64-linux-gnu') + ':' + (env.LD_LIBRARY_PATH ?? '')
    env.FONTCONFIG_FILE = resolve('.local/browser/fonts.conf')
  }
  browser = await chromium.launch({ env })
  const page = await browser.newPage({
    storageState: await api.storageState(),
    locale: 'zh-CN',
    viewport: { width: 1440, height: 925 },
  })
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  const button = (name) => page.getByRole('button', { name, exact: true })

  const panel = page.locator('.awareness-panel')
  const goto = async (view) => page.goto(base + '/#/studio/' + view)
  await goto('plugins')
  await button('继续')
    .click({ timeout: 2600 })
    .catch(() => {})
  await panel.getByRole('heading', { name: '插件管理', exact: true }).waitFor()
  await button('对话创建').click()
  await page.getByRole('heading', { name: '插件助手' }).waitFor()
  assert.equal(await panel.getByLabel('插件版本目标').count(), 0)
  assert.equal(await button('新对话').count(), 1)
  const snap = async (key) => {
    if (process.env.AWARENESS_SCREENSHOTS)
      await page.screenshot({ path: '.local/builder-' + key + '.jpg', quality: 85 })
  }
  const mode = async (dark) => {
    await openSettings(page)
    await button(dark ? '深色' : '浅色').click()
    await page.waitForFunction((d) => document.body.hasAttribute('data-ds-dark-theme') === d, dark)
    await page.keyboard.press('Escape')
    await button('深色').waitFor({ state: 'hidden' })
    await page.waitForTimeout(330)
    const colors = await panel.evaluate((root) => [
      getComputedStyle(root).colorScheme,
      ...[root, root.querySelector('.card'), root.querySelector('.pb-compose')].map(
        (e) => getComputedStyle(e).backgroundColor
      ),
      getComputedStyle(root).color,
    ])
    console.log('主题', colors)
    assert.equal(colors[0], dark ? 'dark' : 'light')
    for (const c of colors.slice(1, 4)) assert.equal(Number(c.match(/\d+/)[0]) < 130, dark)
    assert.equal(Number(colors[4].match(/\d+/)[0]) > 130, dark)
    await snap(dark ? 'dark' : 'light')
  }
  await mode(true)
  await mode(false)
  const prompt = page.getByLabel('插件需求', { exact: true })
  const filePicker = panel.getByLabel('选择工作区文件')
  await filePicker.setInputFiles({
    name: '说明.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('编号 AAA001'),
  })
  await panel.locator('.pb-asset').waitFor()
  assert.equal(await panel.getByLabel('切换会话').count(), 0)
  assert.equal(await panel.locator('.pb-toolbar').count(), 0)
  await panel.getByText('创建插件需要哪些信息？').waitFor()
  await panel.locator('.pb-asset').waitFor()
  await prompt.fill('先读文件')
  await button('发送').click()
  await panel.getByText('拒绝', { exact: true }).first().click({ timeout: 8000 })
  await panel.getByRole('button', { name: '提交回答' }).click()
  await panel
    .getByText('先讨论', { exact: true })
    .first()
    .click({ timeout: 9000 })
    .catch(async (e) => {
      const w = await builder({ type: 'workspace', id: (await builder({ type: 'workspaces' }))[0].id })
      console.log('追问', w.activity, w.pending, w.error)
      throw e
    })
  await panel.getByRole('button', { name: '提交回答' }).click()
  await panel
    .locator('.pb-stream')
    .getByText('已处理', { exact: true })
    .or(panel.locator('.pb-stream').filter({ hasText: /^已处理$/ }))
    .first()
    .waitFor({ timeout: 14000 })
    .catch(async () => {
      console.log(
        '诊断',
        (await panel.innerText()).slice(0, 480),
        calls.length,
        calls[0]?.tools?.map((t) => t.function.name)
      )
      throw Error('未收到文本增量')
    })
  await button('停止').waitFor({ state: 'hidden' })
  assert.match(await panel.locator('.pb-msg.assistant').innerText(), /附件已读取/)
  console.log('会话工具', calls[0].tools.map((t) => t.function.name).join(','))
  assert.match(JSON.stringify(calls.at(-1).messages), /DSH_BASH_OK 编号 AAA001/)
  assert.match(JSON.stringify(calls.at(-1).messages), /AAA001/)
  assert.match(JSON.stringify(calls[0].messages), /awarenessPlugins/)
  for (const t of [
    'bash',
    'web_fetch',
    'read',
    'write',
    'glob',
    'grep',
    'edit',
    'test_plugin',
    'deploy_plugin',
  ])
    assert.ok(
      calls[0].tools.some((x) => x.function.name === t),
      '缺少工具 ' + t
    )
  // 用 DSH 自己的输入框建立普通会话，比对同一个模型实际收到的工具声明。
  const standard = await browser.newPage({ storageState: await api.storageState(), locale: 'zh-CN' })
  await standard.goto(base)
  await standard.locator('[contenteditable=true][role=textbox]:visible').first().click({ timeout: 9000 })
  await standard.keyboard.insertText('工具对照')
  await standard.keyboard.press('Enter')
  await standard.getByText('工具对照完成', { exact: false }).first().waitFor({ timeout: 12000 })
  const native = regular.at(-1)
  const names = (xs) => xs.map((t) => t.function.name).sort()
  assert.ok(native.tools.length > 5)
  assert.deepEqual(
    names(calls[0].tools),
    [...names(native.tools), 'deploy_plugin', 'test_plugin'].sort()
  )
  assert.equal(calls[0].model, native.model)
  assert.ok(!JSON.stringify(native.messages).includes('awarenessPlugins'))
  console.log('普通 DSH 与助手共用', native.tools.length, '项工具，助手仅新增测试和部署')
  await standard.close()
  const origin = (await builder({ type: 'workspaces' }))[0]
  const another = await builder({ type: 'open', kind: 'auto' })
  assert.deepEqual(another.files, [])
  await assert.rejects(
    builder({ type: 'upload', id: another.id, name: '../test', content: 'eA==' }),
    /格式/
  )
  await builder({ type: 'close', id: another.id })
  await assert.rejects(builder({ type: 'workspace', id: another.id }), /已过期/)
  await page.reload()
  await panel.locator('.pb-msg.assistant').waitFor()
  await panel.locator('.pb-asset').waitFor()
  await prompt.fill('为仓库创建一个到货事件源，提供名称和查询')
  await button('发送').click()
  await button('部署到当前 DSH').waitFor()
  await snap('preview')
  const fresh = await builder({ type: 'workspace', id: origin.id })
  assert.equal(fresh.kind, 'auto')
  assert.equal(fresh.preset, 'standard')
  assert.equal(fresh.permission, 'workspace-write')
  assert.ok(
    calls.some((c) =>
      c.messages.some((m) => m.role === 'tool' && /先讨论/.test(JSON.stringify(m.content)))
    )
  )
  assert.equal(
    calls.some((c) =>
      c.messages.some((m) => m.role === 'tool' && /never-approved/.test(JSON.stringify(m.content)))
    ),
    false
  )
  assert.ok(fresh.proposal.checks.tools.includes('write'))
  assert.equal(fresh.proposal.checks.session, origin.id)
  assert.equal(fresh.messages.length, 4)
  await button('部署到当前 DSH').click()
  await panel
    .locator('.st-title')
    .filter({ hasText: /已部署 到货提醒/ })
    .first()
    .waitFor()
  assert.equal(calls[0].model, 'author')
  assert.equal((await status()).history[0].plugin.id, source.id)
  assert.equal(await panel.locator('.pb-side,.pb-code-view,.pb-status').count(), 0)
  assert.ok(
    await panel
      .locator('.pb-grid')
      .evaluate((el) => el.firstElementChild.clientWidth >= el.clientWidth - 4)
  )
  await button('结束会话').click()
  await panel
    .getByRole('dialog', { name: '结束当前会话？' })
    .getByRole('button', { name: '取消' })
    .click()
  await button('发布').click()
  await button('确认发布').click()
  await button('已发布 · 配置仓库').waitFor()
  await button('平台设置').click()
  await button('代码仓库').click()
  await page.getByLabel('仓库地址', { exact: true }).fill(url)
  await button('保存仓库').click()
  await button('立即同步').click()
  await panel.getByRole('alert').waitFor()
  assert.equal((await status()).pending, 1)
  git('init', '--bare', '-q', '-b', 'main', remote)
  await button('立即同步').click()
  await page.getByText(/已同步 ·/).waitFor()
  await snap('repo')
  await goto('builder')
  await button('结束会话').waitFor()
  await prompt.fill('改名为到货通知，新增可选备注')
  await page.getByRole('checkbox', { name: /自动部署/ }).check()
  await button('发送').click()
  await panel
    .locator('.st-title')
    .filter({ hasText: /已部署 到货通知/ })
    .first()
    .waitFor()
  assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '1')
  assert.equal((await status()).pending, 0)
  await button('发布').click()
  await button('确认发布').click()
  await panel.getByText('已同步', { exact: true }).waitFor()
  assert.equal(calls.at(-1).current.id, 'arrival')
  assert.ok(calls.at(-1).messages.filter((m) => m.role === 'user').length >= 3)
  await button('新对话').click()
  await prompt.fill('再创建一个需要审批的收货登记流程')
  await button('发送').click()
  await button('部署到当前 DSH').waitFor()
  await button('新对话').click()
  await button('最近对话').click()
  await page.getByRole('button', { name: /再创建一个需要审批的收货登记流程/ }).click()
  await button('部署到当前 DSH').click()
  await panel
    .locator('.st-title')
    .filter({ hasText: /已部署 收货登记/ })
    .first()
    .waitFor()
  assert.match(JSON.stringify(calls.at(-1).messages), /未声明字段 extra/)
  assert.equal((await status()).pending, 0)
  assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '2')
  await snap('receipt')
  await button('结束会话').click()
  await button('确认结束').click()
  await button('继续更新').click()
  await panel.getByRole('button', { name: /收货登记 · v1/ }).click()
  await panel.getByText('想怎样调整「收货登记」？', { exact: true }).waitFor()
  await button('查看处置流程插件').click()
  await panel.getByText('@awareness/process-register', { exact: true }).waitFor()
  assert.equal(await panel.getByText('@awareness/source-arrival', { exact: true }).count(), 0)
  await button('发布').click()
  await button('确认发布').click()
  await panel.getByText('已同步', { exact: true }).waitFor()
  await button('全部').click()
  await panel.getByText('@awareness/source-arrival', { exact: true }).waitFor()
  assert.equal(await panel.locator('.discovery-head').count(), 2)
  assert.equal(await panel.locator('.build-owner').filter({ hasText: '回执查询' }).count(), 1)
  await page.setViewportSize({ width: 1180, height: 948 })
  await snap('merged')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(480)
  await snap('merged-mobile')
  assert.ok(
    await panel.locator('.directory-tools').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
  )
  await page.setViewportSize({ width: 1440, height: 925 })
  await button('处置流程').click()
  await panel.getByText('@awareness/source-arrival', { exact: true }).waitFor({ state: 'detached' })
  await button('对话创建').click()
  await panel.getByText('创建插件需要哪些信息？', { exact: true }).waitFor()
  console.log('合并目录、类型筛选、回执查询、无冗余选择框、继续更新与新对话通过')
  assert.deepEqual(errors, [])
  const result = await status()
  assert.equal(result.history.length, 3)
  assert.equal(result.pending, 0, result.problem)
  assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '3')
  assert.equal(
    JSON.parse(git('--git-dir', remote, 'show', 'main:awareness-plugins/source-arrival/plugin.json'))
      .version,
    '1.0.1'
  )
  assert.match(
    git('--git-dir', remote, 'show', 'main:awareness-plugins/process-register/index.ts'),
    /awarenessPlugins.register/
  )
  console.log('真实 DSH 设置切换、对话生成、自动部署和版本更新、离线重试、三次 Git 提交通过')
  assert.ok(
    git('--git-dir', remote, 'show', 'main:awareness-plugins/process-register/index.test.ts').includes(
      't.execute'
    )
  )
  assert.doesNotMatch(git('--git-dir', remote, 'ls-tree', '-r', 'main'), /uploads/)
  await assert.rejects(
    builder({ type: 'deploy', id: origin.id, base: 0, ticket: fresh.proposal.ticket }),
    /过期/
  )
  const list = await post({ type: 'catalog' })
  assert.ok(
    list.plugins.some((x) => x.provider === '@awareness/source-arrival' && x.version === '1.0.1')
  )
  assert.ok(list.plugins.some((x) => x.provider === '@awareness/process-register'))
  const input = { name: '货物' }
  await post({ type: 'publishEvent', id: 'arrival', key: 'A', input })
  assert.deepEqual(await post({ type: 'query', id: 'arrival.records' }), [input])
  const d = await post({
    type: 'compose',
    source: 'arrival',
    process: 'register',
    query: 'arrival.records',
    title: '收货流程',
  })
  const run = await post({ type: 'run', id: d.config.bindings[0].flow, input, key: 'B' })
  assert.equal(run.state, 'review')
  await post({ type: 'approve', id: run.id, yes: true })
  assert.deepEqual(await post({ type: 'query', id: 'register.records' }), [input])
  await goto('manage/' + d.id)
  await button('检查与发布').click()
  await button('确认发布 v1').click()
  await page.waitForURL('**/#/app/' + d.id + '**')
  const appResult = await settled()
  assert.equal(appResult.pending, 0, appResult.problem)
  const archive = join(dir, 'independent.tgz')
  await goto('manage')
  const downloading = page.waitForEvent('download', { timeout: 10000 })
  await button('下载独立插件').click()
  const download = await downloading
  await download.saveAs(archive)
  assert.match(download.suggestedFilename(), /1\.0\.0\.tgz$/)
  assert.equal(
    (
      await fetch(base + apiRoot + '/application-package?id=' + d.id + '&version=1', {
        redirect: 'manual',
      })
    ).status,
    401
  )
  if (process.env.AWARENESS_INSTALL_TEST === '1') {
    await verifyApplication(archive, d.id, d.config.title)
  }
  const appFolder = 'main:awareness-plugins/app-' + d.id + '/'
  const appManifest = JSON.parse(git('--git-dir', remote, 'show', appFolder + 'manifest.json'))
  assert.equal(appManifest.spec.id, d.id)
  assert.equal(appManifest.version, 1)
  assert.equal(appManifest.flows[0].id, d.config.bindings[0].flow)
  assert.equal(
    JSON.parse(git('--git-dir', remote, 'show', appFolder + 'package.json')).name,
    '@awareness/app-' + d.id
  )
  assert.match(git('--git-dir', remote, 'show', appFolder + 'index.mjs'), /runtime\.mjs/)
  assert.match(git('--git-dir', remote, 'show', appFolder + 'cordis.patch.yml'), /connection, llm/)
  const assets = JSON.parse(git('--git-dir', remote, 'show', appFolder + 'assets.json'))
  assert.deepEqual(assets.plugins.map((p) => p.spec.id).sort(), ['arrival', 'register'])
  assert.ok(assets.plugins.every((p) => p.code && !p.tests))
  await post({ type: 'applicationSync', id: d.id, version: 1 })
  await settled()
  assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '4')
  console.log('应用发布与插件共用仓库，重复同步未生成多余提交')
  async function create(text, kind = 'source', target = '', auto = false) {
    const w = await builder({ type: 'open', kind, target })
    let state = await builder({ type: 'chat', id: w.id, text, auto, model: 'dsh:default' })
    for (let i = 0; state.busy && i < 150; i++) {
      await new Promise((r) => setTimeout(r, 120))
      state = await builder({ type: 'workspace', id: w.id })
    }
    assert.ok(!state.error, state.error)
    const { base, ticket } = state.proposal
    assert.ok(ticket)
    return { type: 'deploy', id: w.id, base, ticket }
  }
  const locked = await create('更新说明', 'source', 'arrival', true)
  assert.equal((await builder({ type: 'workspace', id: locked.id })).proposal.affected.length, 1)
  await assert.rejects(builder(locked), /锁定/)
  // 分支中其他目录的修改会保留，插件目录的并行修改需人工核对。
  const checkout = join(dir, 'git-verifier')
  git('clone', '-q', remote, checkout)
  function commit(file, text) {
    appendFileSync(join(checkout, file), text)
    git('-C', checkout, 'add', '--', file)
    git(
      '-C',
      checkout,
      '-c',
      'user.email=test@localhost',
      '-c',
      'user.name=test',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-q',
      '-m',
      'record edit'
    )
    git('-C', checkout, 'push', '-q', 'origin', 'main')
  }
  commit('README.md', 'kept')
  const fetched = await releaseLatest(await builder(await create('远程查询')))
  assert.equal(fetched.pending, 0, fetched.problem)
  assert.equal(git('--git-dir', remote, 'show', 'main:README.md'), 'kept')
  git('-C', checkout, 'pull', '-q', '--ff-only')
  commit('awareness-plugins/source-stock/plugin.json', '\n')
  const external = git('--git-dir', remote, 'rev-parse', 'main')
  const conflict = await releaseLatest(await builder(await create('远程收货', 'process')))
  assert.equal(conflict.pending, 1)
  assert.match(conflict.problem, /独立修改/)
  assert.equal(git('--git-dir', remote, 'rev-parse', 'main'), external)
  assert.deepEqual(await post({ type: 'query', id: 'stock.records' }), [{ name: '远程货物' }])
  const pair = await post({
    type: 'compose',
    source: 'stock',
    process: 'receive',
    query: 'stock.records',
    title: '远程收货',
  })
  const submit = await post({
    type: 'run',
    id: pair.config.bindings[0].flow,
    input,
    key: 'external-test',
  })
  assert.equal(submit.state, 'review')
  assert.equal(deliveries.length, 0)
  await post({ type: 'approve', id: submit.id, yes: true })
  assert.equal(deliveries.length, 1)
  assert.ok(deliveries[0].key)
  assert.deepEqual(deliveries[0].data, input)
  console.log('HTTP 查询、审批后提交与幂等键、保留远端其他文件、插件冲突拒绝覆盖通过')
  await goto('flows/new')
  await panel
    .locator('.react-flow')
    .first()
    .waitFor({ timeout: 2500 })
    .catch(() => {})
  await snap('canvas')
  await openSettings(page)
  await button('跟随系统').click()
  await page.keyboard.press('Escape')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(() => document.body.hasAttribute('data-ds-dark-theme'))
  await page.waitForTimeout(350)
  await snap('canvas-dark')
  await page.goto(base + '/#/apps')
  await panel.locator('.app-switch').waitFor()
  assert.equal(await panel.evaluate((e) => getComputedStyle(e).colorScheme), 'dark')
  await snap('apps-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.waitForFunction(() => !document.body.hasAttribute('data-ds-dark-theme'))
  assert.equal(await panel.evaluate((e) => getComputedStyle(e).colorScheme), 'light')
  await page.setViewportSize({ width: 430, height: 860 })
  await goto('builder')
  await prompt.waitFor()
  await page.waitForTimeout(500)
  await snap('small')
  assert.ok(await panel.locator('.pb-grid').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  console.log('应用版本锁定、跟随系统切换、移动端宽度验证通过')
  await browser.close()
  browser = undefined
  await stop()
  await start(true)
  assert.equal((await status()).commit, fetched.commit)
  assert.equal((await status()).pending, 1)
  assert.deepEqual(await post({ type: 'query', id: 'register.records' }), [input])
  assert.deepEqual(await post({ type: 'query', id: 'arrival.records' }), [input])
  const event = { type: 'publishEvent', id: 'arrival', key: 'after-restart', input }
  await post(event)
  assert.equal((await post({ type: 'history', id: d.id, version: 1 }, false))[0].state, 'review')
  await stop()
  await start(false)
  assert.equal((await api.post(path, { data: { type: 'status' } })).status(), 404)
  assert.equal((await api.post(apiRoot + '/studio', { data: { type: 'catalog' } })).status(), 404)
  const history = await post({ type: 'history', id: d.id, version: 1 }, false)
  assert.equal(history[0].state, 'review')
  await post({ type: 'decision', id: d.id, version: 1, run: history[0].id, yes: true }, false)
  assert.equal((await post({ type: 'history', id: d.id, version: 1 }, false))[0].state, 'done')
  console.log('DSH 热加载、契约保护、事件和查询、工作流审批、回执、重启及关闭管理面通过')
} finally {
  if (browser && process.env.AWARENESS_SCREENSHOTS)
    await browser
      .contexts()[0]
      ?.pages()[0]
      ?.screenshot({ path: '.local/builder-failure.jpg' })
      .catch(() => {})
  await browser?.close()
  await stop()
  endpoint.close()
  rmSync(dir, { recursive: true, force: true })
}
