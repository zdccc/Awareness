import { Context } from '@deepseek-ai/cordis'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { TestContext } from 'node:test'

// 单测用隔离的 Cordis 容器加载真实内核。浏览器测试直接走 dsh CLI 和部署 profile。
export async function testContext(t: TestContext) {
  const rootCtx = new Context()
  let ctx!: Context
  const fiber = await rootCtx.plugin({
    name: 'test-kernel',
    apply(scope: Context) {
      ctx = scope
    },
  })
  const root = mkdtempSync(join(tmpdir(), 'awareness-sessions-'))
  t.after(async () => {
    await fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  })
  for (const name of [
    'cordis-plugin-timer',
    'dsh-llm',
    'dsh-session-store',
    'dsh-session-projection',
    'dsh-session-persistence-sqlite',
    'dsh-session-data-persisted',
    'dsh-system-prompt',
    'dsh-tools',
    'dsh-tool-registry-native',
    'dsh-agent',
    'dsh-agent-loop',
  ]) {
    const plugin = await import('@deepseek-ai/' + name)
    await ctx.plugin(plugin.default ?? plugin, name === 'dsh-session-persistence-sqlite' ? { root } : {})
  }
  let platform!: Context
  await ctx.plugin({
    name: 'test-platform',
    inject: ['agents', 'agentLoop', 'sessions', 'tools', 'llm', 'sessionPersistence'],
    apply(c: Context) {
      platform = c
    },
  })
  return platform
}
