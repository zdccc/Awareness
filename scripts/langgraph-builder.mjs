// 构建时加载固定版本的上游 TSX，只对嵌入点打补丁。不启动 Next.js 或发送遥测。
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

function replace(source, before, after) {
  if (!source.includes(before)) throw Error('Builder 适配点已变化 ' + before)
  return source.replace(before, () => after)
}
function cut(source, start, end, value = '') {
  const i = source.indexOf(start),
    j = source.indexOf(end, i + start.length)
  if (i < 0 || j < 0) throw Error('Builder 适配区间已变化 ' + start + ' / ' + end)
  return source.slice(0, i) + value + source.slice(j)
}

// 保留官方 Flow 的状态、节点创建、连接、分组、快捷键、画布及其 Provider。
// 移除独立站的引导、示例模板、生成代码和下载流程，由工作室负责工作流的持久化。
function host(source, revision) {
  let s = cut(
    source,
    'import { Modal as MuiModal',
    'export default function App()',
    `
 import { ColorEditingProvider } from './edges/SelfConnectingEdge'
 import { useLayoutEffect, useImperativeHandle } from 'react'
 const pluginTypes={...nodeTypes,'dsh-query':nodeTypes.custom,'dsh-process':nodeTypes.custom,'dsh-model':nodeTypes.custom,'dsh-rule':nodeTypes.custom}
 `
  )
  s = replace(s, 'function App()', 'function App({bridge})')
  s = cut(s, '  const [generateCodeModalOpen', '  const reactFlowWrapper')
  s = replace(s, '(initialNodes)', '(bridge.nodes)')
  s = replace(s, '(initialEdges)', '(bridge.edges)')
  s = cut(
    s,
    '  const [activeFile',
    '  const handleNodesChange',
    `
   useLayoutEffect(()=>{
     setNodes(previous=>bridge.nodes.map(n=>{
       const old=previous.find(p=>p.id===n.id)
       return old?{...old,...n}:n
     }))
     setEdges(bridge.edges)
   },[bridge.nodes,bridge.edges])
 `
  )
  s = cut(
    s,
    '  const flowNodes =',
    '          <ReactFlow<CustomNodeType, CustomEdgeType>',
    `
   useImperativeHandle(bridge.commands,()=>({addNode}),[addNode])
   const flowNodes=nodes
   const flowEdges=edges.map(edge=>({...edge,data:{...edge.data,onEdgeUnselect:handleEdgeUnselect}}))
   return (
    <div ref={reactFlowWrapper} data-builder-revision="${revision}" className="lg-builder">
      <ColorEditingProvider>
 `
  )
  s = s.slice(0, s.indexOf('        <Snackbar')) + '    </div>\n  )\n}\n'
  s = replace(
    s,
    '      setIsConnecting(false)\n    },',
    '      bridge.connected(newEdge, defaultLabel)\n      setIsConnecting(false)\n    },'
  )
  s = replace(
    s,
    '[setEdges, edges, conditionalGroupCount',
    '[bridge,setEdges, edges, conditionalGroupCount'
  )
  s = replace(s, '(event: React.MouseEvent) => {', '(event: React.MouseEvent, request) => {')
  s = replace(s, 'if (isConnecting) {', 'if (isConnecting || bridge.full) {')
  s = cut(
    s,
    '        const reactFlowBounds',
    '        const newNode:',
    `
        const position=request?.point??reactFlowInstance.screenToFlowPosition({x:event.clientX,y:event.clientY})
 `
  )
  s = replace(s, 'id: `node-${maxNodeLength + 1}`', 'id: bridge.uid()')
  s = replace(
    s,
    '        setMaxNodeLength(maxNodeLength + 1)',
    '        bridge.created(newNode,request)\n        setMaxNodeLength(maxNodeLength + 1)'
  )
  s = replace(s, '[nodes, setNodes, reactFlowInstance', '[bridge,nodes, setNodes, reactFlowInstance')
  s = cut(s, '        if (initialOnboardingComplete === false)', '        addNode(event)')
  s = replace(s, '[addNode, initialOnboardingComplete]', '[addNode]')
  s = replace(s, '[setEdges],', '[setEdges,bridge],')
  s = replace(
    s,
    '        setEdges((eds) => eds.map',
    '        if (!edge.data?.cut) return\n        bridge.animate(edge)\n        setEdges((eds) => eds.map'
  )
  s = replace(s, 'nodes={flowNodes}', '{...bridge.view} nodes={flowNodes}')
  s = replace(s, 'nodeTypes={nodeTypes}', 'nodeTypes={pluginTypes}')
  s = replace(
    s,
    'onInit={setReactFlowInstance}',
    'onInit={api=>{setReactFlowInstance(api);bridge.view.onInit(api)}}'
  )
  s = replace(
    s,
    'onEdgeClick={onEdgeClick}',
    'onEdgeClick={(e,edge)=>{onEdgeClick(e,edge);bridge.view.onEdgeClick(e,edge)}}'
  )
  s = replace(
    s,
    'onPaneClick={handlePaneClick}',
    'onPaneClick={e=>{bridge.view.onPaneClick(e);handlePaneClick(e)}}'
  )
  s = replace(
    s,
    'onConnectStart={onConnectStart}',
    'onConnectStart={onConnectStart} onConnectEnd={(e,state)=>{setIsConnecting(false);bridge.view.onConnectEnd(e,state)}}'
  )
  s = cut(s, "            className='z-10 bg", '            zoomOnDoubleClick')
  s = replace(s, '<Background />', '<Background gap={17} color="var(--edge)" />{bridge.children}')
  return s
}

function custom(s) {
  // 由 DSH 注入能力名称、图标、编辑入口与方向，保留 Builder 原生名称输入和连接端口。
  s = replace(
    s,
    '    updateButtonText(id, newLabel)',
    '    updateButtonText(id, newLabel)\n    data.rename?.(newLabel)'
  )
  s = replace(
    s,
    "className='rounded-md p-0'",
    'className={data.className} data-dsh-plugin={data.provider}'
  )
  s = replace(s, "className='rounded-md p-2'", 'className="lg-node"')
  s = replace(s, '        <input', '        {data.render?.(<input')
  s = replace(
    s,
    '          value={buttonTexts[id]}',
    '          aria-label="修改节点名称" maxLength={100} value={data.label}'
  )
  s = replace(s, '        />\n        <Handle', '        />)}\n        <Handle')
  s = replace(
    s,
    'position={Position.Bottom}',
    'id="out" position={data.outlet} isConnectableEnd={false}'
  )
  s = replace(
    s,
    'position={Position.Top}',
    'position={data.inlet} isConnectableStart={false} isConnectable={data.canReceive}'
  )
  return s
}
function terminal(s, start) {
  s = replace(s, "className=' rounded-3xl p-[0.5px]  '", 'className={data.className}')
  if (!start) s = replace(s, 'function EndNode()', 'function EndNode({data})')
  s = replace(
    s,
    start ? '__start__' : '__end__',
    start ? '<b>__start__</b><small>{data.detail}</small>{data.append}' : '<b>__end__</b>'
  )
  return start
    ? replace(
        s,
        'position={Position.Bottom}',
        'id="out" position={data.outlet} isConnectableEnd={false}'
      )
    : replace(s, 'position={Position.Top}', 'position={data.inlet} isConnectable={false}')
}

function adaptEdge(s) {
  // 在 DSH 面板内编辑分支标记和颜色，避免上游全屏 SVG 覆盖其他连线。
  s = replace(
    s,
    "import { createPortal } from 'react-dom'",
    "import { EdgeLabelRenderer } from '@xyflow/react'"
  )
  s = cut(
    s,
    '  return createPortal(',
    '// Create a context',
    `
  return <label className="lg-color" title="连线颜色"><input type="color" value={color} aria-label="连线颜色" onChange={onChange}/></label>
 }
 `
  )
  s = replace(s, "useState('#BDBDBD')", "useState(props.data?.color??'#899bb6')")
  s = replace(
    s,
    '  const handleSvgClick',
    `  useEffect(()=>{setEdgeColor(props.data?.color??'#899bb6')},[props.data?.color])
  const handleSvgClick`
  )
  s = replace(
    s,
    '    setEdgeColor(e.target.value)',
    '    setEdgeColor(e.target.value)\n    props.data.paint(e.target.value)'
  )
  s = s.replaceAll(
    'updateEdgeLabel(source, currentLabel)',
    'updateEdgeLabel(source, currentLabel); props.data.annotate(currentLabel)'
  )
  s = s
    .replaceAll('setCurrentLabel(edgeLabels[source])', 'setCurrentLabel(label??"")')
    .replace('[edgeLabels, source])', '[edgeLabels, source,label])')
  s = replace(
    s,
    '      targetY,\n    })',
    '      targetY,sourcePosition:props.sourcePosition,targetPosition:props.targetPosition\n    })'
  )
  s = cut(
    s,
    '      <svg\n',
    '          <defs>',
    `      <g className="lg-link" onClick={handleSvgClick}>
 `
  )
  s = replace(s, '            {...props}', '            interactionWidth={20}')
  s = replace(s, 'props.selected ? 6 : 3.9', 'props.selected ? 3.1 : 1.9')
  s = cut(
    s,
    '          {isColorPickerActive',
    '          {animated &&',
    `
          {props.selected&&props.data?.tools&&<EdgeLabelRenderer>
            {props.data.tools(midX,midY,<ColorPicker color={edgeColor} onChange={handleColorChange} edgeId={id}/>)}
          </EdgeLabelRenderer>}
 `
  )
  s = s
    .replaceAll('edgeLabels[source] || label ||', 'label ||')
    .replace('value={currentLabel}', 'aria-label="分支标注" maxLength={60} value={currentLabel??""}')
  s = replace(s, '          {animated &&', '          {animated && !props.selected &&')
  s = replace(s, '        </>\n      </svg>', '      </g>')
  return s
}

export function builderPlugin() {
  const root = execFileSync('python3', ['scripts/builder-source.py'], { encoding: 'utf8' }).trim()
  const revision = root.split('langgraph-builder-').at(-1).split('/')[0]
  return {
    name: 'langgraph-builder',
    setup(build) {
      build.onResolve({ filter: /^@langchain-ai\/langgraph-builder$/ }, () => ({
        path: join(root, 'components/index.tsx'),
      }))
      build.onLoad({ filter: /langgraph-builder-[a-f0-9]+\/src\/.*\.tsx?$/ }, async ({ path }) => {
        const file = relative(root, path)
        let s = await readFile(path, 'utf8')
        if (file === 'components/index.tsx') {
          s = replace(s, 'function Page()', 'function Page(bridge)')
          s = replace(s, '<Flow />', '<Flow bridge={bridge}/>')
          s = s
            .replace(/^import .*ReactFlowProviderFlow.*$/m, '')
            .replace(/<\/?ReactFlowProviderFlow>/g, '')
        }
        if (file === 'components/Flow.tsx') s = host(s, revision)
        if (file === 'components/nodes/CustomNode.tsx') s = custom(s)
        if (file === 'components/nodes/SourceNode.tsx') s = terminal(s, true)
        if (file === 'components/nodes/EndNode.tsx') s = terminal(s, false)
        if (file === 'components/edges/SelfConnectingEdge.tsx') s = adaptEdge(s)
        s = s
          .replaceAll("from 'reactflow'", "from '@xyflow/react'")
          .replaceAll("from '@/contexts/", "from '" + join(root, 'contexts') + '/')
        return { contents: s, loader: file.endsWith('.tsx') ? 'tsx' : 'ts' }
      })
    },
  }
}
