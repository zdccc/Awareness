import { useState, useEffect } from 'react'
import { useApp, go } from './common'
import { api, Box, Choices, Title, link } from './studio/common'
import { requests, type AppAdmin, type AppSpec } from '../shared/applications'
import type { StudioData } from '../shared/platform'

export function RiskOptions() {
  const { s, notify } = useApp()
  const [origin, load] = useState<AppAdmin>(),
    [form, set] = useState<AppSpec>(),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  useEffect(() => {
    api<StudioData>({ type: 'catalog' })
      .then((d) => {
        const a = d.applications?.find((a) => a.id === 'risk')
        if (!a) throw Error('未找到应用')
        load(a)
        set(a.config)
      })
      .catch((e) => fail(e.message))
  }, [])
  if (!origin || !form) return <p>{error || '正在加载应用选项…'}</p>
  const patch = (v: Partial<AppSpec>) => set({ ...form, ...v })
  return (
    <div className="studio st-stack">
      <Title title="风险看护选项" sub="这些设置随应用版本发布。保存后可在管理面预览、检查和发布。">
        <button onClick={() => go('app/risk')}>返回应用</button>
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            lock(true)
            try {
              await api({ type: 'applicationDraft', id: 'risk', revision: origin.revision, spec: form })
              link('manage', 'risk')
            } catch (e) {
              notify((e as Error).message, true)
            } finally {
              lock(false)
            }
          }}
        >
          保存到应用草稿
        </button>
      </Title>
      <div className="app-grid">
        <Box title="看板展示">
          <label className="st-check">
            <input
              type="checkbox"
              checked={form.summary}
              onChange={(e) => patch({ summary: e.target.checked })}
            />
            增加研判摘要
          </label>
          <Choices
            label="看板数据范围"
            empty="全部解决方案"
            items={[...new Set(s.solutions.flatMap((sol) => sol.tags))].map((id) => ({ id, title: id }))}
            value={form.tag}
            onChange={(tag) => patch({ tag })}
          />
        </Box>
        <Box title="方案列表的行操作">
          <Choices
            label="绑定处置动作"
            empty="关闭行操作"
            items={Object.entries(requests).map(([id, title]) => ({ id, title }))}
            value={form.request}
            onChange={(v) => patch({ request: v as AppSpec['request'] })}
          />
          {form.request && (
            <Choices
              label="审批人"
              value={form.reviewer}
              items={[
                { id: 'owner', title: '方案负责人' },
                { id: 'duty', title: '值班负责人' },
              ]}
              onChange={(v) => patch({ reviewer: v as AppSpec['reviewer'] })}
            />
          )}
          <p>按方案、服务和当前版本发起。标签和流程的禁止策略仍生效。</p>
        </Box>
      </div>
    </div>
  )
}
