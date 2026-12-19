import { readFile } from 'node:fs/promises'
import { Context } from '@deepseek-ai/cordis'
import * as core from './core'
import * as studio from './studio'
import release from './release'
import materials from './material'
import type { Decide } from './protocol'

// 本地只读演示。真实的应用插件由 DSH 加载，见 native-profile.test.ts。
const root = new Context()
const plugins = [
  await root.plugin(core),
  await root.plugin(release, { project: 'example' }),
  await root.plugin(materials, { queue: 'EXAMPLE' }),
  await root.plugin(studio),
]
try {
  let ctx!: Context
  plugins.push(
    await root.plugin({
      name: 'preview',
      inject: ['awarenessCatalog', 'awarenessStudio'],
      apply(context: Context) {
        ctx = context
      },
    })
  )
  const manager = ctx.awarenessStudio
  if (process.argv.includes('--capabilities')) {
    console.log(JSON.stringify([...manager.list('source'), ...manager.list('process')], null, 2))
  } else {
    const draft = JSON.parse(
      await readFile(new URL('../../docs/examples/release-watch.json', import.meta.url), 'utf8')
    )
    const {
      items: [item],
    } = await ctx.awarenessCatalog.pull('devops', 'approved', undefined, {
      signal: AbortSignal.timeout(2000),
      traceId: 'preview',
    })
    const decide: Decide = async () => ({
      branch: 'request',
      reason: '模拟模型建议核实新增对外数据交换的报告范围',
    })
    if (!item.data || typeof item.data !== 'object' || Array.isArray(item.data))
      throw Error('示例事件无效')
    const results = []
    for (const service of ['s2', 's3', 's1']) {
      const event = {
        ...item,
        key: 'example-' + service,
        data: { ...item.data, target: { service, version: '2.5' } },
      }
      const result = await manager.preview(draft, event, { decide })
      const [decision] = result.trace
      results.push({
        服务: service,
        命中规则: decision.rule ?? '默认',
        分支: decision.branch,
        模拟模型调用: result.modelCalls,
        处置计划:
          result.plans.map((p) => p.plugin + '.' + p.port + ' (' + p.policy + ')').join(', ') || '无',
      })
    }
    console.table(results)
  }
} finally {
  for (const plugin of plugins.reverse()) await plugin.dispose()
}
