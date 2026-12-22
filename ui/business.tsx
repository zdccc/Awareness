import { apiRoot } from '../shared/installation'
import { createContext, useContext, useEffect, useState, useRef, type ReactNode } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ClipboardList,
  MessageSquareText,
  ShieldCheck,
  Sparkles,
  Layers3,
} from 'lucide-react'
import { requests, type AppListItem, type Screen, type BusinessRun } from '../shared/applications'
import { type Row, runStates } from '../shared/platform'
import { fmt, go, useApp } from './common'
import { kinds } from '../shared/model'
import { api, Box, Choices, DataTable, Modal, Title, uid } from './studio/common'
import { Chart } from './studio/pages'
import './applications.css'

export const business = <T,>(body: unknown) => api<T>(body, apiRoot + '/apps')
export function usePublished(activeView: boolean) {
  const [apps, set] = useState<AppListItem[]>(),
    [error, fail] = useState('')
  useEffect(() => {
    if (!activeView) {
      set(undefined)
      return
    }
    let active = true
    async function read() {
      try {
        const list = await business<AppListItem[]>({ type: 'list' })
        if (active) {
          set(list)
          fail('')
        }
      } catch (e) {
        if (active) fail((e as Error).message)
      }
    }
    read()
    const t = setInterval(read, 5000)
    window.addEventListener('hashchange', read)
    return () => {
      active = false
      clearInterval(t)
      window.removeEventListener('hashchange', read)
    }
  }, [activeView])
  return { apps, error }
}
export function AppMark({ id }: { id: string }) {
  const Icon = id === 'risk' ? ShieldCheck : id === 'customer' ? MessageSquareText : Layers3
  return (
    <span className={'app-mark ' + (id === 'customer' ? 'jade' : '')}>
      <Icon size={23} />
    </span>
  )
}
export const BusinessNotice = createContext<(text: string, error?: boolean) => void>(() => {})
export function Directory({ apps, manage }: { apps: AppListItem[]; manage?: boolean }) {
  const s = useApp()?.s
  if (!apps.length)
    return (
      <div className="studio st-stack">
        <Title title="我的应用" sub="已发布的应用和待办会显示在这里。" />
        <section className="card core-empty">
          <div className="core-mark">
            <Layers3 size={32} strokeWidth={1.6} />
          </div>
          <h2>还没有已发布的应用</h2>
          <p>
            {manage
              ? '前往管理面接入插件、编排工作流并设计页面，发布后即可在这里使用。'
              : '管理员发布应用后，刷新此页面即可查看。'}
          </p>
          {manage && (
            <button className="primary" onClick={() => go('studio/start')}>
              前往管理面 <ArrowRight size={16} />
            </button>
          )}
        </section>
      </div>
    )
  const risk = apps.find((a) => a.id === 'risk')
  const tasks =
    risk && s ? s.tasks.filter((t) => t.state === '待审批').sort((a, b) => a.due - b.due) : []
  const waiting = apps.filter((a) => a.pending)
  const total = tasks.length + waiting.reduce((n, a) => n + a.pending, 0)
  return (
    <div className="studio st-stack">
      <Title title="我的应用" sub="选择一个已发布的应用，查看业务进展与待办。" />
      <div className="app-list">
        {apps.map((app) => {
          const pending =
            app.pending +
            (app.id === 'risk' && s ? s.tasks.filter((t) => t.state === '待审批').length : 0)
          return (
            <section
              key={app.id}
              className={'app-card card ' + (app.id === 'customer' ? 'customer' : '')}
            >
              <div className="st-row">
                <AppMark id={app.id} />
                <small className="app-online">已发布 · v{app.version}</small>
              </div>
              <h2>{app.title}</h2>
              <div className="app-pages">
                {app.pages.map((p) => (
                  <button className="bare" key={p.id} onClick={() => go('app/' + app.id + '/' + p.id)}>
                    {p.title} <ArrowUpRight size={13} />
                  </button>
                ))}
              </div>
              <div className="st-row app-bottom">
                <button
                  className="bare"
                  onClick={() =>
                    go(
                      app.id === 'risk' && s?.tasks.some((t) => t.state === '待审批')
                        ? 'app/risk/tasks/待审批'
                        : 'app/' + app.id + '/inbox'
                    )
                  }
                >
                  <ClipboardList size={15} />
                  {pending ? '待审批 ' + pending : '我的待办'}
                </button>
                <button className="primary" onClick={() => go('app/' + app.id)}>
                  进入应用 <ArrowRight size={15} />
                </button>
              </div>
            </section>
          )
        })}
      </div>

      {total > 0 && (
        <Box title="待我审批" extra={<span className="app-draft">{total} 项待处理</span>}>
          {waiting.map((app) => (
            <div key={app.id} className="app-queue">
              <AppMark id={app.id} />
              <div>
                <strong>{app.title}</strong>
                <p>{app.pending} 项流程申请</p>
              </div>
              <button onClick={() => go('app/' + app.id + '/inbox')}>
                查看申请 <ArrowRight size={15} />
              </button>
            </div>
          ))}
          {tasks.slice(0, 5).map((t) => (
            <div key={t.id} className="app-queue">
              <span className="app-small">{t.id}</span>
              <div>
                <strong>
                  {s?.solutions.find((x) => x.id === t.sid)?.name} · {kinds[t.action]}
                </strong>
                <p>
                  {s?.services.find((x) => x.id === t.service)?.name} {t.version} · {t.assignee}
                </p>
              </div>
              <small>到期 {fmt(t.due)}</small>
              <button onClick={() => go('app/risk/tasks/待审批/' + t.id)}>
                查看申请 <ArrowRight size={15} />
              </button>
            </div>
          ))}
          {tasks.length > 5 && (
            <button onClick={() => go('app/risk/tasks/待审批')}>查看全部方案审批</button>
          )}
        </Box>
      )}
    </div>
  )
}
type Intent = { widget: string; title: string; sid?: string; key: string }
function RiskTable({
  rows,
  app,
  widget,
  preview,
  ask,
}: {
  rows: Row[]
  app: AppListItem
  widget: string
  preview: boolean
  ask: (intent: Intent) => void
}) {
  const [max, set] = useState(10)
  const label = app.request ? requests[app.request] : ''
  if (!rows.length) return <p>当前范围内暂无记录</p>
  return (
    <>
      <div className="app-table">
        <table>
          <thead>
            <tr>
              <th>解决方案</th>
              <th>当前风险</th>
              <th>优先级</th>
              <th>负责人</th>
              <th>待审批</th>
              {label && <th>操作</th>}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, max).map((row) => (
              <tr key={String(row.sid)}>
                <td>
                  <button
                    className="bare app-title-link"
                    disabled={preview || app.id !== 'risk'}
                    onClick={() => go('solution/' + row.sid)}
                  >
                    {row.subject}
                  </button>
                  <small>{row.tags}</small>
                </td>
                <td>
                  <span className={'app-risk r' + row.severity}>{row.risk}</span>
                </td>
                <td>{row.priority}</td>
                <td>{row.owner}</td>
                <td>{row.pending}</td>
                {label && (
                  <td>
                    <button
                      className="bare app-link"
                      disabled={preview || !app.writable}
                      onClick={() => ask({ title: label, sid: String(row.sid), widget, key: uid() })}
                    >
                      {label}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > max && <button onClick={() => set(max + 10)}>展开更多</button>}
    </>
  )
}
function Confirmation({
  app,
  page,
  intent,
  close,
}: {
  app: AppListItem
  page: string
  intent: Intent
  close: () => void
}) {
  const legacy = useApp()
  const notice = useContext(BusinessNotice)
  const notify = legacy?.notify ?? notice
  const s = legacy?.s
  const sol = s?.solutions.find((x) => x.id === intent.sid)
  const [services] = useState(() =>
    (s?.services ?? [])
      .filter((svc) => sol?.services.includes(svc.id))
      .sort((a, b) => b.impact - a.impact)
  )
  const [service, set] = useState(services[0]?.id)
  const selected = services.find((v) => v.id === service)
  const [busy, lock] = useState(false),
    [error, fail] = useState('')
  const [version] = useState(app.version)
  const changed = version !== app.version
  async function invoke() {
    lock(true)
    try {
      const reply = await business<{ state: string; summary?: string; duplicate?: boolean }>({
        type: 'invoke',
        id: app.id,
        version,
        page,
        widget: intent.widget,
        sid: intent.sid,
        service,
        serviceVersion: selected?.version,
        key: intent.key,
      })
      notify(reply.duplicate ? '操作已接收，请核对进度' : reply.summary || '已提交，请查看待办')
      close()
      go(reply.state === 'done' && intent.sid ? 'tasks' : 'app/' + app.id + '/inbox')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  return (
    <Modal
      title={intent.title}
      close={() => {
        if (!busy) close()
      }}
    >
      <h2>{sol?.name ?? app.title}</h2>
      {intent.sid ? (
        <>
          <Choices
            label="服务与当前版本"
            value={service}
            onChange={set}
            items={services.map((v) => ({ id: v.id, title: v.name + ' · ' + v.version }))}
          />
          <p>审批人 · {app.reviewer === 'owner' ? sol?.owner : '值班负责人'}</p>
          <p>相同事项会沿用已有任务。新申请通过审批后再提交。</p>
        </>
      ) : (
        <p>按当前应用已发布的输入启动流程，执行结果可在我的待办查看。</p>
      )}
      <small>应用版本 v{version}</small>
      {(error || changed) && (
        <p role="alert" className="note warn">
          {changed ? '应用已有新版本，请重新打开申请。' : error}
        </p>
      )}
      <button
        className="primary"
        onClick={invoke}
        disabled={busy || changed || (!!intent.sid && !selected)}
      >
        确认提交
      </button>
    </Modal>
  )
}
function Inbox({ app }: { app: AppListItem }) {
  const [runs, set] = useState<BusinessRun[]>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false)
  const ids = { id: app.id, version: app.version }
  async function refresh() {
    try {
      set(await business<BusinessRun[]>({ ...ids, type: 'history' }))
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [app.id, app.version])
  async function decide(r: BusinessRun, yes: boolean) {
    lock(true)
    try {
      await business({ ...ids, type: 'decision', run: r.id, yes })
      await refresh()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <Title title="我的待办" sub="先显示需要处理的申请，再按时间列出办理记录。">
        {app.id === 'risk' && (
          <button onClick={() => go('tasks')}>
            方案处置任务 <ArrowRight size={14} />
          </button>
        )}
      </Title>
      {error && <p className="note warn">{error}</p>}
      {runs?.length === 0 && <Box>当前没有待处理的申请。</Box>}
      {runs
        ?.slice()
        .sort((a, b) => Number(b.state === 'review') - Number(a.state === 'review'))
        .map((r) => (
          <Box
            key={r.id}
            title={r.title}
            extra={<span className={'st-pill ' + r.state}>{runStates[r.state]}</span>}
          >
            <small>
              {fmt(r.at)} · 应用 v{r.app?.version} · {r.id}
            </small>
            {r.summary && <p>{r.summary}</p>}
            {r.review && (
              <div className="st-review">
                <h3>{r.review.title}</h3>
                <dl className="review-inputs">
                  {Object.entries(r.review.input).map(([key, value]) => (
                    <div key={key}>
                      <dt>{r.review?.labels?.[key] ?? key}</dt>
                      <dd>{String(value)}</dd>
                    </div>
                  ))}
                </dl>
                {app.writable && (
                  <div className="st-actions">
                    <button className="primary" disabled={busy} onClick={() => decide(r, true)}>
                      <Check size={15} />
                      批准执行
                    </button>
                    <button disabled={busy} onClick={() => decide(r, false)}>
                      拒绝
                    </button>
                  </div>
                )}
              </div>
            )}
          </Box>
        ))}
    </>
  )
}
export function PublishedBoard({
  app,
  page,
  preview,
  follow,
}: {
  app: AppListItem
  page: string
  preview?: number
  follow?: (page: string) => void
}) {
  const [screen, set] = useState<Screen>(),
    [error, fail] = useState(''),
    [intent, ask] = useState<Intent>()
  const draft = preview !== undefined
  const serial = useRef(0)
  useEffect(() => {
    let active = true,
      t: number | undefined
    set(undefined)
    ask(undefined)
    async function load() {
      const n = ++serial.current
      try {
        const value = draft
          ? await api<Screen>({ type: 'applicationPreview', id: app.id, revision: preview, page })
          : await business<Screen>({ type: 'screen', id: app.id, version: app.version, page })
        if (active && n === serial.current) {
          set(value)
          fail('')
        }
      } catch (e) {
        if (active) fail((e as Error).message)
      }
      if (active && !draft) t = window.setTimeout(load, 5000)
    }
    load()
    return () => {
      active = false
      clearTimeout(t)
    }
  }, [app.id, app.version, page, preview])
  if (error) return <p className="note warn">{error}</p>
  if (!screen) return <p>正在加载页面…</p>
  function content(w: Screen['widgets'][number]): ReactNode {
    const result = screen!.board[w.id]
    if (result?.error) return <p className="note warn">{result.error}</p>
    const rows = result?.rows ?? []
    switch (w.kind) {
      case 'text':
        return <p>{w.text}</p>
      case 'button':
        return (
          <button
            disabled={draft || !app.writable}
            className="primary"
            onClick={() => ask({ widget: w.id, title: w.action!, key: uid() })}
          >
            {w.action}
          </button>
        )
      case 'metric':
        return <strong className="st-number">{result?.value}</strong>
      case 'summary':
        return <p className="st-summary">{result?.value}</p>
      case 'table':
        return w.solution ? (
          <RiskTable rows={rows} app={app} widget={w.id} preview={draft} ask={ask} />
        ) : (
          <DataTable rows={rows} fields={w.fields ?? {}} />
        )
      case 'feed':
        return rows.length ? (
          rows.slice(0, 12).map((r, i) => (
            <div className="st-feed" key={i}>
              <b>{String(Object.values(r)[0])}</b>
              <p>{Object.values(r).slice(1, 4).join(' · ')}</p>
            </div>
          ))
        ) : (
          <p>暂无记录</p>
        )
      default:
        return <Chart kind={w.kind} field={w.field ?? ''} rows={rows} />
    }
  }
  return (
    <>
      <div className="st-grid st-board">
        {screen.widgets.map((w) => (
          <div className={'st-w' + w.width + ' app-tile app-kind-' + w.kind} key={w.id}>
            <Box
              title={w.title}
              extra={
                w.page ? (
                  <button
                    title="查看关联页面"
                    onClick={() => (follow ? follow(w.page!) : go('app/' + app.id + '/' + w.page))}
                  >
                    <ArrowUpRight size={15} />
                  </button>
                ) : w.kind === 'summary' ? (
                  <Sparkles size={16} />
                ) : undefined
              }
            >
              {content(w)}
            </Box>
          </div>
        ))}
      </div>
      {intent && <Confirmation intent={intent} close={() => ask(undefined)} page={page} app={app} />}
    </>
  )
}
export function Business({ app, section }: { app: AppListItem; section?: string }) {
  const page = app.pages.find((p) => p.id === section) ?? app.pages[0]
  return (
    <div className="studio st-stack">
      <div className="st-row">
        <div className="st-actions">
          <AppMark id={app.id} />
          <div>
            <small>
              {app.title}　·　v{app.version}
              {app.writable ? '' : '　·　只读'}
            </small>
            <h1 className="app-page-title">{section === 'inbox' ? '办理记录' : page?.title}</h1>
          </div>
        </div>
        <small>每 5 秒刷新</small>
      </div>
      {section === 'inbox' || !page ? <Inbox app={app} /> : <PublishedBoard app={app} page={page.id} />}
    </div>
  )
}
