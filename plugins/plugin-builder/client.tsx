import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '../web/panels'
import {
  GitBranch,
  ArrowUpRight,
  Send,
  Check,
  FileJson2,
  LoaderCircle,
  WandSparkles,
  Paperclip,
  FileCode2,
  FolderOpen,
  X,
  Square,
  Plus,
} from 'lucide-react'
import { api, Title, Box, link } from '../../ui/studio/common'
import type { ModelOption } from '../../shared/platform'
import type { Workspace, Code, Proposal, Snapshot } from './contract'
import './builder.css'

export const inject = ['awarenessPanels']
export function apply(ctx: Context) {
  ctx.effect(() => ctx.awarenessPanels.register({ builder: Builder }))
}
export type BuilderProps = { id?: string; models: ModelOption[]; refresh: () => Promise<void> }
type Space = Workspace & { code: Code }
type Brief = Pick<Space, 'id' | 'kind' | 'target' | 'busy' | 'updated'> & { title: string }
const send = <T,>(body: unknown) => api<T>(body, '/api/plugin-builder')
function transfer(id: string, file: File, progress: (n: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/plugin-builder/upload?' + new URLSearchParams({ id, name: file.name }))
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.responseType = 'json'
    const abort = () => xhr.abort()
    signal.addEventListener('abort', abort, { once: true })
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    xhr.upload.onprogress = (e) => progress(Math.floor((e.loaded / file.size) * 100))
    xhr.onload = () =>
      xhr.status === 200 && xhr.response?.result
        ? resolve()
        : reject(Error(xhr.response?.error || '上传失败'))
    xhr.onabort = () => reject(Error('已取消上传'))
    xhr.onerror = () => reject(Error('上传连接中断'))
    xhr.send(file)
  })
}
function fileSize(size: number) {
  if (size >= 1024 ** 3) return '1 GB'
  if (size >= 1024 ** 2) return (size / 1024 ** 2).toFixed(1) + ' MB'
  return Math.ceil(size / 1024) + ' KB'
}
function PromptCard({
  pending,
  id,
  notify,
}: {
  pending: NonNullable<Space['pending']>
  id: string
  notify: (e: string) => void
}) {
  const [sending, setSending] = useState(false)
  return (
    <form
      className="pb-questions st-stack"
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const answers = pending.items.map((q, i) => ({
          id: q.id,
          selected: data.getAll('q' + i).map(String),
          custom: data.get('text' + i) || undefined,
        }))
        setSending(true)
        void send({ type: 'answer', id, key: pending.key, answers }).catch((e) => {
          notify(e.message)
          setSending(false)
        })
      }}
    >
      {pending.items.map((q, i) => (
        <fieldset key={q.id}>
          <legend>{q.question}</legend>
          {q.detail && <p>{q.detail}</p>}
          {q.options?.map((o) => (
            <label key={o.label}>
              <input
                type={q.multiSelect ? 'checkbox' : 'radio'}
                name={'q' + i}
                value={o.label}
                required={q.intent?.kind === 'approval' || q.id === 'permission'}
              />
              <span>
                {o.label}
                {o.description && <small>{o.description}</small>}
              </span>
            </label>
          ))}
          {q.id !== 'permission' && q.intent?.kind !== 'approval' && (
            <textarea rows={2} name={'text' + i} placeholder="输入回答…" aria-label={'回答' + (i + 1)} />
          )}
        </fieldset>
      ))}
      <button className="primary" disabled={sending} type="submit">
        提交回答
      </button>
    </form>
  )
}

export function Builder({ id, models, refresh }: BuilderProps) {
  const initial = id === 'process' ? 'process' : id === 'source' ? 'source' : 'auto'
  const cache = 'awareness:plugin-workspace:' + location.port + ':' + initial
  const [partial, stream] = useState('')
  const [transferInfo, progress] = useState<{ name: string; value: number }>()
  const cancelUpload = useRef<AbortController | null>(null)
  const [state, set] = useState<Snapshot>()
  const [workspace, show] = useState<Space>()

  const [codeTab, tab] = useState<keyof Code>('source')
  const [model, pick] = useState('')
  const [prompt, write] = useState('')
  const [auto, toggle] = useState(false)
  const [loading, lock] = useState('')
  const [error, fail] = useState('')
  const [status, notice] = useState('')
  const [settings, configure] = useState(false)
  const [url, repo] = useState('')
  const [branch, ref] = useState('main')
  const log = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  const busy = loading || (workspace?.busy ? 'DSH 正在工作' : '')
  const target = workspace?.target || ''
  const selected = model || (models.some((m) => m.id === 'dsh:default') ? 'dsh:default' : models[0]?.id)
  const available = !!selected && models.some((m) => m.id === selected)
  const history = state?.history ?? []
  const plugins = history.filter((r, i) => history.findIndex((h) => h.plugin.id === r.plugin.id) === i)
  const current = plugins.find((p) => p.plugin.id === target)
  const proposal = workspace?.proposal
  const draft = proposal?.ticket ? proposal : undefined
  const spec = draft?.draft ?? current?.plugin
  const messages = workspace?.messages ?? []
  const files = workspace?.files ?? []
  const checks = proposal?.checks
  const code = workspace?.code
  const title = spec?.kind === 'process' ? '处置流程' : '数据源'
  const activity = workspace?.activity ?? []
  async function run(label: string, fn: () => Promise<void>) {
    if (loading) return
    lock(label)
    fail('')
    notice('')
    try {
      await fn()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock('')
    }
  }
  const reload = async () => {
    set(await send<Snapshot>({ type: 'status' }))
  }
  function activate(w: Space) {
    show(w)

    pick(w.model)
    sessionStorage.setItem(cache, w.id)
  }
  async function open(mode: Space['kind'], target = '') {
    const w = await send<Space>({ type: 'open', kind: mode, target })
    activate(w)
    pick(model)
    tab('source')
    await reload()
    return w
  }
  function reset(mode: Space['kind'], target = '') {
    if (!target) {
      show(undefined)
      sessionStorage.removeItem(cache)
      stream('')
      toggle(false)
      write('')
      notice('')
      fail('')
      return
    }
    void run('准备工作区', async () => {
      await open(mode, target)
      toggle(false)
      write('')
    })
  }
  useEffect(() => {
    let active = true
    void (async () => {
      const [s, items] = await Promise.all([
        send<Snapshot>({ type: 'status' }),
        send<Brief[]>({ type: 'workspaces' }),
      ])
      if (!active) return
      set(s)

      const saved = sessionStorage.getItem(cache)
      if (saved && items.some((w) => w.id === saved)) {
        const w = await send<Space>({ type: 'workspace', id: saved })
        if (active) activate(w)
      }
    })().catch((e) => fail(e.message))
    return () => {
      active = false
    }
  }, [cache])
  useEffect(() => {
    if (!workspace?.busy) return
    let active = true
    stream('')
    const events = new EventSource('/api/plugin-builder/events?id=' + workspace.id)
    let revision = 0
    async function update() {
      const version = ++revision
      try {
        const w = await send<Space>({ type: 'workspace', id: workspace!.id })
        if (!active || version !== revision) return
        show(w)
        fail('')
        if (!w.busy) {
          events.close()
          stream('')
          await reload()
          if (w.deployed) {
            notice('已部署 ' + w.deployed)
            await refresh()
          }
        }
      } catch (e) {
        if (active) fail((e as Error).message)
      }
    }
    events.onmessage = (e) => {
      if (!active) return
      const message = JSON.parse(e.data)
      if (typeof message.text === 'string') stream(message.text)
      if (message.delta) stream((old) => old + message.delta)
      if (message.refresh || message.done) void update()
    }
    events.onerror = () => {
      if (active) void update()
    }
    const fallback = setInterval(() => {
      if (events.readyState !== EventSource.OPEN) void update()
    }, 3000)
    return () => {
      active = false
      events.close()
      clearInterval(fallback)
    }
  }, [workspace?.busy, workspace?.id])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages.length, activity.length, busy, partial])
  async function deploy(p: Proposal) {
    const s = await send<Snapshot>({
      type: 'deploy',
      id: workspace!.id,
      ticket: p.ticket,
      base: p.base,
      affected: p.affected,
    })
    set(s)
    const w = await send<Space>({ type: 'workspace', id: workspace!.id })
    show(w)
    notice('已部署 ' + w.deployed)
    await reload()
    await refresh()
  }
  function ask() {
    if (!state || busy || !available || !prompt.trim()) return
    void run('正在提交', async () => {
      const w = workspace ?? (await open('auto'))
      const next = await send<Space>({
        type: 'chat',
        id: w.id,
        text: prompt.trim(),
        model: selected,
        auto,
      })
      show(next)
      write('')
      toggle(false)
    })
  }
  function upload(items: File[]) {
    if (!items.length || busy) return
    void run('上传文件', async () => {
      const w = workspace ?? (await open('auto'))
      const ac = new AbortController()
      cancelUpload.current = ac
      try {
        for (const item of items) {
          if (!item.size || item.size > 1024 ** 3) throw Error('请上传不超过 1 GB 的非空文件')
          ac.signal.throwIfAborted()
          progress({ name: item.name, value: 0 })
          await transfer(w.id, item, (value) => progress({ name: item.name, value }), ac.signal)
          show(await send<Space>({ type: 'workspace', id: w.id }))
        }
      } finally {
        progress(undefined)
        cancelUpload.current = null
      }
    })
  }
  function changeRepo(remove = false) {
    void run('正在保存仓库', async () => {
      const s = await send<Snapshot>({ type: 'configure', remote: remove ? null : { url, branch } })
      set(s)
      configure(false)
      notice(remove ? '已断开远程仓库，本地版本保留' : '已保存仓库。部署时会自动同步全部待推送版本。')
    })
  }
  const remote = state?.remote
  return (
    <>
      <Title title="插件助手" sub="与 DSH 编码智能体一起读资料、改代码、跑测试，再部署到当前服务。">
        <button disabled={!!busy || !state} onClick={() => reset('auto')}>
          <Plus size={15} />
          新对话
        </button>
        <button
          disabled={!state || !!busy}
          aria-expanded={settings}
          onClick={() => {
            repo(remote?.url ?? '')
            ref(remote?.branch ?? 'main')
            configure(!settings)
          }}
        >
          <GitBranch size={16} />
          {remote ? '仓库设置' : '配置 GitHub'}
        </button>
      </Title>
      {settings && (
        <Box title="GitHub 版本管理">
          <div className="pb-git">
            <label>
              仓库地址
              <input
                value={url}
                onChange={(e) => repo(e.target.value)}
                placeholder="https://github.com/owner/repo.git"
                autoComplete="off"
              />
            </label>
            <label>
              分支
              <input value={branch} onChange={(e) => ref(e.target.value)} />
            </label>
            <button disabled={!!busy || !url || !branch} onClick={() => changeRepo()}>
              保存仓库
            </button>
            {remote && (
              <button disabled={!!busy} onClick={() => changeRepo(true)}>
                断开仓库
              </button>
            )}
          </div>
          <p>
            使用 WSL 已配置的 Git 凭据或
            SSH。请勿输入令牌。保存后，每次部署会把插件包及待推送版本提交至该分支的 awareness-plugins
            目录。Git 不收录对话和业务记录。
          </p>
        </Box>
      )}
      {remote && (
        <div className="pb-status">
          <GitBranch size={15} />
          <span>
            {remote.url} · {remote.branch}
          </span>
          <small>
            {state?.pending
              ? state.pending + ' 个版本待同步'
              : state?.commit
                ? '已同步 · ' + state.commit.slice(0, 8)
                : '等待首次部署'}
          </small>
          {!!state?.pending && (
            <button
              disabled={!!busy}
              onClick={() =>
                run('正在同步', async () => {
                  const s = await send<Snapshot>({ type: 'sync' })
                  set(s)
                  if (!s.problem) notice('已同步到 GitHub')
                })
              }
            >
              立即同步
            </button>
          )}
        </div>
      )}
      {status && (
        <div role="status" className="pb-success">
          <Check size={16} />
          {status}
        </div>
      )}
      {(error || workspace?.error || state?.problem) && (
        <p role="alert" className="note warn">
          {error || workspace?.error || state?.problem}
        </p>
      )}
      <div className="pb-grid">
        <Box>
          <div className="pb-log" role="log" ref={log} aria-label="插件开发对话">
            <div className="pb-guide">
              <strong>
                <WandSparkles size={17} />
                {current ? '想怎样调整「' + current.plugin.title + '」？' : '创建插件需要哪些信息？'}
              </strong>
              <p>直接描述想实现的功能，或上传接口文档和样例。可以先讨论需求，随时再开始写代码。</p>
              <ul>
                <li>
                  <b>数据源</b>　数据来自哪里，有哪些字段，何时上报或如何查询。
                </li>
                <li>
                  <b>处置流程</b>　输入参数、执行步骤、审批要求和预期回执。
                </li>
              </ul>
              <p>我会按 DSH 规范编写 TypeScript 插件和测试，检查通过后由你确认部署。</p>
            </div>
            {messages.map((m, i) => (
              <div key={i} className={'pb-msg ' + m.role}>
                {m.text}
              </div>
            ))}
            {workspace?.busy && partial && <div className="pb-msg assistant pb-stream">{partial}</div>}
            {busy && !workspace?.pending && (
              <p role="status">
                <LoaderCircle size={15} />
                {activity.at(-1) || busy}…
              </p>
            )}
          </div>
          {workspace?.pending && (
            <PromptCard
              key={workspace.pending.key}
              pending={workspace.pending}
              id={workspace.id}
              notify={fail}
            />
          )}
          <div
            className="pb-compose"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              upload(Array.from(e.dataTransfer.files))
            }}
          >
            <textarea
              aria-label="插件需求"
              maxLength={12000}
              disabled={!!busy}
              placeholder="描述需求，或将参考文件拖到这里…"
              value={prompt}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') ask()
              }}
            />
            <div className="st-row">
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                aria-label="选择工作区文件"
                onChange={(e) => {
                  upload(Array.from(e.target.files ?? []))
                  e.target.value = ''
                }}
              />
              <button
                aria-label="上传文件"
                title="上传到本会话工作区"
                disabled={!!busy || !state}
                onClick={() => picker.current?.click()}
              >
                <Paperclip size={16} />
              </button>
              <select
                aria-label="助手模型"
                disabled={!models.length || !!busy}
                value={selected ?? ''}
                onChange={(e) => pick(e.target.value)}
              >
                {!available && (
                  <option value="" disabled>
                    请选择 DSH 模型
                  </option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
              {workspace?.busy ? (
                <button
                  disabled={!!loading}
                  onClick={() =>
                    run('停止会话', async () => {
                      await send({ type: 'stop', id: workspace.id })
                    })
                  }
                >
                  <Square size={14} />
                  停止
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={!state || !!busy || !available || !prompt.trim()}
                  onClick={ask}
                >
                  <Send size={15} />
                  发送
                </button>
              )}
            </div>
          </div>
          <label className="pb-auto">
            <input
              type="checkbox"
              checked={auto}
              disabled={!!busy}
              onChange={(e) => toggle(e.target.checked)}
            />
            本轮测试通过后自动部署{remote ? '并同步到 GitHub' : ''}
          </label>
          {!available && <p className="note warn">请在 DSH 设置的「模型」中配置可用模型。</p>}
        </Box>
        <div className="pb-side st-stack">
          <Box title="临时工作区" extra={<FolderOpen size={17} />}>
            <small>
              {workspace
                ? '会话 ' + workspace.id.slice(0, 8) + ' · 闲置 24 小时后清理'
                : '发送消息或上传文件时创建独立会话。'}
            </small>
            {workspace?.preset && (
              <small>
                DSH · {workspace.preset} · {workspace.permission}
              </small>
            )}
            <button
              disabled={!!busy || !state}
              className="pb-drop"
              onClick={() => picker.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                upload(Array.from(e.dataTransfer.files))
              }}
            >
              <Paperclip size={15} />
              添加参考文件
            </button>
            <small>单个文件最多 1 GB。文件保存在本会话工作区，模型可按需读取。请勿上传密钥。</small>
            {transferInfo && (
              <div className="pb-asset">
                <span>
                  {transferInfo.name} · {transferInfo.value}%
                </span>
                <progress max={100} value={transferInfo.value} />
                <button onClick={() => cancelUpload.current?.abort()}>取消</button>
              </div>
            )}
            {files.map((f) => (
              <div key={f.name} className="pb-asset">
                <span>{f.name}</span>
                <small>{fileSize(f.size)}</small>
                <button
                  title={'移除 ' + f.name}
                  disabled={!!busy}
                  onClick={() =>
                    run('移除文件', async () =>
                      show(await send<Space>({ type: 'remove', id: workspace!.id, name: f.name }))
                    )
                  }
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            {code && (code.source || code.tests) && (
              <>
                <div className="build-tabs pb-code">
                  <button aria-pressed={codeTab === 'source'} onClick={() => tab('source')}>
                    <FileCode2 size={14} />
                    index.ts
                  </button>
                  <button aria-pressed={codeTab === 'tests'} onClick={() => tab('tests')}>
                    index.test.ts
                  </button>
                </div>
                <pre className="pb-code-view">{code[codeTab] || '等待写入…'}</pre>
              </>
            )}
            {activity.length > 0 && (
              <details className="pb-activity" open={workspace?.busy}>
                <summary>工具与测试记录</summary>
                {activity.map((t, i) => (
                  <p key={i}>{t}</p>
                ))}
              </details>
            )}
            {checks && (
              <div className="pb-success">
                <Check size={15} />
                编译通过 · {checks.assertions} 条断言通过
              </div>
            )}
            {workspace && (
              <details>
                <summary>管理工作区</summary>
                <p>结束会话将移除临时文件，保留已部署版本和 DSH 会话日志。</p>
                <button
                  disabled={!!busy}
                  onClick={() =>
                    run('清理工作区', async () => {
                      await send({ type: 'close', id: workspace.id })
                      show(undefined)
                      sessionStorage.removeItem(cache)
                      toggle(false)
                      write('')
                      await reload()
                    })
                  }
                >
                  结束会话并清理文件
                </button>
              </details>
            )}
          </Box>
          {spec && (
            <Box title={draft ? '待部署版本' : '已部署版本'} extra={<FileJson2 size={17} />}>
              <strong>{spec.title}</strong>
              <small>
                @awareness/{spec.kind}-{spec.id}
              </small>
              <p>{spec.description}</p>
              <div className="pb-meta">
                {spec.kind === 'source'
                  ? spec.topic
                    ? '事件主题 · ' + spec.topic
                    : '查询型数据源'
                  : '操作 · ' + spec.id + ' · ' + (spec.policy === 'deny' ? '禁止执行' : '人工审批')}
                {spec.mode === 'typescript' ? (
                  spec.queries.map((q) => <div key={q.id}>查询 · {q.id}</div>)
                ) : (
                  <div>旧版声明插件</div>
                )}
              </div>
              {Object.entries(spec.fields).map(([k, f]) => (
                <div className="pb-field" key={k}>
                  <span>
                    {f.title} · {k}
                  </span>
                  <small>
                    {f.type}
                    {f.optional ? ' · 可选' : ''}
                    {f.modelReadable ? ' · 模型可读' : ''}
                  </small>
                </div>
              ))}
              {(spec.mode === 'http' || (spec.mode === 'typescript' && spec.network)) && (
                <p className="note warn">
                  需配置 AWARENESS_PLUGIN_{spec.id.toUpperCase().replaceAll('-', '_')}_URL
                </p>
              )}
              <details>
                <summary>查看完整声明</summary>
                <pre>{JSON.stringify(spec, null, 2)}</pre>
              </details>
              {draft && draft.affected.length > 0 && (
                <p className="note warn">
                  以下应用锁定了旧版，已暂停自动部署。升级后请同步应用草稿并重新发布。
                  {draft.affected.join('、')}
                </p>
              )}
              {draft && (
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() => run('部署中', () => deploy(draft))}
                >
                  {draft.affected.length
                    ? '确认影响并部署'
                    : remote
                      ? '部署并同步到 GitHub'
                      : '部署到当前 DSH'}
                </button>
              )}
              {current && (
                <>
                  <button onClick={() => link('plugins', current.plugin.kind)}>
                    查看{title}插件
                    <ArrowUpRight size={14} />
                  </button>
                  <details>
                    <summary>版本记录</summary>
                    {history
                      .filter((r) => r.plugin.id === target)
                      .map((r) => (
                        <Version key={r.seq} seq={r.seq} plugin={r.plugin} />
                      ))}
                  </details>
                </>
              )}
            </Box>
          )}
          {plugins.length > 0 && !draft && !current && (
            <Box title="继续更新">
              {plugins.map(({ plugin: p }) => (
                <button key={p.id} disabled={!!busy} onClick={() => reset(p.kind, p.id)}>
                  {p.title} · v{p.version}
                </button>
              ))}
            </Box>
          )}
        </div>
      </div>
    </>
  )
}
function Version({ seq, plugin }: { seq: number; plugin: Snapshot['history'][number]['plugin'] }) {
  const [code, set] = useState<Code>()
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !code)
          void send<Code>({ type: 'code', seq })
            .then(set)
            .catch(() => set({ source: '读取失败', tests: '' }))
      }}
    >
      <summary>
        v{plugin.version} · {plugin.title}
      </summary>
      <pre>{JSON.stringify(plugin, null, 2)}</pre>
      {code?.source && (
        <>
          <strong>index.ts</strong>
          <pre>{code.source}</pre>
          <strong>index.test.ts</strong>
          <pre>{code.tests}</pre>
        </>
      )}
    </details>
  )
}
