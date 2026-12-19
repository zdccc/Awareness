import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const { default: api } = await import(
  pathToFileURL(
    resolve(process.env.AWARENESS_TEST_FIXTURES === '1' ? '.local/test-build' : 'dist', 'api.mjs')
  ).href
)
export default api
