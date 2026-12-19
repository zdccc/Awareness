import {
  Activity,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  ClipboardList,
  RadioTower,
  ShieldAlert,
  X,
  Zap,
} from 'lucide-react'
import { useId, useState } from 'react'
import { type State, colors, current, day, done, levels } from '../shared/model'
import {
  CardHead,
  Empty,
  Heading,
  IconTile,
  More,
  Pager,
  Query,
  Risk,
  Stream,
  fmt,
  go,
  relative,
  useApp,
} from './common'

function path(points: number[][]) {
  return points
    .map(([x, y], i) => {
      if (!i) return 'M' + x + ' ' + y
      const [a, b] = points[i - 1]!,
        p = points[i - 2] || [a, b],
        q = points[i + 1] || [x, y]
      return (
        'C' +
        (a + (x - p[0]) / 6) +
        ' ' +
        (b + (y - p[1]) / 6) +
        ' ' +
        (x - (q[0] - a) / 6) +
        ' ' +
        (y - (q[1] - b) / 6) +
        ' ' +
        x +
        ' ' +
        y
      )
    })
    .join(' ')
}
export function Spark({ data, color }: { data: number[]; color: string }) {
  const id = useId(),
    min = Math.min(...data) - 0.7,
    m = Math.max(...data) - min
  const d = path(data.map((v, i) => [(i * 88) / (data.length - 1), 32 - ((v - min) / m) * 27]))
  return (
    <svg className="spark" viewBox="0 0 88 34">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={color} stopOpacity=".23" />
          <stop offset="1" stopColor={color} stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path d={d + ' L88 34 L0 34Z'} fill={'url(#' + id + ')'} />
      <path d={d} stroke={color} strokeWidth="2" strokeLinecap="round" fill="none" />
    </svg>
  )
}
function history(s: State, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const t = Date.now() - (count - i - 1) * day
    const ns = [0, 0, 0, 0]
    for (const sol of s.solutions) {
      const a = sol.history.find((a) => a.at <= t) || sol.history.at(-1)!
      ns[a.level]++
    }
    return { t, ns }
  })
}
function Trend() {
  const { s } = useApp(),
    [n, set] = useState(14),
    [hover, pick] = useState(-1)
  const [off, hide] = useState<number[]>([])
  const data = history(s, n),
    mx = Math.max(12, Math.ceil(Math.max(...data.flatMap((d) => d.ns)) / 4) * 4)
  const palette = ['#15b68b', '#5365ec', '#ff904b', '#f04e64']
  const [w, h] = [740, 176],
    idx = hover < n ? hover : -1
  const lines = [1, 2, 3]
  return (
    <section className="card chart">
      <CardHead title="风险变化趋势">
        <select
          aria-label="趋势时间范围"
          className="mini"
          value={n}
          onChange={(e) => set(+e.target.value)}
        >
          {[7, 14, 30].map((a) => (
            <option key={a} value={a}>
              近 {a} 天
            </option>
          ))}
        </select>
      </CardHead>
      <div className="legend">
        {lines.map((k) => (
          <button
            key={k}
            style={{ opacity: off.includes(k) ? 0.4 : 1 }}
            onClick={() => hide(off.includes(k) ? off.filter((x) => x !== k) : [...off, k])}
          >
            <i style={{ background: palette[k] }} />
            {levels[k]}
          </button>
        ))}
      </div>
      <div
        className="plot"
        onMouseLeave={() => pick(-1)}
        onMouseMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          pick(Math.round(((n - 1) * (e.clientX - b.left)) / b.width))
        }}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="gridline" style={{ top: i * 25 + '%' }}>
            <span>{mx - (i * mx) / 4}</span>
          </div>
        ))}
        <svg preserveAspectRatio="none" viewBox={'0 0 ' + w + ' ' + h}>
          {lines
            .filter((k) => !off.includes(k))
            .map((k) => {
              const d = path(data.map(({ ns }, i) => [(i * w) / (n - 1), h - (ns[k] * h) / mx]))
              return (
                <g key={k}>
                  <defs>
                    <linearGradient id={'t' + k} x1="0" x2="0" y1="0" y2="1">
                      <stop stopColor={palette[k]} stopOpacity={k === 1 ? 0.22 : 0.14} />
                      <stop offset="1" stopColor={palette[k]} stopOpacity=".01" />
                    </linearGradient>
                  </defs>
                  <path d={d + ' L' + w + ' ' + h + ' L0 ' + h + ' Z'} fill={'url(#t' + k + ')'} />
                  <path
                    d={d}
                    stroke={palette[k]}
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    strokeLinecap="round"
                  />
                  {idx >= 0 && (
                    <circle
                      r="4"
                      cx={(idx * w) / (n - 1)}
                      cy={h - (data[idx].ns[k] * h) / mx}
                      fill={palette[k]}
                      stroke="#fff"
                      strokeWidth="1.5"
                    />
                  )}
                </g>
              )
            })}
        </svg>
        {data.map((d, i) =>
          i % (n === 30 ? 5 : n === 14 ? 2 : 1) === 0 || i === n - 1 ? (
            <span
              className={'dateTick ' + (n > 7 && i === n - 1 ? 'lastTick' : '')}
              key={i}
              style={{ left: (i / (n - 1)) * 100 + '%' }}
            >
              {fmt(d.t).slice(0, 5)}
            </span>
          ) : null
        )}
        {idx >= 0 && (
          <div className="tip" style={{ left: Math.min(79, (idx / (n - 1)) * 100) + '%' }}>
            {fmt(data[idx].t).slice(0, 5)}
            {lines.map((k) => (
              <div key={k}>
                {levels[k]}　{data[idx].ns[k]} 个
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
function Donut() {
  const { s } = useApp(),
    ns = history(s, 1)[0].ns,
    N = s.solutions.length
  const r = 70,
    C = 2 * Math.PI * r
  let angle = 0
  return (
    <section className="card donut">
      <CardHead title="风险等级分布">
        <More onClick={() => go('solutions')} label="详情" />
      </CardHead>
      <div className="donutBody">
        <div className="circle">
          <svg viewBox="0 0 180 180">
            {[3, 2, 1, 0].map((k) => {
              const len = (C * ns[k]) / N,
                at = angle
              angle += len
              return (
                <circle
                  key={k}
                  cx="90"
                  cy="90"
                  r={r}
                  fill="none"
                  strokeWidth="23"
                  transform="rotate(-90 90 90)"
                  stroke={colors[k]}
                  strokeDasharray={Math.max(0, len - 3) + ' ' + (C + 3)}
                  strokeDashoffset={-at}
                  onClick={() => go('solutions/' + k)}
                />
              )
            })}
          </svg>
          <div>
            <b>{N}</b>
            <span>解决方案</span>
          </div>
        </div>
        <div className="dlegend">
          {[3, 2, 1, 0].map((k) => (
            <button key={k} onClick={() => go('solutions/' + k)}>
              <i style={{ background: colors[k] }} />
              <span>{levels[k]}</span>
              <strong>{ns[k]}</strong>
              <small>{((ns[k] / N) * 100).toFixed(1)}%</small>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
export function Solutions({ compact = false, filter }: { compact?: boolean; filter?: string }) {
  const { s } = useApp()
  const [q, query] = useState(''),
    [risk, setRisk] = useState(filter ?? ''),
    [tag, setTag] = useState(''),
    [page, setPage] = useState(0)
  const rows = s.solutions
    .filter(
      (x) =>
        (!risk || (risk === 'high' && x.level >= 2) || +risk === x.level) &&
        (!tag || x.tags.includes(tag)) &&
        (x.name + x.owner + x.id).toLowerCase().includes(q.toLowerCase())
    )
    .sort((a, b) => b.level - a.level || current(b).at - current(a).at)
  const n = compact ? 6 : 10,
    items = rows.slice(page * n, page * n + n)
  return (
    <>
      {!compact && (
        <Heading title="解决方案" sub="查看各方案的服务版本、风险依据与处置记录">
          <SimBtn />
        </Heading>
      )}
      <section className="card tablecard">
        {compact ? (
          <CardHead title="重点关注方案">
            <More onClick={() => go('solutions')} />
          </CardHead>
        ) : (
          <div className="toolbar">
            <Query
              q={q}
              set={(v) => {
                query(v)
                setPage(0)
              }}
              hint="搜索解决方案或负责人"
            />
            <select
              value={risk}
              onChange={(e) => {
                setRisk(e.target.value)
                setPage(0)
              }}
            >
              <option value="">所有风险等级</option>
              <option value="high">高风险及以上</option>
              {levels.map((x, i) => (
                <option key={i} value={i}>
                  {x}
                </option>
              ))}
            </select>
            <select
              value={tag}
              onChange={(e) => {
                setTag(e.target.value)
                setPage(0)
              }}
            >
              <option value="">全部标签</option>
              {Array.from(new Set(s.solutions.flatMap((x) => x.tags))).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <small>共 {rows.length} 个方案</small>
          </div>
        )}
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>解决方案</th>
                <th>风险等级</th>
                <th>{compact ? '优先级' : '业务标签'}</th>
                {!compact && (
                  <>
                    <th>优先级</th>
                    <th>负责人</th>
                  </>
                )}
                <th>待办任务</th>
                <th>最近研判</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.id} onClick={() => go('solution/' + x.id)}>
                  <td>
                    <div className="withIcon">
                      <IconTile i={s.solutions.indexOf(x)} small />
                      {x.name}
                    </div>
                  </td>
                  <td>
                    <Risk level={x.level} />
                  </td>
                  {!compact && (
                    <td>
                      {x.tags.map((t) => (
                        <span className="tag" key={t}>
                          {t}
                        </span>
                      ))}
                    </td>
                  )}
                  <td className={'prio ' + current(x).priority}>{current(x).priority}</td>
                  {!compact && <td>{x.owner}</td>}
                  <td>{s.tasks.filter((t) => t.sid === x.id && !done(t)).length}</td>
                  <td className="muted">
                    {s.pending.includes(x.id) ? '待研判' : relative(current(x).at)}
                  </td>
                  <td>
                    <ChevronRight size={15} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!items.length && <Empty />}
        {!compact && <Pager total={rows.length} page={page} set={setPage} limit={n} />}
      </section>
    </>
  )
}
export function SimBtn() {
  const { open, front } = useApp()
  if (front) return null
  return (
    <button className="primary" onClick={() => open({ kind: 'simulate' })}>
      <Zap size={16} />
      模拟事件
    </button>
  )
}
export function Home() {
  const { s, open } = useApp(),
    [hidden, dismiss] = useState(''),
    series = history(s, 14),
    high = series.map((x) => x.ns[2] + x.ns[3])
  const metrics = [
    {
      title: '解决方案总数',
      n: s.solutions.length,
      icon: Boxes,
      color: '#5364ef',
      hint: s.services.length + ' 个服务',
      page: 'solutions',
      data: null,
    },
    {
      title: '高风险及以上',
      n: high.at(-1)!,
      icon: ShieldAlert,
      color: '#ed525e',
      hint: '含 ' + series.at(-1)!.ns[3] + ' 个极高风险',
      page: 'solutions/high',
      data: high,
    },
    {
      title: '今日感知事件',
      n: s.events.filter((e) => new Date(e.at).toDateString() === new Date().toDateString()).length,
      icon: RadioTower,
      color: '#12ab92',
      hint: '累计 ' + s.events.length + ' 条',
      page: 'events',
      data: null,
    },
    {
      title: '进行中任务',
      n: s.tasks.filter((t) => !done(t)).length,
      icon: ClipboardList,
      color: '#9560df',
      hint: s.tasks.filter((t) => t.state === '待审批').length + ' 项待审批',
      page: 'tasks',
      data: null,
    },
  ]
  const recent = s.events[0]
  const last = Math.max(s.logs[0]?.at || 0, s.started)
  return (
    <>
      <Heading title="态势总览" sub={'全局风险与处置进展　·　更新于 ' + fmt(last)}>
        <button onClick={() => go('tasks/待审批')}>
          <ClipboardList size={16} />
          待我审批 <b className="num">{s.tasks.filter((t) => t.state === '待审批').length}</b>
        </button>
        <SimBtn />
      </Heading>
      {recent && recent.at >= s.started && hidden !== recent.id && (
        <div className="resultline">
          <Activity size={16} />
          <button className="more" onClick={() => open({ kind: 'event', id: recent.id })}>
            {recent.id} · {recent.outcome}
          </button>
          <span>关联方案</span>
          {recent.solutions.map((id) => (
            <button className="more" key={id} onClick={() => go('solution/' + id)}>
              {s.solutions.find((x) => x.id === id)?.name}
              <ChevronRight size={14} />
            </button>
          ))}
          <div className="spacer" />
          <button className="iconbtn" title="收起最新事件" onClick={() => dismiss(recent.id)}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="metrics">
        {metrics.map(({ title, n, icon: I, color, hint, page, data }, i) => (
          <button key={title} className="card metric" onClick={() => go(page)}>
            <div className="mTitle">
              <span style={{ color, background: color + '13' }}>
                <I size={19} />
              </span>
              {title}
              <ArrowUpRight className="metricArr" size={15} />
            </div>
            <div className="mBottom">
              <div>
                <b>{n}</b>
                <small>{hint}</small>
              </div>
              {data ? (
                <Spark data={data} color={color} />
              ) : i === 2 ? (
                <div className="bars">
                  {Array.from({ length: 15 }, (_, j) => (
                    <i
                      key={j}
                      style={{
                        height:
                          6 +
                          Math.min(
                            31,
                            5 *
                              s.events.filter((e) => {
                                const a = Math.floor((Date.now() - e.at) / 3600000)
                                return a === 14 - j
                              }).length +
                              Math.sin(j * 2.1) * 5
                          ) +
                          'px',
                        background: color,
                      }}
                    />
                  ))}
                </div>
              ) : (
                <div className="bars">
                  {(i === 0
                    ? [9, 15, 13, 24, 19, 26, 18, 23, 30, 25, 34, 26, 31, 38]
                    : [18, 28, 20, 15, 28, 24, 35, 29, 21, 31, 27, 36, 22, 18]
                  ).map((x, j) => (
                    <i key={j} style={{ height: x, background: color }} />
                  ))}
                </div>
              )}
            </div>
          </button>
        ))}
      </div>
      <div className="grid2">
        <Trend />
        <Donut />
      </div>
      <div className="grid2 lower">
        <Solutions compact />
        <section className="card">
          <CardHead title="Agent 动态">
            <More onClick={() => go('logs')} />
          </CardHead>
          <Stream compact rows={s.logs.slice(0, 6)} />
        </section>
      </div>
    </>
  )
}
