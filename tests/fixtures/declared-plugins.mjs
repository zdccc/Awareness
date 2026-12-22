// 使用官方 DSH --patch 装载两个具名插件。测试进程使用独立 profile。
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function installProviders(dir, { web = false, review = false, disabled = false } = {}) {
  const folder = join(dir, 'plugins')
  mkdirSync(folder, { recursive: true })
  const source = web ? 'warehouse' : 'inventory'
  const process = review ? 'review.form' : web ? 'book' : 'record'
  const fields =
    web || review
      ? {
          subject: { title: '主题', type: 'string' },
          severity: { title: '影响等级', type: 'number', modelReadable: true },
        }
      : { item: { title: '事项', type: 'string' }, count: { title: '数量', type: 'number' } }
  const input = web ? { subject: '库存', severity: 2 } : undefined
  const names = [
    { kind: 'source', id: source, title: '库存变化', example: input },
    { kind: 'process', id: process, title: '库存登记' },
  ]
  const entries = []
  for (const { kind, id, title, example } of names) {
    const file = join(folder, kind + '.mjs')
    const header = `export const name='@test/${kind}-${id}'
export const inject=['awarenessPlugins','awareness']
export function apply(ctx) {
  ctx.awarenessPlugins.register({...create({storage:ctx.awareness.studio.storage}),standaloneModule:'export default '+create.toString()})
}
function create({storage:db}) {
  const fields=${JSON.stringify(fields)}
  const item=${JSON.stringify({ id, title })}
  const meta={...item,kind:'${kind}',version:'1.0',description:'独立 DSH 模块'}
`
    const body =
      kind === 'source'
        ? `
  return {...meta,
    sources:[{...item,fields,example:${JSON.stringify(example)},topic:item.id+'.changed'}],
    queries:[{id:item.id+'.records',title:'库存记录',fields,read:(_, {records})=>records(item.id).map(e=>e.data)}]
  }
}`
        : `
  db.exec('CREATE TABLE IF NOT EXISTS fixture_receipts(process TEXT,operation TEXT PRIMARY KEY,input TEXT)')
  const receiptQuery=item.id+'.records'
  return {...meta,
    workflows:[{...item,fields,receiptQuery,policy:'review',output:{summary:{title:'结论',type:'string'}},
      execute(input,{key}) {
        db.prepare('INSERT OR IGNORE INTO fixture_receipts VALUES(?,?,?)').run(item.id,key,JSON.stringify(input))
        return {summary:'已登记 '+key}
      }
    }],
    queries:[{id:receiptQuery,title:'登记回执',fields,read:()=>db.prepare('SELECT input FROM fixture_receipts WHERE process=?').all(item.id).map(r=>JSON.parse(r.input))}]
  }
}`
    writeFileSync(file, header + body)
    entries.push({
      id: 'native-' + kind,
      name: file,
      inject: ['awareness', 'awarenessPlugins'],
      disabled: disabled && kind === 'process',
    })
  }
  writeFileSync(join(dir, 'plugins.patch.yml'), JSON.stringify([{ insert: entries }]))
}
