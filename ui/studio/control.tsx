import { useState } from 'react'
import { Plus, Send, Plug, Check, Activity, ShieldCheck } from 'lucide-react'
import {
  type Agent,
  type Row,
  type Source,
  type Query,
  blankInput,
  runStates,
  policies,
  completed,
} from '../../shared/platform'
import {
  Title,
  Box,
  useStudio,
  uid,
  Entry,
  Inputs,
  Modal,
  DataTable,
  Multi,
  Model,
  newModel,
  selectedModel,
  link,
  PolicySelect,
} from './common'
import { go, fmt } from '../common'

export function SourceDetail({ source, close }: { source: Source; close: () => void }) {
  const { data, save, busy } = useStudio()
  const [input, set] = useState(() =>
      process.env.AWARENESS_TEST_FIXTURES === '1'
        ? (source.example ?? blankInput(source.fields))
        : blankInput(source.fields)
    ),
    [key, id] = useState(uid)
  const [sec, period] = useState(data.schedules.find((s) => s.source === source.id)?.seconds ?? 0)
  return (
    <Modal title={source.title} close={close}>
      <span className="st-code">{source.topic}</span>
      <div className="st-tags">
        {Object.entries(source.fields).map(([k, f]) => (
          <small key={k}>
            {k} · {f.type}
            {f.optional ? ' · 可选' : ''}
          </small>
        ))}
      </div>
      <p>发布后会投递给所有已订阅此事件的应用，按各自配置处理。</p>
      <Entry name="事件编号">
        <input value={key} onChange={(e) => id(e.target.value)} />
      </Entry>
      <Inputs fields={source.fields} value={input} change={set} />
      <button
        className="primary"
        disabled={busy}
        onClick={async () => {
          const res = await save({ type: 'publishEvent', id: source.id, key, input })
          if (res) {
            close()
            link('runs')
          }
        }}
      >
        <Send size={16} />
        发布事件
      </button>
      {source.pollable && (
        <>
          <hr />
          <Entry name="采集间隔（秒，填 0 关闭）">
            <input type="number" value={sec} onChange={(e) => period(+e.target.value)} />
          </Entry>
          <button
            onClick={() => save({ type: 'schedule', id: source.id, seconds: sec }, '已更新采集计划')}
          >
            保存采集计划
          </button>
        </>
      )}
    </Modal>
  )
}
export function QueryDetail({ query, close }: { query: Query; close: () => void }) {
  const { save } = useStudio()
  const [input, set] = useState(blankInput(query.input ?? {})),
    [result, show] = useState<Row[]>()
  return (
    <Modal title={query.title} close={close}>
      <span className="st-code">{query.id}</span>
      <Box title="返回字段">
        {Object.entries(query.fields).map(([k, f]) => (
          <div className="st-row" key={k}>
            {f.title}
            <small>
              {k} · {f.type}
            </small>
          </div>
        ))}
      </Box>
      <Inputs fields={query.input ?? {}} value={input} change={set} />
      <button
        className="primary"
        onClick={async () => show(await save({ type: 'query', id: query.id, input }))}
      >
        执行查询
      </button>
      {result && <DataTable fields={query.fields} rows={result} />}
    </Modal>
  )
}
export function Agents() {
  const { data: d, save, busy } = useStudio()
  const [a, set] = useState<Agent>()
  const patch = (v: Partial<Agent>) => a && set({ ...a, ...v })
  const flows = [...d.catalog.workflows, ...d.flows]
  return (
    <>
      <Title title="智能体" sub="管理智能体模板。保存后，在应用配置中选用并发布订阅。">
        <button
          className="primary"
          onClick={() =>
            set({
              id: uid(),
              title: '新智能体',
              model: newModel(d),
              instructions: '根据影响等级选择授权流程',
              threshold: 2,
              topics: [],
              flows: [],
              queries: [],
              enabled: true,
            })
          }
        >
          <Plus size={16} />
          新建智能体
        </button>
      </Title>
      {!d.agents.length && (
        <Box>尚未配置智能体。{!d.runtime?.model && '请在 DSH 左下角的「设置 → 模型」中配置模型。'}</Box>
      )}
      <div className="st-grid">
        {d.agents.map((x) => (
          <Box
            key={x.id}
            title={x.title}
            extra={<span className="tag">{x.enabled ? '已启用' : '已暂停'}</span>}
          >
            <p>{x.instructions}</p>
            <small>模型 · {selectedModel(d, x.model)?.title ?? '原模型不可用'}</small>
            <div className="st-tags">
              {x.topics.map((t) => (
                <small key={t}>{t}</small>
              ))}
            </div>
            <b>
              {x.queries.length} 个查询 · {x.flows.length} 个流程
            </b>
            <div className="st-actions">
              <button onClick={() => set(x)}>编辑授权</button>
              <button onClick={() => save({ type: 'agent', agent: { ...x, enabled: !x.enabled } })}>
                {x.enabled ? '暂停' : '启用'}
              </button>
            </div>
          </Box>
        ))}
      </div>
      {a && (
        <Modal title="智能体配置" close={() => set(undefined)}>
          <Entry name="智能体名称">
            <input value={a.title} onChange={(e) => patch({ title: e.target.value })} />
          </Entry>
          <Model value={a.model} change={(model) => patch({ model })} />
          <Entry name="任务指令">
            <textarea
              rows={3}
              value={a.instructions}
              onChange={(e) => patch({ instructions: e.target.value })}
            />
          </Entry>
          <Entry name="执行影响阈值（0–3）">
            <input
              type="number"
              min={0}
              max={3}
              value={a.threshold}
              onChange={(e) => patch({ threshold: +e.target.value })}
            />
          </Entry>
          <Multi
            name="事件订阅"
            items={[
              ...d.catalog.sources.map((s) => ({ title: s.title, id: s.topic })),
              { title: '流程完成', id: completed },
            ]}
            value={a.topics}
            change={(topics) => patch({ topics })}
          />
          <Multi
            name="允许查询"
            items={d.catalog.queries}
            value={a.queries}
            change={(queries) => patch({ queries })}
          />
          <Multi
            name="允许启动的流程"
            items={flows}
            value={a.flows}
            change={(flows) => patch({ flows })}
          />
          <button
            disabled={busy || (a.enabled && !selectedModel(d, a.model))}
            className="primary"
            onClick={async () => {
              if (await save({ type: 'agent', agent: a }, '已保存智能体模板，请同步应用草稿后发布'))
                set(undefined)
            }}
          >
            保存智能体
          </button>
        </Modal>
      )}
    </>
  )
}
export function Runs() {
  const { data: d, save, busy } = useStudio()
  return (
    <>
      <Title title="运行诊断" sub="检查事件投递和工作流状态。应用任务在对应应用的「我的待办」中办理。" />
      <Box title="事件记录">
        {!d.events.length && <p>发布第一条事件后，可在这里查看投递结果。</p>}
        {d.events.map((e) => (
          <details key={e.id}>
            <summary>
              #{e.id}　{e.topic}　{fmt(e.at)}
            </summary>

            {d.jobs
              .filter((j) => j.event === e.id)
              .map((j) => (
                <div key={j.subscriber}>
                  {j.subscriber} ·{' '}
                  {j.status === 'done' ? '投递完成' : j.status === 'pending' ? '等待投递' : '投递失败'} ·{' '}
                  {j.attempt} 次 {j.error}
                  {j.status === 'failed' && (
                    <button
                      onClick={() => save({ type: 'retry', event: e.id, subscriber: j.subscriber })}
                    >
                      重试
                    </button>
                  )}
                </div>
              ))}
          </details>
        ))}
      </Box>
      {!d.runs.length && (
        <Box>
          <p>暂无运行记录</p>
          <button onClick={() => link('plugins', 'source')}>查看数据源</button>
        </Box>
      )}
      {d.runs.map((r) => (
        <Box
          key={r.id}
          title={r.title}
          extra={<span className={'st-pill ' + r.state}>{runStates[r.state]}</span>}
        >
          <small>
            {r.app && (
              <span className="app-small">
                {d.applications?.find((a) => a.id === r.app?.id)?.config.title ?? r.app.id} · v
                {r.app.version}
              </span>
            )}{' '}
            {r.engine === 'langgraph' && (
              <span className="app-small">LangGraph.js · 模型 {r.modelCalls ?? 0} 次</span>
            )}{' '}
            {fmt(r.updated)}　{r.event ? '事件 #' + r.event : '手动触发'}　{r.id}
          </small>
          {r.app && r.state === 'review' && (
            <button onClick={() => go('app/' + r.app!.id + '/inbox')}>前往应用待办</button>
          )}
          {!r.app && r.state === 'review' && (
            <div className="st-review">
              <strong>审批节点 · {r.todo[0].target}</strong>
              <pre>{JSON.stringify(r.todo[0].input, null, 2)}</pre>
              <div className="st-actions">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => save({ type: 'approve', id: r.id, yes: true }, '已处理审批')}
                >
                  <Check size={15} />
                  批准执行
                </button>
                <button disabled={busy} onClick={() => save({ type: 'approve', id: r.id, yes: false })}>
                  拒绝
                </button>
              </div>
            </div>
          )}
          {!!r.trace.length && (
            <details>
              <summary>{r.trace.at(-1) ?? '查看运行记录'}</summary>
              <ol>
                {r.trace.map((v, i) => (
                  <li key={i}>{v}</li>
                ))}
              </ol>
            </details>
          )}
        </Box>
      ))}
    </>
  )
}
export function Packages() {
  const { data: d, save } = useStudio()
  const [stop, select] = useState('')
  const impact = (id: string) =>
    (d.applications ?? []).flatMap((a) =>
      a.enabled && a.history[0]?.spec.plugins.includes(id) ? [a.history[0].spec.title] : []
    )
  return (
    <>
      <Title
        title="插件与授权"
        sub="管理本机插件能力。关闭扩展后，对应的订阅、动作和数据接口停止服务。"
      />
      <Box title="已加载的应用插件">
        <div className="st-tags">
          {d.runtime?.applications.map((app) => (
            <span className="tag" key={app.name}>
              {app.name} · v{app.version}
            </span>
          ))}
        </div>
        {!d.runtime?.applications.length && <p>暂无已发布的应用插件</p>}
        <small>
          执行引擎 · {d.runtime?.engine}　模型服务 · {d.runtime?.model ?? '未接入'}
        </small>
      </Box>
      <div className="st-grid">
        {d.packages.map((p) => (
          <Box key={p.id}>
            <div className="st-row">
              <span className="st-icon">
                <Plug size={18} />
              </span>
              <button
                role="switch"
                aria-checked={p.enabled}
                onClick={() =>
                  p.enabled && impact(p.id).length
                    ? select(p.id)
                    : save({ type: 'package', id: p.id, enabled: !p.enabled })
                }
              >
                {p.enabled ? '已启用' : '已停用'}
              </button>
            </div>
            <h2>
              {p.title} <small>v{p.version}</small>
            </h2>
            <p>{p.description}</p>
            {impact(p.id).length > 0 && <small>使用中 · {impact(p.id).join('、')}</small>}
            <details>
              <summary>查看能力</summary>
              {p.providers?.map((x) => (
                <p key={x.provider}>
                  {x.role} · {x.provider}
                </p>
              ))}
              {!!p.manifests?.length && (
                <details>
                  <summary>能力声明 · JSON Schema</summary>
                  <pre style={{ overflow: 'auto', maxHeight: 360, whiteSpace: 'pre-wrap' }}>
                    {JSON.stringify(p.manifests, null, 2)}
                  </pre>
                </details>
              )}
              {Object.entries(p.capabilities).map(([k, v]) =>
                v.length ? (
                  <p key={k}>
                    {k} · {v.join('、')}
                  </p>
                ) : null
              )}
            </details>
          </Box>
        ))}
      </div>
      {stop && (
        <Modal title="停用共享插件" close={() => select('')}>
          <p>使用此插件的应用将无法使用相关页面、订阅与任务。恢复插件后可重新使用。</p>
          <strong>{impact(stop).join('、')}</strong>
          <button
            disabled={!stop}
            onClick={async () => {
              if (await save({ type: 'package', id: stop, enabled: false })) select('')
            }}
          >
            确认停用
          </button>
        </Modal>
      )}
      <Box title="动作和工作流授权" extra={<ShieldCheck size={18} />}>
        <p>插件默认要求与这里的限制取更严格的一项。自动执行无法免除插件要求的审批。</p>
        {[...d.catalog.actions, ...d.catalog.workflows, ...d.flows].map((o) => (
          <div className="st-list" key={o.id}>
            <div>
              <b>{o.title}</b>
              <p>
                {o.id} · 默认{policies[o.policy]}
              </p>
            </div>
            <PolicySelect
              value={d.rules[o.id] ?? 'auto'}
              change={(policy) => save({ type: 'rule', id: o.id, policy })}
            />
          </div>
        ))}
      </Box>
      <Box title="平台操作记录" extra={<Activity size={18} />}>
        {d.audit.map((a, i) => (
          <p key={i}>
            {fmt(a.at)}　{a.message}
          </p>
        ))}
      </Box>
    </>
  )
}
