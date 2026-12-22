import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Release } from '../../shared/applications'
import { ensure } from '../../shared/platform'
import type { PackageVersion, Remote, RepositoryStatus } from '../../shared/repository'
import { publish, remote } from './repository-git'

type Version = PackageVersion & { title: string; seq: number }
// seq 是全量同步水位。单独发布只推进同一个包的进度，不会带上其他待同步包。
type Progress = { commit: string; seq: number; packages?: Record<string, number> }
const packageKey = (p: Pick<PackageVersion, 'kind' | 'id'>) => p.kind + '-' + p.id
function synced(p: Version, last: Progress) {
  return p.seq <= Math.max(last.seq, last.packages?.[packageKey(p)] ?? 0)
}

export class Repository {
  private tasks = 0
  private tail = Promise.resolve()
  constructor(
    private db: DatabaseSync,
    private root = resolve(process.env.AWARENESS_DATA || '.local/data', 'authored')
  ) {
    // 保留旧仓库配置和各分支已同步的提交。仅在升级时继承旧助手的待同步记录。
    db.exec(`CREATE TABLE IF NOT EXISTS builder_settings(k TEXT PRIMARY KEY,v TEXT);
      CREATE TABLE IF NOT EXISTS builder_versions(seq INTEGER PRIMARY KEY,id TEXT,spec TEXT,files TEXT);
      CREATE TABLE IF NOT EXISTS repository_releases(
        seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, id TEXT NOT NULL, version TEXT NOT NULL,
        title TEXT NOT NULL, plugin_seq INTEGER UNIQUE, files TEXT, UNIQUE(kind,id,version)
      )`)
    if (!this.get('repositoryMigrated', false)) {
      db.exec(`INSERT OR IGNORE INTO repository_releases(seq,kind,id,version,title,plugin_seq)
        SELECT seq,spec->>'kind',id,spec->>'version',spec->>'title',seq FROM builder_versions`)
      this.put('repositoryMigrated', true)
    }
  }
  private get<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT v FROM builder_settings WHERE k=?').get(key)
    return row ? JSON.parse(String(row.v)) : fallback
  }
  private put(key: string, value: unknown) {
    this.db
      .prepare('INSERT OR REPLACE INTO builder_settings VALUES(?,?)')
      .run(key, JSON.stringify(value))
  }
  private target() {
    return this.get<Remote | null>('remote', null)
  }
  checkDestination(expected: Remote | null) {
    const target = this.target()
    ensure(
      target?.url === expected?.url && target?.branch === expected?.branch,
      '仓库配置已修改，请刷新后重新核对'
    )
  }
  private progress(target: Remote | null): Progress {
    const empty = { seq: 0, commit: '' }
    return target ? this.get(target.url + '#' + target.branch, empty) : empty
  }
  private versions() {
    return this.db
      .prepare('SELECT seq,kind,id,version,title FROM repository_releases ORDER BY seq')
      .all() as Version[]
  }
  status(): RepositoryStatus {
    const remote = this.target()
    const last = this.progress(remote)
    const releases = this.versions()
      .reverse()
      .map(({ seq, ...item }) => ({
        ...item,
        synced: synced({ seq, ...item }, last),
      }))
    const deployed = this.db
      .prepare(
        `SELECT id,spec->>'kind' AS kind,spec->>'version' AS version
      FROM builder_versions WHERE seq IN (SELECT MAX(seq) FROM builder_versions GROUP BY id)`
      )
      .all() as PackageVersion[]
    return {
      remote,
      releases,
      deployed,
      pending: releases.filter((v) => !v.synced).length,
      syncing: !!this.tasks,
      commit: last.commit,
      problem: this.get('problem', ''),
    }
  }
  configure(input: unknown) {
    ensure(!this.tasks, '正在同步，请稍后再修改仓库')
    const parsed = remote.nullable().safeParse(input)
    ensure(parsed.success, '请检查 GitHub 仓库地址和分支格式，请勿在地址中填写凭据')
    this.put('remote', parsed.data)
    this.put('problem', '')
  }
  publishPlugin({ kind, id, version }: PackageVersion) {
    ensure(kind === 'source' || kind === 'process', '请选择数据源或处置流程')
    const row = this.db
      .prepare('SELECT seq,spec FROM builder_versions WHERE id=? ORDER BY seq DESC LIMIT 1')
      .get(id)
    ensure(row, '只能发布插件助手部署的插件')
    const spec = JSON.parse(String(row.spec))
    ensure(spec.kind === kind && spec.version === version, '插件版本已变化，请刷新后重新发布')
    this.db
      .prepare(
        `INSERT INTO repository_releases(kind,id,version,title,plugin_seq)
      VALUES(?,?,?,?,?) ON CONFLICT(kind,id,version) DO NOTHING`
      )
      .run(kind, id, version, spec.title, row.seq)
    this.sync({ kind, id })
  }
  application(id: string, version: number): Record<string, string> | undefined {
    const row = this.db
      .prepare("SELECT files FROM repository_releases WHERE kind='app' AND id=? AND version=?")
      .get(id, String(version))
    if (!row) return
    const files = JSON.parse(String(row.files))
    if (files['cordis.patch.yml']) return files
  }
  recordApp(release: Release, files: Record<string, string>) {
    this.db
      .prepare(
        `INSERT INTO repository_releases(kind,id,version,title,files)
      VALUES('app',?,?,?,?) ON CONFLICT(kind,id,version) DO NOTHING`
      )
      .run(release.spec.id, String(release.version), release.spec.title, JSON.stringify(files))
  }
  // 队列只串行化 Git I/O。网络等待不占用工作流、审批和应用入口的执行锁。
  sync(item?: Pick<PackageVersion, 'kind' | 'id'>) {
    const target = this.target()
    if (!target) return
    this.tasks++
    this.tail = this.tail
      .then(async () => {
        const last = this.progress(target)
        const rows = this.versions().filter(
          (v) => !synced(v, last) && (!item || packageKey(v) === packageKey(item))
        )
        if (!rows.length) return
        const read = this.db
          .prepare(`SELECT coalesce(r.files,b.files) AS files FROM repository_releases r
        LEFT JOIN builder_versions b ON b.seq=r.plugin_seq WHERE r.seq=?`)
        const packages = rows.map((v) => ({ ...v, files: JSON.parse(String(read.get(v.seq)!.files)) }))
        const commit = await publish(this.root, target, last.commit, packages)
        const seq = rows.at(-1)!.seq
        const next: Progress = item
          ? { ...last, commit, packages: { ...last.packages, [packageKey(item)]: seq } }
          : { commit, seq: Math.max(seq, ...Object.values(last.packages ?? {})) }
        this.put(target.url + '#' + target.branch, next)
        this.put('problem', '')
      })
      .catch((e) => {
        this.put('problem', e instanceof Error ? e.message : '同步失败')
      })
      .finally(() => {
        this.tasks--
      })
  }
  idle() {
    return this.tail
  }
}
