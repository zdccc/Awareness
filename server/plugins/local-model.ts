import { LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { randomUUID } from 'node:crypto'
import type { Evidence, Rule, Service } from '../../shared/model'

export type ScopeFacts = {
  name: string
  floor: number
  tags: string[]
  rules: Rule[]
  services: Service[]
}
export type Knowledge = { intro: string; available: boolean; entries: Evidence[] }
export type Decision = {
  level: number
  priority: string
  reason: string
  gap: string
  plan: 'follow-up' | 'observe'
}

// 只有模型回复是离线模拟的。适配器只读取 Harness 交给它的消息和工具声明。
function propose(scope: ScopeFacts, records: Evidence[], knowledge: Knowledge): Decision {
  const { services, rules } = scope
  const worst = [...services].sort((a, b) => b.impact - a.impact)[0]!
  const missing = services.filter((x) => x.missing)
  const level = Math.max(scope.floor, worst.impact)
  const priority =
    level >= 2 || ((level || missing.length) && rules.some((r) => r.effect === 'priority'))
      ? 'P1'
      : level || missing.length
        ? 'P2'
        : 'P3'
  const latest = records[0] ?? knowledge.entries[0]
  const reason = [
    worst.name + ' ' + worst.version + ' · ' + worst.change + '。',
    latest ? '最新跟进记录为“' + latest.detail + '”。' : '',
    knowledge.available ? knowledge.intro : '业务 Wiki 已停用，业务背景暂未核实。',
    scope.floor > worst.impact ? '仍有独立的未结事项，保留原有风险下限。' : '',
    rules.some((r) => r.effect === 'context') ? '清单核对涉及 ' + services.length + ' 项服务。' : '',
  ].join('')
  const gap = missing.length
    ? '待补充 ' + missing.map((x) => x.name + ' ' + x.version).join('、') + ' 的当前版本复核材料。'
    : !knowledge.available
      ? '等待恢复业务知识来源。'
      : ''
  return { level, priority, reason, gap, plan: level >= 2 ? 'follow-up' : 'observe' }
}

function* request(name: string, args: object = {}): Generator<StreamChunk> {
  const id = ToolCallId(randomUUID())
  const block = { type: 'tool-call' as const, id, name, arguments: JSON.stringify(args) }
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: block.arguments }
  yield { type: 'block-end', index: 0, block }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}
export class LocalModel extends LlmAdapter {
  async *stream(o: GenerateOptions): AsyncIterable<StreamChunk> {
    const observations = new Map<string, unknown>()
    for (const message of o.messages) {
      if (message.role !== 'tool') continue
      if (message.isError) throw Error('研判工具执行失败，结束当前轮次')
      const body = message.content.find((b) => b.type === 'text')
      if (!body) throw Error('研判工具缺少结果')
      const data = JSON.parse(body.text)
      observations.set(data.source, data.value)
    }
    for (const name of ['read_solution', 'read_records', 'read_knowledge']) {
      if (o.tools?.some((t) => t.name === name) && !observations.has(name)) {
        yield* request(name)
        return
      }
    }
    if (!observations.has('submit_assessment')) {
      const scope = observations.get('read_solution') as ScopeFacts
      const records = observations.get('read_records') as Evidence[]
      const knowledge = observations.get('read_knowledge') as Knowledge | undefined
      if (!scope || !records) throw Error('缺少必要证据')
      yield* request(
        'submit_assessment',
        propose(scope, records, knowledge ?? { intro: '', available: false, entries: [] })
      )
      return
    }
    const text = '已提交研判建议，后续处置由授权策略决定。'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
