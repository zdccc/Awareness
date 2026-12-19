import { z } from 'zod'
import type { SourcePort } from './protocol'

const target = z.strictObject({ service: z.string(), version: z.string() })
const approval = z.strictObject({
  target,
  approvalOrder: z.int().positive(),
  changeSummary: z
    .string()
    .max(240)
    .describe('本次通过的变更摘要，最多 240 字符')
    .meta({ modelReadable: true }),
})
const release = z.strictObject({
  target,
  approvalOrder: z.int().positive(),
  changes: z.array(z.strictObject({ title: z.string(), area: z.string() })),
  evidence: z.array(z.strictObject({ ref: z.string(), kind: z.string() })),
})
const filter = z.strictObject({ service: z.string() })
const detailKey = z.strictObject({ key: z.string(), revision: z.string() })
const details = { contract: 'devops.release.v1', schema: release }

// 两套系统的 Mock 共用同一契约。生产适配器可以按各自的协议读取上游。
export function releasePorts(
  data: z.infer<typeof release>,
  occurredAt: string
): Record<string, SourcePort> {
  const key = 'order-7',
    revision = '1'
  return {
    approved: {
      kind: 'event',
      description: '电子流通过，携带生效的服务版本、通过次序与变更摘要。',
      output: { contract: 'devops.approved.v1', schema: approval },
      async pull(cursor) {
        const snapshot = approval.parse({
          target: data.target,
          approvalOrder: data.approvalOrder,
          changeSummary: data.changes
            .map((c) => c.title)
            .join('、')
            .slice(0, 240),
        })
        return { items: cursor ? [] : [{ key, revision, occurredAt, data: snapshot }], nextCursor: '7' }
      },
    },
    detail: {
      kind: 'query',
      description: '按电子流号和修订读取当时的变更与证据，供研判复核。',
      input: { contract: 'devops.revision.v1', schema: detailKey },
      output: details,
      async read(params) {
        const ref = detailKey.parse(params)
        if (ref.key !== key) return { status: 'not_found', reason: '没有这张电子流' }
        if (ref.revision !== revision)
          return { status: 'revision_missing', reason: '没有指定修订的快照' }
        return { status: 'ok', data, asOf: occurredAt, revision }
      },
    },
    releases: {
      kind: 'query',
      description: '列出指定服务的发布记录，供页面展示。',
      input: { contract: 'devops.filter.v1', schema: filter },
      output: { contract: 'devops.releases.v1', schema: z.array(release) },
      async read(params) {
        const { service } = filter.parse(params)
        return {
          status: 'ok',
          data: service === data.target.service ? [data] : [],
          asOf: occurredAt,
          revision,
        }
      },
    },
  }
}
