import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ensure } from '../../shared/platform'
import type { Remote, PackageVersion } from '../../shared/repository'
import { z } from 'zod'

export type Package = PackageVersion & { files: Record<string, string> }
export const remote = z.strictObject({
  url: z
    .string()
    .trim()
    .regex(
      /^(?:https:\/\/github\.com\/|git@github\.com:)[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/
    ),
  branch: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,99}$/)
    .refine(
      (v) =>
        v !== 'HEAD' &&
        !v.includes('..') &&
        v.split('/').every((s) => s && !s.startsWith('.') && !s.endsWith('.') && !s.endsWith('.lock'))
    ),
})
// 使用独立裸仓库。只写生成文件，不检出远程内容，不运行钩子，不读取工作区文件。
export async function publish(root: string, config: Remote, previous: string, rows: Package[]) {
  const { url, branch } = remote.parse(config)
  const cwd = join(root, 'mirror.git')
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes',
    GIT_AUTHOR_NAME: 'Awareness',
    GIT_COMMITTER_NAME: 'Awareness',
    GIT_AUTHOR_EMAIL: 'awareness@localhost',
    GIT_COMMITTER_EMAIL: 'awareness@localhost',
  }
  const git = (args: string[], input = '') =>
    new Promise<string>((ok, fail) => {
      const child = execFile(
        'git',
        ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args],
        { cwd, env, timeout: 15000, maxBuffer: 1048576 },
        (err, out) => {
          if (err)
            fail(new Error('Git ' + args[0] + ' 失败，请检查仓库、分支、主机信任和 WSL 的 Git 凭据'))
          else ok(out.trim())
        }
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
    })
  await git(['init', '--bare', '--quiet'])
  const ref = 'refs/heads/' + branch
  const head = await git(['ls-remote', '--refs', url, ref])
  let parent = ''
  if (head) {
    await git(['fetch', '--quiet', '--no-tags', url, ref])
    parent = await git(['rev-parse', 'FETCH_HEAD'])
  }
  const prefix = 'awareness-plugins'
  if (previous) {
    ensure(parent, '远程分支已删除，已停止同步')
    if (parent !== previous) {
      await git(['merge-base', '--is-ancestor', previous, parent])
      ensure(
        !(await git(['diff', '--name-only', previous, parent, '--', prefix])),
        '远端插件有独立修改，已停止同步，请先核对版本或改用新分支'
      )
    }
  } else if (parent) {
    ensure(
      !(await git(['ls-tree', parent, '--', prefix])),
      '远端已包含插件目录，请先核对版本或使用新分支'
    )
  }
  await git(parent ? ['read-tree', parent] : ['read-tree', '--empty'])
  for (const { kind, id, version, files } of rows) {
    const folder = prefix + '/' + kind + '-' + id
    // 用完整发布包替换同名旧包，避免已移除的文件残留。
    const old = await git(['ls-files', '--stage', '--', folder + '/'])
    if (old) await git(['update-index', '--index-info'], old.replace(/^\d+ /gm, '0 ') + '\n')
    for (const [file, value] of Object.entries(files)) {
      const oid = await git(['hash-object', '-w', '--stdin'], value)
      await git(['update-index', '--add', '--cacheinfo', '100644', oid, folder + '/' + file])
    }
    const tree = await git(['write-tree'])
    parent = await git([
      'commit-tree',
      tree,
      ...(parent ? ['-p', parent] : []),
      '-m',
      kind + '/' + id + ' v' + version,
    ])
  }
  await git(['push', '--quiet', url, parent + ':' + ref])
  return parent
}
