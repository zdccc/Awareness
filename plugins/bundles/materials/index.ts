import type { Factory } from '../../../server/platform/registry'
import { field, standardOutput, mapFields } from '../../../shared/platform'
import { evidenceFields as fields } from '../../lib/risk'

// 只创建本地回执。预置模板不订阅电子流，绑定到应用并发布后才开始投递。
const materials: Factory = ({ ctx }) => {
  const db = ctx.awareness.studio.storage
  db.exec(
    'CREATE TABLE IF NOT EXISTS material_receipts(op TEXT PRIMARY KEY,service TEXT,version TEXT,at INTEGER)'
  )
  const args = mapFields(fields, fields)
  return {
    id: 'materials',
    title: '发版复核材料',
    version: '1.0',
    description: '按服务和版本申请复核材料，查询本机模拟回执。',
    actions: [
      {
        id: 'materials.request',
        title: '申请版本复核材料',
        fields,
        output: standardOutput,
        policy: 'review',
        execute(input, { key }) {
          db.prepare('INSERT OR IGNORE INTO material_receipts VALUES(?,?,?,?)').run(
            key,
            String(input.service),
            String(input.version),
            Date.now()
          )
          return { summary: '已模拟受理 ' + input.service + ' · ' + input.version + '，回执 ' + key }
        },
      },
      {
        id: 'materials.advice',
        title: '生成复核提示',
        fields,
        output: standardOutput,
        effect: 'none',
        policy: 'auto',
        execute(input) {
          return {
            summary:
              '请核对 ' +
              input.service +
              ' 的 ' +
              input.version +
              ' 版复核材料是否覆盖「' +
              String(input.note).slice(0, 400) +
              '」',
          }
        },
      },
    ],
    queries: [
      {
        id: 'materials.receipts',
        title: '发版复核回执',
        input: { service: field('服务编号', 'string', true) },
        fields: {
          op: field('回执编号'),
          service: fields.service,
          version: fields.version,
          at: { ...field('受理时间', 'number'), format: 'datetime' },
        },
        read: ({ service }) =>
          db
            .prepare(
              'SELECT * FROM material_receipts WHERE ? IS NULL OR service=? ORDER BY at DESC LIMIT 200'
            )
            .all(service ? String(service) : null, service ? String(service) : null)
            .map((r) => ({
              op: String(r.op),
              service: String(r.service),
              version: String(r.version),
              at: Number(r.at),
            })),
      },
    ],
    flows: [
      {
        id: 'release.review',
        title: '发版材料复核',
        mode: 'hybrid',
        fields,
        policy: 'auto',
        model: 'local',
        modelFields: ['note', 'impact'],
        skipIf: { field: 'impact', op: 'lt', value: 1 },
        instructions: '根据发版变更判断是否需要复核提示，材料不足时建议核实。',
        output: standardOutput,
        steps: [
          {
            id: 'required',
            when: 'field',
            condition: { field: 'impact', op: 'gte', value: 2 },
            target: 'materials.request',
            args,
          },
          { id: 'suggest', when: 'model', target: 'materials.advice', args },
        ],
      },
    ],
  }
}
export default materials
