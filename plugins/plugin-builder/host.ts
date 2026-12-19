import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '../../server/main'
import type {} from '../../server/platform/discovery'
import { mkdirSync, readFileSync, writeFileSync, renameSync, mkdtempSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { rmSync, unlinkSync, readdirSync } from 'node:fs'
import { registerIO, ConversationStream, uploadFolder } from './workspace-io'
import { runAgent, codeAt, versionOf, type Work } from './agent'
import { sdk, type Build } from './sandbox'
import { isolatedPlugin } from './runtime'
import { ensure } from '../../shared/platform'

import { command, checkSpec, type Spec, type Release, type Remote, type Snapshot } from './contract'
import { publish, type Stored, type Published } from './git'

export const name = 'awareness-plugin-builder'
export const inject = [
  'awareness',
  'awarenessPlugins',
  'llm',
  'connection',
  'agents',
  'sessions',
  'sessionPersistence',
  'agentLoop',
  'tools',
  'systemPrompt',
]
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}
export async function apply(ctx: Context) {
  const { studio } = ctx.awareness
  const db = studio.storage
  const dir = resolve(process.env.AWARENESS_DATA || '.local/data', 'authored')

  const active = new Map<string, { dispose(): unknown }>()
  db.exec(`CREATE TABLE IF NOT EXISTS builder_versions(seq INTEGER PRIMARY KEY,id TEXT, spec TEXT, files TEXT);
 CREATE TABLE IF NOT EXISTS builder_settings(k TEXT PRIMARY KEY,v TEXT)`)
  function get<T>(key: string, init: T): T {
    const row = db.prepare('SELECT v FROM builder_settings WHERE k=?').get(key)
    return row ? JSON.parse(String(row.v)) : init
  }
  function put(key: string, value: unknown) {
    db.prepare('INSERT OR REPLACE INTO builder_settings VALUES(?,?)').run(key, JSON.stringify(value))
  }
  function history() {
    return db
      .prepare('SELECT seq,spec FROM builder_versions ORDER BY seq DESC')
      .all()
      .map((r) => ({ seq: Number(r.seq), plugin: JSON.parse(String(r.spec)) as Release }))
  }
  function stored(seq: number): Stored {
    const row = db.prepare('SELECT spec,files FROM builder_versions WHERE seq=?').get(seq)!
    return { seq, plugin: JSON.parse(String(row.spec)), files: JSON.parse(String(row.files)) }
  }
  function latest(id: string) {
    return history().find((x) => x.plugin.id === id)
  }
  function destination() {
    return get<Remote | null>('remote', null)
  }
  function published(remote: Remote) {
    return get<Published>(remote.url + '#' + remote.branch, { seq: 0, commit: '' })
  }
  function status(): Snapshot {
    const remote = destination(),
      all = history(),
      last = remote && published(remote)
    return {
      history: all,
      remote,
      commit: last?.commit ?? '',
      pending: last ? all.filter((r) => r.seq > last.seq).length : 0,
      problem: get('problem', ''),
    }
  }
  async function sync() {
    const remote = destination()
    if (!remote) return
    const last = published(remote)
    const rows = history()
      .filter((r) => r.seq > last.seq)
      .reverse()
      .map((r) => stored(r.seq))
    if (!rows.length) return
    try {
      const sent = await publish(dir, remote, last, rows)
      put(remote.url + '#' + remote.branch, sent)
      put('problem', '')
    } catch (e) {
      put('problem', e instanceof Error ? e.message : '同步失败')
    }
  }
  function verify(spec: Spec, prior?: Release) {
    checkSpec(spec, prior)
    const registry = studio.registry
    const provider = '@awareness/' + spec.kind + '-' + spec.id
    const owners = registry.providers(spec.id)
    ensure(
      prior ? owners.length === 1 && owners[0].provider === provider : !registry.packages.has(spec.id),
      '插件 ID 已被其他插件使用'
    )
    for (const id of [
      spec.id,
      ...(spec.mode === 'typescript' ? spec.queries.map((q) => q.id) : [spec.id + '.records']),
    ]) {
      const owner = registry.owner(id)
      ensure(!owner || (prior && owner === prior.id), '能力编号已占用 ' + id)
    }
    if (spec.kind === 'source')
      for (const b of registry.packages.values()) {
        if (b.id !== spec.id) ensure(!b.sources?.some((s) => s.topic === spec.topic), '事件主题已被占用')
      }
  }
  async function mount({ plugin, files }: Pick<Stored, 'plugin' | 'files'>) {
    const folder = join(dir, plugin.kind + '-' + plugin.id)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const path = join(folder, plugin.version)
    if (!existsSync(path)) {
      const tmp = mkdtempSync(join(folder, '.stage-'))
      for (const [file, text] of Object.entries(files))
        writeFileSync(join(tmp, file), text, { mode: 0o600, flag: 'wx' })
      renameSync(tmp, path)
    }
    for (const [file, text] of Object.entries(files))
      ensure(readFileSync(join(path, file), 'utf8') === text, '已生成的插件包在外部发生变化，拒绝加载')
    const module =
      plugin.mode === 'typescript'
        ? isolatedPlugin(plugin, files)
        : await import(pathToFileURL(join(path, 'index.mjs')).href)
    const fiber = await ctx.plugin(module)
    if (
      !ctx.awarenessPlugins
        .list(plugin.kind)
        .some((x) => x.id === plugin.id && x.version === plugin.version && x.provider === module.name)
    ) {
      await fiber.dispose()
      throw Error('DSH 未能注册生成的插件')
    }
    active.set(plugin.id, fiber)
  }
  for (const row of history()) if (!active.has(row.plugin.id)) await mount(stored(row.seq))
  if (process.env.AWARENESS_STUDIO === '0') return
  function affected(prior?: Release) {
    return prior ? (studio.apps?.usingPlugin(prior.id, prior.version) ?? []) : []
  }
  async function deploy(build: Build, base: number, accepted: string[] = []) {
    await studio.exclusive(async () => {
      const draft = build.draft
      const previous = latest(draft.id)
      ensure((previous?.seq ?? 0) === base, '版本已变化，请重新选择要更新的插件')
      verify(draft, previous?.plugin)
      ensure(
        JSON.stringify(affected(previous?.plugin)) === JSON.stringify(accepted),
        '有应用锁定此版本，请重新生成并核对影响范围'
      )
      const plugin = { ...draft, version: versionOf(previous?.plugin) }
      const pkg = {
        name: '@awareness/' + plugin.kind + '-' + plugin.id,
        version: plugin.version,
        type: 'module',
        private: true,
        exports: { '.': './index.js', './package.json': './package.json' },
      }
      const files = {
        ...build.files,
        'package.json': JSON.stringify(pkg, null, 2) + '\n',
        'plugin.json': JSON.stringify(plugin, null, 2) + '\n',
      }
      const old = active.get(plugin.id)
      if (old) {
        await old.dispose()
        active.delete(plugin.id)
      }
      try {
        await mount({ plugin, files })
        db.prepare('INSERT INTO builder_versions(id,spec,files) VALUES(?,?,?)').run(
          plugin.id,
          JSON.stringify(plugin),
          JSON.stringify(files)
        )
      } catch (error) {
        await active.get(plugin.id)?.dispose()
        active.delete(plugin.id)
        const failedPath = join(dir, plugin.kind + '-' + plugin.id, plugin.version)
        if (existsSync(failedPath)) renameSync(failedPath, failedPath + '.failed-' + randomUUID())
        if (previous) await mount(stored(previous.seq))
        throw error
      }
    })
    await sync()
  }
  const root = resolve(dir, '..', 'builder-workspaces')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const states = join(root, '.states')
  mkdirSync(states, { mode: 0o700, recursive: true })
  const jobs = new Map<string, AbortController>()
  const spaces = new Map<string, Work>()
  const folder = (w: Work) => join(root, w.id)
  const privateState = (w: Work) => {
    const { build, seq, started, ...publicState } = w
    let code: ReturnType<typeof codeAt>
    try {
      code = codeAt(folder(w))
    } catch {
      code = { source: '', tests: '' }
    }
    return { ...publicState, pending: live.get(w.id)?.pending, code }
  }
  const save = (w: Work) => {
    w.updated = Date.now()
    const path = join(states, w.id)
    writeFileSync(path + '.tmp', JSON.stringify(w), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  }
  for (const id of readdirSync(root)) {
    if (!/^[0-9a-f-]{36}$/.test(id)) continue
    for (const part of readdirSync(join(root, id)))
      if (/^\.upload-[0-9a-f-]{36}$/.test(part)) unlinkSync(join(root, id, part))
    // 旧版元数据只在升级首次读取时迁移。新版单独存放，避免与用户源码和附件混在一起。
    const legacy = join(root, id, '.workspace')
    const path = join(states, id)
    if (!existsSync(path) && existsSync(legacy)) renameSync(legacy, path)
    if (!existsSync(path)) continue
    const item = JSON.parse(readFileSync(path, 'utf8')) as Work
    if (item.id !== id) continue
    if (item.busy) {
      item.busy = false
      item.error = '服务重启中断了上次操作，请检查文件后继续'
    }
    spaces.set(id, item)
  }
  function close(w: Work) {
    ensure(!w.busy, '请先停止当前任务')
    rmSync(folder(w), { recursive: true, force: true })
    rmSync(join(states, w.id), { force: true })
    spaces.delete(w.id)
  }
  const cleanup = () => {
    for (const w of spaces.values()) if (!w.busy && Date.now() - w.updated > 86400000) close(w)
  }
  cleanup()
  const timer = setInterval(cleanup, 600000)
  ctx.effect(() => () => {
    clearInterval(timer)
    for (const ac of jobs.values()) ac.abort()
  })
  const live = registerIO(ctx, spaces, folder, save)
  let switching = false
  async function exclusive<T>(f: () => Promise<T>) {
    ensure(!switching, '另一个部署或同步进行中，请稍后重试')
    switching = true
    try {
      return await f()
    } finally {
      switching = false
    }
  }
  async function install(w: Work, accepted: string[]) {
    const p = w.proposal
    ensure(p && w.build && p.draft && p.ticket, '请先让智能体编译和测试当前代码')
    const build = w.build
    const code = codeAt(folder(w))
    ensure(
      code.source === build.files['index.ts'] && code.tests === build.files['index.test.ts'],
      '代码发生变化，必须重新测试'
    )
    await exclusive(() => deploy(build, p.base, accepted))
    const row = latest(p.draft.id)!
    w.target = row.plugin.id
    w.kind = row.plugin.kind
    w.seq = row.seq
    w.deployed = row.plugin.title + ' · v' + row.plugin.version
    w.build = undefined
    w.proposal = { ...p, ticket: undefined }
    save(w)
  }
  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: '/api/plugin-builder',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
          return json({ error: '仅支持 JSON' }, 415)
        try {
          const buf = await request.arrayBuffer()
          ensure(buf.byteLength <= 7_010_000, '单次请求过大')
          const parsed = command.safeParse(JSON.parse(new TextDecoder().decode(buf)))
          ensure(parsed.success, '请检查工作区、文件名、部署参数或 GitHub 地址格式')
          const c = parsed.data
          await ctx.awareness.ready
          const ok = (result: unknown) => json({ result })
          if (c.type === 'status') return ok(status())
          if (c.type === 'configure' || c.type === 'sync')
            return await exclusive(async () => {
              if (c.type === 'configure') {
                put('remote', c.remote)
                put('problem', '')
              } else await sync()
              return ok(status())
            })
          if (c.type === 'code') {
            ensure(
              history().some((r) => r.seq === c.seq),
              '不存在此版本'
            )
            const { files } = stored(c.seq)
            return ok({ source: files['index.ts'] ?? '', tests: files['index.test.ts'] ?? '' })
          }
          if (c.type === 'workspaces')
            return ok(
              [...spaces.values()]
                .sort((a, b) => b.updated - a.updated)
                .map((w) => ({
                  id: w.id,
                  kind: w.kind,
                  target: w.target,
                  title:
                    w.messages[0]?.text.slice(0, 38) || w.files[0]?.name || w.target || '临时工作区',
                  updated: w.updated,
                  busy: w.busy,
                }))
            )
          if (c.type === 'open') {
            ensure(spaces.size < 60, '临时工作区过多，请结束不用的工作区')
            const prior = c.target ? latest(c.target) : undefined
            ensure(!c.target || prior?.plugin.kind === c.kind, '找不到这个类型的插件')
            const w: Work = {
              id: randomUUID(),
              kind: c.kind,
              target: c.target,
              seq: prior?.seq ?? 0,
              model: '',
              updated: Date.now(),
              activity: [],
              busy: false,
              files: [],
              messages: [],
            }
            const path = folder(w)
            mkdirSync(join(path, 'uploads'), { recursive: true, mode: 0o700 })
            writeFileSync(join(path, 'sdk.d.ts'), sdk, { mode: 0o600 })
            if (prior) {
              const files = stored(prior.seq).files
              for (const name of ['index.ts', 'index.test.ts'])
                if (files[name]) writeFileSync(join(path, name), files[name], { mode: 0o600 })
            }
            spaces.set(w.id, w)
            save(w)
            return ok(privateState(w))
          }
          const w = spaces.get(c.id)
          ensure(w, '临时工作区不存在或已过期，请新建会话')
          if (c.type === 'workspace') return ok(privateState(w))
          if (c.type === 'answer') {
            const stream = live.get(w.id)
            ensure(stream, '问题已过期')
            stream.answer(c.key, c.answers)
            return ok(true)
          }
          if (c.type === 'stop') {
            jobs.get(w.id)?.abort()
            return ok(privateState(w))
          }
          ensure(!w.busy, '当前会话正在工作')
          if (c.type === 'close') {
            close(w)
            return ok(true)
          }
          if (c.type === 'remove') {
            ensure(
              w.files.some((f) => f.name === c.name),
              '未找到附件'
            )
            unlinkSync(join(uploadFolder(folder(w)), c.name))
            w.files = w.files.filter((f) => f.name !== c.name)
            save(w)
            return ok(privateState(w))
          }
          if (c.type === 'deploy') {
            ensure(w.proposal?.ticket === c.ticket && c.base === w.seq, '此版本尚未通过测试或已过期')
            w.busy = true
            try {
              await install(w, c.affected ?? [])
            } finally {
              w.busy = false
              save(w)
            }
            return ok(status())
          }
          ensure(c.type === 'chat', '未知操作')
          const prior = w.target ? latest(w.target) : undefined
          ensure((prior?.seq ?? 0) === w.seq, '版本已变化，请重新选择要更新的插件')
          ensure(jobs.size < 4, '已有 4 个会话正在处理，请稍后重试')
          w.model = c.model
          w.busy = true
          w.error = undefined
          w.deployed = undefined
          w.messages.push({ role: 'user', text: c.text })
          w.activity = ['正在启动 DSH 编码会话']
          const ac = new AbortController()
          const timeout = setTimeout(() => ac.abort(), 240000)
          jobs.set(w.id, ac)
          save(w)
          const stream = new ConversationStream()
          live.set(w.id, stream)
          ac.signal.addEventListener('abort', () => stream.cancel(), { once: true })
          void runAgent(ctx, w, folder(w), c.text, c.auto, prior?.plugin, {
            signal: ac.signal,
            stream,
            save: () => {
              save(w)
              stream.update()
            },
            verify: (draft) => verify(draft, prior?.plugin),
            affected: () => affected(prior?.plugin),
            deploy: () => install(w, []),
          })
            .catch((e) => {
              w.error = ac.signal.aborted
                ? '任务已停止或超时，工作文件已保留'
                : e instanceof Error
                  ? e.message.slice(0, 1800)
                  : 'DSH 会话执行失败'
            })
            .finally(() => {
              clearTimeout(timeout)
              jobs.delete(w.id)
              w.busy = false
              live.delete(w.id)
              stream.finish()
              save(w)
            })
          return ok(privateState(w))
        } catch (e) {
          return json(
            {
              error:
                e instanceof Error && !(e instanceof SyntaxError) && !('code' in e)
                  ? e.message
                  : '插件操作失败，请检查配置和本地存储',
            },
            400
          )
        }
      },
    })
  )
}
