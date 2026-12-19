import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseDocument, isSeq } from 'yaml'

// Awareness 自己管理 Web 服务、认证和数据目录。会话层从已安装版本的官方 bundle 取原始行，保留 !!js 与默认配置。
function rows(spec, ids) {
  const source = readFileSync(
    fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-' + spec + '.patch.yml')),
    'utf8'
  )
  const entries = parseDocument(source)
    .contents.items.find((row) => isSeq(row.get('insert')))
    ?.get('insert')
  if (!isSeq(entries)) throw Error('DSH bundle 格式不兼容 ' + spec)
  return ids
    .split(' ')
    .map((id) => {
      const entry = entries.items.find((e) => e.get('id') === id)
      if (!entry) throw Error('缺少 DSH 服务 ' + id)
      return '    - ' + source.slice(entry.range[0], entry.range[1]).trimEnd() + '\n'
    })
    .join('')
}
export function sessionProfile() {
  if (process.env.AWARENESS_TEST_FIXTURES === '1' || process.env.AWARENESS_WEB === '0') return ''
  const host = rows(
    'base/cordis',
    'user-questions jobs working-directory working-directory-context subprocess cli-account sandbox sandbox-policy bash-sandbox approval permission shell-env skill goal goal-round-driver token-meter subagent agent-team subagent-spawn-in-process subagent-fork-in-process ptc-runtime timeout-policy spill-local spill-policy image-offload repeat-tool-reminder web web-search-deepseek web-deepseek-api web-fetch-http fs-sandbox'
  )
  const web = rows(
    'web-app/cordis',
    'job-controller schedule cordis-host-runner ui-approval ui-permission ui-user-questions ui-agent-preset ui-plan'
  )
  const presets = ['standard', 'minimal', 'chat', 'ptc', 'cordis']
    .map((id) => rows('web-app/presets/' + id, 'preset-' + id))
    .join('')
  return (
    host +
    web +
    `    - id: agent-preset-registry
      name: '@deepseek-ai/dsh-agent-preset-registry'
      config:
        default: standard
` +
    presets
  )
}
