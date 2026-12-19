import type { Context } from '@deepseek-ai/cordis'
import {
  LlmAdapter,
  createUserMessage,
  type StreamChunk,
  type GenerateOptions,
} from '@deepseek-ai/dsh-llm'
import { ensure, type Ask, type Question } from '../../shared/platform'

type Designer = (q: Extract<Question, { prompt: string }>) => unknown
export function simulate(req: Question, design?: Designer): unknown {
  if (req.kind === 'node') throw Error('模拟模型不支持处理节点，请选择 DSH 模型')
  if (req.kind !== 'decide') {
    ensure(design, '尚未启用生成器')
    return design(req)
  }
  const n = Number(req.input.severity ?? req.input.impact ?? req.input.level ?? 0)
  const count = Object.values(req.evidence).reduce((v, rows) => v + rows.length, 0)
  const stop = /仅观察|只读|停止后续/.test(req.instructions)
  const act = !stop && n >= req.threshold
  const targets = act ? req.available.slice(0, /全部|并行/.test(req.instructions) ? 4 : 1) : []
  return {
    targets,
    reason:
      '查阅 ' +
      count +
      ' 条记录，影响等级 ' +
      n +
      '，' +
      (stop ? '按指令仅观察' : targets.length ? '建议执行 ' + targets.join('、') : '无须继续'),
  }
}
class Offline extends LlmAdapter {
  constructor(private design?: Designer) {
    super()
  }
  async *stream(o: GenerateOptions): AsyncIterable<StreamChunk> {
    const block = o.messages.at(-1)?.content.find((b) => b.type === 'text')
    if (!block || block.type !== 'text') throw Error('模型输入缺失')
    const text = JSON.stringify(simulate(JSON.parse(block.text), this.design))
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
export function createModel(ctx: Context, design?: Designer): Ask {
  ctx.effect(() => ctx.llm.registerAdapter(['awareness-studio'], new Offline(design)))
  return async (model, req) => {
    ensure(['local', 'conservative'].includes(model), '模型未授权')
    const input =
      model === 'conservative' && req.kind === 'decide'
        ? { ...req, threshold: Math.max(3, req.threshold) }
        : req
    const messages = [
      createUserMessage({
        content: [{ type: 'text', text: JSON.stringify(input) }],
        source: { kind: 'user' },
      }),
    ]
    let body = '',
      complete = false
    const chunks = ctx.llm.stream({
      provider: 'awareness-studio',
      model,
      messages,
      signal: AbortSignal.timeout(10000),
      maxTokens: 4096,
    })
    for await (const chunk of chunks) {
      if (chunk.type === 'text-delta') body += chunk.text
      if (chunk.type === 'finish') complete = chunk.reason.kind === 'stop'
      ensure(body.length <= 32000, '生成内容超过限制')
    }
    ensure(complete, '模型未正常结束')
    return JSON.parse(body)
  }
}
