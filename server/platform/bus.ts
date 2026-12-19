import type { DatabaseSync } from 'node:sqlite'
import { ensure, validate, type Envelope, type Row } from '../../shared/platform'
import type { Registry } from './registry'

// 所有订阅器共享同一条事件，但各自拥有独立的投递、重试和确认记录。
export class Bus {
  constructor(
    private db: DatabaseSync,
    private registry: Registry,
    private clock: () => number = Date.now
  ) {
    db.exec(`
    CREATE TABLE IF NOT EXISTS studio_events(id INTEGER PRIMARY KEY,source TEXT NOT NULL,topic TEXT NOT NULL,external TEXT NOT NULL,at INTEGER NOT NULL,data TEXT NOT NULL,depth INTEGER NOT NULL,UNIQUE(source,external));
    CREATE INDEX IF NOT EXISTS studio_source ON studio_events(source,id);
    CREATE TABLE IF NOT EXISTS studio_jobs(event INTEGER NOT NULL,subscriber TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,due INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',error TEXT NOT NULL DEFAULT '',PRIMARY KEY(event,subscriber));
    CREATE INDEX IF NOT EXISTS studio_pending ON studio_jobs(status,due);
    CREATE TABLE IF NOT EXISTS studio_store(id TEXT PRIMARY KEY,value TEXT NOT NULL);
   `)
  }
  load<T>(id: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM studio_store WHERE id=?').get(id)
    return row ? JSON.parse(String(row.value)) : fallback
  }
  save(id: string, value: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO studio_store VALUES(?,?)').run(id, JSON.stringify(value))
  }
  transaction<T>(fn: () => T) {
    this.db.exec('SAVEPOINT aw_publish')
    try {
      const result = fn()
      this.db.exec('RELEASE aw_publish')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK TO aw_publish; RELEASE aw_publish')
      throw e
    }
  }
  publish(source: string, key: string, data: Row, subscribers: string[], depth = 0) {
    const spec = this.registry.get('sources', source)
    validate(spec.fields, data)
    return this.append(source, spec.topic, key, data, subscribers, depth)
  }
  append(source: string, topic: string, key: string, data: Row, subscribers: string[], depth = 0) {
    ensure(
      typeof key === 'string' && !!key.trim() && key.length <= 180 && depth >= 0 && depth <= 6,
      '事件编号或关联深度无效'
    )
    const body = JSON.stringify(data, Object.keys(data).sort())
    ensure(Buffer.byteLength(body) <= 32000, '事件过大')
    return this.transaction(() => {
      const old = this.db
        .prepare('SELECT id,data FROM studio_events WHERE source=? AND external=?')
        .get(source, key)
      if (old) {
        ensure(old.data === body, '同一事件编号的内容不一致')
        return { id: Number(old.id), duplicate: true }
      }
      const at = this.clock()
      const id = Number(
        this.db
          .prepare('INSERT INTO studio_events(source,topic,external,at,data,depth) VALUES(?,?,?,?,?,?)')
          .run(source, topic, key, at, body, depth).lastInsertRowid
      )
      const add = this.db.prepare('INSERT INTO studio_jobs(event,subscriber,due) VALUES(?,?,?)')
      // 最后一层事件保留在历史中，停止继续扇出。
      if (depth < 6) for (const who of new Set(subscribers)) add.run(id, who, at)
      return { id, duplicate: false }
    })
  }
  private parse(r: Record<string, unknown>): Envelope {
    return {
      id: Number(r.id),
      source: String(r.source),
      topic: String(r.topic),
      key: String(r.external),
      at: Number(r.at),
      data: JSON.parse(String(r.data)),
      depth: Number(r.depth),
    }
  }
  records = (source?: string, limit = 200): Envelope[] => {
    const rows = source
      ? this.db
          .prepare('SELECT * FROM studio_events WHERE source=? ORDER BY id DESC LIMIT ?')
          .all(source, limit)
      : this.db.prepare('SELECT * FROM studio_events ORDER BY id DESC LIMIT ?').all(limit)
    return rows.map((r) => this.parse(r))
  }
  jobs() {
    return this.db
      .prepare('SELECT * FROM studio_jobs ORDER BY event DESC LIMIT 100')
      .all() as unknown as {
      event: number
      subscriber: string
      attempt: number
      status: string
      due: number
      error: string
    }[]
  }
  due() {
    return !!this.db
      .prepare("SELECT 1 FROM studio_jobs WHERE status='pending' AND due<=? LIMIT 1")
      .get(this.clock())
  }
  retry(id: number, subscriber: string) {
    ensure(
      this.db
        .prepare(
          "UPDATE studio_jobs SET due=?,attempt=0,status='pending',error='' WHERE event=? AND subscriber=? AND status='failed'"
        )
        .run(this.clock(), id, subscriber).changes,
      '没有可重试的投递'
    )
  }
  private draining = false
  async drain(handler: (event: Envelope, subscriber: string) => Promise<void>, limit = 12) {
    if (this.draining) return
    this.draining = true
    try {
      const rows = this.db
        .prepare(
          "SELECT e.*,j.subscriber,j.attempt FROM studio_jobs j JOIN studio_events e ON e.id=j.event WHERE j.status='pending' AND j.due<=? ORDER BY e.id LIMIT ?"
        )
        .all(this.clock(), limit)
      for (const row of rows) {
        const who = String(row.subscriber),
          event = this.parse(row),
          attempt = Number(row.attempt) + 1
        let status = 'done',
          message = ''
        try {
          await handler(event, who)
        } catch (e) {
          message = (e instanceof Error ? e.message : '投递失败').slice(0, 300)
          status = attempt >= 3 ? 'failed' : 'pending'
        }
        this.db
          .prepare(
            'UPDATE studio_jobs SET status=?,attempt=?,error=?,due=? WHERE event=? AND subscriber=?'
          )
          .run(status, attempt, message, this.clock() + 3000 * attempt, event.id, who)
      }
    } finally {
      this.draining = false
    }
  }
}
