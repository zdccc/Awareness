import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { sev, type State } from '../../shared/model'

// 交互对话与自动研判使用不同模型路由。演示对话只能查询快照，没有提交指令的能力。
export function chatAnswer(state: State, question: string) {
  const solution = state.solutions.find((s) => question.includes(s.name))
  const pending = state.tasks.filter((t) => t.state === '待审批')
  const high = state.solutions.filter((s) => s.level >= 2).sort((a, b) => b.level - a.level)
  const prefix = '**Awareness · 本地模拟查询**\n\n'
  if (solution) {
    const assessment = solution.history[0]
    return (
      prefix +
      '**' +
      solution.name +
      '** 当前为 **' +
      sev(solution.level) +
      '**。\n\n' +
      (assessment?.reason ?? solution.intro) +
      '\n\n在 Awareness → 解决方案中可查看研判依据和历史记录。'
    )
  }
  if (/审批|待办|处置任务/.test(question)) {
    return (
      prefix +
      '当前有 **' +
      pending.length +
      ' 项待审批**。请在 Awareness → 处置任务中查看详情并决定是否批准。'
    )
  }
  if (/方案|风险|态势|概览|总览|看护|情况/.test(question)) {
    return (
      prefix +
      '正在看护 **' +
      state.solutions.length +
      ' 个解决方案**，其中 **' +
      high.length +
      ' 个为高风险及以上**，有 **' +
      pending.length +
      ' 项待审批**。' +
      (high.length
        ? '\n\n' +
          high
            .slice(0, 8)
            .map((s) => '- ' + s.name + ' · ' + sev(s.level))
            .join('\n')
        : '') +
      '\n\n点击左侧 **Awareness** 可查看看板，或输入方案名查看研判依据。'
    )
  }
  return (
    prefix +
    '这里可以只读查询演示数据。试试「当前有哪些高风险方案？」或「有多少待审批任务？」。进入左侧 **Awareness** 可查看看板、编排工作流并处理审批。'
  )
}

export class ChatModel extends LlmAdapter {
  constructor(
    private readonly snapshot: () => State,
    private readonly createDraft?: (
      kind: string,
      prompt: string
    ) => Promise<{ id: string; title: string }>
  ) {
    super()
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const message = options.messages.findLast((m) => m.role === 'user')
    const question =
      message?.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('') ?? ''
    let text = chatAnswer(this.snapshot(), question)
    if (
      this.createDraft &&
      /^(请|帮我|请帮我)?(创建|生成|设计|新建).{0,160}(看板|页面|流程)/.test(question.trim())
    ) {
      const flow = /流程/.test(question)
      try {
        const draft = await this.createDraft(flow ? 'flow' : 'page', question)
        text =
          '已生成本地模拟草稿「' +
          draft.title +
          '」，尚未发布。打开 Awareness → 管理面 → ' +
          (flow ? '工作流' : '页面库') +
          ' 编辑模板，再到应用管理同步并发布。'
      } catch (e) {
        text = '草稿未生成。' + (e instanceof Error ? e.message : '请检查描述和已启用的插件。')
      }
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
