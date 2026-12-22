import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useEffect, useState, useRef } from 'react'
import { PanelsTopLeft, MessagesSquare, ClipboardList } from 'lucide-react'
import { appIdentity } from '../../shared/installation'
import { go } from '../../ui/common'
import '../../ui/style.css'
import '../../ui/studio/studio.css'
import { Business, BusinessNotice, usePublished } from '../../ui/business'

export const inject = ['slots', 'layout']
const { id, key, title } = appIdentity!
const panel = ('dsh-app-' + key) as MainPanelId
const prefix = '#/dsh-app/' + key + '/'
const current = () => (location.hash.startsWith(prefix) ? location.hash.slice(prefix.length) : '')
function Icon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <PanelsTopLeft size={size} />
}

function Application({ back }: { back: () => void }) {
  const [section, select] = useState(current)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    body.current?.scrollTo(0, 0)
  }, [section])
  const [message, notify] = useState('')
  const { apps, error } = usePublished(true)
  const app = apps?.find((a) => a.id === id)
  useEffect(() => {
    const update = () => select(current())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => notify(''), 3500)
    return () => clearTimeout(t)
  }, [message])
  return (
    <div data-dsh-panel={panel}>
      <div className="shell">
        <div className="main" ref={body}>
          <div className="panel-head">
            <header>
              <PanelsTopLeft size={22} />
              <strong className="product">{title}</strong>
              <div className="spacer" />
              <button onClick={() => go('app/' + id + '/inbox')}>
                <ClipboardList size={15} />
                我的待办{app?.pending ? ' · ' + app.pending : ''}
              </button>
              <button className="bare" onClick={back}>
                <MessagesSquare size={15} />
                返回会话
              </button>
            </header>
            <nav className="st-actions" style={{ paddingBottom: 12, flexWrap: 'wrap' }}>
              {app?.pages.map((p, i) => (
                <button
                  key={p.id}
                  aria-pressed={section === p.id || (!section && !i)}
                  onClick={() => go('app/' + id + '/' + p.id)}
                >
                  {p.title}
                </button>
              ))}
            </nav>
          </div>
          <main>
            {error && (
              <p className="note warn" role="alert">
                {error}
              </p>
            )}
            {app ? (
              <BusinessNotice.Provider value={notify}>
                <Business app={app} section={section} />
              </BusinessNotice.Provider>
            ) : (
              !error && <p>正在加载应用…</p>
            )}
          </main>
          {message && (
            <div className="toast" role="status">
              {message}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function apply(ctx: Context) {
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel }, () => (
      <Application back={() => ctx.layout.selectPanel(null)} />
    ))
    const selected = () => ctx.layout.panelInfo.getSnapshot().activePanelId === panel
    const select = () => {
      if (location.hash.startsWith(prefix) && !selected()) ctx.layout.selectPanel(panel)
    }
    let active = selected()
    yield ctx.layout.panelInfo.subscribe(() => {
      if (active && !selected() && location.hash.startsWith(prefix))
        history.replaceState(history.state, '', location.pathname + location.search)
      active = selected()
    })
    window.addEventListener('hashchange', select)
    yield () => window.removeEventListener('hashchange', select)
    select()
  })
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: -9, label: title }, Icon)
  )
}
