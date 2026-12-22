import { FlowAssistant } from './flow-assistant'
import { FlowInputs } from './flow-inputs'
import { FlowMap, Conditions, SkipRule } from './canvas'
import { type StudioData, type FlowPreview, ruleFields } from '../../shared/platform'
import { Draft } from './draft'
import { useLayoutEffect, useRef, useState } from 'react'
import { NodeEditor, createNode, queries as compatibleQueries } from './calculation'
import { bypass, editableEdges, wired, insert, ROOT, type Placement } from '../../shared/flow-graph'
import { nodeFields, type Calculation } from '../../shared/platform'
import {
  ArrowLeft,
  ArrowRight,
  Info,
  Database,
  SlidersHorizontal,
  Workflow,
  Plus,
  Play,
  GripVertical,
  Trash2,
  ArrowUp,
  ArrowDown,
  X,
  GitBranch,
  Sparkles,
} from 'lucide-react'
import {
  type Flow,
  type Operation,
  type Step,
  type Row,
  standardInput,
  visualFlow,
  mapFields,
  blankInput,
  policies,
} from '../../shared/platform'
import {
  Box,
  StudioEmpty,
  Title,
  Inputs,
  Modal,
  Choices,
  Model,
  newModel,
  selectedModel,
  PolicySelect,
  names,
  Entry,
  useStudio,
  uid,
  link,
  ScalarInput,
} from './common'

function processOperations(d: StudioData) {
  const declared = new Set(
    d.plugins
      .filter((p) => p.enabled && p.kind === 'process')
      .flatMap((p) => [...p.capabilities.actions, ...p.capabilities.workflows])
  )
  return [...d.catalog.actions, ...d.catalog.workflows].filter(
    (o) => declared.has(o.id) && o.id !== 'response.request'
  )
}
function Edit({ initial }: { initial: Flow }) {
  const { data: d, save, busy } = useStudio()
  const [f, set] = useState(initial)
  const [active, setActive] = useState(initial.nodes?.[0]?.id ?? initial.steps[0]?.id ?? '!input')
  const [trial, testing] = useState(false)
  const [ai, showAI] = useState(false)
  const [generating, lock] = useState(false)
  const inspector = useRef<HTMLElement>(null)
  function select(id: string, assistant = false) {
    setActive(id)
    showAI(assistant)
    const panel = inspector.current
    if (panel && panel.offsetWidth === panel.parentElement?.clientWidth)
      requestAnimationFrame(() => panel.scrollIntoView({ block: 'start' }))
  }
  const [drag, start] = useState(-1)
  const past = useRef<{ flow: Flow; active: string }[]>([])
  const future = useRef<{ flow: Flow; active: string }[]>([])
  function patch(v: Partial<Flow>) {
    commit({ ...f, ...v })
  }
  function commit(next: Flow) {
    past.current.push({ flow: f, active })
    if (past.current.length > 60) past.current.shift()
    future.current = []
    if (next.builderEdges) {
      const ids = editableEdges(next)
      next.builderEdges = Object.fromEntries(
        Object.entries(next.builderEdges).filter(([key]) => ids.has(key))
      )
    }
    set(next)
  }
  function travel(redo = false) {
    const next = (redo ? future : past).current.pop()
    if (!next) return
    ;(redo ? past : future).current.push({ flow: f, active })
    set(next.flow)
    setActive(next.active)
  }
  const ops = [...processOperations(d), ...d.flows.filter((s) => s.id !== f.id)]
  const source = f.inputFrom
    ? d.catalog.sources.some((o) => o.id === f.inputFrom)
      ? f.inputFrom
      : ops.some((o) => o.id === f.inputFrom)
        ? '!op:' + f.inputFrom
        : ''
    : JSON.stringify(f.fields) === JSON.stringify(standardInput)
      ? '!standard'
      : ''
  const nodes = f.nodes ?? []
  const count = nodes.length + f.steps.length
  const current = nodes.findIndex((n) => n.id === active)
  function add(kind: Calculation['kind'], at: Placement, id: string, query?: string) {
    if (count >= 12) return
    const node = { ...createNode(kind, d, f), id }
    const list = insert(wired(nodes), node, at)
    if (node.kind === 'query') {
      const i = list.findIndex((n) => n.id === node.id)
      const src = nodeFields({ ...f, nodes: list }, i)
      list[i] = {
        ...node,
        from: list[i].from,
        position: at.position,
        query: query ?? compatibleQueries(d, src)[0]?.id ?? '',
        title: d.catalog.queries.find((q) => q.id === query)?.title ?? node.title,
      }
    }
    patch({ nodes: list })
    select(node.id)
  }
  function moveCalculation(offset: number) {
    const next = nodes.map((n) => ({ ...n, position: undefined, from: undefined }))
    const [node] = next.splice(current, 1)
    next.splice(current + offset, 0, node)
    patch({ nodes: wired(next) })
  }
  function editCalculation(node: Calculation) {
    const next = nodes.map((n, i) => (i === current ? node : n))
    const fields = ruleFields({ ...f, nodes: next })
    patch({ nodes: next, modelFields: f.modelFields?.filter((k) => fields[k]?.modelReadable) })
  }
  function removeCalculation() {
    const key = nodes[current].variable
    if (
      f.skipIf?.field === key ||
      f.steps.some((s) => s.condition?.field === key || Object.values(s.args).includes('$' + key))
    )
      return
    const next = bypass(wired(nodes), active).map((n) =>
      n.kind === 'model' ? { ...n, inputs: n.inputs.filter((k) => k !== key) } : n
    )
    patch({
      nodes: next,
      modelFields: f.modelFields?.filter((k) => k !== key),
    })
    select((next[current] ?? next.at(-1))?.id ?? '!input')
  }
  const selectedStep = f.steps.find((s) => s.id === active)
  const inputTab = active === '!query' || active === '!input'
  const settingsTab = active === '!gate' || active === '!model'
  const edit = (index: number, v: Partial<Step>) =>
    patch({ steps: f.steps.map((s, i) => (i === index ? { ...s, ...v } : s)) })
  function order(i: number, j: number) {
    if (i < 0 || i >= f.steps.length || j < 0 || j >= f.steps.length || i === j) return
    const steps = [...f.steps]
    const [step] = steps.splice(i, 1)
    steps.splice(j, 0, step)
    if (steps.every((s, n) => s.when !== 'after' || steps.slice(0, n).some((p) => p.id === s.after)))
      return steps
  }
  function move(i: number, j: number) {
    const steps = order(i, j)
    if (steps) patch({ steps })
    start(-1)
  }
  function removeSelected() {
    if (current >= 0) {
      removeCalculation()
      return
    }
    if (!selectedStep) return
    const steps = f.steps
      .filter((s) => s.id !== active)
      .map((s): Step =>
        s.after === active ? { ...s, after: undefined, when: 'always', detached: true } : s
      )
    patch({ steps })
    select(steps.at(-1)?.id ?? nodes.at(-1)?.id ?? ROOT)
  }
  function addNode(selectedOp: Operation, at: Placement, id: string) {
    if (count >= 12) return
    const after = f.mode !== 'model' && f.steps.some((s) => s.id === at.source) ? at.source : undefined
    const when = after
      ? 'after'
      : f.mode !== 'hybrid'
        ? 'always'
        : at.source === '!model'
          ? 'model'
          : at.source === '!gate' || f.steps.some((s) => s.when === 'model')
            ? 'urgent'
            : 'model'
    const step: Step = {
      id,
      after,
      when,
      position: at.position,
      detached: at.detached,
      target: selectedOp.id,
      args: mapFields(ruleFields(f), selectedOp.fields),
    }
    const steps = f.steps.map((s) =>
      s.id === at.target && s.when === 'after' ? { ...s, after: id } : s
    )
    const index = steps.findIndex((s) => s.id === at.target)
    steps.splice(index < 0 ? steps.length : index, 0, step)
    patch({ steps })
    select(id)
  }
  const missingOp = f.steps.some((s) => !ops.some((o) => o.id === s.target))
  const missingInput = f.steps.findIndex((s) => {
    const op = ops.find((o) => o.id === s.target)
    return (
      op &&
      Object.entries(op.fields).some(
        ([key, def]) => !def.optional && (s.args[key] === undefined || String(s.args[key]).trim() === '')
      )
    )
  })
  function validateEditor() {
    if (!f.title.trim()) return '请填写流程名称'
    if (!count) return '请先添加节点'
    if (nodes.some((n) => n.from?.length === 0) || f.steps.some((s) => s.detached))
      return '有节点尚未连接，连线后可试跑。'
    const variables = new Set(Object.keys(f.fields))
    for (const n of nodes) {
      if (!n.title.trim() || !n.variable.trim()) return '请填写节点名称和输出变量'
      if (!/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(n.variable) || variables.has(n.variable))
        return '输出变量需要以字母开头且不能重名'
      variables.add(n.variable)
      if (n.kind === 'query' && !d.catalog.queries.some((q) => q.id === n.query))
        return '请选择数据源查询接口'
      if (n.kind === 'code' && !n.code.trim()) return '请填写规则代码'
      if (n.kind === 'model') {
        if (!selectedModel(d, n.model)) return '请为模型处理节点选择可用的模型'
        if (!n.prompt.trim()) return '请填写模型处理节点的提示词'
      }
    }
    if (f.mode !== 'graph' && !selectedModel(d, f.model)) return '请在规则中选择可用模型或改用固定规则'
    if (missingOp) return '节点依赖的插件不可用，请启用插件或移除该节点'
    if (missingInput >= 0) return '请填写第 ' + (missingInput + 1) + ' 个处置节点的必填参数'
    if (f.mode === 'model' && !f.steps.length) return '模型路由需要至少一个处置节点'
    if (f.mode === 'hybrid' && !f.steps.some((s) => s.when === 'model'))
      return '请将至少一个节点设为模型候选'
    if (f.mode === 'hybrid' && !f.modelFields?.length) return '请选择允许模型读取的字段'
    return ''
  }
  const problem = validateEditor()
  const queries = d.catalog.queries.filter((q) =>
    Object.entries(q.input ?? {}).every(([k, field]) =>
      !f.fields[k]
        ? field.optional
        : f.fields[k].type === field.type && (field.optional || !f.fields[k].optional)
    )
  )
  function lookup(id: string) {
    patch({
      lookup: id || undefined,
      ...(!id && {
        skipIf: f.skipIf?.field === 'lookup.count' ? undefined : f.skipIf,
        modelFields: f.modelFields?.filter((k) => k !== 'lookup.count'),
        steps: f.steps.map((s) => ({
          ...s,
          ...(s.condition?.field === 'lookup.count'
            ? {
                condition: undefined,
                when: f.mode === 'hybrid' ? ('urgent' as const) : ('always' as const),
              }
            : {}),
          args: Object.fromEntries(Object.entries(s.args).filter(([, v]) => v !== '$lookup.count')),
        })),
      }),
    })
    select(id ? '!query' : '!input')
  }
  async function persist(draft: boolean) {
    const saved = await save(
      { type: draft ? 'flowDraft' : 'flow', flow: f },
      draft ? '已保存工作流草稿' : '已保存流程模板'
    )
    if (saved) link('flows')
  }
  return (
    <>
      <div className="wf-heading st-row">
        <div className="st-actions">
          <button title="返回列表" aria-label="返回列表" onClick={() => link('flows')}>
            <ArrowLeft size={18} />
          </button>
          <h1>流程设计器</h1>
          <span className="wf-divider">/</span>
          <input
            value={f.title}
            maxLength={100}
            placeholder="输入流程名称"
            aria-label="流程名称"
            onChange={(e) => patch({ title: e.target.value })}
          />
        </div>
        <div className="st-actions">
          <button
            title={problem}
            disabled={!!problem || busy || generating}
            onClick={() => testing(true)}
          >
            <Play size={15} />
            试跑草稿
          </button>
          <button
            disabled={!f.title.trim() || busy || generating || missingOp}
            onClick={() => persist(true)}
          >
            保存草稿
          </button>
          <button
            className="primary"
            title={problem}
            disabled={!!problem || busy || generating}
            onClick={() => persist(false)}
          >
            保存流程模板
          </button>
        </div>
      </div>
      {trial && <Trial flow={f} close={() => testing(false)} />}
      <div className="wf-workspace">
        <div className="wf-stage">
          <FlowMap
            flow={f}
            ops={ops}
            selected={active}
            select={select}
            patch={patch}
            add={add}
            submit={addNode}
            remove={removeSelected}
            history={{ undo: !!past.current.length, redo: !!future.current.length, travel }}
          />
          {!count && !ai && !generating && (
            <button className="wf-suggest" onClick={() => select(active, true)}>
              <Sparkles size={16} />用 AI 生成流程
            </button>
          )}
          {problem && count > 0 && (
            <div className="wf-feedback">
              <Info size={16} />
              <span>{problem}</span>
            </div>
          )}
        </div>
        <aside ref={inspector} className="wf-inspector" aria-label="工作流属性">
          <div className="wf-tabs">
            <button aria-pressed={!ai && inputTab} onClick={() => select('!input')}>
              <Database size={15} />
              输入
            </button>
            <button aria-pressed={!ai && settingsTab} onClick={() => select('!gate')}>
              <SlidersHorizontal size={15} />
              规则
            </button>
            <button
              aria-pressed={!ai && !settingsTab && !inputTab}
              onClick={() => select(nodes[0]?.id ?? f.steps[0]?.id ?? '!steps')}
            >
              <GitBranch size={15} />
              节点 {count}
            </button>
            <button aria-pressed={ai} onClick={() => select(active, true)}>
              <Sparkles size={15} />
              {generating ? '绘制中' : 'AI 绘图'}
            </button>
          </div>
          <FlowAssistant
            flow={f}
            selected={active}
            visible={ai}
            loading={generating}
            lock={lock}
            apply={(next) => {
              commit(next)
              if (![...(next.nodes ?? []), ...next.steps].some((n) => n.id === active))
                setActive('!input')
            }}
          />
          <div className="wf-properties" hidden={ai} key={active}>
            {inputTab && (
              <Box title="工作流输入">
                <Choices
                  label="输入来源"
                  value={source}
                  empty={source ? undefined : '自定义参数'}
                  items={[
                    { id: '!standard', title: '通用事项' },
                    ...d.catalog.sources,
                    ...ops.map((o) => ({ id: '!op:' + o.id, title: '沿用节点 · ' + o.title })),
                  ]}
                  onChange={(id) => {
                    if (!id) return
                    const fields =
                      id === '!standard'
                        ? standardInput
                        : id.startsWith('!op:')
                          ? ops.find((o) => o.id === id.slice(4))?.fields
                          : d.catalog.sources.find((s) => s.id === id)?.fields
                    if (!fields) return
                    patch({
                      fields,
                      inputFrom:
                        id === '!standard' ? undefined : id.startsWith('!op:') ? id.slice(4) : id,
                      lookup: undefined,
                      skipIf: undefined,
                      modelFields: Object.keys(fields).filter((k) => fields[k].modelReadable),
                      steps: f.steps.map((s) => ({
                        ...s,
                        when: s.when === 'field' ? (f.mode === 'hybrid' ? 'urgent' : 'always') : s.when,
                        condition: undefined,
                        args: mapFields(fields, ops.find((o) => o.id === s.target)?.fields ?? {}),
                      })),
                    })
                    select('!input')
                  }}
                />
                <small>
                  {f.steps.length
                    ? '更换输入会重置参数映射和字段条件。'
                    : '这里仅复用字段。事件订阅在应用发布时配置。'}
                </small>
                <FlowInputs
                  flow={f}
                  queries={d.catalog.queries}
                  change={(fields) => {
                    const next = ruleFields({ ...f, fields })
                    patch({
                      fields,
                      inputFrom: undefined,
                      modelFields: f.modelFields?.filter((k) => next[k]?.modelReadable),
                    })
                  }}
                />
                <Choices
                  label="补充查询"
                  value={f.lookup}
                  empty={queries.length ? '不查询' : '无兼容查询'}
                  items={queries}
                  onChange={lookup}
                />
                {f.lookup ? <small>按同名字段查询，可用查询记录数设置条件或映射参数。</small> : null}
              </Box>
            )}
            {settingsTab && (
              <Box title="执行规则">
                <Choices
                  label="执行方式"
                  items={[
                    { id: 'graph', title: '可视化条件流程' },
                    { id: 'hybrid', title: '规则优先 · 模型补充' },
                    { id: 'model', title: '模型驱动工作流' },
                  ]}
                  value={f.mode}
                  onChange={(mode) =>
                    patch({
                      mode: mode as Flow['mode'],
                      model: f.mode === 'graph' && mode !== 'graph' ? newModel(d) : f.model,
                      skipIf: undefined,
                      modelFields:
                        mode !== 'graph'
                          ? Object.keys(ruleFields(f)).filter((k) => ruleFields(f)[k].modelReadable)
                          : undefined,
                      steps: f.steps.map((s, i) => ({
                        ...s,
                        after:
                          mode !== 'model' &&
                          s.when === 'after' &&
                          !(mode === 'hybrid' && i === f.steps.length - 1)
                            ? s.after
                            : undefined,
                        condition:
                          mode === 'hybrid' && i === f.steps.length - 1 ? undefined : s.condition,
                        when:
                          mode === 'hybrid'
                            ? i === f.steps.length - 1
                              ? 'model'
                              : s.when === 'always'
                                ? 'urgent'
                                : s.when
                            : s.when === 'model' || (s.when === 'after' && mode === 'model')
                              ? 'always'
                              : s.when,
                      })),
                    })
                  }
                />
                {f.mode !== 'graph' && <Model value={f.model} change={(model) => patch({ model })} />}
                {f.mode !== 'graph' && (
                  <>
                    <strong>允许模型读取</strong>
                    <div className="wf-switch">
                      {Object.entries(ruleFields(f))
                        .filter(([, v]) => v.modelReadable)
                        .map(([key, def]) => (
                          <label key={key}>
                            <input
                              type="checkbox"
                              checked={f.modelFields?.includes(key) ?? f.mode === 'model'}
                              onChange={(e) =>
                                patch({
                                  modelFields: e.target.checked
                                    ? [...(f.modelFields ?? []), key]
                                    : (
                                        f.modelFields ??
                                        Object.keys(ruleFields(f)).filter(
                                          (k) => ruleFields(f)[k].modelReadable
                                        )
                                      ).filter((k) => k !== key),
                                })
                              }
                            />
                            {def.title}
                          </label>
                        ))}
                    </div>
                    <small>
                      {f.mode === 'hybrid'
                        ? '固定规则均未命中时，只向模型发送已选择的字段。模型最多选择 4 个候选步骤。'
                        : '每轮向模型传入勾选的字段、上一步结果和执行轨迹。'}
                    </small>
                  </>
                )}

                <SkipRule flow={f} patch={patch} />
                {f.mode !== 'graph' && (
                  <Entry name="处理指令">
                    <textarea
                      rows={3}
                      value={f.instructions}
                      onChange={(e) => patch({ instructions: e.target.value })}
                    />
                  </Entry>
                )}
                <PolicySelect value={f.policy} change={(policy) => patch({ policy })} />

                <small>
                  查询、代码和模型处理按连线顺序执行，再按规则选择处置节点。高影响指 severity 或 impact
                  大于等于 2。
                </small>
                {f.steps.length > 0 && (
                  <button onClick={() => select(f.steps[0].id)}>
                    配置节点条件 <ArrowRight size={15} />
                  </button>
                )}
              </Box>
            )}
            {active === '!steps' && (
              <Box title="节点">
                <small>在画布上双击空白处，或从输出端口拖出连线创建节点。</small>
              </Box>
            )}
            {current >= 0 && (
              <NodeEditor
                flow={f}
                index={current}
                change={editCalculation}
                move={moveCalculation}
                remove={removeCalculation}
              />
            )}
            {!inputTab && !settingsTab && active !== '!steps' && current < 0 && (
              <>
                <div className="wf-pick">
                  {f.steps.map((s, i) => (
                    <button
                      key={s.id}
                      draggable
                      onDragStart={() => start(i)}
                      onDragOver={(e) => e.preventDefault()}
                      onDragEnd={() => start(-1)}
                      onDrop={() => move(drag, i)}
                      aria-pressed={active === s.id}
                      onClick={() => select(s.id)}
                    >
                      <GripVertical size={14} />
                      <span>
                        {i + 1} · {ops.find((o) => o.id === s.target)?.title ?? s.target}
                      </span>
                    </button>
                  ))}
                </div>
                {selectedStep && !ops.some((o) => o.id === selectedStep.target) && (
                  <p className="note warn">此节点的插件未启用。</p>
                )}
                {f.steps.map((s, i) => {
                  if (s.id !== active) return null
                  const op = ops.find((o) => o.id === s.target)
                  const arg = (k: string, v: Row[string]) => {
                    const args = { ...s.args, [k]: v }
                    if (v === '') delete args[k]
                    edit(i, { args })
                  }
                  return (
                    <div key={s.id}>
                      <Box
                        title={i + 1 + ' · ' + (op?.title ?? s.target)}
                        extra={
                          <div className="st-actions">
                            <button
                              disabled={!order(i, i - 1)}
                              title="上移"
                              onClick={() => move(i, i - 1)}
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              disabled={!order(i, i + 1)}
                              title="下移"
                              onClick={() => move(i, i + 1)}
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button title="移除" onClick={removeSelected}>
                              <X size={15} />
                            </button>
                          </div>
                        }
                      >
                        {s.detached && (
                          <small className="wf-loose">
                            请从条件判断、模型路由或前序处置节点拖线接入。
                          </small>
                        )}
                        <Conditions flow={f} step={s} index={i} edit={(v) => edit(i, v)} />
                        <details open>
                          <summary>输入映射</summary>
                          {op &&
                            Object.entries(op.fields).map(([key, field]) => {
                              const v = s.args[key],
                                ref = typeof v === 'string' && v.startsWith('$')
                              return (
                                <div key={key} className="st-bind">
                                  <span>
                                    {field.title}
                                    {field.optional ? '' : ' *'}
                                  </span>
                                  <select
                                    value={ref ? v : ''}
                                    aria-label={'参数来源 ' + key}
                                    onChange={(e) =>
                                      arg(
                                        key,
                                        e.target.value ||
                                          (field.values?.[0] ??
                                            (field.type === 'boolean'
                                              ? false
                                              : field.type === 'number'
                                                ? 0
                                                : ''))
                                      )
                                    }
                                  >
                                    <option value="">固定值</option>
                                    {names(ruleFields(f))
                                      .filter(
                                        (x) =>
                                          ruleFields(f)[x.id].type === field.type &&
                                          (field.optional || !ruleFields(f)[x.id].optional)
                                      )
                                      .map((x) => (
                                        <option key={x.id} value={'$' + x.id}>
                                          {x.title}
                                        </option>
                                      ))}
                                  </select>
                                  {!ref && (
                                    <ScalarInput field={field} value={v} update={(v) => arg(key, v)} />
                                  )}
                                </div>
                              )
                            })}
                        </details>
                      </Box>
                    </div>
                  )
                })}
              </>
            )}
          </div>
        </aside>
      </div>
    </>
  )
}
function Trial({ flow, close }: { flow: Flow; close: () => void }) {
  const { save, data, busy } = useStudio()
  const samples = data.catalog.sources.filter((s) =>
    Object.keys(flow.fields).every((k) => s.fields[k]?.type === flow.fields[k].type)
  )
  const sample =
    process.env.AWARENESS_TEST_FIXTURES === '1'
      ? (samples.find((s) => flow.id === 'release.review' && s.id === 'source.release') ?? samples[0])
      : undefined
  const [input, set] = useState<Row>(() => ({
    ...blankInput(flow.fields),
    ...Object.fromEntries(
      Object.entries(sample?.example ?? {}).filter(([k]) => Object.hasOwn(flow.fields, k))
    ),
  }))
  const [result, show] = useState<FlowPreview>()
  return (
    <Modal title="试跑草稿" close={close}>
      <p>试跑会执行查询和规则，按配置调用真实模型，可能产生费用。不会提交处置任务或写入运行记录。</p>
      <Inputs
        fields={flow.fields}
        value={input}
        change={(v) => {
          set(v)
          show(undefined)
        }}
      />
      <button
        className="primary"
        disabled={busy}
        onClick={async () => show(await save({ type: 'previewFlow', flow, input }))}
      >
        查看计划
      </button>
      {result && (
        <div className="wf-brief">
          <strong>模型调用 {result.calls} 次</strong>
          {result.trace.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
          {result.steps.map((s, i) => (
            <p key={i}>
              {s.title} · {policies[s.policy]}
            </p>
          ))}
          {result.values && (
            <div className="wf-values">
              {Object.entries(result.values).map(([k, v]) => (
                <p key={k}>
                  <code>{k}</code> = {String(v)}
                </p>
              ))}
            </div>
          )}
          {!result.steps.length && !result.values && <p>未生成执行计划</p>}
        </div>
      )}
    </Modal>
  )
}
function Launch({ op, close }: { op: Operation; close: () => void }) {
  const { save, busy } = useStudio()
  const [input, set] = useState(blankInput(op.fields)),
    [key] = useState(uid)
  return (
    <Modal title={op.title} close={close}>
      <p>本次测试会实际运行节点。默认策略 · {policies[op.policy]}</p>
      <Inputs fields={op.fields} value={input} change={set} />
      <button
        disabled={busy}
        className="primary"
        onClick={async () => {
          if (await save({ type: 'run', id: op.id, input, key })) link('runs')
        }}
      >
        启动工作流
      </button>
    </Modal>
  )
}
export function Flows({ id }: { id?: string }) {
  const { data: d, save, busy } = useStudio()
  const [removal, confirmRemoval] = useState<{ flow: Flow; draft: boolean; original?: string }>()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const popup = dialog.current
    if (!removal || !popup) return
    popup.showModal()
    return () => popup.close()
  }, [removal])
  const closeRemoval = () => {
    if (!busy) confirmRemoval(undefined)
  }
  const [op, choose] = useState<Operation>()
  if (id?.startsWith('from-')) {
    const source = processOperations(d).find((o) => o.id === id.slice(5) && o.id !== 'response.request')
    if (source) {
      const initial = visualFlow(uid(), source.title + ' · 工作流')
      initial.fields = source.fields
      initial.inputFrom = source.id
      initial.steps = [
        { id: uid(), target: source.id, when: 'always', args: mapFields(source.fields, source.fields) },
      ]
      return <Edit key={id} initial={initial} />
    }
  }
  if (id) {
    const value =
      id === 'new'
        ? visualFlow(uid(), '新工作流')
        : (d.drafts.find((x) => x.id === id) ?? d.flows.find((x) => x.id === id))
    return value ? <Edit key={id} initial={value} /> : <p>流程不可用</p>
  }
  return (
    <>
      <Title title="工作流编排" sub="组合数据查询、规则代码、模型和处置流程，在应用中绑定事件。">
        <Draft kind="flow" />
        <button className="primary" onClick={() => link('flows', 'new')}>
          <Plus size={16} />
          新建工作流
        </button>
      </Title>
      {!d.flows.length && !d.drafts.length && (
        <StudioEmpty
          icon={Workflow}
          title="还没有工作流"
          description="从输入开始，添加数据查询、规则代码或模型处理。需要执行任务时，再选择处置流程。"
        />
      )}
      <div className="wf-status">
        <span>
          {d.runtime?.engine ?? '工作流'} · {d.catalog.sources.length} 个事件源 ·{' '}
          {processOperations(d).length} 个处置操作 · {d.catalog.queries.length} 个查询
        </span>
        <small>
          {d.runtime?.model ? '固定规则直接执行，模型分支按需调用' : '固定规则可用，尚未接入模型服务'}
        </small>
      </div>
      <div className="st-grid">
        {[...d.drafts, ...d.flows.filter((f) => !d.drafts.some((draft) => draft.id === f.id))].map(
          (f) => {
            const draft = d.drafts.some((x) => x.id === f.id)
            const template = d.flows.find((t) => t.id === f.id)
            return (
              <Box key={f.id}>
                <div className="st-row">
                  <span className="tag">
                    {draft
                      ? '未发布草稿'
                      : f.mode === 'model'
                        ? '模型驱动'
                        : f.nodes?.some((n) => n.kind === 'model')
                          ? '含模型处理'
                          : f.mode === 'hybrid'
                            ? '规则 + 模型'
                            : '静态规则'}
                  </span>
                  <small>{policies[f.policy]}</small>
                </div>
                <h2>{f.title}</h2>
                <p>
                  {!f.steps.length && !f.nodes?.length
                    ? '尚未添加节点'
                    : [
                        ...(f.nodes ?? []).map((n) => n.title),
                        ...f.steps.map(
                          (s) =>
                            [...d.catalog.actions, ...d.catalog.workflows, ...d.flows].find(
                              (o) => o.id === s.target
                            )?.title ?? s.target
                        ),
                      ].join(' → ')}
                </p>
                <div className="st-tags">
                  {names(ruleFields(f)).map((x) => (
                    <small key={x.id}>{x.title}</small>
                  ))}
                </div>
                <div className="st-actions">
                  {template && (
                    <button onClick={() => choose(template)}>
                      <Play size={14} />
                      {draft ? '测试已保存模板' : '手动测试'}
                    </button>
                  )}
                  <button onClick={() => link('flows', f.id)}>编辑流程</button>
                  {(draft || !d.packages.some((p) => p.capabilities.flows.includes(f.id))) && (
                    <button
                      className="wf-delete"
                      disabled={busy}
                      onClick={() => confirmRemoval({ flow: f, draft, original: template?.title })}
                    >
                      <Trash2 size={14} />
                      {draft ? '删除草稿' : '删除模板'}
                    </button>
                  )}
                </div>
              </Box>
            )
          }
        )}
      </div>
      {op && <Launch op={op} close={() => choose(undefined)} />}
      {removal && (
        <dialog
          ref={dialog}
          className="wf-confirm"
          aria-labelledby="wf-confirm-title"
          aria-describedby="wf-confirm-message"
          onCancel={(event) => {
            event.preventDefault()
            closeRemoval()
          }}
        >
          <h2 id="wf-confirm-title">{removal.draft ? '删除草稿' : '删除模板'}</h2>
          <p id="wf-confirm-message">确定删除「{removal.flow.title}」吗？此操作无法撤销。</p>
          {removal.draft && removal.original && <p>已保存的模板「{removal.original}」会保留。</p>}
          <div className="st-actions">
            <button disabled={busy} onClick={closeRemoval}>
              取消
            </button>
            <button
              className="wf-confirm-delete"
              disabled={busy}
              onClick={async () => {
                const { flow, draft } = removal
                await save({ type: 'deleteFlow', flow, draft }, draft ? '已删除草稿' : '已删除流程模板')
                confirmRemoval(undefined)
              }}
            >
              确认删除
            </button>
          </div>
        </dialog>
      )}
    </>
  )
}
