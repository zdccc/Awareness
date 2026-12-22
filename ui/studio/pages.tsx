import { PageAssistant } from './page-assistant'
import { useEffect, useState } from 'react'
import {
  Plus,
  LayoutDashboard,
  ArrowUp,
  ArrowDown,
  X,
  Eye,
  Pencil,
  Play,
  GripVertical,
  Layers3,
  ArrowUpRight,
} from 'lucide-react'
import {
  type Page,
  type Widget,
  type Board,
  type Row,
  type Material,
  type ViewKind,
  blankInput,
} from '../../shared/platform'
import {
  api,
  StudioEmpty,
  Box,
  Choices,
  Entry,
  Inputs,
  DataTable,
  Title,
  names,
  useStudio,
  link,
  uid,
} from './common'

export function Chart({ kind, field, rows }: { kind: ViewKind; field: string; rows: Row[] }) {
  if (!rows.length) return <p>暂无数据</p>
  if (kind === 'line') {
    const values = rows.map((r) => Number(r[field])).filter(Number.isFinite)
    const max = Math.max(1, ...values),
      min = Math.min(0, ...values)
    return (
      <div>
        <svg className="st-line" viewBox="0 0 480 140" preserveAspectRatio="none" aria-label="趋势图">
          {[15, 70, 125].map((y) => (
            <path key={y} stroke="#e3eaf6" strokeDasharray="4" d={'M 5 ' + y + ' h470'} />
          ))}
          <polyline
            fill="none"
            vectorEffect="non-scaling-stroke"
            stroke="#5368ee"
            strokeWidth={2.5}
            points={values
              .map(
                (v, i) =>
                  5 +
                  (i * 469) / Math.max(1, values.length - 1) +
                  ',' +
                  (125 - ((v - min) * 110) / (max - min))
              )
              .join(' ')}
          />
        </svg>
        <small>
          {values.length} 条记录　最新值 {values.at(-1)}
        </small>
      </div>
    )
  }
  const counts = new Map<string, number>()
  for (const row of rows) {
    const key = String(row[field] ?? '未填')
    counts.set(key, 1 + (counts.get(key) ?? 0))
  }
  return (
    <div className="st-stack">
      {[...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k, n]) => (
          <div className="st-bar" key={k}>
            <span>{k}</span>
            <i>
              <b style={{ width: (100 * n) / rows.length + '%' }} />
            </i>
            <strong>{n}</strong>
          </div>
        ))}
    </div>
  )
}
function Tile({ w, result, live }: { w: Widget; result?: Material; live: boolean }) {
  const { data: d, save, busy } = useStudio()
  const kind = d.catalog.views.find((x) => x.id === w.view)?.kind
  const fields = d.catalog.queries.find((q) => q.id === w.query)?.fields ?? {}
  if (!kind || result?.error) return <p>{result?.error ?? '请启用对应的展示插件'}</p>
  if (kind === 'text') return <p>{w.text}</p>
  if (kind === 'button')
    return (
      <button
        disabled={!live || busy}
        className="primary"
        onClick={async () => {
          if (await save({ type: 'run', id: w.target, input: w.input ?? {}, key: uid() })) link('runs')
        }}
      >
        <Play size={14} />
        {d.flows.find((f) => f.id === w.target)?.title ??
          d.catalog.workflows.find((f) => f.id === w.target)?.title ??
          '启动流程'}
      </button>
    )
  if (!result) return <p>加载中…</p>
  if (kind === 'metric') return <strong className="st-number">{result.value}</strong>
  if (kind === 'summary') return <p className="st-summary">{result.value}</p>
  if (kind === 'table') return <DataTable fields={fields} rows={result.rows} />
  if (kind === 'feed')
    return result.rows.length ? (
      <div>
        {result.rows.slice(0, 8).map((r, i) => (
          <div key={i} className="st-feed">
            <b>{String(Object.values(r)[0])}</b>
            <p>{Object.values(r).slice(1, 4).join(' · ')}</p>
          </div>
        ))}
      </div>
    ) : (
      <p>还没有记录</p>
    )
  return <Chart kind={kind} field={w.field ?? ''} rows={result.rows} />
}
function BoardView({ page, live = false }: { page: Page; live?: boolean }) {
  const [data, set] = useState<Board>({}),
    [error, fail] = useState('')
  useEffect(() => {
    let active = true,
      timer: number | undefined
    async function load() {
      try {
        const next = await api<Board>(live ? { type: 'board', id: page.id } : { type: 'preview', page })
        if (active) {
          set(next)
          fail('')
        }
      } catch (e) {
        if (active) fail((e as Error).message)
      }
      if (active && live) timer = window.setTimeout(load, 5000)
    }
    load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [live, page.id, JSON.stringify(page.widgets)])
  if (error) return <p className="note warn">{error}</p>
  return (
    <div className="st-grid st-board">
      {page.widgets.map((w) => (
        <div key={w.id} className={'st-w' + w.width}>
          <Box
            title={w.title}
            extra={
              w.page ? (
                <button disabled={!live} onClick={() => link('apps', w.page)} title="查看关联页面">
                  <ArrowUpRight size={16} />
                </button>
              ) : undefined
            }
          >
            <Tile w={w} result={data[w.id]} live={live} />
          </Box>
        </div>
      ))}
    </div>
  )
}
function Props({ w, patch }: { w: Widget; patch: (v: Partial<Widget>) => void }) {
  const { data: d } = useStudio()
  const view = d.catalog.views.find((v) => v.id === w.view)
  const querySpec = d.catalog.queries.find((q) => q.id === w.query)
  const fields = querySpec?.fields ?? {}
  const choices = names(fields)
  const kind = view?.kind
  const flows = [...d.flows, ...d.catalog.workflows].filter((f) => f.id !== 'response.request')
  const target = flows.find((f) => f.id === w.target)
  return (
    <Box title="组件属性">
      <Entry name="显示标题">
        <input value={w.title} onChange={(e) => patch({ title: e.target.value })} />
      </Entry>
      <Choices
        label="占用宽度"
        value={String(w.width)}
        items={[1, 2, 3].map((n) => ({ id: String(n), title: n + ' 栏' }))}
        onChange={(v) => patch({ width: Number(v) as Widget['width'] })}
      />
      {kind === 'text' ? (
        <Entry name="内容">
          <textarea value={w.text ?? ''} onChange={(e) => patch({ text: e.target.value })} />
        </Entry>
      ) : kind === 'button' ? (
        <>
          <Choices
            label="目标流程"
            empty="请选择"
            items={flows}
            value={w.target}
            onChange={(v) =>
              patch({ target: v, input: blankInput(flows.find((f) => f.id === v)?.fields ?? {}) })
            }
          />
          {target && (
            <Inputs fields={target.fields} value={w.input ?? {}} change={(input) => patch({ input })} />
          )}
        </>
      ) : (
        <>
          <Choices
            label="数据接口"
            empty="选择数据接口"
            items={d.catalog.queries}
            value={w.query}
            onChange={(query) => patch({ query, filter: '', field: '', match: '', params: {} })}
          />
          {querySpec?.input && (
            <Inputs
              fields={querySpec.input}
              value={w.params ?? {}}
              change={(params) => patch({ params })}
            />
          )}
          {['bars', 'line', 'metric'].includes(kind ?? '') && (
            <Choices
              label={kind === 'metric' ? '汇总字段' : '图表字段'}
              items={choices.filter((c) => kind === 'bars' || fields[c.id].type === 'number')}
              value={w.field}
              empty={kind === 'metric' ? '按记录计数' : '请选择'}
              onChange={(field) => patch({ field })}
            />
          )}
          <Choices
            label="筛选字段"
            items={choices}
            value={w.filter}
            empty="不筛选"
            onChange={(filter) => patch({ filter })}
          />
          {w.filter && (
            <>
              <Choices
                label="匹配方式"
                items={[
                  { id: 'equals', title: '等于' },
                  { id: 'contains', title: '包含' },
                  { id: 'gte', title: '大于等于' },
                ]}
                value={w.op ?? 'equals'}
                onChange={(op) => patch({ op: op as Widget['op'] })}
              />
              <Entry name="匹配值">
                <input value={w.match ?? ''} onChange={(e) => patch({ match: e.target.value })} />
              </Entry>
            </>
          )}
        </>
      )}
      <Choices
        label="关联页面"
        items={d.pages.flatMap((p) => (p.published ? [p.published] : []))}
        value={w.page}
        empty="无跳转"
        onChange={(page) => patch({ page })}
      />
    </Box>
  )
}
function Designer({ initial, version }: { initial: Page; version: number }) {
  const { data: d, save, busy } = useStudio()
  const [p, set] = useState(initial),
    [focus, select] = useState(initial.widgets[0]?.id ?? ''),
    [preview, show] = useState(false),
    [manual, edit] = useState(false),
    [generating, lock] = useState(false)
  const [base] = useState(version)
  const working = busy || generating
  const current = p.widgets.find((w) => w.id === focus)
  const widgets = (widgets: Widget[]) => set({ ...p, widgets })
  function add(view: string, at = p.widgets.length) {
    const v = d.catalog.views.find((v) => v.id === view)
    if (!v) return
    const w: Widget = {
      id: uid(),
      view,
      title: v.title,
      query: d.catalog.queries[0]?.id ?? '',
      width: v.kind === 'metric' ? 1 : 3,
    }
    const list = [...p.widgets]
    list.splice(at, 0, w)
    widgets(list)
    select(w.id)
  }
  function move(id: string, to: number) {
    const from = p.widgets.findIndex((w) => w.id === id)
    if (from < 0 || to < 0 || to > p.widgets.length) return
    const list = [...p.widgets]
    const [w] = list.splice(from, 1)
    list.splice(to, 0, w)
    widgets(list)
    select(w.id)
  }
  const drop = (e: React.DragEvent, to: number) => {
    e.preventDefault()
    e.stopPropagation()
    const [kind, id] = e.dataTransfer.getData('text/plain').split(':')
    if (kind === 'add') add(id, to)
    if (kind === 'move') move(id, to)
  }
  const persist = async (publish: boolean) => {
    const result = await save(
      { type: 'page', page: p, version: base, publish },
      publish ? '已保存到页面库，请同步应用草稿后发布' : '已保存页面草稿'
    )
    if (result) link('pages')
  }
  return (
    <>
      <Title
        title={preview ? '页面预览' : '页面设计器'}
        sub={
          preview
            ? '预览使用实时数据，操作按钮仅在应用面可用。'
            : manual
              ? '拖入组件并调整数据绑定，切回对话可继续生成。'
              : '通过对话生成和调整页面，确认后再保存。'
        }
      >
        <button disabled={working} onClick={() => link('pages')}>
          退出
        </button>
        {!preview && (
          <button disabled={working} onClick={() => edit(!manual)}>
            <Pencil size={14} />
            {manual ? '对话设计' : '手动编辑'}
          </button>
        )}
        {(preview || manual) && (
          <button onClick={() => show(!preview)}>
            <Eye size={14} />
            {preview ? '继续编辑' : '预览'}
          </button>
        )}
        <button disabled={working || !p.title.trim()} onClick={() => persist(false)}>
          存草稿
        </button>
        <button
          disabled={working || !p.widgets.length || !p.title.trim()}
          className="primary"
          onClick={() => persist(true)}
        >
          保存到页面库
        </button>
      </Title>
      <PageAssistant
        page={p}
        visible={!manual && !preview}
        change={set}
        loading={generating}
        lock={lock}
        expand={() => show(true)}
        manual={() => edit(true)}
      >
        <BoardView page={p} />
      </PageAssistant>
      {preview ? (
        <BoardView page={p} />
      ) : (
        manual && (
          <div className="st-designer">
            <Box title="组件库">
              {d.catalog.views.map((v) => (
                <button
                  draggable
                  key={v.id}
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', 'add:' + v.id)}
                  onClick={() => add(v.id)}
                >
                  <GripVertical size={13} />
                  {v.title}
                </button>
              ))}
            </Box>
            <section
              className="st-canvas"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => drop(e, p.widgets.length)}
            >
              <Entry name="页面名称">
                <input value={p.title} onChange={(e) => set({ ...p, title: e.target.value })} />
              </Entry>
              {!p.widgets.length && (
                <div className="st-empty">
                  <Layers3 size={30} />
                  <p>将组件拖入这里</p>
                </div>
              )}
              <div className="st-grid">
                {p.widgets.map((w, i) => (
                  <article
                    key={w.id}
                    className={'st-w' + w.width + (current === w ? ' picked' : '')}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/plain', 'move:' + w.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => drop(e, i)}
                    onClick={() => select(w.id)}
                  >
                    <button className="bare" onClick={() => select(w.id)}>
                      {w.title}
                    </button>
                    <small>
                      {d.catalog.views.find((v) => v.id === w.view)?.title} · {w.width} 栏
                    </small>
                    <p>{d.catalog.queries.find((q) => q.id === w.query)?.title}</p>
                    <div className="st-actions">
                      {[
                        [-1, '前移'],
                        [1, '后移'],
                      ].map(([n, t]) => (
                        <button key={t} title={String(t)} onClick={() => move(w.id, i + Number(n))}>
                          {n === -1 ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                        </button>
                      ))}
                      <button
                        title="删除组件"
                        onClick={(e) => {
                          e.stopPropagation()
                          widgets(p.widgets.filter((x) => x !== w))
                          select('')
                        }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
            {current ? (
              <Props
                w={current}
                patch={(v) => widgets(p.widgets.map((w) => (w === current ? { ...w, ...v } : w)))}
              />
            ) : (
              <Box title="组件属性">
                <p>选择画布上的组件后可编辑属性。</p>
              </Box>
            )}
          </div>
        )
      )}
    </>
  )
}
export function Pages({ section, id }: { section: string; id?: string }) {
  const { data: d } = useStudio()
  const apps = section === 'apps' || section === 'templates'
  const value = d.pages.find((v) => v.id === id)
  if (id) {
    if (!apps) {
      const initial =
        id === 'new' ? { id: uid(), title: '新建看板', widgets: [] } : (value?.draft ?? value?.published)
      if (initial) return <Designer key={id} initial={initial} version={value?.version ?? 0} />
    }
    if (value?.published)
      return (
        <>
          <Title title={value.published.title} sub={'模板 · v' + value.version + '　每 5 秒刷新'}>
            <button onClick={() => link('pages')}>页面库</button>
            <button onClick={() => link('pages', id)}>编辑页面</button>
          </Title>
          <BoardView page={value.published} />
        </>
      )
    return <p>页面暂不可用</p>
  }
  return (
    <>
      <Title
        title={apps ? '页面模板' : '页面设计'}
        sub={
          apps
            ? '查看与编辑可供应用选择的页面模板。'
            : '让模型根据工作流和插件生成页面，预览后保存为可复用的模板。'
        }
      >
        <button className="primary" onClick={() => link('pages', 'new')}>
          <Plus size={15} />
          新建页面
        </button>
      </Title>
      {!d.pages.length && (
        <StudioEmpty
          icon={LayoutDashboard}
          title="还没有页面"
          description="新建页面后可一键生成看板，也可通过对话描述需求或手动编辑。"
        />
      )}
      <div className="st-grid">
        {d.pages.map((doc) => {
          const page = apps ? doc.published : (doc.draft ?? doc.published)
          if (!page) return null
          return (
            <Box key={doc.id}>
              <div className="st-row">
                <span className="st-icon">
                  <LayoutDashboard size={20} />
                </span>
                <small>{!apps && doc.draft ? '有草稿' : '模板 · v' + doc.version}</small>
              </div>
              <h2>{page.title}</h2>
              <p>
                {page.widgets.length} 个组件　·　
                {new Set(page.widgets.map((w) => w.query).filter(Boolean)).size} 个数据接口
              </p>
              <div className="st-actions">
                {doc.published && (
                  <button onClick={() => link('templates', doc.id)}>
                    查看模板 <ArrowUpRight size={15} />
                  </button>
                )}
                <button onClick={() => link('pages', doc.id)}>
                  <Pencil size={14} />
                  编辑
                </button>
              </div>
            </Box>
          )
        })}
      </div>
    </>
  )
}
