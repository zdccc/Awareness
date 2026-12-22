import { useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowDown,
  Search,
  X,
  Trash2,
  CodeXml,
  Sparkles,
  Database,
  Boxes,
  Plus,
} from 'lucide-react'
import {
  workspaceTools,
  nodeFields,
  type Flow,
  type Calculation,
  type Operation,
  type StudioData,
  type Field,
  type Fields,
} from '../../shared/platform'
import { linear, wired } from '../../shared/flow-graph'
import { Box, Choices, Entry, Model, newModel, uid, useStudio } from './common'

const kinds = {
  query: { label: '数据查询', icon: Database },
  code: { label: '规则代码', icon: CodeXml },
  model: { label: '模型处理', icon: Sparkles },
}
const types = [
  { id: 'boolean', title: '布尔' },
  { id: 'number', title: '数值' },
  { id: 'string', title: '文本' },
]
export function queries(data: StudioData, fields: Fields) {
  return data.catalog.queries.filter((q) =>
    Object.entries(q.input ?? {}).every(([key, field]) => {
      const src = fields[key]
      return src ? src.type === field.type && (field.optional || !src.optional) : field.optional
    })
  )
}
export function createNode(kind: Calculation['kind'], d: StudioData, f: Flow): Calculation {
  const fields = nodeFields(f)
  const prefix = { query: 'count', code: 'rule', model: 'result' }[kind]
  let i = 1
  while (Object.hasOwn(fields, prefix + i)) i++
  const base = { id: uid(), title: kinds[kind].label, variable: prefix + i }
  switch (kind) {
    case 'query':
      return {
        ...base,
        kind,
        query: queries(d, fields)[0]?.id ?? '',
        column: '',
        share: false,
        type: 'number',
      }
    case 'model':
      return { ...base, kind, model: newModel(d), inputs: [], tools: [], prompt: '', type: 'string' }
    case 'code':
      return {
        ...base,
        kind,
        code: fields.severity?.type === 'number' ? 'return input.severity >= 2' : 'return true',
        share: false,
        type: 'boolean',
      }
  }
}

export const dragType = 'application/x-awareness-node'
type AddProps = {
  count: number
  add: (kind: Calculation['kind']) => void
  ops: Operation[]
  choose: (e: React.MouseEvent, operations?: boolean) => void
}
export function NodeBar({ count, add, ops, choose }: AddProps) {
  return (
    <div className="wf-tools" aria-label="创建节点">
      <button className="primary" disabled={count >= 12} onClick={(e) => choose(e)}>
        <Plus size={16} />
        {count >= 12 ? '已达上限' : '添加节点'}
      </button>
      {(Object.keys(kinds) as Calculation['kind'][]).map((k) => {
        const { label, icon: Icon } = kinds[k]
        return (
          <button
            key={k}
            className={'wf-quick wf-' + k}
            draggable={count < 12}
            onDragStart={(e) => {
              e.dataTransfer.setData(dragType, k)
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onClick={() => add(k)}
            disabled={count >= 12}
            title={'点击追加或拖入画布 · ' + label}
          >
            <Icon size={16} />
            {label}
          </button>
        )
      })}
      <button
        className="wf-quick"
        onClick={(e) => choose(e, true)}
        disabled={!ops.length || count >= 12}
        title={ops.length ? '选择处置流程或子流程' : '还没有可用的处置流程或子流程'}
      >
        <Boxes size={16} />
        处置流程
      </button>
    </div>
  )
}
export function NodePicker({
  ops,
  add,
  submit,
  onlyOps,
  onlyCalc,
  source,
  available,
  label,
  close,
}: {
  ops: Operation[]
  add: (kind: Calculation['kind'], query?: string) => void
  available: Fields
  source?: (id: string) => void
  submit: (op: Operation) => void
  onlyOps?: boolean
  onlyCalc?: boolean
  label: string
  close: () => void
}) {
  const [search, setSearch] = useState('')
  const match = (name: string) => name.toLowerCase().includes(search.trim().toLowerCase())
  const { data } = useStudio()
  const providers = data.plugins.filter((p) => p.enabled)
  const owner = (id: string) =>
    providers.find(
      (p) =>
        p.kind === 'process' && [...p.capabilities.workflows, ...p.capabilities.actions].includes(id)
    )
  const options = onlyCalc
    ? []
    : ops.filter((o) => match([o.title, o.id, owner(o.id)?.provider, owner(o.id)?.title].join(' ')))
  const entries = onlyOps
    ? []
    : providers
        .filter((p) => p.kind === 'source')
        .flatMap((p) => [
          ...data.catalog.sources
            .filter((s) => source && p.capabilities.sources.includes(s.id))
            .map((s) => ({ id: s.id, title: s.title, owner: p, kind: 'event' as const })),
          ...queries(data, available)
            .filter((q) => p.capabilities.queries.includes(q.id))
            .map((q) => ({ id: q.id, title: q.title, owner: p, kind: 'query' as const })),
        ])
        .filter((item) => match([item.id, item.title, item.owner.title, item.owner.provider].join(' ')))
  function bindCapability(item: (typeof entries)[number]) {
    if (item.kind === 'event') source?.(item.id)
    else add('query', item.id)
  }
  const types = onlyOps
    ? []
    : (Object.keys(kinds) as Calculation['kind'][]).filter((k) => match(kinds[k].label + ' ' + k))
  return (
    <div
      className="wf-palette"
      role="dialog"
      aria-label="选择节点类型"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          if (types.length) add(types[0])
          else if (entries.length) bindCapability(entries[0])
          else if (options.length) submit(options[0])
        }
      }}
    >
      <div className="wf-menu-head">
        <strong>{label}</strong>
        <button onClick={close} aria-label="关闭节点菜单">
          <X size={15} />
        </button>
      </div>
      <div className="wf-search">
        <Search size={15} />
        <input
          autoFocus
          aria-label="搜索节点"
          value={search}
          placeholder="搜索节点或插件…"
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="wf-kinds">
        {types.map((k) => {
          const { label, icon: Icon } = kinds[k]
          return (
            <button key={k} className={'wf-' + k} onClick={() => add(k)}>
              <span className="wf-glyph">
                <Icon size={16} />
              </span>
              <span>
                {label}
                <small>
                  {
                    {
                      code: '引用变量，计算结果',
                      query: '读取数据源记录',
                      model: '编写提示词，调用工具',
                    }[k]
                  }
                </small>
              </span>
            </button>
          )
        })}
        {!!entries.length && <small className="wf-group-title">数据源插件</small>}
        {entries.map((item) => (
          <button
            key={item.kind + item.id}
            data-capability={item.id}
            title={item.owner.provider + ' · ' + item.id}
            onClick={() => bindCapability(item)}
          >
            <span className="wf-glyph">
              <Database size={16} />
            </span>
            <span>
              {item.title}
              <small>
                {item.kind === 'query' ? '查询' : '输入事件'} · {item.id}
              </small>
            </span>
          </button>
        ))}
        {!!options.length && <small className="wf-group-title">处置流程与子流程</small>}
        {options.map((o) => (
          <button
            key={o.id}
            data-capability={o.id}
            title={owner(o.id)?.provider ?? o.id}
            onClick={() => submit(o)}
          >
            <span className="wf-glyph">
              <Boxes size={16} />
            </span>
            <span>
              {o.title}
              <small>{o.id}</small>
            </span>
          </button>
        ))}
        {!entries.length && !options.length && !types.length && (
          <small className="wf-group-title">
            {search ? '没有匹配的节点' : '还没有可用的处置流程或子流程'}
          </small>
        )}
      </div>
    </div>
  )
}
const toggle = (arr: string[], id: string) =>
  arr.includes(id) ? arr.filter((k) => k !== id) : [...arr, id]
export function NodeEditor({
  flow,
  index,
  change,
  move,
  remove,
}: {
  flow: Flow
  index: number
  change: (node: Calculation) => void
  move: (offset: number) => void
  remove: () => void
}) {
  const { data } = useStudio()
  const nodes = flow.nodes!
  const n = nodes[index]
  const chain = linear(wired(nodes))
  const fields = nodeFields(flow, index)
  const bound =
    flow.skipIf?.field === n.variable ||
    flow.steps.some(
      (s) => s.condition?.field === n.variable || Object.values(s.args).includes('$' + n.variable)
    )
  const editor = useRef<HTMLTextAreaElement>(null)
  const sources = queries(data, fields)
  const q = n.kind === 'query' ? sources.find((s) => s.id === n.query) : undefined
  function insert(key: string) {
    const ref = editor.current
    if (!ref) return
    const expr =
      n.kind === 'model'
        ? (ref.value.slice(0, ref.selectionStart).endsWith('}}') ? '，' : '') +
          '{{' +
          key +
          '}}' +
          (ref.value.slice(ref.selectionEnd).startsWith('{{') ? '，' : '')
        : /^[a-zA-Z][a-zA-Z_0-9]*$/.test(key)
          ? 'input.' + key
          : 'input[' + JSON.stringify(key) + ']'
    const caret = ref.selectionStart + expr.length
    const text = ref.value.slice(0, ref.selectionStart) + expr + ref.value.slice(ref.selectionEnd)
    if (n.kind === 'code') change({ ...n, code: text })
    if (n.kind === 'model')
      change({ ...n, prompt: text, inputs: n.inputs.includes(key) ? n.inputs : [...n.inputs, key] })
    requestAnimationFrame(() => {
      ref.focus()
      ref.setSelectionRange(caret, caret)
    })
  }
  const share = n.kind !== 'model' && (
    <label className="wf-check">
      <input type="checkbox" checked={n.share} onChange={() => change({ ...n, share: !n.share })} />
      允许后续模型读取结果
    </label>
  )
  return (
    <Box
      title={kinds[n.kind].label}
      extra={
        <div className="st-actions">
          <button title="上移" disabled={!chain || !index} onClick={() => move(-1)}>
            <ArrowUp size={15} />
          </button>
          <button title="下移" disabled={!chain || index === nodes.length - 1} onClick={() => move(1)}>
            <ArrowDown size={15} />
          </button>
          <button
            title={bound ? '请先移除对该变量的条件和参数引用' : '移除节点'}
            disabled={bound}
            onClick={remove}
          >
            <Trash2 size={15} />
          </button>
        </div>
      }
    >
      {n.from?.length === 0 && (
        <small className="wf-loose">拖动上游节点的输出端口，连接到此节点的输入端口。</small>
      )}
      <Entry name="节点名称">
        <input
          value={n.title}
          maxLength={100}
          onChange={(e) => change({ ...n, title: e.target.value })}
        />
      </Entry>
      {n.kind === 'model' && <Model value={n.model} change={(model) => change({ ...n, model })} />}
      {n.kind === 'code' && (
        <>
          <Entry name="规则代码">
            <textarea
              aria-label="规则代码"
              className="wf-script"
              ref={editor}
              rows={5}
              spellCheck={false}
              maxLength={3000}
              value={n.code}
              onChange={(e) => change({ ...n, code: e.target.value })}
            />
          </Entry>
          <div className="wf-vars">
            {Object.keys(fields).map((k) => (
              <button key={k} title={'插入 ' + fields[k].title} onClick={() => insert(k)}>
                {k}
              </button>
            ))}
          </div>
          <small>
            点击变量插入代码。支持 const、算术、比较、逻辑和三元表达式，用 return 返回单个值。
          </small>
        </>
      )}
      {n.kind === 'model' && (
        <>
          <Entry name="提示词">
            <textarea
              ref={editor}
              rows={5}
              aria-label="提示词"
              maxLength={4000}
              placeholder="描述处理目标和期望的返回值…"
              value={n.prompt}
              onChange={(e) => change({ ...n, prompt: e.target.value })}
            />
          </Entry>
          <div className="wf-options">
            <strong>允许读取的变量</strong>
            {n.inputs
              .filter((k) => !fields[k]?.modelReadable)
              .map((k) => (
                <button key={k} onClick={() => change({ ...n, inputs: toggle(n.inputs, k) })}>
                  移除不可用变量 · {k}
                </button>
              ))}
            {Object.entries(fields)
              .filter(([, f]) => f.modelReadable)
              .map(([k, f]) => (
                <div key={k} className="wf-check">
                  <label className="wf-check">
                    <input
                      type="checkbox"
                      checked={n.inputs.includes(k)}
                      onChange={() => change({ ...n, inputs: toggle(n.inputs, k) })}
                    />
                    {f.title}
                  </label>
                  <button title={'插入 ' + k} onClick={() => insert(k)}>
                    {'{{' + k + '}}'}
                  </button>
                </div>
              ))}
            {!Object.values(fields).some((f) => f.modelReadable) && (
              <small>没有获准提供给模型的变量。</small>
            )}
            <small>点击变量插入提示词并授权。只发送已勾选的变量。</small>
          </div>
          <div className="wf-options">
            <strong>
              工作区工具 · {n.dshTools?.length ?? 0} / {workspaceTools.length}
            </strong>
            <div className="wf-tool-grid">
              {workspaceTools.map(({ id, title }) => (
                <label className="wf-check" key={id}>
                  <input
                    type="checkbox"
                    checked={n.dshTools?.includes(id) ?? false}
                    onChange={() => change({ ...n, dshTools: toggle(n.dshTools ?? [], id) })}
                  />
                  <span>
                    {title} <code>{id}</code>
                  </span>
                </label>
              ))}
            </div>
            <small>
              试跑和正式运行均使用独立临时目录。input.json 只含已授权变量，节点结束后清空。最多调用 6
              次。
            </small>
            {n.dshTools?.includes('bash') && (
              <small>
                Bash 可在临时目录内读写文件，即使未单独勾选文件工具。无法联网或访问项目目录。
              </small>
            )}
          </div>
          <div className="wf-options">
            <strong>只读工具</strong>
            {n.tools
              .filter((id) => !data.catalog.queries.some((t) => t.id === id))
              .map((id) => (
                <button key={id} onClick={() => change({ ...n, tools: toggle(n.tools, id) })}>
                  移除不可用工具 · {id}
                </button>
              ))}
            {data.catalog.queries.map((tool) => (
              <label key={tool.id} title={tool.id} className="wf-check">
                <input
                  type="checkbox"
                  checked={n.tools.includes(tool.id)}
                  disabled={!n.tools.includes(tool.id) && n.tools.length >= 8}
                  onChange={() => change({ ...n, tools: toggle(n.tools, tool.id) })}
                />
                {tool.title}
              </label>
            ))}
            <small>
              {data.catalog.queries.length
                ? '每次最多使用两个不同查询，只返回允许模型读取的字段。'
                : '暂无可用查询工具，可直接使用提示词和变量。'}
            </small>
          </div>
        </>
      )}
      {n.kind === 'query' && (
        <>
          <Choices
            label="数据源查询"
            value={q?.id ?? ''}
            empty={sources.length ? '选择查询接口' : '暂无匹配的查询接口'}
            items={sources}
            onChange={(query) => change({ ...n, query, column: '', type: 'number', share: false })}
          />
          <small>按参数名和类型匹配输入或上游变量。{q && Object.keys(q.input ?? {}).join('、')}</small>
          {q && (
            <Choices
              label="读取结果"
              value={n.column}
              empty="记录总数"
              items={Object.entries(q.fields).map(([id, f]) => ({ id, title: '首条记录 · ' + f.title }))}
              onChange={(column) =>
                change({ ...n, column, type: q.fields[column]?.type ?? 'number', share: false })
              }
            />
          )}
        </>
      )}
      <div className="wf-output">
        <Entry name="输出变量">
          <input
            maxLength={48}
            readOnly={bound}
            value={n.variable}
            onChange={(e) => change({ ...n, variable: e.target.value })}
          />
        </Entry>
        {n.kind !== 'query' ? (
          <Choices
            label="返回类型"
            value={n.type}
            items={types}
            onChange={(v) => change({ ...n, type: v as Field['type'] })}
          />
        ) : (
          <Entry name="返回类型">
            <input readOnly value={types.find((t) => t.id === n.type)?.title} />
          </Entry>
        )}
      </div>
      {bound && <small>条件或处置参数正引用这个输出。解除引用后可以改名或移除节点。</small>}
      {n.kind === 'code' || (n.kind === 'query' && q && (!n.column || q.fields[n.column]?.modelReadable))
        ? share
        : null}
    </Box>
  )
}
