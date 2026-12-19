import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import {
  ClipboardList,
  FileUp,
  GitBranch,
  Play,
  Plus,
  Save,
  Trash2,
  Undo2,
  UserRoundCheck,
  Zap,
} from 'lucide-react'
import { useState } from 'react'
import {
  actions,
  kinds,
  policyLabels,
  type Action,
  type Graph,
  type Link,
  type Stage,
} from '../shared/model'
import { go, Heading, useApp } from './common'

const labels = { always: '始终', gap: '缺少材料', covered: '材料已齐' }
const icons = { trigger: Zap, material: FileUp, ticket: ClipboardList, audit: UserRoundCheck }
const names = { ...kinds, trigger: '方案风险研判' }
const asNode = (n: Stage): Node => ({
  id: n.id,
  position: { x: n.x, y: n.y },
  type: 'block',
  data: { action: n.type },
  deletable: n.type !== 'trigger',
})
const asEdge = (e: Link): Edge => ({
  id: e.from + '-' + e.to,
  source: e.from,
  target: e.to,
  type: 'smoothstep',
  markerEnd: { type: MarkerType.ArrowClosed, color: '#828ec3' },
  label: labels[e.condition],
  data: { condition: e.condition },
  labelBgBorderRadius: 4,
  labelBgPadding: [5, 4],
})
function Block({ data, selected }: NodeProps) {
  const { s } = useApp(),
    key = data.action as Stage['type'],
    Icon = icons[key]
  return (
    <div className={'node ' + key + (selected ? ' picked' : '')}>
      {key !== 'trigger' && <Handle type="target" position={Position.Left} />}
      <span>
        <Icon size={20} />
      </span>
      <div>
        <b>{names[key]}</b>
        <small>
          {key === 'trigger'
            ? '高风险及以上'
            : !s.plugins[key]
              ? '插件已停用'
              : policyLabels[s.policies[key]]}
        </small>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
const nodeTypes = { block: Block }
function graphOf(version: number, nodes: Node[], edges: Edge[]): Graph {
  return {
    version,
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.action as Stage['type'],
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
    })),
    edges: edges.map((e) => ({
      from: e.source,
      to: e.target,
      condition: e.data!.condition as Link['condition'],
    })),
  }
}
function Canvas() {
  const { s, cmd, open, notify, busy } = useApp(),
    latest = s.graphs[0]
  const { fitView } = useReactFlow()
  const [version, setVersion] = useState(latest.version)
  const [nodes, setNodes, changeNodes] = useNodesState<Node>(latest.nodes.map(asNode))
  const [edges, setEdges, changeEdges] = useEdgesState<Edge>(latest.edges.map(asEdge))
  const node = nodes.find((n) => n.selected),
    edge = edges.find((e) => e.selected)
  const graph = graphOf(version, nodes, edges),
    dirty = JSON.stringify(graph) !== JSON.stringify(latest)
  const fit = () => setTimeout(() => fitView({ padding: 0.16, duration: 300 }), 80)
  function reset(g: Graph) {
    setVersion(latest.version)
    setNodes(g.nodes.map(asNode))
    setEdges(g.edges.map(asEdge))
    fit()
  }
  function connect(c: Connection) {
    if (c.source === c.target || c.target === 'start' || edges.some((e) => e.target === c.target))
      return notify('每个动作只能连接一个前置节点')
    setEdges((es) => [...es, asEdge({ from: c.source, to: c.target, condition: 'always' })])
  }
  function add(type: Action) {
    if (nodes.length >= 12) return notify('每个流程最多 12 个节点')
    const base = node || nodes.find((n) => n.id === 'start')!
    const id = 'n' + Date.now()
    let x = base.position.x + 300,
      y = base.position.y
    while (nodes.some((n) => Math.abs(n.position.x - x) < 180 && Math.abs(n.position.y - y) < 100))
      y += 125
    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      { ...asNode({ id, type, x, y }), selected: true },
    ])
    setEdges((es) => [
      ...es.map((e) => ({ ...e, selected: false })),
      asEdge({ from: base.id, to: id, condition: 'always' }),
    ])
    fit()
  }
  function remove() {
    if (node && node.id !== 'start') {
      setNodes((ns) => ns.filter((n) => !n.selected || n.id === 'start'))
      setEdges((es) =>
        es.filter(
          (e) =>
            !nodes.some(
              (n) => n.selected && n.id !== 'start' && (e.source === n.id || e.target === n.id)
            )
        )
      )
    } else if (edge) setEdges((es) => es.filter((e) => !e.selected))
  }
  async function publish() {
    if (await cmd({ type: 'graph', graph })) setVersion(version + 1)
  }
  return (
    <>
      <Heading
        title="工作流编排"
        sub="高风险及以上自动触发。并行分支分别执行，前置任务办结后再判断下一步。"
      >
        <button onClick={() => open({ kind: 'run' })}>
          <Play size={15} />
          运行已发布版
        </button>
        <button className="primary" disabled={busy || !dirty} onClick={publish}>
          <Save size={16} />
          发布新版本
        </button>
      </Heading>
      <section className="card flowcard">
        <div className="toolbar">
          <h2>
            <GitBranch size={18} />
            风险跟进
          </h2>
          <select
            className="mini"
            title="载入版本"
            value={latest.version}
            onChange={(e) => reset(s.graphs.find((g) => g.version === +e.target.value)!)}
          >
            {s.graphs.map((g, i) => (
              <option key={g.version} value={g.version}>
                {i ? '载入历史 v' : '已发布 v'}
                {g.version}
              </option>
            ))}
          </select>
          {dirty && <small>未发布的改动</small>}
          <div className="spacer" />
          <button className="bare" disabled={!dirty} onClick={() => reset(latest)}>
            <Undo2 size={16} />
            还原
          </button>
        </div>
        <div className="toolbar tools">
          <small>添加动作</small>
          {actions.map((a) => (
            <button key={a} onClick={() => add(a)}>
              <Plus size={15} />
              {kinds[a]}
            </button>
          ))}
          <div className="spacer" />
          {edge && (
            <select
              aria-label="连线条件"
              value={edge.data!.condition as string}
              onChange={(e) => {
                const condition = e.target.value as Link['condition']
                setEdges((es) =>
                  es.map((x) =>
                    x.selected ? { ...x, data: { condition }, label: labels[condition] } : x
                  )
                )
              }}
            >
              {Object.entries(labels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
          {(edge || (node && node.id !== 'start')) && (
            <button title="移除所选" onClick={remove}>
              <Trash2 size={16} />
              移除
            </button>
          )}
        </div>
        <div className="canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={changeNodes}
            onEdgesChange={changeEdges}
            onConnect={connect}
            fitView
            fitViewOptions={{ padding: 0.16 }}
            minZoom={0.25}
            maxZoom={1.6}
            deleteKeyCode={['Backspace', 'Delete']}
          >
            <Background gap={18} size={1.2} color="var(--edge)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <div className="toolbar">
          <p>选中节点后添加后续动作，或拖动端点连接。点击连线可更改条件。离开本页会丢弃未发布的修改。</p>
          <button className="more" onClick={() => go('tasks')}>
            查看处置任务
          </button>
        </div>
      </section>
    </>
  )
}
export function Flow() {
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  )
}
