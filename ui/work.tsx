import { ArrowRight, ChevronRight, Plus, Timer } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  actions,
  current,
  done,
  kinds,
  levels,
  policyLabels,
  scenarios,
  type Action,
  type Scenario,
  type Service,
  type Task,
} from '../shared/model'
import {
  ActionBtn,
  Empty,
  Field,
  fmt,
  go,
  Heading,
  KV,
  Pager,
  Query,
  relative,
  Slide,
  Status,
  Tabs,
  Timeline,
  useApp,
  type Dialog,
} from './common'
import { SimBtn } from './home'

export function Simulate({ m }: { m: Dialog }) {
  const { s, cmd } = useApp()
  const [kind, setKind] = useState<Scenario>((m.view as Scenario) || 'release')
  const [service, choose] = useState(m.service || 'v4'),
    v = s.services.find((v) => v.id === service)!
  const [impact, risk] = useState(kind === 'report' ? 0 : 2)
  const [id, update] = useState('')
  const [version, ver] = useState(m.version || next(v)),
    [note, n] = useState('')
  const defaultNote = {
    release: '上线合作方批量导出功能，已有复核材料仅覆盖内部交付场景',
    issue: '收到本版本的新问题单，业务影响范围待核实',
    report: '已补齐本版本的业务复核记录，更新当前事项状态',
    wiki: '业务负责人修订了服务使用范围说明',
    kb: '知识库已同步最新交付说明',
  }[kind]
  function next(v: Service) {
    return v.version.replace(/\d+$/, (x) => String(Number(x) + 1))
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    cmd(
      {
        type: 'ingest',
        kind,
        service,
        impact,
        version,
        note: note.trim() || defaultNote,
        id: id.trim() || undefined,
      },
      true
    )
  }
  return (
    <Slide title="模拟业务事件">
      <form className="form" onSubmit={submit}>
        <div className="note">
          所有数据仅保存在本地。提交后，系统将自动匹配受影响的解决方案并唤醒感知 Agent。
        </div>
        <Field title="事件类型">
          <select
            value={kind}
            onChange={(e) => {
              const k = e.target.value as Scenario
              setKind(k)
              ver(k === 'release' ? next(v) : v.version)
              risk(k === 'report' ? 0 : 2)
              n('')
            }}
          >
            {Object.entries(scenarios).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field title="服务">
          <select
            value={service}
            onChange={(e) => {
              choose(e.target.value)
              const t = s.services.find((x) => x.id === e.target.value)!
              ver(kind === 'release' ? next(t) : t.version)
            }}
          >
            {s.services.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} · v{x.version}
              </option>
            ))}
          </select>
        </Field>
        <div className="subline">
          关联方案　
          {s.solutions
            .filter((x) => x.services.includes(service))
            .map((x) => x.name)
            .join('、')}
        </div>
        <div className="split">
          <Field title={kind === 'release' ? '新上线版本' : '对应版本'}>
            <input required value={version} onChange={(e) => ver(e.target.value)} />
          </Field>
          {!['wiki', 'kb'].includes(kind) && (
            <Field title="模拟业务影响">
              <select value={impact} onChange={(e) => risk(+e.target.value)}>
                {levels.map((x, i) => (
                  <option key={i} value={i}>
                    {x}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <Field title="事件说明">
          <textarea
            value={note}
            placeholder={defaultNote}
            onChange={(e) => n(e.target.value)}
            maxLength={500}
          />
        </Field>
        <Field title="来源编号（可选）">
          <input
            placeholder="自动生成 · 相同内容及编号将去重"
            value={id}
            onChange={(e) => update(e.target.value)}
          />
        </Field>
        {(!s.plugins[kind] || !s.plugins.agent) && (
          <div className="note warn">相关插件已暂停，请到插件管理确认运行状态。</div>
        )}
        <ActionBtn>提交模拟事件</ActionBtn>
      </form>
    </Slide>
  )
}

export function Events() {
  const { s, open, cmd } = useApp()
  const [q, query] = useState(''),
    [kind, setKind] = useState(''),
    [page, set] = useState(0)
  const rows = s.events.filter(
    (e) =>
      (!kind || e.kind === kind) &&
      (e.id + e.note + s.services.find((v) => v.id === e.service)?.name)
        .toLowerCase()
        .includes(q.toLowerCase())
  )
  return (
    <>
      <Heading title="事件中心" sub="按来源接收发版、问题、报告和业务知识变化">
        <button onClick={() => cmd({ type: 'auto', value: !s.auto })}>
          <Timer size={16} />
          {s.auto ? '关闭定时模拟' : '开启定时模拟'}
        </button>
        <SimBtn />
      </Heading>
      {s.auto && (
        <p className="note">定时模拟已开启，每 5 分钟生成一条发版记录。下次预计 {fmt(s.next)}。</p>
      )}
      <section className="card">
        <div className="toolbar">
          <Query
            q={q}
            set={(v) => {
              query(v)
              set(0)
            }}
            hint="搜索编号、服务或内容"
          />
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value)
              set(0)
            }}
          >
            <option value="">所有事件</option>
            {Object.entries(scenarios).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
          <small>共 {rows.length} 条</small>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>来源编号</th>
                <th>事件类型</th>
                <th>服务版本</th>
                <th>涉及方案</th>
                <th>处理结果</th>
                <th>接收时间</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(page * 12, page * 12 + 12).map((e) => (
                <tr key={e.id} onClick={() => open({ kind: 'event', id: e.id })}>
                  <td className="mono">{e.id}</td>
                  <td>{scenarios[e.kind]}</td>
                  <td>
                    {s.services.find((x) => x.id === e.service)?.name}　
                    <span className="muted">v{e.version}</span>
                  </td>
                  <td>{e.solutions.length}</td>
                  <td>
                    <Status state={e.outcome} />
                  </td>
                  <td>{fmt(e.at)}</td>
                  <td>
                    <ChevronRight size={16} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty />}
        <Pager page={page} set={set} limit={12} total={rows.length} />
      </section>
    </>
  )
}
export function InfoSlide({ m }: { m: Dialog }) {
  const { s, open } = useApp(),
    ev = m.kind === 'event' ? s.events.find((x) => x.id === m.id) : undefined,
    l = s.logs.find((x) => x.id === m.id)
  const ids = ev?.solutions || (l?.sid ? [l.sid] : [])
  return (
    <Slide title={ev ? '事件详情' : '操作记录'}>
      <div className="note">
        <b>{ev ? scenarios[ev.kind] : l?.title}</b>
        <p>{ev?.note || l?.detail}</p>
      </div>
      <KV label="编号">{m.id}</KV>
      <KV label="时间">{fmt(ev?.at || l?.at || 0, true)}</KV>
      {ev && (
        <>
          <KV label="数据源">{kinds[ev.kind]}</KV>
          <KV label="服务">
            {s.services.find((x) => x.id === ev.service)?.name} · v{ev.version}
          </KV>
          <KV label="处理结果">
            <Status state={ev.outcome} />
          </KV>
        </>
      )}
      {ids.map((id) => (
        <button
          className="rowaction"
          key={id}
          onClick={() => {
            go('solution/' + id)
            open(null)
          }}
        >
          {s.solutions.find((x) => x.id === id)?.name}
          <ArrowRight size={15} />
        </button>
      ))}
    </Slide>
  )
}
export function TaskTable({ rows }: { rows: Task[] }) {
  const { s, open } = useApp()
  if (!rows.length) return <Empty text="暂无处置任务" />
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>任务编号</th>
            <th>处置流程</th>
            <th>解决方案</th>
            <th>任务状态</th>
            <th>负责人</th>
            <th>最近更新</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} onClick={() => open({ kind: 'task', id: t.id })}>
              <td className="mono">{t.id}</td>
              <td>{kinds[t.action]}</td>
              <td>{s.solutions.find((x) => x.id === t.sid)?.name}</td>
              <td>
                <Status state={t.state} />
              </td>
              <td>{t.state === '待审批' ? t.assignee : t.owner}</td>
              <td>{relative(t.changed)}</td>
              <td>
                <ChevronRight size={16} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function Tasks({ filter }: { filter?: string }) {
  const { front } = useApp()
  const { s, open } = useApp()
  const [state, set] = useState(filter || '全部'),
    [q, query] = useState(''),
    [page, p] = useState(0)
  const rows = s.tasks.filter(
    (t) =>
      (state === '全部' ||
        (state === '未结束' && !done(t)) ||
        (state === '已结束' && done(t)) ||
        state === t.state) &&
      (
        t.id +
        t.owner +
        t.assignee +
        kinds[t.action] +
        (t.external || '') +
        s.solutions.find((x) => x.id === t.sid)?.name
      )
        .toLowerCase()
        .includes(q.toLowerCase())
  )
  return (
    <>
      <Heading title="处置任务" sub="跟进 Agent 建议、人工审批和模拟受理回执">
        {!front && (
          <button className="primary" onClick={() => open({ kind: 'create' })}>
            <Plus size={17} />
            新建任务
          </button>
        )}
      </Heading>
      <section className="card">
        <div className="toolbar">
          <Tabs
            items={['全部', '待审批', '办理中', '待核实', '未结束', '已结束']}
            active={state}
            set={(x) => {
              set(x)
              p(0)
            }}
          />
          <Query
            q={q}
            set={(x) => {
              query(x)
              p(0)
            }}
            hint="搜索任务、方案或负责人"
          />
        </div>
        <TaskTable rows={rows.slice(page * 10, page * 10 + 10)} />
        <Pager page={page} set={p} total={rows.length} limit={10} />
      </section>
    </>
  )
}
export function TaskSlide({ id }: { id: string }) {
  const { s, open, cmd } = useApp(),
    t = s.tasks.find((t) => t.id === id)!
  const sol = s.solutions.find((x) => x.id === t.sid)!,
    v = s.services.find((x) => x.id === t.service)!
  const act = (op: string) => cmd({ type: 'task', op, id, assignee: t.assignee })
  return (
    <Slide title={'任务详情 · ' + id}>
      <div className="sectiontitle">
        <h2>{kinds[t.action]}</h2>
        <Status state={t.state} />
      </div>
      <button
        className="rowaction"
        onClick={() => {
          go('solution/' + sol.id)
          open(null)
        }}
      >
        {sol.name}
        <ArrowRight size={15} />
      </button>
      <KV label="服务版本">
        {v.name} · v{t.version}
      </KV>
      <KV label="任务负责人">{t.owner}</KV>
      <KV label="提交策略">{t.application ? '需要审批' : policyLabels[t.policy]}</KV>
      {t.application && (
        <KV label="应用来源">
          安全风险看护 v{t.application.version} · {t.application.operation}
        </KV>
      )}
      <KV label="外部受理">
        {t.state === '待核实' ? '回复丢失，需核实' : t.external || '尚未提交'} · 模拟
      </KV>
      {t.flowVer > 0 && (
        <KV label="流程">
          风险跟进 v{t.flowVer} · {t.run}
        </KV>
      )}
      {t.state === '待审批' && (
        <>
          <KV label="当前审批人">{t.assignee}</KV>
          <KV label="转交时间">{fmt(t.due, true)}</KV>
        </>
      )}
      {v.version !== t.version && (
        <div className="note warn">当前服务为 v{v.version}。本任务仍按原版本跟踪。</div>
      )}
      <div className="note">
        <b>处置依据</b>
        <p>{t.reason}</p>
      </div>
      <h3>任务时间线</h3>
      <Timeline rows={t.timeline} />
      <div className="buttons rowend">
        {t.state === '待审批' && (
          <>
            <button onClick={() => act('reject')}>拒绝</button>
            <button className="primary" onClick={() => act('approve')}>
              通过审批
            </button>
          </>
        )}
        {t.state === '办理中' && (
          <button className="primary" onClick={() => act('complete')}>
            模拟办结
          </button>
        )}
        {t.state === '受阻' && (
          <button
            onClick={() => {
              go('solution/' + sol.id)
              open(null)
            }}
          >
            检查方案权限
          </button>
        )}
        {t.state === '人工待办' && <button onClick={() => act('claim')}>人工接手</button>}
        {t.state === '待核实' && (
          <button className="primary" onClick={() => act('reconcile')}>
            模拟查单
          </button>
        )}
        {!done(t) && t.state !== '待核实' && <button onClick={() => act('cancel')}>取消任务</button>}
        {t.state === '已完成' && (
          <button
            className="primary"
            onClick={() => open({ kind: 'simulate', view: 'report', service: v.id, version: t.version })}
          >
            补交复核报告
          </button>
        )}
      </div>
    </Slide>
  )
}
export function Create({ m }: { m: Dialog }) {
  const { s, cmd } = useApp()
  const [sid, choose] = useState(m.sid || 'S105'),
    sol = s.solutions.find((x) => x.id === sid)!
  const [service, chooseV] = useState(sol.services[0]),
    [action, set] = useState<Action>('material')
  const run = m.kind === 'run'
  return (
    <Slide title={run ? '运行已发布流程' : '新建任务'}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          cmd({ type: run ? 'run' : 'create', sid, service, action, rev: sol.revision }, true)
        }}
      >
        <Field title="解决方案">
          <select
            value={sid}
            onChange={(e) => {
              choose(e.target.value)
              chooseV(s.solutions.find((x) => x.id === e.target.value)!.services[0])
            }}
          >
            {s.solutions.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field title="服务版本">
          <select value={service} onChange={(e) => chooseV(e.target.value)}>
            {s.services
              .filter((v) => sol.services.includes(v.id))
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · v{v.version}
                </option>
              ))}
          </select>
        </Field>
        {!run && (
          <Field title="处置流程">
            <select value={action} onChange={(e) => set(e.target.value as Action)}>
              {actions.map((a) => (
                <option key={a} value={a}>
                  {kinds[a]}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="note">
          {current(sol).reason}
          <p>本次仅在本地模拟提交。已存在的同一事项将沿用原任务。</p>
        </div>
        <ActionBtn>{run ? '运行 v' + s.graphs[0].version : '创建任务'}</ActionBtn>
      </form>
    </Slide>
  )
}
