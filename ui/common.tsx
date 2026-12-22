import {
  Activity,
  Blocks,
  Bot,
  Box,
  Building2,
  Check,
  ChevronRight,
  ClipboardCheck,
  Cloud,
  Database,
  FileSpreadsheet,
  Inbox,
  KeyRound,
  Layers,
  MessageSquare,
  Network,
  Package,
  Search,
  Settings2,
  User,
  Wallet,
  X,
} from 'lucide-react'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { colors, sev, type Log, type State } from '../shared/model'
import { appIdentity } from '../shared/installation'

export type Dialog = {
  kind: string
  id?: string
  sid?: string
  service?: string
  version?: string
  view?: string
}
export type AppCtx = {
  front?: boolean
  s: State
  open: (m: Dialog | null) => void
  cmd: (c: any, close?: boolean) => Promise<boolean>
  busy: boolean
  notify: (v: string, error?: boolean) => void
}
export const Store = createContext<AppCtx>(null!)
export const useApp = () => useContext(Store)
export function go(page: string) {
  if (appIdentity) {
    const section = page.split('/')[2] || ''
    location.hash = '/dsh-app/' + appIdentity.key + '/' + section
    return
  }
  const business =
    /^#\/app\/risk(?:\/|$)/.test(location.hash) && /^(solution(s)?|tasks)(\/|$)/.test(page)
  location.hash = (business ? '/app/risk/' : '/') + page
}
export const fmt = (t: number, year = false) =>
  new Date(t).toLocaleString('zh-CN', {
    year: year ? 'numeric' : undefined,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export function relative(t: number) {
  const min = Math.floor((Date.now() - t) / 60000)
  return min < 1
    ? '刚刚'
    : min < 60
      ? min + ' 分钟前'
      : min < 1440
        ? Math.floor(min / 60) + ' 小时前'
        : fmt(t)
}
export function IconTile({ i, small = false }: { i: number; small?: boolean }) {
  const list = [
    KeyRound,
    Database,
    Wallet,
    MessageSquare,
    Cloud,
    Blocks,
    Package,
    Network,
    FileSpreadsheet,
    Layers,
    Box,
    Building2,
  ]
  const color = ['#5264e6', '#159caa', '#f09923', '#8752d9', '#2283d6', '#179b75'][Math.abs(i) % 6]
  const Icon = list[Math.abs(i) % list.length]!
  return (
    <span className={'iconTile' + (small ? ' sm' : '')} style={{ color, background: color + '16' }}>
      <Icon size={small ? 17 : 22} />
    </span>
  )
}
export function Risk({ level }: { level: number }) {
  const color = colors[level] || '#8390a6'
  return (
    <span
      className="badge"
      style={{
        color: level === 1 ? '#b6770a' : level === 0 ? '#0a9275' : color,
        background: color + '17',
      }}
    >
      <i style={{ background: color }} />
      {sev(level)}
    </span>
  )
}
export function Status({ state }: { state: string }) {
  let tone = ['待审批', '待核实', '人工待办', '受阻', '待研判'].includes(state)
    ? 'amber'
    : ['已完成', '已研判', '已确认', '已启用'].includes(state)
      ? 'green'
      : ['办理中', '暂定', '待提交'].includes(state)
        ? 'blue'
        : ['已拒绝', '顺序冲突'].includes(state)
          ? 'red'
          : 'gray'
  return <span className={'status ' + tone}>{state}</span>
}
export function Empty({ text = '暂无匹配内容' }: { text?: string }) {
  return (
    <div className="empty">
      <Inbox size={28} />
      {text}
    </div>
  )
}
export function More({ onClick, label = '查看全部' }: { onClick: () => void; label?: string }) {
  return (
    <button className="more" onClick={onClick}>
      {label}
      <ChevronRight size={14} />
    </button>
  )
}
export function Heading({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="pageHeading">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="buttons">{children}</div>
    </div>
  )
}
export function Query({
  q,
  set,
  hint = '搜索',
}: {
  q: string
  set: (s: string) => void
  hint?: string
}) {
  return (
    <div className="query">
      <Search size={16} />
      <input placeholder={hint} value={q} onChange={(e) => set(e.target.value)} />
      {q && (
        <button title="清空" className="bare" onClick={() => set('')}>
          <X size={14} />
        </button>
      )}
    </div>
  )
}
export function CardHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="cardhead">
      <h2>{title}</h2>
      {children}
    </div>
  )
}
export function Stream({ compact = false, rows }: { compact?: boolean; rows: Log[] }) {
  const { open } = useApp()
  return (
    <div className={'stream ' + (compact ? 'compact' : '')}>
      {rows.length === 0 ? (
        <Empty />
      ) : (
        rows.map((l) => {
          const I = {
            agent: Bot,
            task: ClipboardCheck,
            event: Activity,
            config: Settings2,
            human: User,
          }[l.kind]
          return (
            <button key={l.id} className="logline" onClick={() => open({ kind: 'log', id: l.id })}>
              <span className={'bubble ' + l.kind}>
                <I size={16} />
              </span>
              <div className="logcopy">
                <div>
                  <strong>{l.title}</strong>
                  <time>{compact ? relative(l.at) : fmt(l.at, true)}</time>
                </div>
                <p>{l.detail}</p>
              </div>
            </button>
          )
        })
      )}
    </div>
  )
}
export function Slide({
  title,
  children,
  wide = false,
}: {
  title: string
  children: ReactNode
  wide?: boolean
}) {
  const { open } = useApp()
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') open(null)
    }
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])
  return (
    <div
      className="veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) open(null)
      }}
    >
      <section className={'slide ' + (wide ? 'wide' : '')} role="dialog" aria-label={title}>
        <div className="slidetop">
          <h2>{title}</h2>
          <button title="关闭" className="iconbtn" onClick={() => open(null)}>
            <X size={19} />
          </button>
        </div>
        <div className="slidebody">{children}</div>
      </section>
    </div>
  )
}
export function Field({ title, children }: { title: string; children: ReactNode }) {
  return (
    <label className="field">
      <b>{title}</b>
      {children}
    </label>
  )
}
export function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span>{label}</span>
      <div>{children}</div>
    </div>
  )
}
export function Timeline({ rows }: { rows: { at: number; msg: string }[] }) {
  return (
    <div className="tl">
      {rows.map((r, i) => (
        <div key={i}>
          <i />
          <span>{r.msg}</span>
          <time>{fmt(r.at)}</time>
        </div>
      ))}
    </div>
  )
}
export function Tabs({
  items,
  active,
  set,
}: {
  items: string[]
  active: string
  set: (t: string) => void
}) {
  return (
    <div className="tabs">
      {items.map((i) => (
        <button key={i} onClick={() => set(i)} className={i === active ? 'on' : ''}>
          {i}
        </button>
      ))}
    </div>
  )
}
export function ActionBtn({ children }: { children: ReactNode }) {
  const { busy } = useApp()
  return (
    <button disabled={busy} className="primary" type="submit">
      <Check size={16} />
      {children}
    </button>
  )
}
export function Pager({
  page,
  set,
  total,
  limit,
}: {
  page: number
  set: (n: number) => void
  total: number
  limit: number
}) {
  const n = Math.ceil(total / limit)
  return total > limit ? (
    <div className="pager">
      共 {total} 条{' '}
      <button disabled={!page} onClick={() => set(page - 1)}>
        上一页
      </button>{' '}
      {page + 1} / {n}{' '}
      <button disabled={page + 1 >= n} onClick={() => set(page + 1)}>
        下一页
      </button>
    </div>
  ) : null
}
export function Switch({ on, toggle, label }: { on: boolean; toggle: () => void; label: string }) {
  return (
    <button
      className={'switch ' + (on ? 'enabled' : '')}
      title={label}
      aria-label={label}
      role="switch"
      aria-checked={on}
      onClick={toggle}
    >
      <span />
    </button>
  )
}
