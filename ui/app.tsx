import { apiRoot } from '../shared/installation'
import '@xyflow/react/dist/style.css'
import {
  Activity,
  AlertCircle,
  Bell,
  Boxes,
  CheckCircle2,
  ChevronDown,
  MessagesSquare,
  LayoutDashboard,
  Layers3,
  ListChecks,
  Plug,
  ScrollText,
  Settings2,
  Workflow,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Runtime, SessionSlide } from './harness'
import { Cpu } from 'lucide-react'
import { type RuntimeInfo, type State } from '../shared/model'
import { Logs, NewRule, Plugins, Rules } from './admin'
import { go, Store, type Dialog } from './common'
import { Detail } from './detail'
import { Flow } from './flow'
import { RiskOptions } from './risk-settings'
import { Home, Solutions } from './home'
import './style.css'
import { Business, Directory, usePublished, BusinessNotice } from './business'
import type { Panels } from '../plugins/web/panels'
import { Create, Events, InfoSlide, Simulate, Tasks, TaskSlide } from './work'

const fixtures = process.env.AWARENESS_TEST_FIXTURES === '1'
const nav = [
  { name: '应用选项', id: 'preferences', icon: Settings2 },
  { name: '态势总览', id: 'home', icon: LayoutDashboard },
  { name: '解决方案', id: 'solutions', icon: Boxes },
  { name: '事件中心', id: 'events', icon: Activity },
  { name: '处置任务', id: 'tasks', icon: ListChecks },
  { name: 'Harness 运行中心', id: 'harness', icon: Cpu },
  { name: '工作流编排', id: 'flow', icon: Workflow },
  { name: '研判策略', id: 'rules', icon: Settings2 },
  { name: '插件管理', id: 'plugins', icon: Plug },
  { name: '审计日志', id: 'logs', icon: ScrollText },
]
function route() {
  try {
    const path = decodeURIComponent(location.hash.slice(2))
    if (!fixtures && !/^(apps|app|studio)(\/|$)/.test(path)) return 'apps'
    if (path === 'studio/sources') return 'studio/plugins/source'
    if (path === 'studio/processes') return 'studio/plugins/process'
    if (path === 'studio/apps') return 'apps'
    if (path === 'studio/apps/risk.board') return 'app/risk/risk.board'
    if (path === 'studio/apps/customer.board') return 'app/customer/customer.board'
    return path || 'apps'
  } catch {
    return 'apps'
  }
}
function Brand() {
  return (
    <svg className="logo" viewBox="0 0 40 40" fill="none">
      <defs>
        <linearGradient id="mark" x2="1" y2="1">
          <stop stopColor="#777cff" />
          <stop offset="1" stopColor="#3649ed" />
        </linearGradient>
      </defs>
      <path fill="url(#mark)" d="M17 4Q20 -1 23 4L39 34Q40 37 36 37H29L20 18 11 37H4Q0 37 1 34Z" />
      <path fill="#8294ff" d="M20 25L26 37H14Z" />
    </svg>
  )
}
export function App({
  backToChat,
  extensions,
  panelId,
  selectApplication,
}: {
  backToChat: () => void
  extensions: Panels
  panelId?: string
  selectApplication?: (id?: string) => void
}) {
  const Studio = extensions.studio?.Studio,
    studioNav = (extensions.studio?.nav ?? []).filter((n) => n.id !== 'builder' || extensions.builder)
  const scroller = useRef<HTMLDivElement>(null)
  const [info, health] = useState<RuntimeInfo>()
  const [s, set] = useState<State>(),
    [offline, fail] = useState(false),
    [busy, lock] = useState(false)
  const [url, page] = useState(route),
    [mobile, drawer] = useState(false)
  const [m, open] = useState<Dialog | null>(null),
    [toast, show] = useState({ text: '', error: false })
  const platform = url.split('/')[0] === 'studio'
  const revision = useRef(-1),
    posting = useRef(false)
  function notify(text: string, error = false) {
    show({ text, error })
  }
  function render(next: State) {
    if (next.revision >= revision.current) {
      set(next)
      revision.current = next.revision
    }
    fail(false)
  }
  useEffect(() => {
    let active = true
    function navigate() {
      open(null)
      if (platform !== (route().split('/')[0] === 'studio')) show({ text: '', error: false })
      page(route())
      drawer(false)
      scroller.current?.scrollTo(0, 0)
    }
    async function poll() {
      const rev = revision.current
      try {
        const [r, h] = await Promise.all([
          fetch(apiRoot + '/state?rev=' + rev, { signal: AbortSignal.timeout(10000) }),
          fetch(apiRoot + '/health', { signal: AbortSignal.timeout(10000) }),
        ])
        if (active && r.status === 401) {
          window.location.reload()
          return
        }
        if (!h.ok) throw Error()
        const status = await h.json()
        if (active) health(status)
        if (!r.ok) throw Error()
        const val = await r.json()
        if (active && revision.current === rev) {
          if (!val.unchanged) {
            revision.current = -1
            render(val)
          } else fail(false)
        }
      } catch {
        if (active) fail(true)
      }
      if (active)
        window.setTimeout(() => {
          if (active) poll()
        }, 3000)
    }
    if (fixtures && !platform) poll()
    window.addEventListener('hashchange', navigate)
    return () => {
      active = false
      window.removeEventListener('hashchange', navigate)
    }
  }, [platform])
  useEffect(() => {
    const tid = setTimeout(() => show({ text: '', error: false }), 3700)
    return () => clearTimeout(tid)
  }, [toast.text, toast.error])
  async function cmd(c: any, close = false) {
    if (posting.current) return false
    posting.current = true
    lock(true)
    try {
      const bound = front && current
      const r = await fetch(bound ? apiRoot + '/apps' : apiRoot + '/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          bound ? { type: 'riskCommand', id: bound.id, version: bound.version, input: c } : c
        ),
        signal: AbortSignal.timeout(15000),
      })
      if (r.status === 401) {
        window.location.reload()
        return false
      }
      const payload = await r.json()
      const data = bound && r.ok ? payload.result : payload
      if (!r.ok) {
        notify(data.error || '操作失败', true)
        return false
      }
      render(data.state)
      if (close) open(null)
      notify(data.message || '已保存')
      return true
    } catch {
      notify('服务未响应，请核对操作记录', true)
      return false
    } finally {
      posting.current = false
      lock(false)
    }
  }

  const [where, param, pageId, record, taskId] = url.split('/')
  const published = usePublished(where === 'apps' || where === 'app')
  const requested =
    published.apps?.some((a) => a.id === 'risk') &&
    where === 'app' &&
    param === 'risk' &&
    pageId === 'tasks' &&
    taskId &&
    s?.tasks.some((t) => t.id === taskId)
  useEffect(() => {
    if (requested) open({ kind: 'task', id: taskId })
  }, [requested, taskId])
  const front = where === 'apps' || where === 'app'

  const current = where === 'app' ? published.apps?.find((x) => x.id === param) : undefined
  useEffect(() => {
    if (where === 'app' && published.apps) selectApplication?.(current?.id)
  }, [where, current?.id, published.apps, selectApplication])
  const risk = fixtures && front && current?.id === 'risk'
  const someApps = [{ id: 'apps', name: '我的应用', icon: Layers3 }]
  const links = front
    ? current
      ? [
          ...current.pages.map((p) => ({ id: p.id, name: p.title, icon: LayoutDashboard })),
          ...(risk
            ? [
                { name: '解决方案', id: 'solutions', icon: Boxes },
                { name: '处置任务', id: 'tasks', icon: ListChecks },
              ]
            : []),
          { name: '我的待办', id: 'inbox', icon: Bell },
        ]
      : someApps
    : platform
      ? studioNav
      : nav
  const active = front
    ? pageId === 'solution'
      ? 'solutions'
      : pageId
    : platform
      ? param === 'templates'
        ? 'pages'
        : param === 'agents'
          ? 'flows'
          : param === 'runs'
            ? 'packages'
            : param || 'start'
      : where === 'solution'
        ? 'solutions'
        : where
  const item =
    links.find((i) => i.id === active) ??
    (platform ? { id: 'packages', name: '平台设置', icon: Settings2 } : links[0])
  const base = front && current ? '#/app/' + current.id + '/' : platform ? '#/studio/' : '#/'
  useEffect(() => {
    const previous = document.title
    document.title = item.name + ' · Awareness'
    return () => {
      if (document.title === item.name + ' · Awareness') document.title = previous
    }
  }, [item.name])
  if (fixtures && !s && !platform)
    return (
      <div className="loading">
        <Brand />
        {offline ? '连接中断，正在重试…' : '正在加载 Awareness…'}
      </div>
    )
  const count = s?.tasks.filter((t) => t.state === '待审批').length ?? 0,
    sol = s?.solutions.find((x) => x.id === param)
  const kernel = !!(
    info?.agentLoop &&
    info?.tools &&
    info?.sessions &&
    info?.runtime === 'deepseek-harness'
  )
  const ok = !offline && kernel && s?.plugins.agent && s.plugins.inventory
  const legacySol = s?.solutions.find((x) => x.id === record)
  const body = front ? (
    published.error ? (
      <p className="note warn">{published.error}</p>
    ) : !published.apps ? (
      <p>正在加载应用…</p>
    ) : where === 'apps' ? (
      <Directory apps={published.apps} manage={!!Studio} />
    ) : !current ? (
      <div className="app-empty">
        应用已停用或尚未发布。<button onClick={() => go('apps')}>返回我的应用</button>
      </div>
    ) : selectApplication && panelId !== '@awareness/app-' + current.id ? (
      <p>正在打开应用…</p>
    ) : risk && pageId === 'solution' && legacySol ? (
      <Detail sol={legacySol} />
    ) : risk && pageId === 'solutions' ? (
      <Solutions filter={record} />
    ) : risk && pageId === 'tasks' ? (
      <Tasks filter={record} />
    ) : (
      <Business app={current} section={pageId} />
    )
  ) : platform ? (
    Studio ? (
      <Studio
        section={param}
        id={pageId}
        notify={notify}
        FlowView={extensions.flows}
        Builder={extensions.builder}
      />
    ) : (
      <p>管理面插件未启用</p>
    )
  ) : where === 'preferences' ? (
    <RiskOptions />
  ) : where === 'solution' && sol ? (
    <Detail sol={sol} />
  ) : item.id === 'solutions' ? (
    <Solutions filter={param} />
  ) : item.id === 'events' ? (
    <Events />
  ) : item.id === 'tasks' ? (
    <Tasks filter={param} />
  ) : item.id === 'harness' ? (
    <Runtime info={offline ? undefined : info} />
  ) : item.id === 'flow' ? (
    <Flow />
  ) : item.id === 'rules' ? (
    <Rules />
  ) : item.id === 'plugins' ? (
    <Plugins />
  ) : item.id === 'logs' ? (
    <Logs />
  ) : (
    <Home />
  )
  const shell = (
    <div className={'shell' + (mobile ? ' mobileNav' : '')}>
      <div className="main" ref={scroller}>
        <div className="panel-head">
          <header>
            <Brand />
            <strong className="product">Awareness</strong>

            <div className="app-switch" role="group" aria-label="切换工作区">
              <button
                hidden={!Studio}
                disabled={!Studio}
                aria-pressed={platform}
                onClick={() => go('studio/start')}
              >
                <Settings2 size={15} />
                管理面
              </button>
              <button aria-pressed={!platform} onClick={() => go('apps')}>
                <Layers3 size={15} />
                应用面
              </button>
            </div>
            <div className="spacer" />
            {front && current && (
              <button className="bare app-back" onClick={() => go('apps')}>
                <Layers3 size={15} />
                我的应用
              </button>
            )}
            {platform && (
              <button
                className="bare app-back"
                title="平台设置"
                aria-label="平台设置"
                onClick={() => go('studio/packages')}
              >
                <Settings2 size={15} />
                <span>平台设置</span>
              </button>
            )}
            {risk && current.writable && (
              <button className="bare app-back" aria-label="应用设置" onClick={() => go('home')}>
                <Settings2 size={15} />
                <span>应用设置</span>
              </button>
            )}
            {!front && !platform && (
              <button className={'bare heartbeat ' + (ok ? '' : 'paused')} onClick={() => go('harness')}>
                <i />
                {offline ? '正在重连' : ok ? 'Harness 已就绪' : kernel ? '研判已暂停' : 'Harness 未就绪'}
              </button>
            )}
            {!platform && (!front || risk) && (
              <button className="iconbtn bell" title="审批提醒" onClick={() => go('tasks/待审批')}>
                <Bell size={18} />
                {count > 0 && <i />}
              </button>
            )}
            <span className="bar" />
            <button
              className="bare return-chat"
              title="返回会话"
              aria-label="返回会话"
              onClick={backToChat}
            >
              <MessagesSquare size={16} />
              <span>返回会话</span>
            </button>
          </header>
          {where !== 'apps' && (
            <>
              <button
                className="bare navToggle"
                aria-label="切换导航"
                aria-expanded={mobile}
                onClick={() => drawer(!mobile)}
              >
                <item.icon size={17} />
                {item.name}
                <ChevronDown size={16} />
              </button>
              <nav aria-label={platform ? '应用构建导航' : 'Awareness 业务导航'}>
                {links.map(({ name, id, icon: I }) => (
                  <a
                    key={id}
                    href={base + id}
                    title={name}
                    onClick={() => drawer(false)}
                    aria-current={item.id === id ? 'page' : undefined}
                    className={item.id === id ? 'active' : ''}
                  >
                    <I size={16} />
                    <span>{name}</span>
                    {id === 'tasks' && count > 0 && <small>{count}</small>}
                  </a>
                ))}
              </nav>
            </>
          )}
        </div>
        <main key={url}>
          {!front && !platform && (
            <div className="app-legacy">
              <button className="bare app-link" onClick={() => go('app/risk')}>
                返回看护应用
              </button>
              <span>安全风险看护 · 领域管理</span>
            </div>
          )}
          {!platform && (!front || risk) && s && s.pending.length > 0 && (
            <div className="note warn">
              有 {s.pending.length} 个方案待研判，感知 Agent 和清单插件恢复后将自动处理。
            </div>
          )}
          {body}
        </main>
      </div>
      {!platform &&
        m &&
        (m.kind === 'simulate' ? (
          <Simulate m={m} />
        ) : m.kind === 'session' ? (
          <SessionSlide id={m.id!} />
        ) : m.kind === 'task' ? (
          <TaskSlide id={m.id!} />
        ) : m.kind === 'run' || m.kind === 'create' ? (
          <Create m={m} />
        ) : m.kind === 'rule' ? (
          <NewRule />
        ) : (
          <InfoSlide m={m} />
        ))}
      {toast.text && (
        <div role="status" className={'toast ' + (toast.error ? 'bad' : '')}>
          {toast.error ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
          {toast.text}
        </div>
      )}
    </div>
  )
  if (!fixtures) return <BusinessNotice.Provider value={notify}>{shell}</BusinessNotice.Provider>
  if (platform || !s) return shell
  return (
    <Store.Provider
      value={{
        s,
        front,
        cmd:
          front && !current?.writable
            ? async () => {
                notify('当前应用仅可查看', true)
                return false
              }
            : cmd,
        open,
        busy: busy || !!(front && current && !current.writable),
        notify,
      }}
    >
      {shell}{' '}
    </Store.Provider>
  )
}
