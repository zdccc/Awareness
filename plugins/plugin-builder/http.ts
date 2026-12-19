// 地址只来自管理员配置，插件不能指定任意 URL 或读取凭据。
export async function request(id: string, body?: unknown, key?: string, signal?: AbortSignal) {
  const binding = 'AWARENESS_PLUGIN_' + id.replaceAll('-', '_').toUpperCase() + '_URL'
  const url = process.env[binding]
  if (!url) throw Error('请先在 DSH 宿主配置 ' + binding)
  try {
    const endpoint = new URL(url)
    if (
      endpoint.protocol !== 'https:' &&
      !(endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))
    )
      throw Error()
    const deadline = AbortSignal.timeout(6500)
    const response = await fetch(endpoint, {
      redirect: 'error',
      signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
      ...(body
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key! },
            body: JSON.stringify(body),
          }
        : {}),
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw Error()
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > 2097152) {
        await reader.cancel()
        throw Error()
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Error('插件请求失败，请检查 ' + binding + ' 和返回格式')
  }
}
