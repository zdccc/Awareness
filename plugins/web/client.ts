import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createPanels } from './panels'
import { createElement, useSyncExternalStore } from 'react'
import { Radar } from 'lucide-react'
import { App } from '../../ui/app'

const panel = 'awareness' as MainPanelId
export const inject = ['slots', 'layout']

function Icon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return createElement(Radar, { size })
}

export function apply(ctx: Context) {
  const panels = createPanels()
  ctx.provide('awarenessPanels', panels)
  function Panel({ panelId }: { panelId: MainPanelId }) {
    const extensions = useSyncExternalStore(panels.subscribe, panels.read)
    return createElement(
      'div',
      { className: 'awareness-panel', 'data-dsh-panel': panelId },
      createElement(App, {
        extensions,
        panelId,
        backToChat: () => ctx.layout.selectPanel(null),
        selectApplication,
      })
    )
  }
  // 只有应用面从宿主取得已加载的应用后，才为它注册独立的 DSH 主面板。
  let application: { key: MainPanelId; dispose: () => void } | undefined
  const current = () => ctx.layout.panelInfo.getSnapshot().activePanelId
  function selectApplication(id?: string) {
    const key = id ? (('@awareness/app-' + id) as MainPanelId) : panel
    if (current() !== panel && current() !== application?.key) return
    if (current() === key) return
    const old = application
    if (id) {
      const dispose = ctx.slots.register({ name: 'main', key }, () =>
        createElement(Panel, { panelId: key })
      )
      application = { key, dispose }
    } else application = undefined
    ctx.layout.selectPanel(key)
    old?.dispose()
  }
  // 保留已收藏的业务页面，干净地址仍由 DSH 打开会话。
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel }, () =>
      createElement(Panel, { panelId: panel })
    )
    yield () => {
      application?.dispose()
      application = undefined
    }
    const isBusinessPage = () =>
      /^#\/(apps|app|studio|preferences|home|solutions?|events|tasks|flow|rules|harness|plugins|logs)(\/|$)/.test(
        location.hash
      )
    const select = () => {
      if (current() === application?.key && application) {
        if (!location.hash.startsWith('#/app/')) selectApplication()
      } else if (isBusinessPage() && current() !== panel) ctx.layout.selectPanel(panel)
    }
    let active = false
    yield ctx.layout.panelInfo.subscribe(() => {
      const selected = current() === panel || current() === application?.key
      if (active && !selected && isBusinessPage())
        history.replaceState(history.state, '', location.pathname + location.search)
      if (application && current() !== application.key) {
        const old = application
        application = undefined
        old.dispose()
        if (current() === panel && location.hash.startsWith('#/app/')) location.hash = '#/apps'
      }
      active = selected
    })
    window.addEventListener('hashchange', select)
    yield () => window.removeEventListener('hashchange', select)
    select()
  })
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: panel,
        order: -10,
        label: 'Awareness',
      },
      Icon
    )
  )
}
