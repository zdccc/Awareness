import {
  Activity,
  ArrowRight,
  Blocks,
  Bot,
  CheckCircle2,
  ChevronRight,
  Database,
  LoaderCircle,
  Network,
  Play,
  Server,
  ShieldCheck,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Assessment, RuntimeInfo, SessionSummary, State } from '../shared/model'
import { Heading, Risk, useApp, Status, Slide, KV, Pager, fmt, go } from './common'
import { SimBtn } from './home'

function traces(s: State) {
  const rows = s.solutions.flatMap((sol) =>
    sol.history.flatMap((a) => (a.harness && a.trigger !== '人工确认' ? [{ sol, a, h: a.harness }] : []))
  )
  return rows.sort((a, b) => b.a.at - a.a.at)
}
const toolNames: Record<string, string> = {
  read_solution: '读取方案清单与当前版本',
  read_records: '核对问题单与报告',
  read_knowledge: '查询业务知识',
  submit_assessment: '提交研判与跟进建议',
}
export function TraceLink({ a }: { a: Assessment }) {
  const { open } = useApp()
  return a.harness ? (
    <button className="more" onClick={() => open({ kind: 'session', id: a.harness!.sessionId })}>
      <Activity size={16} />
      查看 Harness 会话
      <ChevronRight size={14} />
    </button>
  ) : null
}
export function Runtime({ info }: { info?: RuntimeInfo }) {
  const { s, open, cmd, busy } = useApp(),
    rows = traces(s)
  const [page, set] = useState(0),
    [sid, choose] = useState('S105')
  const services = [
    {
      name: 'Web Server',
      sub: 'Harness 官方 HTTP 服务',
      icon: Server,
      online: info?.webServer === '@deepseek-ai/dsh-host-webserver',
    },
    {
      name: '访问认证',
      sub: 'Harness Connection · Token',
      icon: ShieldCheck,
      online: info?.authenticatedApi,
    },
    {
      name: 'Web 工作台',
      sub: '@awareness/web',
      icon: Network,
      online: info?.clients?.includes('@awareness/web'),
    },
    { name: 'Agent Loop', sub: '多轮研判与工具调用', icon: Bot, online: info?.agentLoop },
    { name: 'Session', sub: 'SQLite 会话持久化', icon: Database, online: info?.sessions },
    { name: 'Tool Registry', sub: '原生工具注册与分发', icon: Blocks, online: info?.tools },
  ]
  const enabled = s.plugins.agent && s.plugins.inventory
  return (
    <>
      <Heading title="Harness 运行中心" sub="查看宿主状态、研判会话和实际工具调用。">
        <button onClick={() => go('plugins')}>
          <Network size={16} />
          插件管理
        </button>
        <SimBtn />
      </Heading>
      <section className="card inner runtime">
        <div className="sectiontitle">
          <h2>
            <Workflow size={20} />
            DeepSeek Harness <small>{info?.version}</small>
          </h2>
          <span className="tag">Profile · {info?.profile ?? '连接中'}</span>
        </div>
        <div className="catalog">
          {services.map(({ name, sub, icon: I, online }) => (
            <div key={name} className="module">
              <span className="iconTile">
                <I size={19} />
              </span>
              <div>
                <strong>{name}</strong>
                <small>{sub}</small>
              </div>
              <Status state={online ? '已启用' : '待核实'} />
            </div>
          ))}
        </div>
        <p>
          本地模拟模型　<span className="mono">awareness-mock / local-v1</span>　·　会话、Agent Loop
          与工具由 Harness 执行。业务数据和外部回执为模拟数据。
        </p>
      </section>
      <section className="card block">
        <div className="toolbar">
          <h2>
            研判会话 <small>{rows.length} 次</small>
          </h2>
          <div className="spacer" />
          <select aria-label="发起研判的方案" value={sid} onChange={(e) => choose(e.target.value)}>
            {s.solutions.map((sol) => (
              <option key={sol.id} value={sol.id}>
                {sol.name}
              </option>
            ))}
          </select>
          <button
            className="primary"
            disabled={!enabled || !info?.agentLoop || busy}
            onClick={() => {
              set(0)
              cmd({ type: 'assess', sid })
            }}
          >
            <Play size={14} />
            发起研判
          </button>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>解决方案</th>
                <th>触发来源</th>
                <th>研判结果</th>
                <th>工具调用</th>
                <th>建议</th>
                <th>用时</th>
                <th>开始时间</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(10 * page, 10 * page + 10).map(({ sol, a, h }) => (
                <tr key={h.sessionId} onClick={() => open({ kind: 'session', id: h.sessionId })}>
                  <td>{sol.name}</td>
                  <td>{a.trigger}</td>
                  <td>
                    <Risk level={a.level} />
                  </td>
                  <td>{h.tools.length} 次</td>
                  <td>{h.plan === 'follow-up' ? '建议跟进' : '继续观察'}</td>
                  <td>{h.elapsedMs} ms</td>
                  <td>{fmt(a.at)}</td>
                  <td>
                    <ChevronRight size={15} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <div className="empty">
            <Activity size={26} />
            {enabled
              ? '选择方案并发起研判，首次完成后可查看会话记录。'
              : '请先启用感知 Agent 和解决方案清单。'}
          </div>
        )}
        <Pager total={rows.length} page={page} limit={10} set={set} />
      </section>
      <p className="runtimeHint">
        此处只展示由 Harness
        执行且已写入业务记录的会话。预置历史与旧版研判不计入。高风险研判可能触发已发布的工作流。
      </p>
    </>
  )
}
export function SessionSlide({ id }: { id: string }) {
  const { s, open } = useApp(),
    row = traces(s).find((r) => r.h.sessionId === id)!
  const [record, show] = useState<SessionSummary>(),
    [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/sessions/' + encodeURIComponent(id), { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error()
        show(await r.json())
      })
      .catch(() => {
        if (!controller.signal.aborted) failed(true)
      })
    return () => controller.abort()
  }, [id])
  return (
    <Slide title="Harness 会话详情">
      <button
        className="rowaction"
        onClick={() => {
          go('solution/' + row.sol.id)
          open(null)
        }}
      >
        {row.sol.name}
        <ArrowRight size={16} />
      </button>
      <KV label="会话编号">
        <span className="mono">{id}</span>
      </KV>
      <KV label="触发来源">
        {row.a.trigger} · {fmt(row.a.at, true)}
      </KV>
      <KV label="模型适配器">
        {row.h.provider} / {row.h.model}
      </KV>
      <KV label="研判结论">
        <Risk level={row.a.level} />　{row.a.priority} ·{' '}
        {row.h.plan === 'follow-up' ? '建议跟进' : '继续观察'}
      </KV>
      <div className="note">
        {row.a.reason}
        <p>{row.a.gap}</p>
      </div>
      <h3>会话存储中的执行记录</h3>
      {error ? (
        <p className="note warn">无法读取原始会话，业务记录仍可查看。</p>
      ) : !record ? (
        <LoaderCircle size={18} />
      ) : (
        <>
          <KV label="运行状态">
            {record.completed ? '本轮已结束' : '未结束'} · {record.modelSteps} 次模型响应
          </KV>
          <KV label="工具调用">
            {record.tools.length} 次调用 · {record.results} 条结果 · {record.errors} 次错误
          </KV>
          <div className="execution">
            {record.tools.map((key, i) => (
              <div key={i}>
                <span>{i + 1}</span>
                <div>
                  {toolNames[key] || key}
                  <small>{key}</small>
                </div>
              </div>
            ))}
          </div>
          {record.completed && record.results === record.tools.length && !record.errors && (
            <p className="ruleline">
              <CheckCircle2 size={16} />
              已从 DeepSeek Harness 的 SQLite 会话库读取
            </p>
          )}
        </>
      )}
    </Slide>
  )
}
