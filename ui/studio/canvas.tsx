import LangGraphBuilder, { type BuilderCommands } from '@langchain-ai/langgraph-builder'
import { useEffect, useRef, useState, cloneElement, type ReactElement, type ReactNode } from 'react'
import {
  type XYPosition,
  Controls,
  Handle,
  Position,
  type ReactFlowInstance,
  MarkerType,
  type Node,
  type Edge,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  CodeXml,
  Plus,
  Boxes,
  Database,
  GitBranch,
  Sparkles,
  Play,
  ShieldCheck,
  Undo2,
  Redo2,
  LayoutGrid,
  Unlink2,
} from 'lucide-react'
import {
  policies,
  effectivePolicy,
  type Flow,
  type Calculation,
  type Operation,
  type Step,
  type FieldTest,
  ruleFields,
  nodeFields,
} from '../../shared/platform'
import { Choices, ScalarInput, Entry, names, useStudio, uid } from './common'
import {
  ancestors,
  canWire,
  connect,
  disconnect,
  leaves,
  wired,
  ROOT,
  type Placement,
} from '../../shared/flow-graph'
import { dragType, NodeBar, NodePicker } from './calculation'
import './canvas.css'

const icons = {
  code: CodeXml,
  start: Play,
  end: Play,
  query: Database,
  rule: GitBranch,
  model: Sparkles,
  op: Boxes,
}
type Tile = Node<
  {
    rename?: (title: string) => void
    loose?: boolean
    inlet?: Position
    outlet?: Position
    kind: keyof typeof icons
    title: string
    detail: string
    review?: boolean
    fallback?: boolean

    label?: string
    className?: string
    provider?: string
    canReceive?: boolean
    append?: ReactNode
    render?: (input: ReactElement<React.InputHTMLAttributes<HTMLInputElement>>) => ReactNode
  },
  'source' | 'end' | 'custom' | 'dsh-query' | 'dsh-process' | 'dsh-rule' | 'dsh-model'
>
function NodeLabel({
  d,
  id,
  input,
}: {
  d: Tile['data']
  id: string
  input: ReactElement<React.InputHTMLAttributes<HTMLInputElement>>
}) {
  const Icon = icons[d.kind]
  const [editing, edit] = useState(false)
  return (
    <>
      {id === '!gate' && d.fallback && (
        <Handle type="source" position={Position.Bottom} id="fallback" isConnectable={false} />
      )}
      <div className="wf-glyph">
        <Icon size={16} />
      </div>
      <div title={d.title + ' · ' + d.detail}>
        {editing ? (
          cloneElement(input, {
            autoFocus: true,
            className: 'nodrag nopan',
            onFocus: (e) => e.currentTarget.select(),
            onBlur: () => edit(false),
            onKeyDown: (e) => {
              e.stopPropagation()
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
            },
          })
        ) : (
          <strong
            onDoubleClick={(e) => {
              if (d.rename) {
                e.stopPropagation()
                edit(true)
              }
            }}
          >
            {d.title}
          </strong>
        )}
        <span>{d.detail}</span>
      </div>
      {d.append}
      {d.review && <ShieldCheck size={14} />}
    </>
  )
}
function condition(flow: Flow, s: Step) {
  if (s.when === 'field' && s.condition) {
    const c = s.condition
    return (
      (ruleFields(flow)[c.field]?.title ?? '字段') +
      ' ' +
      { lt: '<', gte: '≥', contains: '包含', eq: '=' }[c.op] +
      ' ' +
      String(c.value)
    )
  }
  return {
    always: '始终',
    urgent: '高影响',
    normal: '一般影响',
    model: '模型候选',
    field: '字段条件',
    after: '前序完成',
  }[s.when]
}
type Link = Edge<
  {
    cut?: () => void
    create?: (e: React.MouseEvent) => void
    color: string
    paint: (value: string) => void
    annotate: (label: string) => void
    tools: (x: number, y: number, color: ReactNode) => ReactNode
  },
  'self-connecting-edge'
>
type Request =
  | { kind: Calculation['kind']; query?: string; at: Placement }
  | { kind: 'op'; op: Operation; at: Placement }
type Pointer = { clientX: number; clientY: number }
type Menu = {
  left: number
  top: number
  at: Placement
  label: string
  onlyOps?: boolean
  onlyCalc?: boolean
}

export function FlowMap({
  flow,
  ops,
  patch,
  selected,
  select,
  add,
  submit,
  remove,
  history,
}: {
  flow: Flow
  ops: Operation[]
  patch: (v: Partial<Flow>) => void
  selected: string
  select: (id: string) => void
  add: (kind: Calculation['kind'], at: Placement, id: string, query?: string) => void
  submit: (op: Operation, at: Placement, id: string) => void
  remove: () => void
  history: { undo: boolean; redo: boolean; travel: (redo?: boolean) => void }
}) {
  const { data } = useStudio()
  const holder = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  const instance = useRef<ReactFlowInstance<Tile, Link> | null>(null)
  const commands = useRef<BuilderCommands<Request>>(null)
  const [menu, show] = useState<Menu>()
  const [edge, pick] = useState<string>()
  useEffect(() => {
    if (!menu) return
    const outside = (e: PointerEvent) => {
      if (!stage.current?.contains(e.target as HTMLElement)) show(undefined)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [menu])
  const [notice, tell] = useState('')
  const list = wired(flow.nodes ?? []),
    count = list.length + flow.steps.length
  const full = count >= 12
  const available = nodeFields(flow)
  if (menu?.at.detached || menu?.at.source) {
    const id = menu.at.source ?? ROOT
    const parents = ancestors(list, id)
    for (const n of list) if (n.id !== id && !parents.has(n.id)) delete available[n.variable]
  }
  const q = data.catalog.queries.find((q) => q.id === flow.lookup)
  const entry = q ? '!query' : ROOT
  const origin = (id: string) => (id === '!query' ? ROOT : id)
  const toCanvas = (p: XYPosition) => (compact ? { x: p.y * 2, y: p.x / 2 } : p)
  const atPoint = (e: Pointer) => {
    const point = instance.current!.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    return toCanvas({ x: Math.round(point.x - 103), y: Math.round(point.y - 37) })
  }
  function reset() {
    show(undefined)
    pick(undefined)
    tell('')
  }
  function choose(e: Pointer, at: Placement = {}, onlyOps = false, onlyCalc = false) {
    if (full) {
      tell('最多添加 12 个节点')
      return
    }
    const rect = stage.current!.getBoundingClientRect()
    const left = Math.max(8, Math.min(e.clientX - rect.left + 8, rect.width - 280))
    const top = Math.max(8, Math.min(e.clientY - rect.top + 8, rect.height - 358))
    pick(undefined)
    const label = onlyOps
      ? '选择处置流程'
      : at.target
        ? '插入节点'
        : at.branch
          ? '从此处新建分支'
          : at.detached
            ? '在此创建节点'
            : '添加节点'
    show({ left, top, at, onlyOps, onlyCalc, label })
  }
  function from(e: Pointer, id: string, position?: XYPosition) {
    const action = id === '!gate' || id === '!model' || flow.steps.some((s) => s.id === id)
    const source = origin(id)
    const middle = list.some((n) => n.from.includes(source))
    choose(
      e,
      { source, position, branch: !!position && middle },
      action,
      !action && (middle || !!position)
    )
  }
  const fit = () => instance.current?.fitView({ maxZoom: 1, padding: 0.1 })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let lastWidth = 0
    const observer = new ResizeObserver(([entry]) => {
      if (lastWidth === entry.contentRect.width) return
      lastWidth = entry.contentRect.width
      setCompact(entry.contentRect.width < 670)
      clearTimeout(timer)
      timer = setTimeout(fit, 100)
    })
    observer.observe(holder.current!)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [])
  const autoLayout = ![...list, ...flow.steps].some((n) => n.position)
  const layout = JSON.stringify([
    flow.mode,
    entry,
    compact,
    list.map((n) => [n.id, n.from]),
    flow.steps.map((s) => [s.id, s.when, s.after]),
  ])
  useEffect(() => {
    if (autoLayout) {
      const timer = setTimeout(fit, 35)
      return () => clearTimeout(timer)
    }
  }, [layout, autoLayout])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => tell(''), 3200)
    return () => clearTimeout(timer)
  }, [notice])
  const tiles: Tile[] = [],
    edges: Link[] = []
  const tile = (id: string, x: number, y: number, info: Tile['data'], position?: XYPosition) => {
    const calc = list.find((n) => n.id === id)
    const canAdd =
      id !== '!end' &&
      !full &&
      (!flow.steps.some((s) => s.id === id) || flow.mode !== 'model') &&
      (!['!model', '!gate'].includes(id) || ops.length > 0)
    const kind = info.kind
    const provider =
      kind === 'op'
        ? data.plugins.find(
            (p) =>
              p.enabled &&
              p.kind === 'process' &&
              [...p.capabilities.workflows, ...p.capabilities.actions].includes(
                flow.steps.find((s) => s.id === id)?.target ?? ''
              )
          )
        : kind === 'query'
          ? data.plugins.find(
              (p) =>
                p.enabled &&
                p.capabilities.queries.includes(
                  calc?.kind === 'query' ? calc.query : (flow.lookup ?? '')
                )
            )
          : kind === 'start'
            ? data.plugins.find(
                (p) => p.enabled && p.capabilities.sources.includes(flow.inputFrom ?? '')
              )
            : undefined
    const active = !edge && id === selected
    const descriptor: Tile['data'] = {
      ...info,
      label: info.title,
      provider: provider?.provider,
      className: 'wf-tile wf-' + kind + (active ? ' wf-focus' : '') + (info.loose ? ' wf-unwired' : ''),
      inlet: info.inlet ?? (compact || id === '!model' ? Position.Top : Position.Left),
      outlet: info.outlet ?? (compact ? Position.Bottom : Position.Right),
      canReceive: !id.startsWith('!'),
      append: canAdd ? (
        <button
          type="button"
          title="添加节点"
          aria-label={id === ROOT ? '从输入添加节点' : '在' + info.title + '后添加节点'}
          className="wf-append nodrag nopan"
          onClick={(e) => {
            e.stopPropagation()
            from(e, id)
          }}
        >
          <Plus size={16} />
        </button>
      ) : undefined,
      rename: calc
        ? (title) => patch({ nodes: list.map((n) => (n.id === id ? { ...n, title } : n)) })
        : undefined,
    }
    descriptor.render = (input) => <NodeLabel id={id} d={descriptor} input={input} />
    const type: Tile['type'] =
      kind === 'start'
        ? 'source'
        : kind === 'end'
          ? 'end'
          : id.startsWith('!')
            ? 'custom'
            : kind === 'op'
              ? 'dsh-process'
              : kind === 'model'
                ? 'dsh-model'
                : kind === 'query'
                  ? 'dsh-query'
                  : 'dsh-rule'
    tiles.push({
      id,
      type,
      ariaLabel: info.title,
      data: descriptor,
      sourcePosition: descriptor.outlet,
      targetPosition: descriptor.inlet,
      position: position ? toCanvas(position) : { x, y },
      selected: active,
      selectable: id !== '!end',
      draggable: !id.startsWith('!'),
      deletable: !id.startsWith('!'),
    })
  }
  function link(source: string, target: string, accent = false) {
    const id = source + ':' + target
    const calc = list.some((n) => n.id === target)
    const step = flow.steps.find((s) => s.id === target)
    const cut = calc
      ? () => patch({ nodes: disconnect(list, origin(source), target) })
      : step
        ? () =>
            patch({
              steps: flow.steps.map((s) =>
                s.id === target
                  ? {
                      ...s,
                      detached: true,
                      after: undefined,
                      when: s.when === 'after' ? 'always' : s.when,
                    }
                  : s
              ),
            })
        : undefined
    const insertable = calc || step?.when === 'after'
    const style = flow.builderEdges?.[id]
    const color = style?.color ?? (accent ? '#9670df' : '#899bb6')
    const create =
      insertable && !full
        ? (e: React.MouseEvent) => choose(e, { source: origin(source), target }, !!step, calc)
        : undefined
    const disconnectLine = cut
      ? () => {
          cut()
          reset()
        }
      : undefined
    edges.push({
      id,
      source,
      target,
      sourceHandle: target === '!model' ? 'fallback' : 'out',
      type: 'self-connecting-edge',
      selectable: !!cut,
      focusable: !!cut,
      selected: edge === id,
      animated: style?.animated ?? false,
      label: style?.label ?? '分支',
      data: {
        cut: disconnectLine,
        create,
        color,
        paint: (value) => styleEdge(id, { color: value }),
        annotate: (label) => {
          const updates = { ...flow.builderEdges }
          for (const item of edges)
            if (item.source === source && item.data?.cut)
              updates[item.id] = { ...updates[item.id], label }
          patch({ builderEdges: updates })
        },
        tools: (x, y, picker) => (
          <div
            className="wf-cut nodrag nopan"
            style={{ transform: 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px)' }}
          >
            {create && (
              <button title="在连线中插入节点" onClick={create}>
                <Plus size={15} />
              </button>
            )}
            {disconnectLine && (
              <button title="断开连线" onClick={disconnectLine}>
                <Unlink2 size={15} />
              </button>
            )}
            {picker}
          </div>
        ),
      },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
    })
  }
  function styleEdge(id: string, change: { color?: string; animated?: boolean }) {
    patch({ builderEdges: { ...flow.builderEdges, [id]: { ...flow.builderEdges?.[id], ...change } } })
  }
  const split = compact && (flow.steps.length > 1 || flow.mode === 'hybrid')
  const center = compact ? 0 : Math.max(0, flow.steps.length - 1) * 56
  tile(ROOT, 0, center, {
    kind: 'start',
    title: '工作流输入',
    detail:
      data.catalog.sources.find((s) => s.id === flow.inputFrom)?.title ??
      '工作流输入 · ' + Object.keys(flow.fields).length + ' 个字段',
  })
  if (q) {
    tile(entry, compact ? 0 : 254, compact ? 122 : center, {
      kind: 'query',
      title: q.title,
      detail: '读取记录数',
    })
    link(ROOT, entry)
  }
  const levels = new Map<string, number>([[ROOT, q ? 1 : 0]])
  const layers = new Map<number, string[]>()
  for (const n of list) {
    const rank = 1 + Math.max(q ? 1 : 0, ...n.from.map((id) => levels.get(id) ?? 0))
    levels.set(n.id, rank)
    layers.set(rank, [...(layers.get(rank) ?? []), n.id])
  }
  for (const n of list) {
    const rank = levels.get(n.id)!,
      group = layers.get(rank)!
    const lane = group.indexOf(n.id) - (group.length - 1) / 2
    const x = compact ? lane * 246 : rank * 254,
      y = compact ? rank * 122 : center + lane * 115
    tile(
      n.id,
      x,
      y,
      {
        kind: n.kind,
        title: n.title,
        loose: !n.from.length,
        detail: n.from.length
          ? { query: '查询', code: '规则', model: '模型' }[n.kind] + ' · ' + n.variable
          : '待连接 · ' + n.variable,
      },
      n.position
    )
    for (const id of n.from) link(id === ROOT ? entry : id, n.id)
  }
  const offset = Math.max(...levels.values()) + 1
  const gateX = compact ? 0 : offset * 254,
    gateY = compact ? offset * 122 : center
  const model = flow.mode === 'model'
  if (flow.steps.length || flow.mode !== 'graph') {
    tile('!gate', gateX, gateY, {
      kind: model ? 'model' : 'rule',
      title: model ? '模型选择' : '条件判断',
      fallback: flow.mode === 'hybrid',
      outlet: split ? Position.Left : undefined,
      detail: model
        ? '按结果继续或停止'
        : flow.mode === 'hybrid'
          ? flow.skipIf
            ? condition(flow, {
                id: 'skip',
                target: '',
                args: {},
                when: 'field',
                condition: flow.skipIf,
              }) + ' 时跳过'
            : '未命中时交给模型'
          : '依次执行匹配节点',
    })
    if (!list.length) link(entry, '!gate')
    else for (const last of leaves(list)) if (last.from.length) link(last.id, '!gate')
    if (flow.mode === 'hybrid') {
      tile('!model', gateX, gateY + 118, {
        kind: 'model',
        title: '模型选择',
        outlet: compact ? Position.Right : undefined,
        detail: '未命中 · 最多 1 次',
      })
      link('!gate', '!model', true)
    }
  }
  const depths = new Map<string, number>()
  flow.steps.forEach((s, i) => {
    const op = ops.find((o) => o.id === s.target)
    const policy = op ? effectivePolicy(op.policy, data.rules[op.id]) : 'deny'
    const depth = s.when === 'after' && s.after ? (depths.get(s.after) ?? 0) + 1 : 0
    depths.set(s.id, depth)
    const x = compact ? 0 : gateX + 258 + depth * 258,
      y = compact ? gateY + (flow.mode === 'hybrid' ? 118 : 0) + 122 * (i + 1) : i * 112
    tile(
      s.id,
      x,
      y,
      {
        kind: 'op',
        loose: s.detached,
        inlet:
          !split || s.when === 'after' ? undefined : s.when === 'model' ? Position.Right : Position.Left,
        title: i + 1 + ' · ' + (op?.title ?? s.target),
        detail: s.detached
          ? '待连接'
          : op
            ? condition(flow, s) + ' · ' + policies[policy]
            : '插件不可用',
        review: policy === 'review',
      },
      s.position
    )
    if (!s.detached)
      link(
        s.when === 'model' ? '!model' : s.when === 'after' && s.after ? s.after : '!gate',
        s.id,
        s.when === 'model'
      )
  })
  const terminals = tiles.filter(
    (n) => n.id !== ROOT && !n.data.loose && !edges.some((e) => e.source === n.id)
  )
  const tail = Math.max(...tiles.map((n) => (compact ? n.position.y : n.position.x)))
  tile('!end', compact ? 0 : Math.max(310, tail + 260), compact ? Math.max(164, tail + 132) : center, {
    kind: 'end',
    title: '结束',
    detail: '',
  })
  for (const n of terminals) link(n.id, '!end')
  function valid(source: string, target: string) {
    if (list.some((n) => n.id === target))
      return (source !== ROOT || entry === ROOT) && canWire(list, origin(source), target)
    return (
      flow.steps.some((s) => s.id === target) &&
      (source === '!gate' ||
        source === '!model' ||
        (flow.mode !== 'model' &&
          flow.steps.some(
            (s, i) => s.id === source && i < flow.steps.findIndex((t) => t.id === target)
          )))
    )
  }
  function enter(source: string, target: string, group: string) {
    reset()
    if (list.some((n) => n.id === target)) {
      const others = edges.filter(
        (e) => e.source === source && e.target !== '!end' && e.target !== '!gate'
      )
      const builderEdges = { ...flow.builderEdges }
      if (others.length) {
        const label = group.replace('conditional_edge_', '分支 ').replace('conditional_edge', '分支')
        for (const id of [...others.map((e) => e.id), source + ':' + target])
          builderEdges[id] = { ...builderEdges[id], animated: true, label }
      }
      patch({ nodes: connect(list, origin(source), target), builderEdges })
    } else
      patch({
        steps: flow.steps.map((s) =>
          s.id !== target
            ? s
            : s.detached &&
                source === '!gate' &&
                s.when !== 'model' &&
                s.when !== 'after' &&
                !(s.when === 'always' && flow.mode === 'hybrid')
              ? { ...s, detached: undefined }
              : {
                  ...s,
                  detached: undefined,
                  when:
                    source === '!model'
                      ? 'model'
                      : source === '!gate'
                        ? flow.mode === 'hybrid'
                          ? 'urgent'
                          : 'always'
                        : 'after',
                  after: source.startsWith('!') ? undefined : source,
                  condition: undefined,
                }
        ),
      })
    select(target)
  }
  function action(e: React.MouseEvent) {
    const el = e.target as HTMLElement
    if (!el.classList.contains('react-flow__pane')) return
    e.preventDefault()
    choose(e, { position: atPoint(e), detached: true })
  }
  function send(payload: Request) {
    reset()
    commands.current?.addNode(null, {
      payload,
      point: payload.at.position ? toCanvas(payload.at.position) : { x: 0, y: 0 },
    })
  }
  function create(kind: Calculation['kind'], at: Placement = {}, query?: string) {
    send({ kind, at, query })
  }
  function keys(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')) return
    if (e.key === 'Escape') {
      reset()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      reset()
      history.travel(e.shiftKey)
      return
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      if (edge) edges.find((l) => l.id === edge)?.data?.cut?.()
      else if (!selected.startsWith('!')) remove()
      reset()
    }
  }
  function activate() {
    stage.current?.focus({ preventScroll: true })
  }
  return (
    <div
      className="wf-builder"
      ref={stage}
      tabIndex={-1}
      onKeyDown={keys}
      onPointerDownCapture={(e) => {
        if (!(e.target as HTMLElement).closest('.wf-menu,.wf-cut')) {
          show(undefined)
          pick(undefined)
        }
      }}
    >
      <NodeBar
        count={count}
        ops={ops}
        add={(kind) => {
          activate()
          create(kind)
        }}
        choose={(e, only) => choose(e, {}, only)}
      />
      <div className="wf-sheet">
        <div className="wf-strip">
          <span>LangGraph Builder</span>
          <small>{count} 个节点</small>
          <div className="wf-history">
            <button
              title="撤销 (Ctrl+Z)"
              aria-label="撤销"
              disabled={!history.undo}
              onClick={() => {
                reset()
                history.travel()
              }}
            >
              <Undo2 size={15} />
            </button>
            <button
              title="重做 (Ctrl+Shift+Z)"
              aria-label="重做"
              disabled={!history.redo}
              onClick={() => {
                reset()
                history.travel(true)
              }}
            >
              <Redo2 size={15} />
            </button>
            <button
              onClick={() => {
                patch({
                  nodes: list.map((n) => ({ ...n, position: undefined })),
                  steps: flow.steps.map((s) => ({ ...s, position: undefined })),
                })
                setTimeout(fit, 50)
              }}
            >
              <LayoutGrid size={14} />
              自动布局
            </button>
          </div>
        </div>
        <div
          className="wf-map"
          ref={holder}
          onDoubleClick={action}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(dragType)) {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
            }
          }}
          onDrop={(e) => {
            const kind = e.dataTransfer.getData(dragType)
            if (kind === 'query' || kind === 'code' || kind === 'model') {
              e.preventDefault()
              activate()
              const id = (e.target as Element).closest('.react-flow__edge')?.getAttribute('data-id')
              const link = edges.find((l) => l.id === id && list.some((n) => n.id === l.target))
              create(
                kind,
                link
                  ? { source: origin(link.source), target: link.target }
                  : { position: atPoint(e), detached: true }
              )
            }
          }}
        >
          <LangGraphBuilder<Tile, Link, Request>
            nodes={tiles}
            edges={edges}
            full={full}
            uid={uid}
            commands={commands}
            created={(n, request) => {
              const payload = request?.payload
              if (payload?.kind === 'op') submit(payload.op, payload.at, n.id)
              else
                add(
                  payload?.kind ?? 'code',
                  payload?.at ?? {
                    position: toCanvas({ x: n.position.x - 103, y: n.position.y - 37 }),
                    detached: true,
                  },
                  n.id,
                  payload?.query
                )
            }}
            connected={(e, group) => enter(e.source, e.target, group)}
            animate={(e) => {
              if (e.data?.cut) styleEdge(e.id, { animated: !e.animated })
            }}
            view={{
              onInit: (api) => {
                instance.current = api
              },
              onPaneClick: () => {
                reset()
                activate()
              },
              onPaneContextMenu: (e) => {
                e.preventDefault()
                choose(e, { position: atPoint(e), detached: true })
              },
              onNodeContextMenu: (e, n) => {
                e.preventDefault()
                if (n.id !== '!end') from(e, n.id)
              },
              onEdgeClick: (e, link) => {
                e.stopPropagation()
                if (link.data?.cut) {
                  pick(link.id)
                  activate()
                }
              },
              onEdgeDoubleClick: (e, link) => {
                e.stopPropagation()
                link.data?.create?.(e)
              },
              onNodeClick: (e, n) => {
                reset()
                if (n.id !== '!end') select(n.id)
                if (!(e.target as Element).closest('input')) activate()
              },
              onNodeDragStop: (_, n) => {
                const position = toCanvas(n.position)
                patch({
                  nodes: list.map((s) => (s.id === n.id ? { ...s, position } : s)),
                  steps: flow.steps.map((s) => (s.id === n.id ? { ...s, position } : s)),
                })
                select(n.id)
                activate()
              },
              isValidConnection: ({ source, target }) => valid(source, target),
              onConnectEnd: (e, state) => {
                if (state.isValid === true || state.fromHandle?.type !== 'source' || !state.fromNode)
                  return
                if (state.toNode) {
                  tell('无法连接，请检查方向、重复连线或循环。')
                  return
                }
                const p = 'changedTouches' in e ? e.changedTouches[0] : e
                if (
                  !p ||
                  !document
                    .elementFromPoint(p.clientX, p.clientY)
                    ?.classList.contains('react-flow__pane')
                )
                  return
                from(p, state.fromNode.id, atPoint(p))
              },

              fitViewOptions: { padding: 0.1, maxZoom: 1 },
              zoomOnScroll: false,
              preventScrolling: false,
              panOnDrag: true,
              minZoom: 0.18,
              maxZoom: 1.5,
              deleteKeyCode: null,
            }}
          >
            <Controls showInteractive={false} fitViewOptions={{ padding: 0.1, maxZoom: 1 }} />
          </LangGraphBuilder>
        </div>
        <div className="wf-foot">
          {notice ||
            (edge
              ? '点 + 插入，或按 Delete 断开连线。'
              : '双击空白处建节点 · 拖动端口连线 · Ctrl / ⌘ + 单击快速建规则')}
        </div>
      </div>
      {menu && (
        <div className="wf-menu" style={{ left: menu.left, top: menu.top }}>
          <NodePicker
            ops={ops}
            available={available}
            source={
              count
                ? undefined
                : (id) => {
                    const item = data.catalog.sources.find((s) => s.id === id)
                    if (!item) return
                    reset()
                    patch({
                      fields: item.fields,
                      inputFrom: id,
                      lookup: undefined,
                      skipIf: undefined,
                      modelFields: Object.keys(item.fields).filter((k) => item.fields[k].modelReadable),
                    })
                    select(ROOT)
                  }
            }
            onlyOps={menu.onlyOps}
            onlyCalc={menu.onlyCalc}
            label={menu.label}
            close={() => {
              reset()
              activate()
            }}
            add={(kind, query) => {
              activate()
              create(kind, menu.at, query)
            }}
            submit={(op) => {
              reset()
              activate()
              send({ kind: 'op', op, at: menu.at })
            }}
          />
        </div>
      )}
    </div>
  )
}
function initial(f: Flow, field: string): FieldTest {
  const def = ruleFields(f)[field]
  return {
    field,
    op: 'eq',
    value: def.values?.[0] ?? (def.type === 'number' ? 0 : def.type === 'boolean' ? true : ''),
  }
}
export function Conditions({
  flow,
  step,
  index,
  edit,
}: {
  flow: Flow
  step: Step
  index: number
  edit: (v: Partial<Step>) => void
}) {
  const fields = ruleFields(flow),
    c = step.condition
  const def = c && fields[c.field]
  const prev = flow.steps.slice(0, index)
  return (
    <>
      <Choices
        label="执行条件"
        value={step.when}
        items={[
          ...(flow.mode !== 'hybrid'
            ? [{ id: 'always', title: '始终' }]
            : [{ id: 'model', title: '交给模型选择' }]),
          { id: 'urgent', title: '高影响（≥ 2）' },
          { id: 'normal', title: '一般影响（< 2）' },
          ...(Object.keys(fields).length ? [{ id: 'field', title: '按字段判断' }] : []),
          ...(prev.length && flow.mode !== 'model' ? [{ id: 'after', title: '前序节点完成后' }] : []),
        ]}
        onChange={(when) =>
          edit({
            when: when as Step['when'],
            condition: when === 'field' ? initial(flow, Object.keys(fields)[0]) : undefined,
            after: when === 'after' ? prev.at(-1)?.id : undefined,
          })
        }
      />
      {step.when === 'after' && (
        <Choices
          label="前序节点"
          value={step.after}
          items={prev.map((s, i) => ({ id: s.id, title: i + 1 + ' · ' + s.target }))}
          onChange={(after) => edit({ after })}
        />
      )}
      {step.when === 'field' && c && def && <Predicate flow={flow} c={c} edit={edit} />}
    </>
  )
}
function Predicate({ flow, c, edit }: { flow: Flow; c: FieldTest; edit: (v: Partial<Step>) => void }) {
  const fields = ruleFields(flow)
  const def = fields[c.field]
  if (!def) return <p>请重新选择判断字段</p>
  return (
    <div className="wf-conditions">
      <Choices
        label="判断字段"
        value={c.field}
        items={names(fields)}
        onChange={(field) => edit({ condition: initial(flow, field) })}
      />
      <Choices
        label="比较方式"
        value={c.op}
        items={[
          { id: 'eq', title: '等于' },
          ...(def.type === 'number'
            ? [
                { id: 'gte', title: '大于等于' },
                { id: 'lt', title: '小于' },
              ]
            : def.type === 'string'
              ? [{ id: 'contains', title: '包含' }]
              : []),
        ]}
        onChange={(op) => edit({ condition: { ...c, op: op as FieldTest['op'] } })}
      />
      <Entry name="比较值">
        <ScalarInput
          field={def}
          value={c.value}
          update={(value) => edit({ condition: { ...c, value } })}
        />
      </Entry>
    </div>
  )
}
export function SkipRule({ flow, patch }: { flow: Flow; patch: (v: Partial<Flow>) => void }) {
  const field = Object.keys(ruleFields(flow))[0]
  if (!field || flow.mode !== 'hybrid') return null
  return (
    <>
      <div className="wf-switch">
        <label>
          <input
            type="checkbox"
            checked={!!flow.skipIf}
            onChange={(e) => patch({ skipIf: e.target.checked ? initial(flow, field) : undefined })}
          />
          未命中固定规则时，按条件跳过
        </label>
      </div>
      {flow.skipIf && (
        <>
          <Predicate flow={flow} c={flow.skipIf} edit={(v) => patch({ skipIf: v.condition })} />
          <small>命中此条件即结束流程，不调用模型、不提交任务。</small>
        </>
      )}
    </>
  )
}
