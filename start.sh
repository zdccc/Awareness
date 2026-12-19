#!/usr/bin/env bash
# 在 WSL 和普通 Linux 环境中启动单机演示。
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
# 从 Windows 直接调用 wsl.exe 时，优先使用 Linux 的 npm。
if [[ "$(command -v npm || true)" != /* || "$(command -v npm || true)" == /mnt/* ]]; then
  for candidate in "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/npm; do
    [[ -x "$candidate" ]] && export PATH="$(dirname "$candidate"):$PATH"
  done
fi
export PATH="$PWD/.local/runtime/node_modules/node-linux-x64/bin:$PATH"
port="${PORT:-4317}"
url="http://127.0.0.1:$port"
mode="${1:-}"
if [[ "$mode" == "--open" || "$mode" == "--login" ]]; then
  if (( $# > 2 )); then echo '只接受一个站内页面路径。' >&2; exit 2; fi
  exec bash scripts/open.sh "$mode" "$port" "${2:-}"
fi
if [[ "$mode" != "" && "$mode" != "--background" ]]; then
  echo '用法：./start.sh [--background | --open [studio/builder] | --login [studio/builder]]' >&2
  exit 2
fi
ready() {
  curl -fsS --noproxy '*' --max-time 2 "$url/api/health" 2>/dev/null | grep -q '"authenticatedApi":true'
}
if ready; then
  echo "Awareness 已在运行，地址 http://localhost:$port，首次登录请执行 ./start.sh --open"
  exit 0
fi
if curl -fsS --noproxy '*' --max-time 2 "$url/api/health" >/dev/null 2>&1; then
  echo "端口 $port 上已有其他服务或旧版 Awareness，请先停止旧进程再启动。" >&2
  exit 1
fi
check_node() {
  node -e 'const [major,minor]=process.versions.node.split(".").map(Number); process.exit(major>26 || (major===26 && minor>=13) || (major===24 && (minor>22 || minor===22 && Number(process.versions.node.split(".")[2])>=3)) ? 0 : 1)' 2>/dev/null
}
if ! check_node; then
  for dir in "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin; do
    [[ -x "$dir/node" ]] || continue
    export PATH="$dir:$PATH"
    if check_node; then break; fi
  done
fi
if ! check_node; then
  echo '需要 Node.js ^24.22.3 或 >=26.13.1，建议使用 .nvmrc 中的版本。' >&2
  exit 1
fi
if [[ ! -x node_modules/.bin/esbuild || ! -d node_modules/@deepseek-ai/dsh/lib || ! -d node_modules/@langchain/langgraph ]]; then
  npm ci --no-fund --no-audit
fi
npm run build
echo "Awareness · http://localhost:$port"
if [[ -z "$mode" ]]; then
  exec bash scripts/serve.sh
fi
systemd-run --quiet --collect --unit=awareness-demo --working-directory="$PWD" \
  --property=Restart=on-failure --property=RestartSec=4s \
  --setenv="AWARENESS_WEB=${AWARENESS_WEB:-1}" --setenv="PORT=$port" --setenv="AWARENESS_DATA=${AWARENESS_DATA:-.local/data}" \
  --setenv="PATH=$PATH" /bin/bash "$PWD/scripts/serve.sh"
for attempt in {1..30}; do
  if ready; then echo '后台服务已就绪。停止命令为 systemctl stop awareness-demo'; exit 0; fi
  sleep 0.3
done
echo '服务未就绪，请用 journalctl -u awareness-demo -n 30 查看原因。' >&2
exit 1
