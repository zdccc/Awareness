import { compatible, dependencies } from '../../shared/connections'
import { apiRoot, installed } from '../../shared/installation'
import { useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  Eye,
  History,
  ArrowRight,
  LayoutTemplate,
  Plus,
  Plug,
  RotateCcw,
  Save,
  Upload,
  Workflow,
} from 'lucide-react'
import { type AppAdmin, type AppSpec, newSpec } from '../../shared/applications'
import { fmt, go } from '../common'
import { StudioEmpty, Box, Choices, Entry, Modal, Title, link, useStudio, uid, api } from './common'
import { AppMark, PublishedBoard } from '../business'
import { ApplicationSync } from './repository'

function PackageDownload({
  id,
  version,
  latest = false,
}: {
  id: string
  version: number
  latest?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [confirm, toggle] = useState(false)
  const [note, report] = useState('')
  async function install() {
    setBusy(true)
    fail('')
    try {
      const result = await api<{ restart: boolean }>({ type: 'applicationInstall', id, version })
      report(result.restart ? '已安装，重启 DSH 后生效。' : '已安装，可从 DSH 侧栏打开。')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      setBusy(false)
      toggle(false)
    }
  }
  async function download() {
    setBusy(true)
    fail('')
    try {
      const r = await fetch(
        apiRoot + '/application-package?' + new URLSearchParams({ id, version: String(version) })
      )
      if (!r.ok) throw Error((await r.json()).error || '下载失败')
      const file = r.headers.get('Content-Disposition')?.match(/filename="([\w.-]+\.tgz)"/)?.[1]
      if (!file) throw Error('请登录后重试')
      const link = document.createElement('a')
      link.download = file
      link.href = URL.createObjectURL(await r.blob())
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="st-actions">
      <button disabled={busy} onClick={download} title={'下载可独立安装到 DSH 的应用 v' + version}>
        <Download size={14} />
        下载独立插件
      </button>
      {installed && latest && !note && (
        <button disabled={busy} onClick={() => toggle(true)}>
          安装到当前 DSH
        </button>
      )}
      {confirm && (
        <Modal
          title={'安装独立应用 v' + version}
          close={() => {
            if (!busy) toggle(false)
          }}
        >
          <p>
            将调用 DSH
            插件管理器安装已发布的版本，在侧栏增加独立入口。新实例使用独立数据库，不复制历史数据。请确保只由一个实例处理同一批事件。
          </p>
          <div className="st-actions">
            <button disabled={busy} onClick={() => toggle(false)}>
              取消
            </button>
            <button className="primary" disabled={busy} onClick={install}>
              {busy ? '安装中…' : '确认安装'}
            </button>
          </div>
        </Modal>
      )}
      {note && <span role="status">{note}</span>}
      {error && (
        <span className="note warn" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

const labels = [
  { id: 'layout', name: '页面与菜单', icon: LayoutTemplate },
  { id: 'workflow', name: '事件与流程', icon: Workflow },
  { id: 'agents', name: '智能体订阅', icon: Bot },
  { id: 'packages', name: '依赖插件', icon: Plug },
  { id: 'publish', name: '检查与发布', icon: History },
]
type Tab = (typeof labels)[number]['id']
function list(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}
export function Applications({ id }: { id?: string }) {
  const { data: d, save } = useStudio()
  const apps = d.applications ?? []
  const app = apps.find((a) => a.id === id)
  const [selected, choose] = useState<AppAdmin | null>()
  const [name, set] = useState('')
  if (id && app) return <Editor key={id} initial={app} />
  if (id)
    return (
      <Box>
        未找到该应用 <button onClick={() => link('manage')}>返回应用管理</button>
      </Box>
    )
  return (
    <>
      <Title title="应用管理" sub="从配置库选用插件、智能体和页面，统一预览和发布。">
        <button
          className="primary"
          onClick={() => {
            choose(null)
            set('')
          }}
        >
          <Plus size={16} />
          新建应用
        </button>
      </Title>
      {!apps.length && (
        <StudioEmpty
          icon={LayoutTemplate}
          title="还没有应用"
          description="新建应用以组合现有页面和工作流，也可以在构建首页快速组装。"
        >
          <button onClick={() => link('start')}>
            前往构建首页 <ArrowRight size={15} />
          </button>
        </StudioEmpty>
      )}
      <div className="app-list">
        {apps.map((a) => {
          const live = a.history[0],
            spec = a.config
          return (
            <section className="card app-card" key={a.id}>
              <div className="st-row">
                <AppMark id={a.id} />
                <div className="st-tags">
                  {a.draft && <span className="app-draft">有草稿</span>}
                  <span className={live && a.enabled ? 'app-online' : 'app-draft'}>
                    {!live ? '未发布' : a.enabled ? '线上 v' + live.version : '已停用'}
                  </span>
                </div>
              </div>
              <h2>{spec.title}</h2>
              <p>
                {spec.pages.length} 个页面　·　{spec.bindings?.length ?? 0} 个触发　·　
                {spec.agents.length} 个智能体　·　{spec.plugins.length} 个插件
              </p>
              <div className="st-row app-bottom">
                <div className="st-actions">
                  <button
                    className="bare"
                    onClick={() => {
                      choose(a)
                      set(a.config.title + ' 副本')
                    }}
                  >
                    <Copy size={14} />
                    复制
                  </button>
                  {live && a.enabled && (
                    <button className="bare" onClick={() => go('app/' + a.id)}>
                      打开 <ArrowUpRight size={14} />
                    </button>
                  )}
                </div>
                <button className="primary" onClick={() => link('manage', a.id)}>
                  配置应用 <ChevronRight size={14} />
                </button>
              </div>
              {live && <PackageDownload key={live.version} id={a.id} version={live.version} latest />}
            </section>
          )
        })}
      </div>
      {selected !== undefined && (
        <Modal title={selected ? '复制应用' : '新建应用'} close={() => choose(undefined)}>
          <Entry name="应用名称">
            <input
              autoFocus
              maxLength={48}
              value={name}
              onChange={(e) => set(e.target.value)}
              placeholder="例如，交付质量看护"
            />
          </Entry>
          <p>
            {selected
              ? '沿用页面和插件选择。请重新授权事件订阅和业务操作，避免重复处理。'
              : '先建立草稿，再选择插件、智能体和页面。'}
          </p>
          <button
            className="primary"
            disabled={!name.trim()}
            onClick={async () => {
              const spec = newSpec(uid(), name)
              spec.plugins =
                selected?.config.plugins ??
                d.packages.filter((p) => p.id === 'components').map((p) => p.id)
              spec.pages = selected?.config.pages ?? []
              if (await save({ type: 'applicationDraft', spec, id: spec.id, revision: 0 }))
                link('manage', spec.id)
            }}
          >
            创建草稿
          </button>
        </Modal>
      )}
    </>
  )
}
function Editor({ initial }: { initial: AppAdmin }) {
  const { data: d, save, busy } = useStudio()

  const [a, update] = useState(initial),
    [form, set] = useState(initial.config)
  const [section, select] = useState<Tab>('layout'),
    [preview, view] = useState(''),
    [confirm, toggle] = useState(false)
  const [selected, show] = useState(initial.config.pages[0] ?? '')
  const patch = (v: Partial<AppSpec>) => set((old) => ({ ...old, ...v }))
  const dirty = JSON.stringify(a.config) !== JSON.stringify(form)
  const latest = a.history[0]
  const id = a.id
  const required = dependencies(form, d)
  const pages = d.pages.flatMap((p) => (p.published ? [p.published] : []))
  const byId = (id: string) => pages.find((p) => p.id === id)
  const menu = form.pages.map((id) => ({ id, title: byId(id)?.title ?? id }))
  const chosen = byId(selected) ?? byId(form.pages[0])
  const roles = [
    { id: 'operate', title: '查看与办理' },
    { id: 'read', title: '仅查看' },
  ]
  async function command(type: string, m: string, extra: object = {}) {
    const result = (await save({ type, id, revision: a.revision, ...extra }, m)) as AppAdmin | undefined
    if (result) {
      update(result)
      set(result.config)
      show(result.config.pages[0] ?? '')
    }
    return result
  }
  async function stage(sync = false) {
    if (!dirty && a.draft && !sync) return a
    return command('applicationDraft', '应用草稿已保存', {
      spec: { ...form, plugins: [...new Set([...form.plugins, ...required])] },
    })
  }
  async function prepare(target: 'publish' | 'preview') {
    const result = !dirty && target === 'preview' ? a : await stage()
    if (!result) return
    if (target === 'publish' || result.errors.length || !result.config.pages.length) select('publish')
    else view(result.config.pages[0])
  }
  function move(id: string, dir: number) {
    const next = [...form.pages],
      i = next.indexOf(id)
    if (i + dir < 0 || i + dir >= next.length) return
    next.splice(i, 1)
    next.splice(i + dir, 0, id)
    patch({ pages: next })
  }
  const heading = labels.find((l) => l.id === section)!
  const targets = Array.from(
    new Set(
      form.agents
        .flatMap((id) => d.agents.find((a) => a.id === id)?.flows ?? [])
        .concat(
          (form.bindings ?? []).map((b) => b.flow),
          pages
            .filter((p) => form.pages.includes(p.id))
            .flatMap((p) => p.widgets.flatMap((w) => (w.target ? [w.target] : [])))
        )
    )
  )
  if (preview)
    return (
      <>
        <div className="app-preview st-row">
          <div>
            <strong>{form.title} · 业务人员预览</strong>
            <p>只读预览，流程按钮不会提交任务。</p>
          </div>
          <button onClick={() => view('')}>返回编辑</button>
        </div>
        <div className="st-actions">
          {menu.map((m) => (
            <button key={m.id} className={preview === m.id ? 'primary' : ''} onClick={() => view(m.id)}>
              {m.title}
            </button>
          ))}
        </div>
        <PublishedBoard
          app={{ ...form, pages: menu, pending: 0, version: (latest?.version ?? 0) + 1 }}
          page={preview}
          preview={a.revision}
          follow={view}
        />
      </>
    )
  const leave = async (to: string, id?: string) => {
    if (!dirty || (await stage())) link(to, id)
  }
  const tools = (text: string, to: string) => (
    <button className="bare app-link" onClick={() => leave(to)}>
      {text}
      <ArrowUpRight size={14} />
    </button>
  )
  return (
    <>
      <div className="st-row">
        <div className="st-actions">
          <button className="bare" onClick={() => link('manage')}>
            <ArrowLeft size={15} />
            应用列表
          </button>
          <span className="app-sep">/</span>
          <strong>{form.title}</strong>
          <small>{latest ? '线上 v' + latest.version : '尚未发布'}</small>
          {(dirty || a.draft) && (
            <span className="app-draft">
              {dirty ? '未保存' : '草稿 v' + ((latest?.version ?? 0) + 1)}
            </span>
          )}
        </div>
        <div className="st-actions">
          <button disabled={busy} onClick={() => stage(true)}>
            <Save size={15} />
            {dirty ? '保存草稿' : '同步配置库'}
          </button>
          <button disabled={busy} onClick={() => prepare('preview')}>
            <Eye size={15} />
            预览
          </button>
          <button className="primary" disabled={busy} onClick={() => prepare('publish')}>
            <Upload size={15} />
            发布应用
          </button>
        </div>
      </div>
      <div className="app-edit">
        <div className="app-rail">
          <div className="app-rail-title">应用配置</div>
          {labels.map((t) => (
            <button key={t.id} aria-pressed={section === t.id} onClick={() => select(t.id)}>
              <t.icon size={16} />
              {t.name}
            </button>
          ))}
        </div>
        <div className="st-stack app-work">
          <div className="st-row">
            <h2>{heading.name}</h2>
            {section === 'layout'
              ? tools('前往页面设计器', 'pages')
              : section === 'packages'
                ? tools('管理平台插件', 'packages')
                : section === 'agents'
                  ? tools('编辑智能体模板', 'agents')
                  : section === 'workflow'
                    ? tools('前往工作流编排', 'flows')
                    : null}
          </div>
          {dirty && <div className="note warn">尚有未保存的修改，离开配置页前请保存草稿。</div>}
          {section === 'layout' && (
            <>
              <div className="app-grid">
                <Box title="菜单与首页">
                  <Entry name="应用名称">
                    <input
                      value={form.title}
                      maxLength={48}
                      onChange={(e) => patch({ title: e.target.value })}
                    />
                  </Entry>
                  {menu.map((p, i) => (
                    <div className={'app-choice ' + (p.id === chosen?.id ? 'active' : '')} key={p.id}>
                      <button className="bare" onClick={() => show(p.id)}>
                        {i === 0 && <span className="app-small">首页</span>}
                        {p.title}
                      </button>
                      <div className="st-actions">
                        <button
                          className="bare"
                          aria-label={'上移' + p.title}
                          disabled={!i}
                          onClick={() => move(p.id, -1)}
                        >
                          <ArrowUp size={14} />
                        </button>
                        <button
                          className="bare"
                          aria-label={'下移' + p.title}
                          disabled={i === menu.length - 1}
                          onClick={() => move(p.id, 1)}
                        >
                          <ArrowDown size={14} />
                        </button>
                        <button
                          className="bare"
                          onClick={() => patch({ pages: list(form.pages, p.id) })}
                        >
                          移除
                        </button>
                      </div>
                    </div>
                  ))}
                  <Choices
                    label="添加页面"
                    empty="从页面库选择"
                    items={pages.filter((p) => !form.pages.includes(p.id))}
                    value=""
                    onChange={(id) => {
                      if (id) {
                        patch({ pages: list(form.pages, id) })
                        show(id)
                      }
                    }}
                  />
                  <Choices
                    label="页面操作权限"
                    items={roles}
                    value={form.writable ? 'operate' : 'read'}
                    onChange={(v) => patch({ writable: v === 'operate' })}
                  />
                </Box>
                <Box title={chosen?.title ?? '页面组件'}>
                  {!chosen ? (
                    <p>选择页面后查看组件和数据绑定。</p>
                  ) : (
                    <>
                      <div className="app-mini">
                        {chosen.widgets.map((w) => (
                          <div key={w.id} className={'st-w' + w.width}>
                            <strong>{w.title}</strong>
                            <small>
                              {d.catalog.queries.find((q) => q.id === w.query)?.title ??
                                w.target ??
                                '静态内容'}
                            </small>
                          </div>
                        ))}
                      </div>
                      <button onClick={() => leave('pages', chosen.id)}>
                        编辑页面模板 <ArrowUpRight size={14} />
                      </button>
                    </>
                  )}
                </Box>
              </div>
              <p>页面、智能体和流程在保存应用草稿时从配置库复制。更新模板后，请同步配置库并重新发布。</p>
            </>
          )}
          {section === 'packages' && (
            <Box title="选择应用可使用的插件">
              <p>页面与流程引用的插件自动勾选。可在这里补充其他依赖。</p>
              {d.packages.map((p) => (
                <label className="app-check" key={p.id}>
                  <input
                    type="checkbox"
                    disabled={required.includes(p.id)}
                    checked={required.includes(p.id) || form.plugins.includes(p.id)}
                    onChange={() => patch({ plugins: list(form.plugins, p.id) })}
                  />
                  <div>
                    <strong>{p.title}</strong>
                    <p>{p.description}</p>
                  </div>
                  <small>{p.enabled ? 'v' + p.version : '已停用'}</small>
                </label>
              ))}
            </Box>
          )}
          {section === 'agents' && (
            <Box title="发布后生效的事件订阅">
              <p>每条事件按应用独立投递。取消勾选并发布可停止该智能体在本应用中的订阅。</p>
              {d.agents.map((a) => (
                <label className="app-check" key={a.id}>
                  <input
                    type="checkbox"
                    checked={form.agents.includes(a.id)}
                    onChange={() => patch({ agents: list(form.agents, a.id) })}
                  />
                  <div>
                    <strong>{a.title}</strong>
                    <p>
                      {a.topics.join('、')} → {a.flows.join('、') || '仅观察'}
                    </p>
                  </div>
                  <small>{a.enabled ? '已启用' : '已暂停'}</small>
                </label>
              ))}
              {form.agents
                .filter((id) => !d.agents.some((a) => a.id === id))
                .map((id) => (
                  <button key={id} onClick={() => patch({ agents: list(form.agents, id) })}>
                    移除不可用订阅 {id}
                  </button>
                ))}
            </Box>
          )}
          {section === 'workflow' && (
            <>
              <Bindings form={form} patch={patch} />
              <Box title="已关联流程">
                <p>涵盖事件触发、智能体授权和页面按钮引用的流程。修改模板后请同步草稿。</p>
                {targets.map((t) => {
                  const f = d.flows.find((f) => f.id === t)
                  return (
                    <div className="st-list" key={t}>
                      <strong>
                        {f?.title ?? d.catalog.workflows.find((f) => f.id === t)?.title ?? t}
                      </strong>
                      {f ? (
                        <button onClick={() => leave('flows', t)}>编辑流程</button>
                      ) : (
                        <small>TypeScript</small>
                      )}
                    </div>
                  )
                })}
                {!targets.length && <small>尚未关联工作流</small>}
              </Box>
            </>
          )}
          {section === 'publish' && (
            <>
              <Box title="发布检查">
                <p>
                  发布会更新本地应用并生成独立 DSH 插件。可在发布记录下载 .tgz，安装到未安装 Awareness 的
                  DSH Web。新实例单独保存数据，启用采集前请避免重复订阅。
                </p>
                <p>
                  {d.repository?.remote
                    ? '发布后将完整插件（含页面、工作流、提示词和所选业务插件的运行代码）同步到 ' +
                      d.repository.remote.url +
                      ' · ' +
                      d.repository.remote.branch
                    : '暂未配置代码仓库，应用发布后可在平台设置中补同步。'}
                </p>
                {a.errors.map((msg) => (
                  <div key={msg} className="note warn" role="alert">
                    {msg}
                  </div>
                ))}
                {!a.errors.length && (
                  <div className="app-good">
                    <CheckCircle2 size={16} />
                    页面、订阅与依赖检查通过
                  </div>
                )}
                <div className="st-tags">
                  {a.changes.map((c) => (
                    <span className="app-draft" key={c}>
                      {c}
                    </span>
                  ))}
                </div>
                {a.draft && latest && (
                  <div className="st-stack app-diff">
                    {[
                      ['名称', latest.spec.title, a.config.title],
                      ['首页', byId(latest.spec.pages[0])?.title, byId(a.config.pages[0])?.title],
                      ['接入插件', latest.spec.plugins.join('、'), a.config.plugins.join('、')],
                      ['订阅', latest.spec.agents.join('、'), a.config.agents.join('、')],
                      ['事件触发', bindingNames(latest.spec), bindingNames(a.config)],
                      [
                        '页面操作',
                        latest.spec.writable ? '查看与办理' : '仅查看',
                        a.config.writable ? '查看与办理' : '仅查看',
                      ],
                    ].map(([field, old, next]) =>
                      old !== next ? (
                        <div key={field} className="app-change">
                          <strong>{field}</strong>
                          <span>{old || '无'}</span>
                          <ArrowRight size={14} />
                          <span>{next || '无'}</span>
                        </div>
                      ) : null
                    )}
                  </div>
                )}
                <div className="st-actions">
                  {dirty ? (
                    <button onClick={() => stage(true)}>保存并检查</button>
                  ) : a.draft && a.changes.length ? (
                    <button
                      className="primary"
                      disabled={busy || !!a.errors.length}
                      onClick={async () => {
                        const next = await command('applicationPublish', '应用已发布', {
                          destination: d.repository?.remote,
                        })
                        if (next?.enabled) go('app/' + id)
                      }}
                    >
                      确认发布 v{(latest?.version ?? 0) + 1}
                    </button>
                  ) : (
                    <p>暂无待发布变更</p>
                  )}
                  {latest && a.enabled && <button onClick={() => go('app/' + id)}>查看线上应用</button>}
                </div>
              </Box>
              <Box title="发布记录">
                <p>
                  在目标宿主运行 <code>dsh plugin --profile web add /绝对路径/应用包.tgz</code>，从 DSH
                  侧栏打开应用。业务记录、会话和宿主凭据不会随包迁移。
                </p>
                {a.history.map((v, i) => (
                  <div className="st-list" key={v.version}>
                    <div>
                      <strong>
                        v{v.version} · {v.spec.title}
                        {i === 0 ? ' · 当前版本' : ''}
                      </strong>
                      <p>
                        {fmt(v.at, true)} · {v.spec.pages.length} 个页面 · {v.spec.agents.length}{' '}
                        个智能体
                      </p>
                    </div>
                    {i === 0 && <ApplicationSync id={id} version={v.version} />}
                    <PackageDownload id={id} version={v.version} latest={i === 0} />
                    <button
                      disabled={busy || dirty}
                      onClick={() =>
                        command('applicationRestore', '版本已恢复为草稿，发布后生效', {
                          version: v.version,
                        })
                      }
                    >
                      <RotateCcw size={14} />
                      恢复为草稿
                    </button>
                  </div>
                ))}
                {latest && (
                  <button disabled={busy || dirty} onClick={() => toggle(true)}>
                    {a.enabled ? '停用应用' : '启用应用'}
                  </button>
                )}
              </Box>
              {confirm && (
                <Modal title={a.enabled ? '停用应用' : '启用应用'} close={() => toggle(false)}>
                  <p>
                    {a.enabled
                      ? '停用后，应用入口隐藏，停止接收新事件。原有任务记录保留。'
                      : '重新开放应用入口和事件订阅。'}
                  </p>
                  <button
                    className="primary"
                    onClick={async () => {
                      if (await command('applicationEnabled', '应用状态已更新', { enabled: !a.enabled }))
                        toggle(false)
                    }}
                  >
                    确认{a.enabled ? '停用' : '启用'}
                  </button>
                </Modal>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}

function bindingNames(spec: AppSpec) {
  return (spec.bindings ?? []).map((b) => b.source + ' → ' + b.flow).join('、')
}
function Bindings({ form, patch }: { form: AppSpec; patch: (v: Partial<AppSpec>) => void }) {
  const { data: d } = useStudio()
  const [source, pick] = useState(''),
    [flow, choose] = useState('')
  const current = d.catalog.sources.find((s) => s.id === source)
  const records = form.bindings ?? []
  const flows = current
    ? d.flows.filter(
        (f) =>
          compatible(current.fields, f.fields) &&
          !records.some((r) => r.source === source && r.flow === f.id)
      )
    : []
  return (
    <Box title="事件触发工作流">
      <p>发布后，事件字段按名称传入工作流。需要模型决定是否启动时，可在「智能体订阅」中配置。</p>
      {records.map((b, i) => (
        <div className="st-list" key={i}>
          <div>
            <strong>
              {d.catalog.sources.find((s) => s.id === b.source)?.title ?? b.source} →{' '}
              {d.flows.find((f) => f.id === b.flow)?.title ?? b.flow}
            </strong>
            <p>{d.catalog.sources.find((s) => s.id === b.source)?.topic}</p>
          </div>
          <button onClick={() => patch({ bindings: records.filter((_, index) => index !== i) })}>
            移除触发
          </button>
        </div>
      ))}
      <div className="app-grid">
        <Choices
          label="事件源"
          items={d.catalog.sources}
          value={source}
          empty="选择数据源"
          onChange={(v) => {
            pick(v)
            choose('')
          }}
        />
        <Choices
          label="触发工作流"
          items={flows}
          value={flow}
          empty="选择输入兼容的工作流"
          onChange={choose}
        />
      </div>
      {current && !flows.length && (
        <small>没有更多匹配的工作流。请在工作流编排中选择该数据源作为输入。</small>
      )}
      <div>
        <button
          disabled={!flows.some((f) => f.id === flow)}
          onClick={() => {
            patch({ bindings: [...records, { source, flow }] })
            choose('')
          }}
        >
          <Plus size={14} />
          添加触发
        </button>
      </div>
    </Box>
  )
}
