import { followRisk } from './risk'
import {
  Annotation,
  StateGraph,
  MemorySaver,
  START,
  END,
  Command,
  interrupt,
} from '@langchain/langgraph'
import { serialize, deserialize } from 'node:v8'
import type { Context } from '@deepseek-ai/cordis'
import type { DatabaseSync } from 'node:sqlite'
import { ensure, type Run } from '../../shared/platform'

const state = Annotation.Root({
  run: Annotation<Run>(),
  next: Annotation<'review' | 'branch' | 'submit' | 'stop'>(),
})
type Hooks = {
  check: (r: Run) => 'review' | 'branch' | 'submit' | 'stop'
  branch: (r: Run) => Promise<void>
  submit: (r: Run) => Promise<void>
  saved: (r: Run) => void
}

// 普通步骤的完成进度与业务数据一起保存在 SQLite。中断时另存 LangGraph 的任务、写入和检查点。
// 每个 invoke 独享一个 saver，避免把其他应用的状态带进当前审批。
export async function drive(db: DatabaseSync, run: Run, hooks: Hooks, answer?: boolean) {
  const saver = new MemorySaver()
  db.exec(
    'CREATE TABLE IF NOT EXISTS workflow_checkpoints(id TEXT PRIMARY KEY,format INTEGER NOT NULL,snapshot BLOB NOT NULL)'
  )
  const previous = db.prepare('SELECT * FROM workflow_checkpoints WHERE id=?').get(run.id)
  const restoring = answer !== undefined && run.engine === 'langgraph'
  if (restoring) {
    ensure(previous?.format === 1 && previous.snapshot instanceof Uint8Array, '缺少兼容的审批检查点')
    const saved = deserialize(previous.snapshot)
    saver.storage = saved.storage
    saver.writes = saved.writes
  }
  const graph = new StateGraph(state)
    .addNode('authorize', ({ run }) => {
      const current = structuredClone(run)
      const next = hooks.check(current)
      return { run: current, next }
    })
    .addNode('approval', ({ run }) => {
      const ok = interrupt({ id: run.id, target: run.todo[0].target, steps: run.steps })
      const r = structuredClone(run)
      if (ok === true) {
        r.todo[0].approved = true
        r.trace.push('管理员已批准 ' + r.todo[0].target)
      } else {
        r.state = 'denied'
        r.trace.push('管理员已拒绝')
      }
      return { run: r }
    })
    .addNode('route', async ({ run }) => {
      const r = structuredClone(run)
      await hooks.branch(r)
      hooks.saved(r)
      return { run: r }
    })
    .addNode('operation', async ({ run }) => {
      const r = structuredClone(run)
      await hooks.submit(r)
      hooks.saved(r)
      return { run: r }
    })
    .addEdge(START, 'authorize')
    .addConditionalEdges('authorize', (s) => s.next, {
      review: 'approval',
      branch: 'route',
      submit: 'operation',
      stop: END,
    })
    .addEdge('approval', 'authorize')
    .addEdge('route', 'authorize')
    .addEdge('operation', 'authorize')
    .compile({ checkpointer: saver })
  const config = { configurable: { thread_id: 'aw:' + run.id }, recursionLimit: 160 }
  const result = await graph.invoke(
    restoring ? new Command({ resume: answer }) : { run: structuredClone(run) },
    config
  )
  const r = result.run as Run
  ensure(r?.id === run.id, '运行检查点不匹配')
  if (r.state === 'review') {
    ensure(
      '__interrupt__' in result && Array.isArray(result.__interrupt__) && result.__interrupt__.length,
      '未能保存审批中断'
    )
  }
  // 宿主将挂起状态与中断快照写入同一个保存点。
  const blob =
    r.state === 'review' ? serialize({ storage: saver.storage, writes: saver.writes }) : undefined
  return {
    result: r,
    checkpoint() {
      if (blob) db.prepare('INSERT OR REPLACE INTO workflow_checkpoints VALUES(?,1,?)').run(run.id, blob)
      else db.prepare('DELETE FROM workflow_checkpoints WHERE id=?').run(run.id)
    },
  }
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    awarenessGraph: typeof drive
    awarenessRiskFlow: typeof followRisk
  }
}
export const name = 'awareness-workflow-runtime'
export function apply(ctx: Context) {
  ctx.provide('awarenessGraph', drive)
  ctx.provide('awarenessRiskFlow', followRisk)
}
