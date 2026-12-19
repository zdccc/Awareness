import {
  ArrowRight,
  Bot,
  Check,
  ChevronLeft,
  Eye,
  FileText,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Tags,
} from 'lucide-react'
import { useState } from 'react'
import {
  actions,
  type Assessment,
  current,
  done,
  kinds,
  policy,
  policyLabels,
  sev,
  type Solution,
} from '../shared/model'
import { fmt, go, Heading, Risk, Status, Stream, Tabs, useApp } from './common'
import { TraceLink } from './harness'
import { TaskTable } from './work'

function Evidence({ a }: { a: Assessment }) {
  return (
    <div className="evidence">
      {a.refs.map((x, i) => (
        <div key={i}>
          <FileText size={18} />
          <div>
            <strong>
              {x.source}　<span className="mono">{x.ref}</span>
            </strong>
            <p>{x.detail}</p>
          </div>
        </div>
      ))}
    </div>
  )
}
export function Detail({ sol }: { sol: Solution }) {
  const { s, open, cmd, busy, front } = useApp(),
    a = current(sol),
    prev = sol.history.find((x) => x.state === '已确认')
  const tasks = s.tasks.filter((t) => t.sid === sol.id)
  const [tab, setTab] = useState('服务清单')
  const [tag, setTag] = useState('')
  const waiting = s.pending.includes(sol.id)
  const change = (t: string, add: boolean) =>
    cmd({ type: 'tag', sid: sol.id, rev: sol.revision, tag: t, add })
  return (
    <>
      <button className="bare back" onClick={() => go('solutions')}>
        <ChevronLeft size={15} />
        全部解决方案
      </button>
      <Heading
        title={sol.name}
        sub={sol.id + '　·　负责人 ' + sol.owner + '　·　' + sol.services.length + ' 项服务'}
      >
        {!front && (
          <button onClick={() => open({ kind: 'create', sid: sol.id })}>
            <Plus size={16} />
            新建任务
          </button>
        )}
        <button className="primary" disabled={busy} onClick={() => cmd({ type: 'assess', sid: sol.id })}>
          <RefreshCw size={15} />
          重新研判
        </button>
      </Heading>
      <div className="grid2">
        <section className="card inner detailScore">
          <div className="sectiontitle">
            <h2>
              <Bot size={20} />
              Agent 综合研判
            </h2>
            <small>
              {fmt(a.at, true)} · {a.trigger}
            </small>
          </div>
          {waiting && <div className="note warn">最新变化等待研判，以下为上次结果。</div>}
          <div className="score">
            <div>
              <small>风险等级</small>
              <Risk level={a.level} />
            </div>
            <div>
              <small>确认状态</small>
              <Status state={a.state} />
            </div>
            <div>
              <small>处置优先级</small>
              <b className={'prio ' + a.priority}>{a.priority}</b>
            </div>
            <div>
              <small>未结束任务</small>
              <b>{tasks.filter((t) => !done(t)).length}</b>
            </div>
          </div>
          <p>{a.reason}</p>
          {a.gap && <div className="note warn">{a.gap}</div>}
          <div className="sectiontitle">
            <small>上次确认　{prev ? sev(prev.level) + ' · ' + fmt(prev.at) : '暂无'}</small>
            <div className="buttons">
              <TraceLink a={a} />
              <button onClick={() => setTab('研判依据')}>
                <Eye size={15} />
                查看依据
              </button>
              {a.state === '暂定' && !waiting && (
                <button disabled={busy} onClick={() => cmd({ type: 'confirm', sid: sol.id, at: a.at })}>
                  <Check size={16} />
                  确认等级
                </button>
              )}
            </div>
          </div>
        </section>
        <section className="card inner">
          <div className="sectiontitle">
            <h2>
              <Tags size={18} />
              业务标签
            </h2>
            <small>仅本方案生效</small>
          </div>
          <div className="labels">
            {sol.tags.map((t) => (
              <button key={t} onClick={() => change(t, false)} title={'移除 ' + t}>
                {t}　×
              </button>
            ))}
          </div>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault()
              if (tag.trim()) {
                change(tag.trim(), true)
                setTag('')
              }
            }}
          >
            <input
              value={tag}
              list="labels"
              maxLength={16}
              placeholder="选择或输入新标签"
              onChange={(e) => setTag(e.target.value)}
            />
            <button disabled={!tag.trim() || busy}>
              <Plus size={14} />
              添加
            </button>
            <datalist id="labels">
              {Array.from(new Set([...s.rules.map((r) => r.tag), ...s.solutions.flatMap((x) => x.tags)]))
                .filter((t) => !sol.tags.includes(t))
                .map((t) => (
                  <option key={t}>{t}</option>
                ))}
            </datalist>
          </form>
          <div className="divider" />
          <h3>研判规则影响</h3>
          {a.rules.length ? (
            a.rules.map((t) => (
              <p key={t} className="ruleline">
                <ShieldCheck size={15} />
                {t}
              </p>
            ))
          ) : (
            <p>使用通用研判规则</p>
          )}
          {!front && (
            <button className="more" onClick={() => go('rules')}>
              管理研判策略 <ArrowRight size={14} />
            </button>
          )}
        </section>
      </div>
      <section className="card">
        <div className="toolbar">
          <Tabs
            items={['服务清单', '研判依据', '处置任务', '提交权限', '研判历史', '动态记录'].filter(
              (x) => !front || x !== '提交权限'
            )}
            active={tab}
            set={setTab}
          />
        </div>
        {tab === '服务清单' && (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>服务名称</th>
                  <th>当前版本</th>
                  <th>发版电子流</th>
                  <th>材料状态</th>
                  <th>业务摘要</th>
                  {!front && <th>操作</th>}
                </tr>
              </thead>
              <tbody>
                {sol.services.map((id) => {
                  const v = s.services.find((x) => x.id === id)!
                  return (
                    <tr key={id}>
                      <td>
                        <div className="withIcon">
                          <Server size={15} />
                          {v.name}
                        </div>
                      </td>
                      <td>v{v.version}</td>
                      <td>{v.ref}</td>
                      <td>
                        <Status state={v.missing ? '待核实' : '已确认'} />
                      </td>
                      <td className="wrap">{v.change}</td>
                      {!front && (
                        <td>
                          <button
                            className="more"
                            onClick={() => open({ kind: 'simulate', service: v.id })}
                          >
                            模拟事件
                          </button>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {tab === '提交权限' && (
          <>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>处置流程</th>
                    <th>默认策略</th>
                    <th>本方案限制</th>
                    <th>最终权限</th>
                  </tr>
                </thead>
                <tbody>
                  {actions.map((action) => (
                    <tr key={action}>
                      <td>{kinds[action]}</td>
                      <td>{policyLabels[s.policies[action]]}</td>
                      <td>
                        <select
                          aria-label={kinds[action] + '限制'}
                          disabled={busy}
                          value={sol.restrictions?.[action] || 'inherit'}
                          onChange={(e) =>
                            cmd({
                              type: 'scope',
                              sid: sol.id,
                              rev: sol.revision,
                              action,
                              value: e.target.value,
                            })
                          }
                        >
                          <option value="inherit">沿用默认策略</option>
                          <option value="review">至少人工审批</option>
                          <option value="deny">禁止提交</option>
                        </select>
                      </td>
                      <td>
                        <b>{policyLabels[policy(s, sol, action)]}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="inner">
              综合默认策略、本方案限制和命中标签，执行最严格的权限。修改后将重新研判，原有未提交的申请失效。
            </p>
          </>
        )}
        {tab === '处置任务' && <TaskTable rows={tasks} />}
        {tab === '研判依据' && <Evidence a={a} />}
        {tab === '动态记录' && <Stream rows={s.logs.filter((l) => l.sid === sol.id)} />}
        {tab === '研判历史' && (
          <div className="history">
            {sol.history.slice(0, 50).map((h, i) => (
              <details key={i}>
                <summary>
                  <span>{fmt(h.at, true)}</span>
                  <Risk level={h.level} />
                  <Status state={h.state} />
                  <b>{h.trigger}</b>
                  <span>{h.tags.join(' / ')}</span>
                </summary>
                <p>
                  {h.reason} {h.gap}
                </p>
                <p>{h.rules.join('；')}</p>
                <TraceLink a={h} />
                <Evidence a={h} />
              </details>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
