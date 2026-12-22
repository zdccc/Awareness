import { useState } from 'react'
import {
  Blocks,
  WandSparkles,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  RefreshCw,
  Database,
  FileCode2,
  GitBranch,
  Layers3,
  LayoutTemplate,
  Radio,
  Workflow,
  ChevronRight,
} from 'lucide-react'
import { compatible } from '../../shared/connections'
import { type DiscoveredPlugin, type Operation, policies, effectivePolicy } from '../../shared/platform'
import { StudioEmpty, Box, Choices, Entry, Modal, Title, link, useStudio } from './common'
import { SourceDetail, QueryDetail } from './control'
import { PublishPlugin } from './repository'
import './build.css'

const steps = [
  ['plugins', '插件管理', '查看数据源和处置流程', Blocks],
  ['flows', '编排工作流', '连接节点并映射参数', Workflow],
  ['pages', '设计页面', '绑定查询与操作按钮', LayoutTemplate],
  ['manage', '组装发布', '组合页面与触发条件', Layers3],
] as const

function inputs(o: Operation) {
  return Object.entries(o.fields)
    .map(
      ([key, f]) => (f.title === key ? key : f.title + ' (' + key + ')') + (f.optional ? ' · 可选' : '')
    )
    .join('，')
}
function usePolicy() {
  const { data: d } = useStudio()
  return (op: Operation) => policies[effectivePolicy(op.policy, d.rules[op.id])]
}
function useOperations() {
  const { data: d } = useStudio()
  const ids = new Set(
    d.plugins
      .filter((p) => p.enabled && p.kind === 'process')
      .flatMap((p) => [...p.capabilities.actions, ...p.capabilities.workflows])
  )
  return [...d.catalog.workflows, ...d.catalog.actions].filter(
    (o) => ids.has(o.id) && o.id !== 'response.request'
  )
}

export function BuildHome() {
  const { data: d, save, busy } = useStudio()
  const operations = useOperations()
  const policy = usePolicy()
  const counts = [
    d.plugins.filter((p) => p.enabled && (p.kind === 'source' || p.kind === 'process')).length,
    d.flows.length,
    d.pages.filter((p) => p.published).length,
    d.applications?.length ?? 0,
  ]
  const [source, pick] = useState(''),
    [process, assign] = useState(''),
    [title, name] = useState(''),
    [query, show] = useState('')
  const src = d.catalog.sources.find((s) => s.id === source)
  const usable = src ? operations.filter((o) => compatible(src.fields, o.fields)) : []
  const selected = usable.find((op) => op.id === process)
  const sources = d.catalog.sources
  const queries = d.catalog.queries.filter((q) => !Object.values(q.input ?? {}).some((f) => !f.optional))
  function chooseSource(id: string) {
    pick(id)
    const fields = sources.find((s) => s.id === id)?.fields
    const matches = operations.filter((o) => fields && compatible(fields, o.fields))
    assign(matches.length === 1 ? matches[0].id : '')
    const owner = d.plugins.find((p) => p.kind === 'source' && p.capabilities.sources.includes(id))
    show(queries.find((q) => owner?.capabilities.queries.includes(q.id))?.id ?? '')
  }
  return (
    <>
      <Title title="应用构建" sub="从 DSH 发现可用插件，编排工作流和页面，再发布为应用。">
        <button onClick={() => link('manage')}>
          管理应用 <ArrowRight size={15} />
        </button>
      </Title>
      <div className="build-road">
        {steps.map(([key, label, detail, Icon], i) => (
          <button className={'build-stage stage-' + i} key={key} onClick={() => link(key)}>
            <span className="st-row">
              <span className="build-icon">
                <Icon size={20} />
              </span>
              <span className="build-index">0{i + 1}</span>
            </span>
            <b>{label}</b>
            <small>{detail}</small>
            <span className="st-row">
              <span>
                {counts[i]} {key === 'manage' ? '个应用' : '项可用'}
              </span>
              <ArrowUpRight size={15} />
            </span>
          </button>
        ))}
      </div>
      {!sources.length || !operations.length ? (
        <StudioEmpty
          icon={!sources.length ? Database : Boxes}
          title={!sources.length ? '发现数据源插件' : '发现处置流程插件'}
          description={
            !sources.length
              ? d.plugins.some((p) => p.enabled && p.kind === 'source')
                ? '当前数据源只提供查询。可以直接设计页面，或启用提供事件的插件来触发工作流。'
                : '在 DSH 中启用数据源插件，使用它提供的事件触发工作流，或将查询结果展示在应用页面上。'
              : '在 DSH 中启用处置流程插件，再选择需要执行的操作。'
          }
        >
          <button
            className="primary"
            onClick={() => link('plugins', !sources.length ? 'source' : 'process')}
          >
            {!sources.length ? '查看数据源插件' : '查看处置流程插件'} <ArrowRight size={16} />
          </button>
        </StudioEmpty>
      ) : (
        <div className="build-arrange">
          <div className="build-form">
            <h2>快速组装</h2>
            <p>选择一个事件、一个处理流程和一个查询，生成可继续编辑的工作流与页面。</p>
            <Entry name="应用名称">
              <input
                maxLength={40}
                placeholder="为新应用命名"
                value={title}
                onChange={(e) => name(e.target.value)}
              />
            </Entry>
            <Choices
              label="触发事件的数据源"
              value={source}
              items={sources}
              onChange={chooseSource}
              empty="选择数据源"
            />
            <Choices
              label="要执行的流程"
              value={process}
              items={usable}
              onChange={assign}
              empty={src ? '选择字段兼容的流程' : '请先选择数据源'}
            />
            {src && !usable.length && (
              <p className="build-warning">
                未找到输入兼容的流程。请检查插件契约，或在工作流中手动映射字段。
              </p>
            )}
            <Choices
              label="页面展示的查询"
              value={query}
              items={queries}
              onChange={show}
              empty="选择查询接口"
            />
            <button
              disabled={busy || !src || !selected || !query || !title.trim()}
              className="primary"
              onClick={async () => {
                const result = await save(
                  { type: 'compose', source, process, title, query },
                  '已生成工作流、页面与应用草稿'
                )
                if (result) link('manage', result.id)
              }}
            >
              生成应用草稿 <ArrowRight size={15} />
            </button>
          </div>
          <div className="build-map">
            <div className="st-row">
              <h2>{title.trim() || '组装预览'}</h2>
              <span className="app-small">发布后生效</span>
            </div>
            {[
              [Radio, '事件', src?.topic ?? '等待数据源发布事件'],
              [
                GitBranch,
                '工作流',
                selected ? selected.title + ' · ' + policy(selected) : '按输入字段匹配处理流程',
              ],
              [
                LayoutTemplate,
                '页面',
                queries.find((q) => q.id === query)?.title ?? '用查询结果生成总览页面',
              ],
            ].map(([I, k, t]) => {
              const Icon = I as typeof Radio
              return (
                <div className="build-node" key={String(k)}>
                  <span>
                    <Icon size={18} />
                  </span>
                  <div>
                    <b>{String(k)}</b>
                    <p>{String(t)}</p>
                  </div>
                </div>
              )
            })}
            <small>
              {selected
                ? '输入字段 · ' + inputs(selected)
                : '需要条件分支或多个步骤时，可进入工作流编排。'}
            </small>
          </div>
        </div>
      )}
    </>
  )
}

const kinds = { all: '全部', source: '数据源', process: '处置流程' } as const
type ProviderKind = keyof typeof kinds

export function PluginDirectory({ kind, builder }: { kind: ProviderKind; builder?: boolean }) {
  const { data: d, refresh } = useStudio()
  const policy = usePolicy()
  const [filter, search] = useState(''),
    [help, explain] = useState(false),
    [refreshing, setRefreshing] = useState(false)
  const [focus, select] = useState('')
  const directory = d.plugins.filter((p) => p.kind === 'source' || p.kind === 'process')
  const plugins = directory.filter((p) => kind === 'all' || p.kind === kind)
  const counts = {
    all: directory.length,
    source: directory.filter((p) => p.kind === 'source').length,
    process: directory.filter((p) => p.kind === 'process').length,
  }
  const matches = plugins.filter((p) =>
    [
      p.title,
      p.provider,
      p.id,
      p.description,
      ...Object.values(p.capabilities).flat(),
      ...ports(p).flatMap((x) => [x.title, 'topic' in x ? x.topic : '']),
    ].some((x) => x?.toLowerCase().includes(filter.trim().toLowerCase()))
  )
  function ports(p: DiscoveredPlugin) {
    const caps = p.capabilities
    return [
      ...d.catalog.sources.filter((s) => caps.sources.includes(s.id)),
      ...d.catalog.workflows.filter((o) => caps.workflows.includes(o.id)),
      ...d.catalog.actions.filter((o) => caps.actions.includes(o.id)),
      ...d.catalog.queries.filter((q) => caps.queries.includes(q.id)),
      ...d.flows.filter((f) => caps.flows.includes(f.id)),
    ]
  }
  const source = d.catalog.sources.find((s) => s.id === focus)
  const query = d.catalog.queries.find((q) => q.id === focus)
  const selected = [...d.catalog.actions, ...d.catalog.workflows].find((x) => x.id === focus)
  const close = () => select('')
  const Icon = kind === 'source' ? Database : kind === 'process' ? Boxes : Blocks
  return (
    <>
      <Title title="插件管理" sub="查看 DSH 已加载的数据源和处置流程，检查事件、查询和操作契约。">
        {builder && (
          <button className="primary" onClick={() => link('builder', kind === 'all' ? '' : kind)}>
            <WandSparkles size={15} />
            对话创建
          </button>
        )}
        {!!plugins.length && (
          <button onClick={() => explain(true)}>
            <FileCode2 size={15} />
            接入说明
          </button>
        )}
        <button
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true)
            try {
              await refresh?.()
            } finally {
              setRefreshing(false)
            }
          }}
        >
          <RefreshCw size={15} />
          {refreshing ? '正在刷新' : '刷新目录'}
        </button>
      </Title>
      <div className="st-row directory-tools">
        <div className="build-tabs" role="group" aria-label="插件类型">
          {(Object.keys(kinds) as ProviderKind[]).map((key) => (
            <button
              key={key}
              aria-label={kinds[key]}
              aria-pressed={kind === key}
              onClick={() => link('plugins', key === 'all' ? '' : key)}
            >
              {kinds[key]} <span>{counts[key]}</span>
            </button>
          ))}
        </div>
        {directory.length > 0 && (
          <input
            type="search"
            className="build-search"
            aria-label="搜索 DSH 插件或能力"
            placeholder="搜索插件、能力或编号"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
        )}
      </div>
      {plugins.length === 0 ? (
        <StudioEmpty
          icon={Icon}
          title={kind === 'all' ? '未发现业务插件' : '未发现' + kinds[kind] + '插件'}
          description={
            kind === 'source'
              ? '数据源加载后，可在这里查看事件和查询接口。'
              : kind === 'process'
                ? '处置流程加载后，可在工作流中使用它的操作。'
                : builder
                  ? '可以通过插件助手创建插件，也可以在 DSH 中启用已有插件。'
                  : '请在 DSH 中启用数据源或处置流程插件。'
          }
        >
          <button onClick={() => explain(true)}>
            <FileCode2 size={16} />
            接入说明
          </button>
        </StudioEmpty>
      ) : (
        <>
          {matches.map((p) => (
            <Box key={p.provider}>
              <div className="st-row discovery-head">
                <span className={'st-icon directory-' + p.kind}>
                  {p.kind === 'source' ? <Database size={18} /> : <Boxes size={18} />}
                </span>
                <div>
                  <h2>
                    {p.title}{' '}
                    <span className={'directory-label directory-' + p.kind}>
                      {p.kind === 'source' ? '数据源' : '处置流程'}
                    </span>
                  </h2>
                  <small>{p.provider}</small>
                </div>
                <span className="spacer" />
                <small>v{p.version}</small>
                <span className={p.enabled ? 'app-online' : 'app-draft'}>
                  {p.enabled ? '已启用' : '平台已停用'}
                </span>
                {(p.kind === 'source' || p.kind === 'process') &&
                  p.provider === '@awareness/' + p.kind + '-' + p.id && (
                    <PublishPlugin plugin={{ ...p, kind: p.kind }} />
                  )}
              </div>
              {p.description && <p>{p.description}</p>}
              {!p.enabled ? (
                <button onClick={() => link('packages')}>前往插件与授权</button>
              ) : (
                ports(p).map((r) => {
                  const op = 'policy' in r ? r : undefined
                  const flow = 'steps' in r
                  const event = 'topic' in r
                  const type = event
                    ? '事件'
                    : flow
                      ? '工作流'
                      : op
                        ? p.capabilities.actions.includes(r.id)
                          ? '动作'
                          : '处理流程'
                        : p.kind === 'source'
                          ? '查询'
                          : '回执查询'
                  return (
                    <div className="build-item" key={r.id}>
                      <span className="st-icon">
                        {op ? <Boxes size={17} /> : event ? <Radio size={17} /> : <Database size={17} />}
                      </span>
                      <div>
                        <strong>{r.title}</strong>
                        <p>{event ? r.topic : r.id}</p>
                      </div>
                      <span className="build-owner">{type}</span>
                      <small>
                        {Object.keys(r.fields).length} {op ? '个输入 · ' + policy(op) : '个字段'}
                      </small>
                      <button onClick={() => (flow ? link('flows', r.id) : select(r.id))}>
                        {flow ? '查看工作流' : op ? '查看契约' : event ? '事件与采集' : '查询'}{' '}
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  )
                })
              )}
            </Box>
          ))}
          {!matches.length && (
            <Box>
              <div className="st-row">
                没有匹配的插件或能力。<button onClick={() => search('')}>清除搜索</button>
              </div>
            </Box>
          )}
        </>
      )}
      {help && (
        <Modal title="插件接入说明" close={() => explain(false)}>
          <Box title="声明插件类型">
            <p>
              在具名 DSH 插件中注入 <code>awarenessPlugins</code>，在 <code>apply(ctx)</code> 内调用{' '}
              <code>ctx.awarenessPlugins.register</code>。
            </p>
            <p>
              数据源设置 <code>kind</code> 为 <code>source</code>，声明事件 <code>sources</code> 或查询{' '}
              <code>queries</code>，也可同时提供两者。
            </p>
            <p>
              处置流程设置 <code>kind</code> 为 <code>process</code>，通过 <code>workflows</code> 或{' '}
              <code>actions</code> 声明输入、输出、执行函数和默认权限。
            </p>
          </Box>
          <Box title="通过 DSH 加载">
            <p>
              在 DSH profile 中启用插件，或在服务器的 <code>$AWARENESS_DATA/plugins.patch.yml</code>{' '}
              中添加插件条目并重启 DSH。
            </p>
          </Box>
          <Box title="核对能力">
            <p>目录每 5 秒读取一次已登记的插件。刷新目录只更新列表。插件卸载后，相关能力自动移除。</p>
          </Box>
        </Modal>
      )}
      {source && <SourceDetail source={source} close={close} />}
      {query && <QueryDetail query={query} close={close} />}
      {selected && (
        <Modal title={selected.title} close={close}>
          <p>
            {selected.id} · 默认{policies[selected.policy]} · 当前{policy(selected)}
          </p>
          {(
            [
              ['输入字段', selected.fields],
              ['输出字段', selected.output],
            ] as const
          ).map(([label, defs]) => (
            <Box key={label} title={label}>
              {Object.entries(defs).map(([key, f]) => (
                <div className="st-row" key={key}>
                  <strong>{f.title}</strong>
                  <small>
                    {key} · {f.type}
                    {f.optional ? ' · 可选' : ' · 必填'}
                  </small>
                </div>
              ))}
            </Box>
          ))}
          <button className="primary" onClick={() => link('flows', 'from-' + selected.id)}>
            用此流程开始编排 <ArrowRight size={15} />
          </button>
        </Modal>
      )}
    </>
  )
}
