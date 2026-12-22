import { useRef, useState } from 'react'
import { CheckCircle2, GitBranch, RefreshCw, Upload } from 'lucide-react'
import type { PackageVersion, Remote, RepositoryStatus } from '../../shared/repository'
import { Box, Entry, Title, link, useStudio } from './common'

const labels = { source: '数据源', process: '处置流程', app: '应用' }
const targetName = (remote: Remote) => remote.url + ' · ' + remote.branch
function same(p: PackageVersion, q: PackageVersion) {
  return p.kind === q.kind && p.id === q.id && p.version === q.version
}

export function PublishPlugin({ plugin }: { plugin: PackageVersion & { title: string } }) {
  const {
    data: { repository: r },
    save,
    busy,
  } = useStudio()
  const dialog = useRef<HTMLDialogElement>(null)
  if (!r?.deployed.some((p) => same(p, plugin))) return null
  const { id, kind, version, title } = plugin
  const release = r.releases.find((p) => same(p, plugin))
  if (release?.synced) return <span className="app-online">已同步</span>
  if (release && !r.remote) return <button onClick={() => link('repository')}>已发布 · 配置仓库</button>
  const retry = release && r.problem
  return (
    <>
      <button
        className="primary"
        disabled={busy || r.syncing}
        onClick={() => dialog.current?.showModal()}
      >
        <Upload size={15} />
        {release && r.syncing ? '同步中' : retry ? '重试同步' : '发布'}
      </button>
      <dialog className="st-confirm" ref={dialog} aria-label="发布插件">
        <h2>
          发布「{title}」v{version}
        </h2>
        <p>
          {r.remote
            ? '将把这个插件的源码、测试和运行包同步到 ' +
              targetName(r.remote) +
              '。请确认文件中没有密钥或私有数据。'
            : '尚未配置代码仓库。发布后版本会保存在本地，可在平台设置中配置仓库并同步。'}
        </p>
        {retry && <p className="note warn">{r.problem}</p>}
        <div className="st-actions">
          <button onClick={() => dialog.current?.close()}>取消</button>
          <button
            className="primary"
            disabled={busy || r.syncing}
            onClick={async () => {
              dialog.current?.close()
              await save(
                { type: 'pluginPublish', kind, id, version, destination: r.remote },
                r.remote ? '插件已发布，正在同步' : '插件已发布，待配置仓库'
              )
            }}
          >
            确认发布
          </button>
        </div>
      </dialog>
    </>
  )
}

export function ApplicationSync({ id, version }: { id: string; version: number }) {
  const {
    data: { repository: r },
    save,
    busy,
  } = useStudio()
  if (!r) return null
  const release = r.releases.find((p) => same(p, { kind: 'app', id, version: String(version) }))
  if (release?.synced) return <small>已同步</small>
  if (!r.remote) return <button onClick={() => link('repository')}>配置代码仓库</button>
  return (
    <button
      disabled={r.syncing || busy}
      onClick={() =>
        save(
          {
            type: 'applicationSync',
            id,
            version,
            destination: r.remote,
          },
          '正在同步已发布的应用插件'
        )
      }
    >
      {release ? (r.syncing ? '同步中' : '重试同步') : '同步当前版本'}
    </button>
  )
}

export function RepositorySettings({ status: r }: { status: RepositoryStatus }) {
  const { save, busy } = useStudio()
  const [url, setUrl] = useState(r.remote?.url ?? '')
  const [branch, setBranch] = useState(r.remote?.branch ?? 'main')
  const changed = r.remote?.url !== url.trim() || r.remote?.branch !== branch.trim()
  const disabled = busy || r.syncing
  const pending = r.releases.filter((v) => !v.synced)
  function configure(remote: Remote | null) {
    return save(
      { type: 'repositoryConfigure', remote, destination: r.remote },
      remote ? '已保存全局代码仓库' : '已断开仓库，本地版本保留'
    )
  }
  return (
    <>
      <Title title="代码仓库" sub="数据源、处置流程和应用插件共用一个 GitHub 仓库和分支。" />
      <Box title="仓库设置">
        <div className="repo-fields">
          <Entry name="仓库地址">
            <input
              value={url}
              autoComplete="off"
              placeholder="https://github.com/owner/repo.git"
              onChange={(e) => setUrl(e.target.value)}
            />
          </Entry>
          <Entry name="分支">
            <input value={branch} onChange={(e) => setBranch(e.target.value)} />
          </Entry>
          <button
            disabled={disabled || !url.trim() || !branch.trim() || !changed}
            onClick={() => configure({ url, branch })}
          >
            保存仓库
          </button>
          {r.remote && (
            <button disabled={disabled} onClick={() => configure(null)}>
              断开仓库
            </button>
          )}
        </div>
        <p>使用 WSL 中的 Git 凭据或 SSH。地址中请勿填写令牌。保存配置不会推送代码。</p>
      </Box>
      <Box
        title="发布同步"
        extra={
          r.remote && (
            <button
              className="primary"
              disabled={disabled || changed || !pending.length}
              onClick={() => save({ type: 'repositorySync', destination: r.remote }, '已开始同步')}
            >
              <RefreshCw size={15} />
              {r.syncing ? '正在同步' : '立即同步'}
            </button>
          )
        }
      >
        {r.remote ? (
          <div className="st-actions">
            <GitBranch size={16} />
            <span>{targetName(r.remote)}</span>
            {r.commit && pending.length > 0 && <small>最近提交 {r.commit.slice(0, 8)}</small>}
          </div>
        ) : (
          <p>尚未连接仓库。发布版本保留在本地，连接后可手动同步。</p>
        )}
        <p>部署插件只在本地生效。发布时自动同步当前插件或应用，立即同步会补推下方全部待同步版本。</p>
        <small>
          插件包包含源码与测试，应用包包含页面、工作流、提示词和依赖清单。请在发布前检查内容。
        </small>
        {r.problem && !r.syncing && (
          <div className="note warn" role="alert">
            {r.problem}。本地发布仍有效。
          </div>
        )}
        {pending.length > 0 ? (
          <>
            <strong>{pending.length} 个版本待同步</strong>
            {pending.map((p) => (
              <div className="st-list" key={[p.kind, p.id, p.version].join(':')}>
                <div>
                  <strong>{p.title}</strong>
                  <p>
                    {labels[p.kind]} · {p.id}
                  </p>
                </div>
                <span>v{p.version}</span>
              </div>
            ))}
          </>
        ) : r.commit ? (
          <div className="app-good">
            <CheckCircle2 size={16} />
            已同步 · {r.commit.slice(0, 8)}
          </div>
        ) : (
          <small>暂无待同步版本</small>
        )}
      </Box>
    </>
  )
}
