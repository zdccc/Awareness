import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Layers3, LoaderCircle, Sparkles, WandSparkles } from 'lucide-react'
import { effectivePolicy, type Flow } from '../../shared/platform'
import { designPlugins, type DesignMessage } from '../../shared/page-design'
import { api, Modal, Multi, newModel, useStudio } from './common'

type Reply = { reply: string; flow?: Flow }
export function FlowAssistant({
  flow,
  selected,
  visible,
  apply,
  loading,
  lock,
}: {
  flow: Flow
  selected: string
  visible: boolean
  apply: (value: Flow) => void
  loading: boolean
  lock: (v: boolean) => void
}) {
  const { data: d, busy } = useStudio()
  const [choice, pick] = useState('')
  const [context, open] = useState(false)
  const [pluginIds, choosePlugins] = useState<string[]>()
  const [flowIds, chooseFlows] = useState<string[]>()
  const [messages, update] = useState<DesignMessage[]>([])
  const [text, write] = useState('')
  const [error, fail] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const current = useRef(flow)
  current.current = flow
  const plugins = designPlugins(d.packages)
  const templates = d.flows.filter(
    (f) => f.id !== flow.id && effectivePolicy(f.policy, d.rules[f.id]) !== 'deny'
  )
  const included = plugins.filter((p) => !pluginIds || pluginIds.includes(p.id))
  const chosen = templates.filter((f) => !flowIds || flowIds.includes(f.id))
  const queries = included.flatMap((p) => p.capabilities.queries)
  const models = (d.runtime?.models ?? []).filter((m) => m.id.startsWith('dsh:'))
  const model = choice || models.find((m) => m.id === newModel(d))?.id || models[0]?.id
  const active = models.find((m) => m.id === model)
  const enabled = !!active && !loading && !busy
  const count = (flow.nodes?.length ?? 0) + flow.steps.length
  const target = flow.steps.find((s) => s.id === selected)?.target
  const focus =
    flow.nodes?.find((n) => n.id === selected)?.title ??
    [...templates, ...d.catalog.workflows, ...d.catalog.actions].find((o) => o.id === target)?.title ??
    (selected === '!input'
      ? '工作流输入'
      : selected === '!query'
        ? '补充查询'
        : selected === '!steps'
          ? '处置步骤'
          : '分支规则')
  const source = d.catalog.sources.find((s) =>
    included.some((p) => p.capabilities.sources.includes(s.id))
  )
  const suggest = count
    ? '请检查当前工作流的连线、条件和参数映射，修复缺失或不兼容的配置并优化布局，保留已有业务逻辑。'
    : '请结合所选事件源、查询和可用处置接口，推荐并直接绘制一个可试跑的工作流。优先使用明确的静态条件，适合时加入模型处理。没有可用处置时生成计算图，不要虚构参数。'
  useEffect(() => {
    if (log.current) log.current.scrollTop = messages.length || error ? log.current.scrollHeight : 0
  }, [messages, loading, error, visible])
  async function submit(value: string) {
    const prompt = value.trim()
    if (!enabled || !prompt) return
    const history = messages.slice(-10)
    const user: DesignMessage = { role: 'user', text: prompt }
    const request = {
      type: 'flowDesign',
      model,
      prompt,
      history,
      selected,
      flow,
      plugins: included.map((p) => p.id),
      flows: chosen.map((f) => f.id),
    }
    while (history.length && new Blob([JSON.stringify(request)]).size > 64000) history.shift()
    lock(true)
    fail('')
    write('')
    update([...messages, user])
    try {
      const result = await api<Reply>(request)
      if (current.current !== flow)
        throw Error('生成期间画布已变化，已保留你的编辑。请根据新画布重新发送。')
      if (result.flow) apply(result.flow)
      update([...messages, user, { role: 'assistant', text: result.reply }])
    } catch (e) {
      fail((e as Error).message)
      update(messages)
      write(prompt)
    } finally {
      lock(false)
    }
  }
  if (!visible) return null
  return (
    <section className="pd-chat wf-assistant" aria-label="工作流绘图助手">
      <button
        className="pd-context"
        aria-label="选择绘图上下文"
        disabled={loading}
        onClick={() => open(true)}
      >
        <Layers3 size={15} />
        上下文 · {included.length} 个插件 · {chosen.length} 个子流程
      </button>
      <div className="pd-log" ref={log} role="log" aria-live="polite">
        {!messages.length && (
          <div className="pd-intro">
            <strong>
              <Sparkles size={16} /> {count ? '想怎样调整这张图？' : '想画一个什么流程？'}
            </strong>
            <p>
              {count
                ? '我会参考当前画布、所选节点和接口定义修改流程。'
                : source
                  ? '可以从「' + source.title + '」等事件开始，自动添加节点、连线并映射参数。'
                  : '描述输入和处理规则，我会在画布上生成可编辑的节点与连线。'}
            </p>
            <button
              className="primary"
              disabled={!enabled}
              onClick={() => submit(text.trim() || suggest)}
            >
              <WandSparkles size={15} />
              {count ? '一键优化' : '一键生成'}
            </button>
            <small>也可以从这些需求开始</small>
            {[
              queries.length ? '并行查询数据，再汇总记录数' : '添加规则节点校验输入',
              '用模型总结允许读取的字段',
              count ? '检查当前分支，只解释不改图' : '按规则分流到不同处置步骤',
            ].map((t) => (
              <button
                key={t}
                onClick={() => {
                  write((v) => [v, t].filter(Boolean).join('，').slice(0, 3000))
                  input.current?.focus()
                }}
              >
                {t}
              </button>
            ))}
            <p>生成结果直接绘入画布，可撤销。不会自动试跑或保存。</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div className={'pd-turn ' + m.role} key={i}>
            <p>{m.text}</p>
          </div>
        ))}
        {loading && (
          <p className="pd-wait">
            <LoaderCircle size={15} />
            正在绘制并校验流程…
          </p>
        )}
        {error && (
          <p role="alert" className="note warn">
            {error}
          </p>
        )}
      </div>
      {!active && (
        <p className="note warn">
          {models.length ? '请重新选择可用的绘图模型。' : '请先在 DSH 设置中配置文本模型。'}
        </p>
      )}
      <div className="pd-compose">
        <small title={focus}>当前选中 · {focus}</small>
        <textarea
          aria-label="绘图需求"
          rows={3}
          maxLength={3000}
          ref={input}
          disabled={loading}
          placeholder="描述节点、连线或修改要求…"
          value={text}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit(text)
            }
          }}
        />
        <div className="pd-tools">
          <select
            aria-label="绘图模型"
            disabled={loading || !models.length}
            title={active?.title}
            value={active?.id ?? ''}
            onChange={(e) => pick(e.target.value)}
          >
            {!active && (
              <option value="" disabled>
                {models.length ? '选择模型' : '暂无可用模型'}
              </option>
            )}
            {models.map((m) => (
              <option value={m.id} key={m.id}>
                {m.title}
              </option>
            ))}
          </select>
          <button
            className="primary"
            aria-label="发送绘图需求"
            title="发送绘图需求"
            disabled={!enabled || !text.trim()}
            onClick={() => submit(text)}
          >
            <ArrowUp size={17} />
          </button>
        </div>
      </div>
      {context && (
        <Modal title="绘图上下文" close={() => open(false)}>
          <p>
            每轮包含当前画布的输入、规则代码、节点提示词、连线、分支条件、参数映射和最近对话。处置参数中的固定值已隐藏。不会读取业务记录、试跑数据或插件源码。
          </p>
          <p>
            下面的选择控制额外提供的接口与子流程。画布已引用的能力请保留勾选。新模型节点使用绘图所选模型，工作区工具需在节点中手动勾选。
          </p>
          <div className="st-actions">
            <button
              onClick={() => {
                choosePlugins(undefined)
                chooseFlows(undefined)
              }}
            >
              全部选中
            </button>
            <button
              onClick={() => {
                choosePlugins([])
                chooseFlows([])
              }}
            >
              全部清空
            </button>
          </div>
          {!!plugins.length && (
            <Multi
              name="已启用插件"
              items={plugins}
              value={included.map((p) => p.id)}
              change={choosePlugins}
            />
          )}
          {!!templates.length && (
            <Multi
              name="可引用的工作流模板"
              items={templates}
              value={chosen.map((t) => t.id)}
              change={chooseFlows}
            />
          )}
          <button className="primary" onClick={() => open(false)}>
            完成
          </button>
        </Modal>
      )}
    </section>
  )
}
