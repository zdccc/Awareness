import { AsyncLocalStorage } from 'node:async_hooks'
import { type DatabaseSync } from 'node:sqlite'
import { type Envelope, type Row, ensure } from '../../shared/platform'
import { Bus } from './bus'
import { type Registry } from './registry'

type Schedule = { source: string; seconds: number; next: number; error?: string }
export class Sources {
  readonly bus: Bus
  readonly schedules: Schedule[]
  subscribers: (topic: string) => string[] = () => []
  // 同一动作异步触发的事件（含领域提交回调）继续沿用因果链深度。
  protected readonly eventDepth = new AsyncLocalStorage<number>()
  private polling = false
  constructor(
    readonly registry: Registry,
    db: DatabaseSync,
    readonly now: () => number = Date.now
  ) {
    this.bus = new Bus(db, registry, now)
    this.schedules = this.bus.load('schedules', [])
    for (const id of this.bus.load<string[]>('disabled', [])) registry.disabled.add(id)
  }
  setEnabled(id: string, enabled: boolean) {
    ensure(this.registry.packages.has(id) && typeof enabled === 'boolean', '找不到插件')
    if (enabled) this.registry.disabled.delete(id)
    else this.registry.disabled.add(id)
    this.bus.save('disabled', [...this.registry.disabled])
  }
  publish(source: string, key: string, data: Row) {
    const { topic } = this.registry.get('sources', source)
    return this.bus.publish(source, key, data, this.subscribers(topic), this.eventDepth.getStore() ?? 0)
  }
  query(id: string, params: Row = {}, allow?: string[]) {
    return this.registry.query(id, params, { records: (source) => this.bus.records(source) }, allow)
  }
  schedule(source: string, seconds: number) {
    ensure(
      Number.isSafeInteger(seconds) && (seconds === 0 || (seconds >= 10 && seconds <= 86400)),
      '采集周期应为 10 到 86400 秒，0 表示关闭'
    )
    if (seconds) ensure(this.registry.get('sources', source).poll, '该插件不支持轮询')
    const index = this.schedules.findIndex((s) => s.source === source)
    if (index >= 0) this.schedules.splice(index, 1)
    if (seconds) this.schedules.push({ source, seconds, next: this.now() + seconds * 1000 })
    this.bus.save('schedules', this.schedules)
  }
  async poll() {
    if (this.polling) return
    this.polling = true
    try {
      for (const job of [...this.schedules]) {
        if (job.next > this.now() || !this.registry.available(job.source)) continue
        const at = job.next
        try {
          const source = this.registry.get('sources', job.source)
          ensure(source.poll, '未实现采集')
          const data = await deadline(Promise.resolve(source.poll(at)), 8000)
          if (!this.schedules.includes(job)) continue
          this.publish(job.source, 'poll-' + at, data)
          delete job.error
        } catch (e) {
          job.error = (e instanceof Error ? e.message : '采集失败').slice(0, 200)
        }
        // 停机期间只补一次最近的采集，避免恢复时集中触发。
        job.next = this.now() + job.seconds * 1000
        this.bus.save('schedules', this.schedules)
      }
    } finally {
      this.polling = false
    }
  }
}
export async function deadline<T>(value: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      value,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('执行超时')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
export function relatedRows(events: Envelope[]) {
  return events.map((e) => ({ ...e.data, eventId: e.id, time: e.at }))
}
