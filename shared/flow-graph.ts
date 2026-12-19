import type { Calculation, Flow } from './platform'

export const ROOT = '!input'
// 旧模板省略 from，沿用保存时的串行顺序。空数组表示草稿中尚未连线的节点。
export function wired(list: Calculation[]) {
  return list.map((n, i) => ({ ...n, from: n.from ?? [list[i - 1]?.id ?? ROOT] }))
}
export type Wired = ReturnType<typeof wired>[number]

// 自动推导的起止线不携带样式。只为用户可编辑的连线保存 Builder 元数据。
export function editableEdges(flow: Flow) {
  const ids = new Set<string>()
  for (const node of wired(flow.nodes ?? []))
    for (const source of node.from)
      ids.add((source === ROOT && flow.lookup ? '!query' : source) + ':' + node.id)
  for (const step of flow.steps) {
    if (step.detached) continue
    const source = step.when === 'after' ? step.after : step.when === 'model' ? '!model' : '!gate'
    if (source) ids.add(source + ':' + step.id)
  }
  return ids
}

export function ancestors(nodes: Wired[], id: string) {
  const seen = new Set<string>()
  const stack = [id]
  while (stack.length) {
    const key = stack.pop()!
    if (seen.has(key)) continue
    seen.add(key)
    for (const parent of nodes.find((n) => n.id === key)?.from ?? []) stack.push(parent)
  }
  seen.delete(id)
  return seen
}

export function leaves(nodes: Wired[]) {
  const used = new Set(nodes.flatMap((n) => n.from))
  return nodes.filter((n) => !used.has(n.id))
}

// 稳定拓扑排序。分支按照保存的先后顺序串行求值，汇合点等所有上游完成。
export function ordered(list: Calculation[], draft = false) {
  const remaining = wired(list),
    seen = new Set([ROOT]),
    result: Wired[] = []
  for (const n of remaining) {
    if (
      !Array.isArray(n.from) ||
      n.from.length > 12 ||
      new Set(n.from).size !== n.from.length ||
      n.from.some((id) => id !== ROOT && !list.some((p) => p.id === id))
    )
      throw Error('节点连线无效')
    if (!draft && !n.from.length) throw Error('请先连接节点「' + n.title + '」')
  }
  while (remaining.length) {
    const i = remaining.findIndex((n) => n.from.every((k) => seen.has(k)))
    if (i < 0) throw Error('节点连线不能形成循环')
    const [next] = remaining.splice(i, 1)
    result.push(next)
    seen.add(next.id)
  }
  return result
}

export function canWire(nodes: Wired[], source: string, target: string) {
  const to = nodes.find((n) => n.id === target)
  return (
    !!to &&
    (source === ROOT || nodes.some((n) => n.id === source)) &&
    source !== target &&
    !to.from.includes(source) &&
    !ancestors(nodes, source).has(target)
  )
}

export function connect(nodes: Wired[], source: string, target: string) {
  if (!canWire(nodes, source, target)) return nodes
  return ordered(
    nodes.map((n) =>
      n.id === target
        ? { ...n, from: source === ROOT ? [ROOT] : [...n.from.filter((k) => k !== ROOT), source] }
        : n
    ),
    true
  )
}
export function disconnect(nodes: Wired[], source: string, target: string) {
  return nodes.map((n) => (n.id === target ? { ...n, from: n.from.filter((k) => k !== source) } : n))
}

export type Placement = {
  source?: string
  target?: string
  position?: { x: number; y: number }
  branch?: boolean
  detached?: boolean
}

export function insert(nodes: Wired[], node: Calculation, at: Placement) {
  const { source, target, position, branch, detached } = at
  const from = detached ? [] : source ? [source] : nodes.length ? leaves(nodes).map((n) => n.id) : [ROOT]
  const next = nodes.map((n) =>
    source && !branch && (!target || target === n.id) && n.from.includes(source)
      ? { ...n, from: n.from.map((k) => (k === source ? node.id : k)) }
      : n
  )
  const index = source === ROOT ? 0 : source ? nodes.findIndex((n) => n.id === source) + 1 : nodes.length
  next.splice(index, 0, { ...node, from, position })
  return ordered(next, true)
}

export function bypass(nodes: Wired[], id: string) {
  const from = nodes.find((n) => n.id === id)?.from ?? []
  return nodes
    .filter((n) => n.id !== id)
    .map((n) => ({ ...n, from: [...new Set(n.from.flatMap((k) => (k === id ? from : [k])))] }))
}
export function linear(nodes: Wired[]) {
  return nodes.every((n, i) => n.from.length === 1 && n.from[0] === (nodes[i - 1]?.id ?? ROOT))
}
