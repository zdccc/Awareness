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
  function Panel() {
    const extensions = useSyncExternalStore(panels.subscribe, panels.read)
    return createElement(
      'div',
      { className: 'awareness-panel' },
      createElement(App, { extensions, backToChat: () => ctx.layout.selectPanel(null) })
    )
  }
  // 保留已收藏的业务页面，干净地址仍由 DSH 打开会话。
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel }, Panel)
    const isBusinessPage = () =>
      /^#\/(apps|app|studio|preferences|home|solutions?|events|tasks|flow|rules|harness|plugins|logs)(\/|$)/.test(
        location.hash
      )
    const select = () => {
      if (isBusinessPage() && ctx.layout.panelInfo.getSnapshot().activePanelId !== panel)
        ctx.layout.selectPanel(panel)
    }
    let active = false
    yield ctx.layout.panelInfo.subscribe(() => {
      const selected = ctx.layout.panelInfo.getSnapshot().activePanelId === panel
      if (active && !selected && isBusinessPage())
        history.replaceState(history.state, '', location.pathname + location.search)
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
