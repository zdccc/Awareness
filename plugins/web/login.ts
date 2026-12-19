// 页面只给出本机操作说明，登录链接由 WSL 启动脚本交给浏览器。
export function loginHelp(port: number, nonce: string) {
  const env = port === 4317 ? '' : 'env PORT=' + port + ' '
  const command = 'wsl.exe -d Ubuntu-26.04 --cd /home/teamwork/Awareness -- ' + env + './start.sh --open'
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>登录工作台 · Awareness</title>
<style>
* { box-sizing: border-box }
body { margin: 0; background: #f5f7fb; color: #17233d; font: 15px/1.7 system-ui,sans-serif; display: grid; place-items: center; min-height: 100vh; padding: 20px }
main { width: min(100%, 580px); padding: clamp(24px, 5vw, 44px); border: 1px solid #e3e8f2; border-radius: 20px; background: white; box-shadow: 0 16px 45px #20375a0a }
header { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 19px }
h1 { margin: 32px 0 8px; font-size: 26px; letter-spacing: -.6px }
p { color: #52617c; margin: 0 0 20px }
code { display: block; border: 1px solid #dce3f2; background: #f6f8fc; border-radius: 10px; font: 14px/1.7 monospace; padding: 16px; overflow-wrap: anywhere; user-select: all }
footer { display: flex; align-items: center; flex-wrap: wrap; gap: 18px; margin-top: 22px }
button { background: #4f5ff0; border: 0; border-radius: 8px; padding: 10px 20px; color: white; font: inherit; cursor: pointer }
button:hover { background: #424dcb }
a { color: #4555d8; text-decoration: none }
</style></head>
<body><main>
<header><svg width="30" height="30" viewBox="0 0 40 40" aria-hidden="true"><path fill="#4f5ff0" d="M1 37L20 1L39 37H29L20 18L11 37Z"/><path fill="#8294ff" d="M20 25L26 37H14Z"/></svg>Awareness</header>
<h1>登录工作台</h1>
<p>在本机 Windows PowerShell 中运行以下命令。将由 Windows 默认浏览器登录并打开目标页面。</p>
<code>${command}</code>
<footer><button type="button">复制命令</button><a href="/">已登录，重新加载</a></footer>
<p style="margin:20px 0 0">在内置浏览器中使用时，登录状态可能不共享。可在 WSL 项目目录执行 <span id="manual"></span>，将私有登录链接粘贴到当前浏览器地址栏。请勿分享该链接。</p></main>
<script nonce="${nonce}">
const button = document.querySelector('button')
const code = document.querySelector('code')
const open = code.textContent
function showPage() {
  const hash = location.hash
  const path = hash.startsWith('#/') ? hash.slice(2) : ''
  const safe = path.length <= 256 && /^(studio|apps|app|preferences|home|solutions?|events|tasks|flow|rules|harness|plugins|logs)([/][a-zA-Z0-9_][a-zA-Z0-9._-]*)*$/.test(path)
  const arg = safe ? ' ' + path : ''
  code.textContent = open + arg
  document.querySelector('#manual').textContent = '${env}./start.sh --login' + arg
  document.querySelector('a').href = '/' + (safe ? hash : '')
  button.textContent = '复制命令'
}
showPage()
window.addEventListener('hashchange',showPage)
document.querySelector('a').onclick = e => { e.preventDefault(); location.reload() }
button.onclick = async () => {
  try {
    await navigator.clipboard.writeText(document.querySelector('code').textContent)
    button.textContent = '已复制'
  } catch { button.textContent = '请手动复制上方命令' }
}
</script>
</body></html>`
}
