import { platform } from '../../server/main'
import { Engine } from '../../server/engine'
import { ChatModel } from '../../server/plugins/chat-model'
import { createModel } from '../../server/platform/intelligence'
import { design } from '../../server/platform/designer'
import { connectRisk } from '../../plugins/lib/bridge'

export default platform((ctx, path) => {
  const engine = new Engine(ctx, path)
  return {
    engine,
    ask: createModel(ctx, design),
    attach(studio) {
      connectRisk(engine, studio)
      ctx.effect(() =>
        ctx.llm.registerAdapter(
          ['awareness-chat'],
          new ChatModel(
            () => engine.data,
            (kind, prompt) => studio.exclusive(() => studio.draft(kind, prompt))
          )
        )
      )
    },
  }
})
