import { sessionProfile } from './session-profile.mjs'
import { parseDocument, isSeq } from 'yaml'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
function providers() {
  let rows = ''
  if (process.env.AWARENESS_TEST_FIXTURES === '1') {
    rows += readFileSync('tests/fixtures/chat.yml', 'utf8')
  }
  const groups = JSON.parse(
    readFileSync(
      process.env.AWARENESS_TEST_FIXTURES === '1'
        ? 'tests/fixtures/providers.json'
        : 'profiles/awareness/providers.json',
      'utf8'
    )
  )
  for (const [key, roles] of Object.entries(groups))
    for (const role of roles) {
      const id = role + '-' + key
      if (!/^[a-z-]+$/.test(id)) throw Error('无效的插件名')
      rows +=
        '    - id: aw-' +
        id +
        "\n      name: './native/" +
        id +
        ".mjs'\n      inject: [awareness, awarenessPlugins]\n"
    }
  return rows
}

// 独立画布测试向自己的 profile 追加本地插件。
export function writeProviders(profile) {
  const path = join(profile, 'cordis.patch.yml')
  writeFileSync(path, providers(), { flag: 'a' })
}

// 第一条 insert 由 Awareness 生成，DSH 配置编辑器在其后维护用户覆盖项。
function prepare(profile) {
  const path = join(profile, 'cordis.patch.yml')
  let extra = ''
  if (existsSync(path)) {
    const old = readFileSync(path, 'utf8')
    const doc = parseDocument(old)
    const entries = doc.getIn([0, 'insert'])
    if (
      doc.errors.length ||
      !isSeq(doc.contents) ||
      !isSeq(entries) ||
      !entries.items.some((e) => e?.get?.('id') === 'awareness')
    )
      throw Error('无法识别已有的 Awareness profile，已保留原文件')
    const second = doc.contents.items[1]
    if (second) extra = old.slice(old.lastIndexOf('\n', second.range[0] - 1) + 1)
  }
  const next = readFileSync('profiles/awareness/cordis.patch.yml', 'utf8') + sessionProfile() + providers() + extra
  writeFileSync(path + '.tmp', next, { mode: 0o600 })
  renameSync(path + '.tmp', path)
}
if (import.meta.main) prepare(process.argv[2])
