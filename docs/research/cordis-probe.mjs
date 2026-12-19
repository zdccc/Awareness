// Offline source probe only. Run with Node 24 and the adjacent Harness checkout.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const vendor = new URL('../../../deepseek-harness/vendor/', import.meta.url)
registerHooks({
  resolve(name, context, next) {
    if (name === '@deepseek-ai/cosmokit') {
      return { url: new URL('cosmokit/src/index.ts', vendor).href, shortCircuit: true }
    }
    return next(name, context)
  },
})
const { Context } = await import(new URL('cordis/src/index.ts', vendor))
const dir = mkdtempSync(join(tmpdir(), 'awareness-probe-'))
const path = join(dir, 'events.db')
let db = new DatabaseSync(path)
try {
  db.exec('CREATE TABLE inbox(id TEXT PRIMARY KEY, done INTEGER DEFAULT 0); CREATE TABLE notes(id TEXT PRIMARY KEY)')
  const ctx = new Context()
  let visits = 0
  const consumer = { name: 'mock-agent', apply(c) {
    c.on('awareness/wake', async () => {
      visits++
      for (const { id } of db.prepare('SELECT id FROM inbox WHERE done=0').all()) {
        const receipt = await c.serial('awareness/record', id)
        if (receipt?.id !== id) continue
        db.prepare('UPDATE inbox SET done=1 WHERE id=?').run(id)
      }
    })
  } }
  const workflow = { name: 'record', apply(c) {
    c.on('awareness/record', id => {
      db.prepare('INSERT OR IGNORE INTO notes VALUES (?)').run(id)
      return { id }
    })
  } }
  const source = { name: 'source', apply(c) {
    c.on('probe/input', async id => {
      db.prepare('INSERT OR IGNORE INTO inbox(id) VALUES (?)').run(id)
      await c.parallel('awareness/wake')
    })
  } }
  const a = await ctx.plugin(consumer)
  const w = await ctx.plugin(workflow)
  const s = await ctx.plugin(source)
  await ctx.parallel('probe/input', 'A')
  await ctx.parallel('probe/input', 'A')
  assert.equal(visits, 2)
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n, 1)
  await a.dispose()
  await ctx.parallel('probe/input', 'B')
  assert.equal(visits, 2)
  assert.equal(db.prepare('SELECT id FROM inbox WHERE done=0').get().id, 'B')
  await s.dispose()
  await w.dispose()
  // Simulate a crash after the effect for A, before acknowledgement.
  db.exec("UPDATE inbox SET done=0 WHERE id='A'")
  db.close()
  db = new DatabaseSync(path)
  const fresh = new Context()
  const a2 = await fresh.plugin(consumer)
  assert.equal(visits, 2)
  await fresh.parallel('awareness/wake')
  assert.equal(db.prepare('SELECT count(*) AS n FROM inbox WHERE done=0').get().n, 2)
  const w2 = await fresh.plugin(workflow)
  await fresh.parallel('awareness/wake')
  assert.deepEqual(db.prepare('SELECT id FROM notes ORDER BY id').all().map(x => x.id), ['A','B'])
  assert.equal(db.prepare('SELECT count(*) AS n FROM inbox WHERE done=0').get().n, 0)
  await a2.dispose()
  await w2.dispose()
  console.log('PASS: Cordis dispatch, disposal, missing handler, SQLite reopen, replay and unique local effects')
} finally {
  if (db.isOpen) db.close()
  unlinkSync(path)
  rmdirSync(dir)
}
