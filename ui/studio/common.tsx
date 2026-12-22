import { apiRoot } from '../../shared/installation'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { X, ChevronDown, Database, Workflow, Boxes, type LucideIcon } from 'lucide-react'
import {
  dshDefault,
  type StudioData,
  type Fields,
  type Row,
  type Field,
  type Policy,
  policies,
} from '../../shared/platform'
import { go, fmt } from '../common'

export function link(section: string, id = '') {
  go('studio/' + section + (id ? '/' + id : ''))
}
export function uid() {
  return 'x' + crypto.randomUUID().slice(0, 12)
}
export async function api<T>(body: unknown, path = apiRoot + '/studio'): Promise<T> {
  const preview =
    typeof body === 'object' && body !== null && 'type' in body && body.type === 'previewFlow'
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(preview ? 300000 : 75000),
  })
  if (r.status === 401) window.location.reload()
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '请求失败')
  return data.result
}
export type Do = (body: unknown, message?: string) => Promise<any>
export const StudioCtx = createContext<{
  data: StudioData
  save: Do
  busy: boolean
  refresh?: () => Promise<void>
}>(null!)
export function useStudio() {
  return useContext(StudioCtx)
}
export function Box({
  children,
  title,
  extra,
}: {
  children: ReactNode
  title?: string
  extra?: ReactNode
}) {
  return (
    <section className="card st-box">
      {title && (
        <div className="st-row">
          <h2>{title}</h2>
          {extra}
        </div>
      )}
      {children}
    </section>
  )
}
export function Title({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="st-row st-title">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="st-actions">{children}</div>
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  useEffect(() => {
    function on(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [close])
  return (
    <div
      className="veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="slide" role="dialog" aria-label={title}>
        <div className="slidetop">
          <h2>{title}</h2>
          <button onClick={close} title="关闭">
            <X size={16} />
          </button>
        </div>
        <div className="slidebody st-stack">{children}</div>
      </section>
    </div>
  )
}
export function Entry({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="st-field">
      <span>{name}</span>
      {children}
    </label>
  )
}
export function Choices({
  label,
  value,
  onChange,
  items,
  empty,
}: {
  label: string
  value?: string
  onChange: (v: string) => void
  items: { id: string; title: string }[]
  empty?: string
}) {
  return (
    <Entry name={label}>
      <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {empty && <option value="">{empty}</option>}
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {i.title}
          </option>
        ))}
      </select>
    </Entry>
  )
}
export function newModel(data: StudioData) {
  const models = data.runtime?.models ?? []
  return (
    models.find((m) => m.id === dshDefault)?.id ??
    models.find((m) => m.id === 'local')?.id ??
    (models.length === 1 ? models[0].id : dshDefault)
  )
}
export function selectedModel(data: StudioData, value: string) {
  const models = data.runtime?.models ?? []
  return (
    models.find((m) => m.id === value) ??
    (value === 'local' ? models.find((m) => m.id === dshDefault) : undefined)
  )
}
export function Model({ value, change }: { value: string; change: (s: string) => void }) {
  const { data } = useStudio()
  const models = data.runtime?.models ?? []
  const selected = selectedModel(data, value)
  return (
    <>
      <Entry name="模型">
        <select
          aria-label="模型"
          value={selected?.id ?? ''}
          onChange={(e) => change(e.target.value)}
          disabled={!models.length}
        >
          {!selected && (
            <option value="" disabled>
              {models.length ? '请选择可用的模型' : '暂无可用模型'}
            </option>
          )}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>
      </Entry>
      {!selected ? (
        <p className="note warn">
          {!models.length
            ? '请在 DSH 左下角的「设置 → 模型」中配置提供商和模型。'
            : value === dshDefault || value === 'local'
              ? '当前 DSH 默认模型不可用，请指定模型。'
              : '原模型不可用，请重新选择。'}
        </p>
      ) : selected.id.startsWith('dsh:') ? (
        <small>
          {selected.id === dshDefault
            ? '运行时使用 DSH 当前的默认模型。'
            : '固定使用所选模型。模型不可用时停止调用。'}
        </small>
      ) : null}
    </>
  )
}
export function PolicySelect({ value, change }: { value: Policy; change: (s: Policy) => void }) {
  return (
    <Choices
      label="执行限制"
      items={Object.entries(policies).map(([id, title]) => ({ id, title }))}
      value={value}
      onChange={(v) => change(v as Policy)}
    />
  )
}
export function Multi({
  name,
  items,
  value,
  change,
}: {
  name: string
  items: { id: string; title: string }[]
  value: string[]
  change: (s: string[]) => void
}) {
  return (
    <div className="st-stack">
      <b>{name}</b>
      {items.map((i) => (
        <label className="st-check" key={i.id}>
          <input
            type="checkbox"
            checked={value.includes(i.id)}
            onChange={(e) =>
              change(e.target.checked ? [...value, i.id] : value.filter((k) => k !== i.id))
            }
          />
          {i.title}
          <small>{i.id}</small>
        </label>
      ))}
    </div>
  )
}
export function names(fields: Fields) {
  return Object.entries(fields).map(([id, f]) => ({ id, title: f.title }))
}
export function ScalarInput({
  field: f,
  value,
  update,
}: {
  field: Field
  value?: Row[string]
  update: (v: Row[string]) => void
}) {
  const options = f.values ?? (f.type === 'boolean' ? [true, false] : undefined)
  if (options)
    return (
      <select
        value={String(value ?? '')}
        onChange={(e) => update(options.find((k) => String(k) === e.target.value)!)}
      >
        {value === undefined && (
          <option value="" disabled>
            请选择
          </option>
        )}
        {options.map((o) => (
          <option key={String(o)} value={String(o)}>
            {String(o)}
          </option>
        ))}
      </select>
    )
  return (
    <input
      type={f.type === 'number' ? 'number' : 'text'}
      value={String(value ?? '')}
      onChange={(e) =>
        update(f.type === 'number' && e.target.value ? Number(e.target.value) : e.target.value)
      }
    />
  )
}
export function Inputs({
  fields,
  value,
  change,
}: {
  fields: Fields
  value: Row
  change: (r: Row) => void
}) {
  return (
    <>
      {Object.entries(fields).map(([key, f]) => (
        <Entry key={key} name={f.title + (f.optional ? '（可选）' : '')}>
          <ScalarInput
            field={f}
            value={value[key]}
            update={(v) => {
              const next = { ...value, [key]: v }
              if (f.optional && v === '') delete next[key]
              change(next)
            }}
          />
        </Entry>
      ))}
    </>
  )
}
export function DataTable({ fields, rows }: { fields: Fields; rows: Row[] }) {
  const [limit, set] = useState(8)
  if (!rows.length) return <p className="st-empty">暂无符合条件的记录</p>
  return (
    <div className="st-scroll">
      <table>
        <thead>
          <tr>
            {names(fields).map((f) => (
              <th key={f.id}>{f.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((row, i) => (
            <tr key={i}>
              {Object.keys(fields).map((k) => (
                <td key={k}>
                  {fields[k].format === 'datetime' && typeof row[k] === 'number'
                    ? fmt(row[k], true)
                    : String(row[k] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {limit < rows.length && (
        <button onClick={() => set(limit + 20)}>
          展开更多 <ChevronDown size={14} />
        </button>
      )}
    </div>
  )
}

export function StudioEmpty({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon
  title: string
  description: string
  children?: ReactNode
}) {
  return (
    <section className="card st-welcome">
      <div className="st-welcome-copy">
        <h2>{title}</h2>
        <p>{description}</p>
        {children}
      </div>
      <div className="st-illustration" aria-hidden="true">
        <span>{Icon === Database ? <Workflow size={22} /> : <Database size={22} />}</span>
        <i />
        <span>
          <Icon size={31} />
        </span>
        <i />
        <span>{Icon === Boxes ? <Workflow size={22} /> : <Boxes size={22} />}</span>
      </div>
    </section>
  )
}
