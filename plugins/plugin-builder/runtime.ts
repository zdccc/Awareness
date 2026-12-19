import type { Context } from '@deepseek-ai/cordis'
import type {} from '../../server/platform/discovery'
import type {} from '../../server/main'
import { isDeepStrictEqual } from 'node:util'
import { ensure, object, validate, type Row } from '../../shared/platform'
import { invoke } from './sandbox'
import { request } from './http'
import type { Release } from './contract'

// DSH 管理插件生命周期，隔离进程只得到这次调用获准使用的数据与方法。
export function isolatedPlugin(spec: Release, files: Record<string, string>) {
  ensure(spec.mode === 'typescript', '无效的 TypeScript 版本')
  const { kind, id, title, description, version } = spec
  const name = '@awareness/' + kind + '-' + id
  return {
    name,
    inject: ['awarenessPlugins', 'awareness'],
    apply(ctx: Context) {
      const db = ctx.awareness.studio.storage
      db.exec(
        'CREATE TABLE IF NOT EXISTS builder_receipts(plugin TEXT, operation TEXT, payload TEXT, PRIMARY KEY(plugin,operation))'
      )
      const receipts = () =>
        db
          .prepare('SELECT payload FROM builder_receipts WHERE plugin=? ORDER BY rowid DESC LIMIT 5000')
          .all(id)
          .map((r) => JSON.parse(String(r.payload)))
      const http = (key?: string, signal?: AbortSignal) => async (method: string, body: unknown) => {
        ensure(
          spec.network &&
            (key ? method === 'post' && object(body) : method === 'get' && kind === 'source'),
          '插件未授权此请求'
        )
        return request(id, key ? body : undefined, key, signal)
      }
      const meta = {
        id,
        title,
        description,
        version,
        queries: spec.queries.map((q) => ({
          ...q,
          async read(input: Row, context: { records: (id: string) => { data: Row }[] }) {
            const events = kind === 'source' && spec.topic ? context.records(id).map((e) => e.data) : []
            const res = await invoke(
              files,
              {
                action: 'read',
                query: q.id,
                input,
                events,
                receipts: kind === 'process' ? receipts() : [],
              },
              http()
            )
            ensure(Array.isArray(res.rows) && Array.isArray(res.origins), '查询返回格式无效')
            // 查询常会复制事件对象。仅在内容唯一吻合时恢复来源，重复数据不能猜测。
            const signature = (row: Row) =>
              JSON.stringify(
                Object.keys(row)
                  .sort()
                  .map((k) => [k, row[k]])
              )
            const unique = new Map<string, Row | undefined>()
            for (const event of events) {
              const key = signature(event)
              unique.set(key, unique.has(key) ? undefined : event)
            }
            return res.rows.map((row: Row, i: number) => {
              const j = res.origins[i]
              if (Number.isInteger(j) && isDeepStrictEqual(row, events[j])) return events[j]
              return unique.size && object(row) ? (unique.get(signature(row)) ?? row) : row
            })
          },
        })),
      }
      if (spec.kind === 'source') {
        ctx.awarenessPlugins.register({
          ...meta,
          kind: 'source',
          sources: spec.topic
            ? [
                {
                  id,
                  title,
                  topic: spec.topic,
                  fields: spec.fields,
                  ...(spec.pollable
                    ? {
                        poll: async (time: number) =>
                          (await invoke(files, { action: 'poll', time }, http())).value,
                      }
                    : {}),
                },
              ]
            : [],
        })
      } else {
        ctx.awarenessPlugins.register({
          ...meta,
          kind: 'process',
          workflows: [
            {
              id,
              title,
              fields: spec.fields,
              policy: spec.policy,
              output: spec.output,
              receiptQuery: spec.receiptQuery,
              async execute(input, { key, signal }) {
                const res = await invoke(
                  files,
                  { action: 'execute', key, input, receipts: receipts() },
                  http(key, signal)
                )
                validate(spec.output, res.value)
                if (res.record !== undefined) {
                  const q = spec.queries.find((q) => q.id === spec.receiptQuery)
                  ensure(q, '登记回执需要声明 receiptQuery')
                  validate(q.fields, res.record)
                  ensure(!signal.aborted, '操作已取消')
                  db.prepare('INSERT OR IGNORE INTO builder_receipts VALUES(?,?,?)').run(
                    id,
                    key,
                    JSON.stringify(res.record)
                  )
                }
                return res.value
              },
            },
          ],
        })
      }
    },
  }
}
