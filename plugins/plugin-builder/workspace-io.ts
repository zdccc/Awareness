import { apiRoot } from '../../shared/installation'
import { createWriteStream, linkSync, unlinkSync, lstatSync } from 'node:fs'
import type { Questions, Answers } from './contract'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { Work } from './agent'
import { filename, uploadLimit } from './contract'
import { ensure } from '../../shared/platform'

// 只向页面发送模型的公开文本，工具参数与推理过程均不进入回复。
export class ConversationStream {
  private listeners = new Set<(data: string, last: boolean) => void>()
  private text = ''
  get reply() {
    return this.text.trim()
  }
  private waiting = new Map<string, { request: Questions; resolve: (value: Answers) => void }>()
  get pending(): Questions | undefined {
    return this.waiting.values().next().value?.request
  }
  async ask(items: Questions['items'], signal?: AbortSignal) {
    const key = randomUUID()
    if (signal?.aborted) return []
    return new Promise<Answers>((resolve) => {
      const abort = () => done([])
      const done = (answers: Answers) => {
        signal?.removeEventListener('abort', abort)
        this.waiting.delete(key)
        this.update()
        resolve(answers)
      }
      this.waiting.set(key, { request: { key, items }, resolve: done })
      signal?.addEventListener('abort', abort, { once: true })
      this.update()
    })
  }
  answer(key: string, answers: Answers) {
    const entry = this.waiting.get(key)
    ensure(entry && answers.length === entry.request.items.length, '问题已过期')
    for (const [i, q] of entry.request.items.entries()) {
      const a = answers[i]
      ensure(
        a.id === q.id &&
          (q.multiSelect || a.selected.length <= 1) &&
          a.selected.every((s) => q.options?.some((o) => o.label === s)),
        '无效的回答'
      )
      if (q.intent?.kind === 'approval')
        ensure(!a.custom && a.selected.length === 1, '请明确选择是否批准')
    }
    entry.resolve(answers)
  }
  cancel() {
    for (const { resolve } of this.waiting.values()) resolve([])
  }

  private previous = ''
  private send(data: object, last = false) {
    const line = 'data: ' + JSON.stringify(data) + '\n\n'
    for (const write of this.listeners) write(line, last)
  }
  start() {
    this.previous = this.text
  }
  delta(value: string) {
    if (!value) return
    const next = (this.text && this.text === this.previous ? '\n\n' : '') + value
    this.text += next
    this.send({ delta: next })
  }
  retry() {
    this.text = this.previous
    this.send({ text: this.text })
  }
  update() {
    this.send({ refresh: true })
  }
  finish() {
    this.cancel()
    this.send({ done: true }, true)
    this.listeners.clear()
  }
  response(signal: AbortSignal) {
    const encoder = new TextEncoder()
    let cleanup = () => {}
    const body = new ReadableStream({
      start: (controller) => {
        const write = (s: string) => controller.enqueue(encoder.encode(s))
        const end = () => {
          cleanup()
          controller.close()
        }
        const ping = setInterval(() => write(': live\n\n'), 15000)
        const notify = (s: string, last: boolean) => {
          write(s)
          if (last) end()
        }
        cleanup = () => {
          clearInterval(ping)
          this.listeners.delete(notify)
          signal.removeEventListener('abort', end)
        }
        this.listeners.add(notify)
        signal.addEventListener('abort', end, { once: true })
        write('data: ' + JSON.stringify({ text: this.text, refresh: true }) + '\n\n')
      },
      cancel: () => cleanup(),
    })
    return new Response(body, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache,no-transform',
        'X-Accel-Buffering': 'no',
      },
    })
  }
}

export function uploadFolder(dir: string) {
  const path = join(dir, 'uploads')
  ensure(lstatSync(path).isDirectory(), '上传目录不可用')
  return path
}
export function registerIO(
  ctx: Context,
  spaces: Map<string, Work>,
  folder: (w: Work) => string,
  save: (w: Work) => void
) {
  const live = new Map<string, ConversationStream>()
  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: apiRoot + '/plugin-builder/events',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const id = new URL(request.url).searchParams.get('id') ?? ''
        return (
          live.get(id)?.response(request.signal) ??
          new Response('data: {"done":true}\n\n', {
            headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
          })
        )
      },
    })
  )
  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: apiRoot + '/plugin-builder/upload',
      methods: ['POST'],
      requestBody: 'streaming',
      fetch: async (request) => {
        try {
          const params = new URL(request.url).searchParams
          const w = spaces.get(params.get('id') ?? '')
          ensure(w && !w.busy, '会话不存在或正在工作')
          const valid = filename.safeParse(params.get('name'))
          ensure(valid.success && Buffer.byteLength(valid.data) <= 255, '文件名格式无效')
          const name = valid.data
          ensure(w.files.length < 20, '工作区最多 20 个文件')
          ensure(!w.files.some((f) => f.name === name), '同名文件已经存在')
          const expected = Number(request.headers.get('content-length') ?? 0)
          ensure(
            request.body && request.headers.get('content-type') === 'application/octet-stream',
            '请上传二进制文件'
          )
          ensure(expected <= uploadLimit, '单个文件不能超过 1 GB')
          const dir = folder(w)
          const part = join(dir, '.upload-' + randomUUID())
          const target = join(uploadFolder(dir), name)
          w.busy = true
          let size = 0
          try {
            const reader = request.body.getReader()
            async function* chunks() {
              try {
                while (true) {
                  const { value, done } = await reader.read()
                  if (done) break
                  size += value.byteLength
                  ensure(size <= uploadLimit, '单个文件不能超过 1 GB')
                  yield value
                }
              } finally {
                reader.releaseLock()
              }
            }
            await pipeline(chunks(), createWriteStream(part, { flags: 'wx', mode: 0o600 }), {
              signal: request.signal,
            })
            ensure(size > 0 && (!expected || expected === size), '文件为空或传输不完整')
            uploadFolder(dir)
            linkSync(part, target)
            w.files.push({ name, size })
            try {
              w.busy = false
              save(w)
            } catch (e) {
              w.files.pop()
              unlinkSync(target)
              throw e
            }
            return Response.json({ result: { name, size } })
          } finally {
            w.busy = false
            try {
              unlinkSync(part)
            } catch {}
          }
        } catch (e) {
          return Response.json(
            { error: e instanceof Error && !('code' in e) ? e.message : '文件上传失败，请检查可用空间' },
            { status: 400 }
          )
        }
      },
    })
  )
  return live
}
