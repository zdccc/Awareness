import type { Engine } from '../../server/engine'
import type { Studio } from '../../server/platform/studio'
import { current } from '../../shared/model'

// 桥接既有看护应用。事件和业务快照共用一次 SQLite 提交，回滚时不留下孤立的事件。
export function connectRisk(engine: Engine, studio: Studio) {
  engine.onCommit = (before, after) => {
    if (!studio.registry.available('risk.changes')) return
    for (const sol of after.solutions) {
      const previous = before.solutions.find((x) => x.id === sol.id)
      const a = current(sol)
      if (
        !a ||
        (previous && current(previous)?.at === a.at && previous.history.length === sol.history.length)
      )
        continue
      studio.publish('risk.changes', 'assessment-' + sol.id + '-' + after.revision, {
        sid: sol.id,
        subject: sol.name,
        severity: sol.level,
        detail: a.reason.slice(0, 3000) || a.trigger,
      })
    }
  }
}
