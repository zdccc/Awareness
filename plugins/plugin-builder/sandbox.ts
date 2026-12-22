import { installed } from '../../shared/installation'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { ensure } from '../../shared/platform'
import { registration, type Code, type Spec } from './contract'

const base = dirname(fileURLToPath(import.meta.url))
const compiler = installed
  ? join(base, 'compiler')
  : dirname(createRequire(import.meta.url).resolve('typescript'))
declare const __APPLICATION_RUNTIME__: boolean
export const sdk =
  typeof __APPLICATION_RUNTIME__ !== 'undefined' && __APPLICATION_RUNTIME__
    ? ''
    : readFileSync(join(base, 'sdk.d.ts'), 'utf8')
type Http = (method: string, body: unknown) => Promise<unknown>
// 只挂载插件文件与 Node 运行库。编译和执行使用不同的挂载目录。
function isolated(
  folder: string,
  args: string[],
  input: string,
  build = false,
  http?: Http
): Promise<string> {
  const lib = process.arch === 'arm64' ? 'aarch64-linux-gnu' : 'x86_64-linux-gnu'
  const loader = process.arch === 'arm64' ? '/lib/ld-linux-aarch64.so.1' : '/lib64/ld-linux-x86-64.so.2'
  return new Promise((resolve, reject) => {
    const child = spawn(
      '/usr/bin/prlimit',
      [
        '--as=1610612736',
        '--cpu=9',
        '--nofile=128',
        '--fsize=2097152',
        '--',
        '/usr/bin/bwrap',
        '--unshare-user',
        '--unshare-all',
        '--disable-userns',
        '--die-with-parent',
        '--new-session',
        '--cap-drop',
        'ALL',
        '--ro-bind',
        '/usr/lib/' + lib,
        '/usr/lib/' + lib,
        '--symlink',
        'usr/lib',
        '/lib',
        '--ro-bind',
        loader,
        loader,
        '--ro-bind',
        process.execPath,
        '/node',
        '--proc',
        '/proc',
        '--dev',
        '/dev',
        '--clearenv',
        '--ro-bind',
        folder,
        '/work',
        '--chdir',
        '/work',
        ...(build ? ['--ro-bind', compiler, '/compiler', '--bind', join(folder, 'out'), '/out'] : []),
        '/node',
        '--jitless',
        '--no-warnings',
        '--permission',
        '--max-old-space-size=256',
        '--allow-fs-read=/work',
        ...(build
          ? ['--allow-fs-read=/compiler', '--allow-fs-write=/out']
          : ['--disallow-code-generation-from-strings']),
        ...args,
      ],
      { env: {}, stdio: 'pipe' }
    )
    let output = '',
      error = '',
      size = 0,
      answer = '',
      requested = false
    const fail = (message: string) => {
      child.kill('SIGKILL')
      reject(Error(message))
    }
    const timeout = setTimeout(() => fail('隔离执行超时'), build ? 16000 : 11000)
    child.once('error', () => fail('无法启动隔离环境，请检查 Linux bubblewrap 与 prlimit'))
    child.stdin.on('error', () => {})
    if (build) child.stdin.end()
    else child.stdin.write(input + '\n')
    child.stderr.setEncoding('utf8').on('data', (s: string) => {
      error = (error + s).slice(0, 3000)
    })
    child.stdout.setEncoding('utf8').on('data', (s: string) => {
      if ((size += s.length) > 4_500_000) return fail('执行输出过大')
      output += s
      if (build) return
      while (output.includes('\n')) {
        const i = output.indexOf('\n'),
          line = output.slice(0, i)
        output = output.slice(i + 1)
        try {
          const reply = JSON.parse(line)
          if (reply.method) {
            if (!http || requested || answer) return fail('未授权或重复的远程操作')
            requested = true
            http(reply.method, reply.body)
              .then((value) => child.stdin.write(JSON.stringify({ value }) + '\n'))
              .catch((e) => fail(e.message))
          } else if (reply.error) return fail(String(reply.error).slice(0, 2100))
          else if (reply.result && !answer) answer = line
          else return fail('无效的执行响应')
        } catch {
          return fail('请勿使用 console 输出，使用返回值或测试断言')
        }
      }
    })
    child.once('close', (code) => {
      clearTimeout(timeout)
      if (code !== 0 || (!build && !answer))
        return reject(Error((output + error).trim().slice(0, 2800) || '隔离执行失败，请检查 bubblewrap'))
      resolve(build ? output : answer)
    })
  })
}
async function temporary<T>(files: Record<string, string>, fn: (dir: string) => Promise<T>) {
  const folder = await mkdtemp(join(tmpdir(), 'awareness-ts-'))
  try {
    for (const [name, value] of Object.entries(files))
      await writeFile(join(folder, name), value, { mode: 0o600 })
    return await fn(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
const runner = readFileSync(join(base, 'runner.mjs'), 'utf8')
export async function invoke(
  files: Record<string, string>,
  payload: Record<string, unknown>,
  http?: Http
) {
  const input = JSON.stringify(payload)
  ensure(input.length < 8_000_000, '插件输入过大')
  return temporary(
    {
      'index.js': files['index.js'],
      'runner.mjs': runner,
      'package.json': '{"type":"module"}',
      ...(payload.action === 'test' ? { 'index.test.js': files['index.test.js'] } : {}),
    },
    async (folder) => JSON.parse(await isolated(folder, ['runner.mjs'], input, false, http)).result
  )
}
export async function compile(code: Code, version: string) {
  ensure(code.source.trim() && code.tests.trim(), '请编写 index.ts 和 index.test.ts')
  const src = { 'index.ts': code.source, 'index.test.ts': code.tests, 'sdk.d.ts': sdk }
  const files = await temporary(src, async (dir) => {
    await mkdir(join(dir, 'out'))
    await isolated(
      dir,
      [
        '/compiler/_tsc.js',
        '--ignoreConfig',
        '--module',
        'esnext',
        '--moduleResolution',
        'bundler',
        '--target',
        'ES2023',
        '--lib',
        'ES2023',
        '--strict',
        '--skipLibCheck',
        '--outDir',
        '/out',
        '--pretty',
        'false',
        'index.ts',
        'index.test.ts',
      ],
      '',
      true
    )
    return {
      ...src,
      'index.js': await readFile(join(dir, 'out/index.js'), 'utf8'),
      'index.test.js': await readFile(join(dir, 'out/index.test.js'), 'utf8'),
    }
  })
  const r = registration.parse(await invoke(files, { action: 'inspect' }))
  ensure(r.version === version, 'version 应为 ' + version)
  const common = {
    id: r.id,
    title: r.title,
    description: r.description,
    network: !!r.network,
    mode: 'typescript' as const,
    queries: r.queries,
  }
  const op = r.workflows?.[0],
    srcPort = r.sources[0]
  let draft: Spec
  if (r.kind === 'source') {
    ensure(!op && (srcPort || r.queries.length), '请至少提供事件或查询能力')
    if (srcPort) ensure(srcPort.id === r.id, '事件 ID 应与插件 ID 相同')
    draft = {
      ...common,
      kind: r.kind,
      fields: srcPort?.fields ?? r.queries[0].fields,
      topic: srcPort?.topic,
      pollable: !!srcPort?.pollable,
    }
  } else {
    ensure(!srcPort && op && op.id === r.id, '处置插件需注册同 ID 的 workflow')
    draft = {
      ...common,
      kind: r.kind,
      fields: op.fields,
      policy: op.policy,
      output: op.output,
      receiptQuery: op.receiptQuery,
    }
  }
  const report = await invoke(files, { action: 'test' })
  ensure(
    Number.isInteger(report.assertions) && report.assertions > 0 && Array.isArray(report.covered),
    '测试结果无效'
  )
  return {
    draft,
    files,
    report: { assertions: Number(report.assertions), covered: report.covered.map(String) as string[] },
  }
}
export type Build = Awaited<ReturnType<typeof compile>>
