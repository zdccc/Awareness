import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Modal, Entry, useStudio, link } from './common'
export function Draft({ kind }: { kind: 'page' | 'flow' }) {
  const { data: d, save, busy } = useStudio()
  const [open, show] = useState(false),
    [prompt, set] = useState('')
  if (!d.runtime?.model || d.runtime.canDraft === false) return null
  const examples =
    kind === 'page'
      ? d.catalog.queries
          .filter((q) => !Object.values(q.input ?? {}).some((f) => !f.optional))
          .slice(-2)
          .map((q) => '用「' + q.title + '」生成包含数量、明细和摘要的页面')
      : d.catalog.workflows
          .filter((o) => o.id !== 'response.request')
          .slice(-2)
          .map((o) => '按固定顺序执行「' + o.title + '」')
  return (
    <>
      <button onClick={() => show(true)} className="platform-link">
        <Sparkles size={15} />
        AI 生成{kind === 'page' ? '页面' : '流程'}
      </button>
      {open && (
        <Modal title="AI 生成草稿" close={() => show(false)}>
          <p>模型根据当前已登记的数据接口、组件和动作生成配置。人工发布后才会生效。</p>
          <Entry name="需求描述">
            <textarea
              placeholder={examples[0]}
              rows={5}
              value={prompt}
              maxLength={800}
              onChange={(e) => set(e.target.value)}
            />
          </Entry>
          {examples.length > 0 && <strong>来自已接入插件的示例</strong>}
          {examples.map((t) => (
            <button key={t} className="st-example" onClick={() => set(t)}>
              {t}
            </button>
          ))}
          <button
            className="primary"
            disabled={busy || !prompt.trim()}
            onClick={async () => {
              const draft = await save({ type: 'draft', kind, prompt })
              if (draft) link(kind === 'page' ? 'pages' : 'flows', draft.id)
            }}
          >
            生成草稿
          </button>
        </Modal>
      )}
    </>
  )
}
