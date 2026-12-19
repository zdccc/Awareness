import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const { default: platform } = await import(
  pathToFileURL(
    resolve(process.env.AWARENESS_TEST_FIXTURES === '1' ? '.local/test-build' : 'dist', 'platform.mjs')
  ).href
)
export default platform
