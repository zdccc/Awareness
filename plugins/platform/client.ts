import type { Context } from '@deepseek-ai/cordis'
import { apply as web } from '../web/client'
import { apply as studio } from '../studio/client'
import { apply as workflows } from '../workflow-studio/client'
import { apply as builder } from '../plugin-builder/client'

export { inject } from '../web/client'

// 宿主只发现一个侧栏入口，所有扩展共用该入口登记的面板和宿主 React。
export function apply(ctx: Context, config: { management: { get: () => boolean } }) {
  web(ctx)
  if (!config.management.get()) return
  studio(ctx)
  workflows(ctx)
  builder(ctx)
}
