import { createElement } from 'react'
import { ReactFlow, Background, useNodesState } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import config from '../../docs/examples/release-watch.json'
import plugins from '../../docs/examples/capabilities.json'
// 仅验证独立插件的画布、样式和生命周期。节点位置及连线按这个固定样例设置。
const refName = (ref) =>
  plugins.find((p) => p.id === ref.plugin).ports.find((p) => p.name === ref.port).name
const { routing, steps } = config.workflows[0]
const names = [
  refName(config.triggers[0].event),
  '规则 · ' + routing.rules[0].id,
  '模型判断',
  refName(steps[0].operation),
  '跳过',
]
const initial = names.map((label, i) => ({
  id: String(i),
  position: { x: [10, 215, 430, 650, 650][i], y: [100, 100, 245, 100, 315][i] },
  data: { label },
}))
const edges = [
  [0, 1],
  [1, 2],
  [1, 3],
  [1, 4],
  [2, 3],
  [2, 4],
].map(([s, t], i) => ({ id: 'e' + i, source: String(s), target: String(t) }))
function Panel() {
  const [nodes, , onNodesChange] = useNodesState(initial)
  return (
    <div className="canvas-probe" style={{ width: '100%', height: 540 }} data-x={nodes[0].position.x}>
      <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNodesChange} fitView>
        <Background />
      </ReactFlow>
    </div>
  )
}
export const inject = ['slots', 'layout']
export function apply(ctx) {
  const panel = 'wfprobe'
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel }, Panel)
    const select = () => {
      if (location.hash === '#/wfprobe') ctx.layout.selectPanel(panel)
    }
    window.addEventListener('hashchange', select)
    yield () => window.removeEventListener('hashchange', select)
    select()
  })
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: 5, label: '编排器验证' }, () =>
      createElement('span', null, 'W')
    )
  )
}
