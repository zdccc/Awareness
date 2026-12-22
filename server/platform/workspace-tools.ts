import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { ensure, validate, workspaceTools, type Row } from '../../shared/platform'

// 每个模型节点独享目录。即使是读文件也在同一隔离边界内执行，避免跟随链接访问宿主。
export async function withWorkspace<T>(input: Row, run: (dir: string) => Promise<T>) {
  const dir = await mkdtemp('/tmp/awareness-node-')
  try {
    await writeFile(dir + '/input.json', JSON.stringify(input))
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function command(name: string, args: Row) {
  const path = String(args.file_path)
  if ('file_path' in args)
    ensure(!path.startsWith('/') && !path.split('/').includes('..'), '请使用工作目录内的相对路径')
  switch (name) {
    case 'bash':
      return ['bash', '--noprofile', '--norc', '-c', String(args.command)]
    case 'read':
      return ['cat', '--', './' + path]
    case 'write':
      return [
        'python3',
        '-I',
        '-c',
        'import pathlib,sys; p=pathlib.Path(sys.argv[1]); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(sys.argv[2]); print("OK")',
        path,
        String(args.content),
      ]
    case 'edit':
      return [
        'python3',
        '-I',
        '-c',
        `import pathlib,sys
p=pathlib.Path(sys.argv[1])
s=p.read_text()
if s.count(sys.argv[2]) != 1: sys.exit("原文必须恰好匹配一次")
p.write_text(s.replace(sys.argv[2],sys.argv[3]))
print("OK")`,
        path,
        String(args.old_string),
        String(args.new_string),
      ]
    case 'glob':
      return ['find', '.', '-type', 'f', '-name', String(args.pattern)]
    case 'grep':
      return ['grep', '-rnIE', '--', String(args.pattern), '.']
    default:
      throw Error('未知工作区工具')
  }
}

export async function runWorkspaceTool(dir: string, name: string, args: unknown): Promise<Row> {
  const tool = workspaceTools.find((t) => t.id === name)
  ensure(tool, '未知工作区工具')
  validate(tool.input, args)
  const argv = [
    '--unshare-all',
    '--unshare-user',
    '--disable-userns',
    '--die-with-parent',
    '--new-session',
    '--ro-bind',
    '/usr',
    '/usr',
    '--symlink',
    'usr/bin',
    '/bin',
    '--symlink',
    'usr/lib',
    '/lib',
    '--symlink',
    'usr/lib64',
    '/lib64',
    '--dev',
    '/dev',
    '--size',
    '16777216',
    '--tmpfs',
    '/tmp',
    '--bind',
    dir,
    '/work',
    '--chdir',
    '/work',
    '--clearenv',
    '--setenv',
    'PATH',
    '/usr/bin',
    '--setenv',
    'HOME',
    '/work',
    '--setenv',
    'LANG',
    'C.UTF-8',
    '--',
    '/usr/bin/prlimit',
    '--nproc=128',
    '--as=268435456',
    '--fsize=4194304',
    '--cpu=5',
    '--',
    ...command(name, args),
  ]
  return new Promise((resolve, reject) => {
    const child = execFile(
      '/usr/bin/bwrap',
      argv,
      { env: {}, timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 65536, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error && (typeof error.code !== 'number' || stderr.startsWith('bwrap:')))
          return reject(Error('工作区工具执行失败，请检查 Bubblewrap、超时及输出大小限制'))
        resolve({
          exitCode: error?.code ?? 0,
          stdout: stdout.slice(0, 8000),
          stderr: stderr.slice(0, 2000),
        })
      }
    )
    child.stdin?.end()
  })
}
