import {
  BookOpen,
  Bot,
  Boxes,
  ClipboardList,
  CloudDownload,
  FileCheck2,
  FileUp,
  LibraryBig,
  MessageSquareText,
  Plus,
  TicketCheck,
  Workflow,
} from 'lucide-react'
import { useState } from 'react'
import { actions, effectLabels, kinds, policyLabels, type PluginId, type Rule } from '../shared/model'
import {
  ActionBtn,
  CardHead,
  Field,
  go,
  Heading,
  Pager,
  Query,
  Slide,
  Status,
  Stream,
  Switch,
  Tabs,
  useApp,
} from './common'

const plugins = {
  release: [CloudDownload, '接收已通过的电子流，更新服务当前版本'],
  inventory: [Boxes, '按清单找到使用该服务的全部方案'],
  issue: [TicketCheck, '接收与当前版本相关的未结事项'],
  report: [FileCheck2, '接收复核结论，更新材料与风险状态'],
  wiki: [BookOpen, '引用方案介绍和当前版本业务说明'],
  kb: [LibraryBig, '补充内部知识条目和交付信息'],
  agent: [Bot, '用本地模拟模型综合判断风险与优先级'],
  flow: [Workflow, '执行已发布的条件分支与并行任务'],
  material: [FileUp, '向负责人申请补齐当前版本材料'],
  ticket: [ClipboardList, '登记跟踪事项并模拟回执'],
  audit: [MessageSquareText, '提交人工审计申请并跟踪状态'],
} as const
const groups: Record<string, PluginId[]> = {
  数据源: ['release', 'inventory', 'issue', 'report', 'wiki', 'kb'],
  智能体: ['agent', 'flow'],
  处置流程: ['material', 'ticket', 'audit'],
}
export function Plugins() {
  const { s, cmd } = useApp()
  const [tab, set] = useState('全部')
  const count = Object.values(s.plugins).filter(Boolean).length
  return (
    <>
      <Heading
        title="插件管理"
        sub={
          '已启用 ' +
          count +
          ' / ' +
          Object.keys(plugins).length +
          ' 个插件 · 业务接口和模型响应均在本地模拟'
        }
      >
        <button onClick={() => go('events')}>
          <CloudDownload size={16} />
          事件中心
        </button>
      </Heading>
      <Tabs items={['全部', ...Object.keys(groups)]} active={tab} set={set} />
      {Object.entries(groups)
        .filter(([name]) => tab === '全部' || name === tab)
        .map(([name, items]) => (
          <section className="group" key={name}>
            <h2>
              {name} <small>{items.length}</small>
            </h2>
            <div className="catalog">
              {items.map((key) => {
                const [Icon, desc] = plugins[key],
                  on = s.plugins[key]
                return (
                  <article className={'card inner plugin ' + (on ? '' : 'off')} key={key}>
                    <div className="sectiontitle">
                      <h2>
                        <span className="iconTile">
                          <Icon size={19} />
                        </span>
                        {kinds[key]}
                      </h2>
                      <Switch
                        label={kinds[key]}
                        on={on}
                        toggle={() => cmd({ type: 'plugin', id: key, value: !on })}
                      />
                    </div>
                    <p>{desc}</p>
                    <small>awareness-{key}</small>
                    <Status state={on ? '已启用' : '已停用'} />
                  </article>
                )
              })}
            </div>
          </section>
        ))}
      <section className="card inner sectiontitle">
        <div>
          <h3>模拟回执丢失</h3>
          <p>下一笔新受理的任务进入待核实，可在详情中模拟查单。</p>
        </div>
        <Switch
          label="模拟回执丢失"
          on={s.fault}
          toggle={() => cmd({ type: 'fault', value: !s.fault })}
        />
      </section>
    </>
  )
}
export function Rules() {
  const { s, cmd, open } = useApp()
  return (
    <>
      <Heading
        title="研判策略"
        sub="标签变化会触发关联方案重新研判。提交权限发生冲突时，按最严格的限制执行。"
      >
        <button className="primary" onClick={() => open({ kind: 'rule' })}>
          <Plus size={16} />
          新增标签规则
        </button>
      </Heading>
      <section className="card">
        <CardHead title="标签规则">
          <small>{s.rules.filter((r) => r.enabled).length} 条生效</small>
        </CardHead>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>命中标签</th>
                <th>规则效果</th>
                <th>说明</th>
                <th>关联方案</th>
                <th>版本</th>
                <th>启用</th>
              </tr>
            </thead>
            <tbody>
              {s.rules.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="tag">{r.tag}</span>
                  </td>
                  <td>{effectLabels[r.effect]}</td>
                  <td className="wrap">{r.description}</td>
                  <td>{s.solutions.filter((x) => x.tags.includes(r.tag)).length}</td>
                  <td>v{r.version}</td>
                  <td>
                    <Switch
                      label={r.tag}
                      on={r.enabled}
                      toggle={() => cmd({ type: 'rule', id: r.id })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card inner block">
        <h2>流程默认提交策略</h2>
        <p>修改后，尚未提交的相关申请将失效，已受理的任务继续跟踪。</p>
        <div className="catalog">
          {actions.map((a) => (
            <Field key={a} title={kinds[a]}>
              <select
                value={s.policies[a]}
                onChange={(e) => cmd({ type: 'policy', action: a, value: e.target.value })}
              >
                {Object.entries(policyLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
      </section>
      <section className="card inner block">
        <h2>本地研判方法</h2>
        <p>
          以当前服务中最高的模拟影响等级为基础，保留方案仍未解决的事项。材料不全时列出待核实项，新判断标为暂定，可在方案页人工确认。
        </p>
        <p>
          高风险及以上优先安排为
          P1，自动触发已发布的工作流。标签可以调整核实优先级、补充上下文或限制任务提交，风险等级与处置优先级分别记录。
        </p>
      </section>
    </>
  )
}
export function NewRule() {
  const { s, cmd } = useApp()
  const [tag, set] = useState(''),
    [effect, choose] = useState<Rule['effect']>('priority'),
    [description, describe] = useState('')
  return (
    <Slide title="新增标签规则">
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          cmd(
            {
              type: 'rule',
              tag: tag.trim(),
              effect,
              description: description.trim() || effectLabels[effect],
            },
            true
          )
        }}
      >
        <Field title="命中标签">
          <input
            required
            maxLength={16}
            list="candidate"
            placeholder="选择已有标签或输入新标签"
            value={tag}
            onChange={(e) => set(e.target.value)}
          />
          <datalist id="candidate">
            {Array.from(new Set(s.solutions.flatMap((x) => x.tags))).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </datalist>
        </Field>
        <Field title="规则效果">
          <select value={effect} onChange={(e) => choose(e.target.value as Rule['effect'])}>
            {Object.entries(effectLabels).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field title="规则说明">
          <textarea
            value={description}
            maxLength={200}
            placeholder={effectLabels[effect]}
            onChange={(e) => describe(e.target.value)}
          />
        </Field>
        <div className="note">
          启用后会重新研判 {s.solutions.filter((x) => x.tags.includes(tag.trim())).length}{' '}
          个匹配的解决方案。规则按所选效果执行，说明用于解释判断。
        </div>
        <ActionBtn>保存并启用</ActionBtn>
      </form>
    </Slide>
  )
}
export function Logs() {
  const { s } = useApp()
  const [q, query] = useState(''),
    [kind, choose] = useState(''),
    [page, set] = useState(0)
  const rows = s.logs.filter(
    (x) =>
      (!kind || x.kind === kind) && (x.title + x.detail + x.id).toLowerCase().includes(q.toLowerCase())
  )
  return (
    <>
      <Heading title="审计日志" sub="按时间查看最近 600 条数据接入、研判、处置和人工操作记录" />
      <section className="card">
        <div className="toolbar">
          <Query
            q={q}
            set={(v) => {
              query(v)
              set(0)
            }}
            hint="搜索操作内容"
          />
          <select
            value={kind}
            onChange={(e) => {
              choose(e.target.value)
              set(0)
            }}
          >
            <option value="">全部类型</option>
            {Object.entries({
              event: '事件',
              agent: '研判',
              task: '处置',
              human: '人工',
              config: '配置',
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <small>共 {rows.length} 条</small>
        </div>
        <Stream rows={rows.slice(page * 10, page * 10 + 10)} />
        <Pager page={page} set={set} total={rows.length} limit={10} />
      </section>
    </>
  )
}
