// 与 scripts/langgraph-builder.mjs 中的固定上游版本保持一致。
declare module '@langchain-ai/langgraph-builder' {
  import type { ReactNode, ReactElement, RefObject } from 'react'
  import type { Node, Edge, ReactFlowProps, XYPosition } from '@xyflow/react'
  export type BuilderCommands<T> = {
    addNode: (event: null, request: { point: XYPosition; payload: T }) => void
  }
  export default function LangGraphBuilder<N extends Node, E extends Edge, T>(props: {
    nodes: N[]
    edges: E[]
    full: boolean
    uid: () => string
    commands: RefObject<BuilderCommands<T> | null>
    created: (node: Node, request?: { payload: T }) => void
    connected: (edge: E, group: string) => void
    animate: (edge: E) => void
    view: ReactFlowProps<N, E>
    children: ReactNode
  }): ReactElement
}
