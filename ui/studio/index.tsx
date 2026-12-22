import { useCallback, useEffect, useRef, useState } from 'react'
import { WandSparkles, Blocks, Layers3, PanelsTopLeft, Workflow, LayoutGrid } from 'lucide-react'
import type { StudioData } from '../../shared/platform'
import { PluginDirectory, BuildHome } from './connect'
import { api, StudioCtx, link } from './common'
import { Agents, Runs, Packages } from './control'
import type { Panels } from '../../plugins/web/panels'
import { Applications } from './applications'
import { Pages } from './pages'
import { PublishPlugin, RepositorySettings } from './repository'
import './studio.css'

export const studioNav = [
  { id: 'start', name: '构建首页', icon: LayoutGrid },
  { id: 'plugins', name: '插件管理', icon: Blocks },
  { id: 'builder', name: '插件助手', icon: WandSparkles },
  { id: 'flows', name: '工作流编排', icon: Workflow },

  { id: 'pages', name: '页面设计', icon: PanelsTopLeft },
  { id: 'manage', name: '应用发布', icon: Layers3 },
]
export function Studio({
  section = 'start',
  id,
  notify,
  FlowView,
  Builder,
}: {
  FlowView: Panels['flows']
  Builder: Panels['builder']
  section?: string
  id?: string
  notify: (msg: string, error?: boolean) => void
}) {
  const settings = ['packages', 'repository', 'runs'].includes(section)
  const [data, set] = useState<StudioData>(),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const saving = useRef(false)
  const refresh = useCallback(async () => {
    try {
      set(
        await api<StudioData>({
          type: section === 'runs' ? 'diagnostics' : 'catalog',
          audit: section === 'packages',
        })
      )
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }, [section])
  useEffect(() => {
    refresh()
    const t = setInterval(
      () => {
        if (!saving.current) refresh()
      },
      data?.repository?.syncing ? 900 : 5000
    )
    return () => clearInterval(t)
  }, [refresh, data?.repository?.syncing])
  async function save(body: unknown, message?: string) {
    if (saving.current) return
    lock(true)
    saving.current = true
    try {
      const result = await api(body)
      await refresh()
      if (message) notify(message)
      return result
    } catch (e) {
      notify((e as Error).message, true)
    } finally {
      saving.current = false
      lock(false)
    }
  }
  if (!data) return <p>{error || '加载平台能力…'}</p>
  return (
    <StudioCtx.Provider value={{ save, data, busy, refresh }}>
      <div className="studio st-stack">
        {error && <p className="note warn">{error}</p>}
        {((section === 'flows' && !id) || section === 'agents' || settings) && (
          <div className="build-tabs">
            {(settings
              ? [
                  ['packages', '插件与授权'],
                  ['repository', '代码仓库'],
                  ['runs', '运行诊断'],
                ]
              : [
                  ['flows', '工作流'],
                  ['agents', '智能体'],
                ]
            ).map(([to, title]) => (
              <button aria-pressed={section === to} key={to} onClick={() => link(to)}>
                {title}
              </button>
            ))}
          </div>
        )}
        {section === 'builder' && Builder ? (
          <Builder
            key={id}
            id={id}
            models={data.runtime?.models ?? []}
            refresh={refresh}
            publishButton={(plugin) => <PublishPlugin plugin={plugin} />}
          />
        ) : section === 'repository' && data.repository ? (
          <RepositorySettings key={JSON.stringify(data.repository.remote)} status={data.repository} />
        ) : section === 'start' ? (
          <BuildHome />
        ) : section === 'plugins' ? (
          <PluginDirectory
            key={id}
            builder={!!Builder}
            kind={id === 'source' || id === 'process' ? id : 'all'}
          />
        ) : section === 'manage' ? (
          <Applications id={id} />
        ) : section === 'agents' ? (
          <Agents />
        ) : section === 'flows' ? (
          FlowView ? (
            <FlowView id={id} value={{ data, save, busy }} />
          ) : (
            <p>工作流编排插件未启用</p>
          )
        ) : section === 'runs' ? (
          <Runs />
        ) : section === 'packages' ? (
          <Packages />
        ) : (
          <Pages section={section} id={id} />
        )}
      </div>
    </StudioCtx.Provider>
  )
}
