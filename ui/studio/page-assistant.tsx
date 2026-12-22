import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Sparkles,
  ArrowUp,
  Layers3,
  RotateCcw,
  RefreshCw,
  SlidersHorizontal,
  LoaderCircle,
  PanelsTopLeft,
  WandSparkles,
  Maximize2,
  PenLine,
} from 'lucide-react'
import { effectivePolicy, type Page } from '../../shared/platform'
import { designPlugins, type DesignAnswer, type DesignMessage } from '../../shared/page-design'
import { api, Modal, Multi, newModel, useStudio } from './common'
import './page-assistant.css'

type Turn = DesignMessage & { snapshot?: Page }
const recommendation =
  '请根据当前工作流和插件推荐一套页面并直接生成。突出关键指标、数据明细和处置结果，使用真实接口，不编造业务数据。'
export function PageAssistant({
  page,
  visible,
  change,
  loading,
  lock,
  expand,
  manual,
  children,
}: {
  page: Page
  visible: boolean
  change: (p: Page) => void
  loading: boolean
  lock: (v: boolean) => void
  expand: () => void
  manual: () => void
  children: ReactNode
}) {
  const { data: d, busy } = useStudio()
  const [choice, pick] = useState('')
  const [context, showContext] = useState(false)
  const [flowIds, setFlows] = useState<string[]>()
  const [pluginIds, setPlugins] = useState<string[]>()
  const [text, write] = useState('')
  const [turns, update] = useState<Turn[]>([])
  const [error, fail] = useState('')
  const [revision, refresh] = useState(0)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const models = d.runtime?.models ?? []
  const model = choice || newModel(d)
  const selected = models.find((m) => m.id === model)
  const plugins = designPlugins(d.packages)
  const flows = d.flows.filter((f) => effectivePolicy(f.policy, d.rules[f.id]) !== 'deny')
  const included = plugins.filter((p) => !pluginIds || pluginIds.includes(p.id))
  const chosen = flows.filter((f) => !flowIds || flowIds.includes(f.id))
  const queries = included.flatMap((p) => p.capabilities.queries)
  const buttons = page.widgets.filter((w) =>
    d.catalog.views.some((v) => v.id === w.view && v.kind === 'button')
  ).length
  const enabled = !!selected && !busy && !loading && !!page.title.trim()
  const topic = chosen[0]?.title ?? included[0]?.title
  const starters = [
    queries.length ? '展示关键指标和数据分布' : '为这个页面写一段使用说明',
    chosen.length ? '围绕工作流设计值班看板' : '生成一个简洁的数据看板',
    included.some((p) => p.capabilities.workflows.length) ? '增加处置回执明细' : '把重要信息放在首屏',
  ]
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, loading, error, visible])
  async function submit(prompt: string) {
    if (!prompt.trim() || !enabled) return
    const history = turns.slice(-10).map(({ role, text }) => ({ role, text }))
    const user: Turn = { role: 'user', text: prompt.trim() }
    fail('')
    lock(true)
    write('')
    update([...turns, user])
    try {
      const request = {
        type: 'pageDesign',
        model,
        prompt: user.text,
        page,
        history,
        plugins: included.map((p) => p.id),
        flows: chosen.map((f) => f.id),
      }
      while (history.length && new Blob([JSON.stringify(request)]).size > 64000) history.shift()
      const result = await api<DesignAnswer>(request)
      const next = [
        ...turns,
        user,
        { role: 'assistant' as const, text: result.reply, snapshot: result.page },
      ]
      update(next)
      if (result.page) change(result.page)
    } catch (e) {
      update(turns)
      write(prompt)
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  if (!visible) return null
  return (
    <div className="pd-work">
      <section className="card pd-chat" aria-label="页面设计对话">
        <div className="pd-top">
          <Sparkles size={17} />
          <h2>页面助手</h2>
          <button
            className="bare"
            disabled={loading}
            onClick={() => showContext(true)}
            aria-label="选择上下文"
          >
            <SlidersHorizontal size={14} />
            上下文
          </button>
        </div>
        <button
          className="pd-context"
          disabled={loading}
          onClick={() => showContext(true)}
          title={[...chosen, ...included].map((p) => p.title).join('、')}
        >
          <Layers3 size={14} />
          {chosen.length} 个工作流 · {included.length} 个插件 · {queries.length} 个查询
        </button>
        <div className="pd-log" ref={log} role="log" aria-live="polite">
          {!turns.length && (
            <div className="pd-intro">
              <strong>{page.widgets.length ? '想怎样调整这个页面？' : '想在页面上看到什么？'}</strong>
              <p>
                {page.widgets.length
                  ? '描述要修改的部分，我会参考当前布局和数据绑定。'
                  : topic
                    ? '我会结合「' +
                      topic +
                      '」' +
                      (chosen.length + included.length > 1 ? '等已选能力' : '') +
                      '，推荐布局并绑定数据。'
                    : '描述页面用途，或先在插件管理中接入数据。'}
              </p>
              <button
                className="primary"
                disabled={!enabled}
                onClick={() =>
                  submit(
                    text.trim() ||
                      (page.widgets.length
                        ? '基于当前页面做一次布局优化，保留现有组件与数据绑定。'
                        : recommendation)
                  )
                }
              >
                <WandSparkles size={16} />
                {page.widgets.length ? '一键优化' : '一键生成'}
              </button>
              <small>也可以从这些需求开始</small>
              {starters.map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    write((before) => [before, t].filter(Boolean).join('，').slice(0, 3000))
                    input.current?.focus()
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
          {turns.map((turn, i) => (
            <div className={'pd-turn ' + turn.role} key={i}>
              <p>{turn.text}</p>
              {turn.snapshot && (
                <button
                  className="bare"
                  disabled={loading || turn.snapshot === page}
                  onClick={() => {
                    change(turn.snapshot!)
                    update([
                      ...turns,
                      {
                        role: 'assistant',
                        text:
                          '已恢复到第 ' +
                          turns.slice(0, i + 1).filter((t) => t.role === 'user').length +
                          ' 轮的设计。',
                      },
                    ])
                    fail('')
                  }}
                >
                  <RotateCcw size={13} />
                  {turn.snapshot === page ? '当前设计' : '恢复此版'}
                </button>
              )}
            </div>
          ))}
          {loading && (
            <p className="pd-wait">
              <LoaderCircle size={15} />
              正在设计页面…
            </p>
          )}
          {error && (
            <p className="note warn" role="alert">
              {error}
            </p>
          )}
        </div>
        {!selected && (
          <p className="note warn">
            {models.length ? '请选择可用模型。' : '请在 DSH 设置中配置模型，或使用手动编辑。'}
          </p>
        )}
        <div className="pd-compose">
          <textarea
            aria-label="页面需求"
            placeholder="描述页面需求，或继续调整布局…"
            rows={3}
            maxLength={3000}
            value={text}
            ref={input}
            disabled={loading}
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
              aria-label="设计模型"
              disabled={loading || !models.length}
              value={selected?.id ?? ''}
              title={selected?.title}
              onChange={(e) => pick(e.target.value)}
            >
              {!selected && (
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
              aria-label="发送需求"
              title="发送需求"
              disabled={!enabled || !text.trim()}
              onClick={() => submit(text)}
            >
              <ArrowUp size={17} />
            </button>
          </div>
        </div>
      </section>
      <section className="pd-preview" aria-label="效果预览">
        <div className="pd-top">
          <PanelsTopLeft size={17} />
          <h2>效果预览</h2>
          {!!page.widgets.length && (
            <small>{buttons ? buttons + ' 个流程按钮 · 预览禁用' : '只读展示'}</small>
          )}
          <span className="spacer" />
          <button
            className="bare"
            title="刷新预览"
            disabled={loading || !page.widgets.length}
            onClick={() => refresh(revision + 1)}
          >
            <RefreshCw size={15} />
          </button>
          <button
            className="bare"
            title="全屏预览"
            disabled={loading || !page.widgets.length}
            onClick={expand}
          >
            <Maximize2 size={15} />
          </button>
        </div>
        <div className="pd-content">
          <label className="pd-name">
            <input
              aria-label="页面名称"
              value={page.title}
              maxLength={80}
              disabled={loading}
              placeholder="填写页面名称"
              onChange={(e) => change({ ...page, title: e.target.value })}
            />
            <PenLine size={14} />
          </label>
          {!page.widgets.length ? (
            <div className="pd-empty">
              <div className="pd-sample" aria-hidden="true">
                <span />
                <span />
                <span />
                <div>
                  {[32, 62, 45, 83, 53, 74, 97].map((height, i) => (
                    <i key={i} style={{ height: height + '%' }} />
                  ))}
                </div>
                <div>
                  <b />
                  <b />
                  <b />
                  <b />
                </div>
              </div>
              <strong>{loading ? '正在生成预览…' : '生成后在这里预览页面'}</strong>
              <p>预览读取实际数据，不会执行工作流。</p>
              <button className="bare" onClick={manual} disabled={loading}>
                手动添加组件
              </button>
            </div>
          ) : (
            <div key={revision}>{children}</div>
          )}
        </div>
      </section>
      {context && (
        <Modal title="设计上下文" close={() => showContext(false)}>
          <p>
            每轮发送所选工作流的输入、节点和步骤，以及插件的查询、事件和处置接口。模型还会参考当前页面和最近对话。查询记录、工作流代码和节点提示词不参与页面设计。
          </p>
          <div className="st-actions">
            <button
              onClick={() => {
                setPlugins(undefined)
                setFlows(undefined)
              }}
            >
              全部选中
            </button>
            <button
              onClick={() => {
                setPlugins([])
                setFlows([])
              }}
            >
              全部清空
            </button>
          </div>
          {!!flows.length && (
            <Multi name="工作流模板" items={flows} value={chosen.map((f) => f.id)} change={setFlows} />
          )}
          {!!plugins.length && (
            <Multi
              name="已启用插件"
              items={plugins}
              value={included.map((p) => p.id)}
              change={setPlugins}
            />
          )}
          {!flows.length && !plugins.length && <p>尚未接入业务插件或保存工作流模板。</p>}
          <button className="primary" onClick={() => showContext(false)}>
            完成
          </button>
        </Modal>
      )}
    </div>
  )
}
