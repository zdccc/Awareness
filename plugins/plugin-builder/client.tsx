import { apiRoot } from '../../shared/installation'
import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '../web/panels'
import {
  ArrowUpRight,
  Send,
  LoaderCircle,
  WandSparkles,
  Paperclip,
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
export type BuilderProps = {
  id?: string
  models: ModelOption[]
  refresh: () => Promise<void>
  publishButton: (plugin: Snapshot['history'][number]['plugin']) => React.ReactNode
}
type Space = Workspace & { code: Code }
type Brief = Pick<Space, 'id' | 'kind' | 'target' | 'busy' | 'updated'> & { title: string }
const send = <T,>(body: unknown) => api<T>(body, apiRoot + '/plugin-builder')
function transfer(id: string, file: File, progress: (n: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', apiRoot + '/plugin-builder/upload?' + new URLSearchParams({ id, name: file.name }))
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

export function Builder({ id, models, refresh, publishButton }: BuilderProps) {
  const initial = id === 'process' ? 'process' : id === 'source' ? 'source' : 'auto'
  const cache = 'awareness:plugin-workspace:' + location.port + ':' + initial
  const [partial, stream] = useState('')
  const [transferInfo, progress] = useState<{ name: string; value: number }>()
  const cancelUpload = useRef<AbortController | null>(null)
  const [state, set] = useState<Snapshot>()
  const [workspace, show] = useState<Space>()
  const [recent, listRecent] = useState<Brief[]>()

  const [model, pick] = useState('')
  const [prompt, write] = useState('')
  const [auto, toggle] = useState(false)
  const [loading, lock] = useState('')
  const [error, fail] = useState('')
  const endDialog = useRef<HTMLDialogElement>(null)
  const [updating, toggleUpdates] = useState(false)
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
  const title = spec?.kind === 'process' ? '处置流程' : '数据源'
  const activity = workspace?.activity ?? []
  async function run(label: string, fn: () => Promise<void>) {
    if (loading) return
    lock(label)
    fail('')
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
    await reload()
    return w
  }
  function reset(mode: Space['kind'], target = '') {
    toggleUpdates(false)
    listRecent(undefined)
    if (!target) {
      show(undefined)
      sessionStorage.removeItem(cache)
      stream('')
      toggle(false)
      write('')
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
    const events = new EventSource(apiRoot + '/plugin-builder/events?id=' + workspace.id)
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
          if (w.deployed) await refresh()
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
  return (
    <>
      <Title
        title="插件助手"
        sub={
          spec
            ? draft
              ? '待部署 ' + spec.title + ' · ' + title
              : '已部署 ' + spec.title + ' · v' + current?.plugin.version + ' · ' + title
            : '与 DSH 编码智能体一起读资料、改代码、跑测试，再部署到当前服务。'
        }
      >
        {draft ? (
          <button
            className="primary"
            disabled={!!busy}
            onClick={() => run('部署中', () => deploy(draft))}
          >
            {draft.affected.length ? '确认影响并部署' : '部署到当前 DSH'}
          </button>
        ) : current ? (
          <>
            {publishButton(current.plugin)}
            <button onClick={() => link('plugins', current.plugin.kind)}>
              查看{title}插件 <ArrowUpRight size={14} />
            </button>
          </>
        ) : (
          plugins.length > 0 && (
            <button disabled={!!busy} aria-expanded={updating} onClick={() => toggleUpdates(!updating)}>
              继续更新
            </button>
          )
        )}
        <button
          disabled={!!busy || !state}
          aria-expanded={!!recent}
          onClick={() => {
            toggleUpdates(false)
            return recent
              ? listRecent(undefined)
              : run('读取工作区', async () => listRecent(await send<Brief[]>({ type: 'workspaces' })))
          }}
        >
          <FolderOpen size={15} />
          最近对话
        </button>
        <button disabled={!!busy || !state} onClick={() => reset('auto')}>
          <Plus size={15} />
          新对话
        </button>
        {workspace && (
          <button disabled={!!busy} onClick={() => endDialog.current?.showModal()}>
            <X size={15} />
            结束会话
          </button>
        )}
      </Title>
      {recent && (
        <Box title="最近对话">
          <small>临时工作区闲置 24 小时后清理。切换对话不会部署插件。</small>
          {!recent.length && <p>暂无可恢复的对话。</p>}
          {recent.map((item) => (
            <button
              key={item.id}
              disabled={!!busy || item.id === workspace?.id}
              onClick={() =>
                run('恢复工作区', async () => {
                  const next = await send<Space>({ type: 'workspace', id: item.id })
                  stream('')
                  write('')
                  toggle(false)
                  toggleUpdates(false)
                  activate(next)
                  listRecent(undefined)
                })
              }
            >
              {item.title} · {item.id.slice(0, 8)}
              {item.busy ? ' · 生成中' : ''}
            </button>
          ))}
        </Box>
      )}
      <dialog className="st-confirm" ref={endDialog} aria-labelledby="pb-end-title">
        <h2 id="pb-end-title">结束当前会话？</h2>
        <p>这会清理临时文件和未部署的代码。已部署的版本和 DSH 会话日志会保留。</p>
        <div className="st-actions">
          <button onClick={() => endDialog.current?.close()}>取消</button>
          <button
            className="primary"
            disabled={!!busy}
            onClick={() => {
              endDialog.current?.close()
              if (workspace)
                void run('清理工作区', async () => {
                  await send({ type: 'close', id: workspace.id })
                  reset('auto')
                  listRecent(undefined)
                  await reload()
                })
            }}
          >
            确认结束
          </button>
        </div>
      </dialog>
      {updating && (
        <div className="st-actions">
          {plugins.map(({ plugin: p }) => (
            <button key={p.id} disabled={!!busy} onClick={() => reset(p.kind, p.id)}>
              {p.title} · v{p.version}
            </button>
          ))}
        </div>
      )}
      {draft && draft.affected.length > 0 && (
        <p className="note warn">
          以下应用锁定了旧版，已暂停自动部署。升级后请同步应用草稿并重新发布。{draft.affected.join('、')}
        </p>
      )}
      {draft && spec && (spec.mode === 'http' || (spec.mode === 'typescript' && spec.network)) && (
        <p className="note warn">
          需配置 AWARENESS_PLUGIN_{spec.id.toUpperCase().replaceAll('-', '_')}_URL
        </p>
      )}
      {(error || workspace?.error) && (
        <p role="alert" className="note warn">
          {error || workspace?.error}
        </p>
      )}
      <div className="pb-grid">
        <Box>
          <div className="pb-log" role="log" ref={log} aria-label="插件开发对话">
            {!messages.length && (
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
            )}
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
            本轮测试通过后自动部署到当前 DSH
          </label>
          {!available && <p className="note warn">请在 DSH 设置的「模型」中配置可用模型。</p>}
        </Box>
      </div>
    </>
  )
}
