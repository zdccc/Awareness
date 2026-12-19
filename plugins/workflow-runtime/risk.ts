import { Annotation, StateGraph, START, END } from '@langchain/langgraph'
import type { Graph, Stage } from '../../shared/model'

// 旧看护图的版本和受理记录仍由业务库持有。办结后从记录里的节点恢复，只评估后继边。
export type RiskPlan = {
  graph: Graph
  id: string
  gap: boolean
  submit: (stage: Stage) => Promise<boolean>
}
export async function followRisk({ graph, id, gap, submit }: RiskPlan) {
  const pending = (from: string) =>
    graph.edges
      .filter(
        (e) => e.from === from && (e.condition === 'always' || e.condition === (gap ? 'gap' : 'covered'))
      )
      .map((e) => e.to)
  const state = Annotation.Root({ todo: Annotation<string[]>() })
  const compiled = new StateGraph(state)
    .addNode('select', ({ todo }) => ({ todo }))
    .addNode('request', async ({ todo }) => {
      const [target, ...rest] = todo
      const stage = graph.nodes.find((n) => n.id === target)
      if (!stage || stage.type === 'trigger') throw Error('流程节点不可用')
      const complete = await submit(stage)
      return { todo: complete ? [...pending(target), ...rest] : rest }
    })
    .addEdge(START, 'select')
    .addConditionalEdges('select', ({ todo }) => (todo.length ? 'request' : END))
    .addEdge('request', 'select')
    .compile()
  await compiled.invoke({ todo: pending(id) }, { recursionLimit: 32 })
  return true
}
