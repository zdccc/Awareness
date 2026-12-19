#!/usr/bin/env bash
# 仅供 start.sh 调用，正常启动与日志中不输出 Harness 私有入口。
set -euo pipefail
mode="$1"
port="$2"
page="${3:-}"
# 只允许站内路由。URL 片段在 DSH 的 303 跳转后由浏览器保留。
if [[ -n "$page" && ( ${#page} -gt 256 || ! "$page" =~ ^(studio|apps|app|preferences|home|solutions?|events|tasks|flow|rules|harness|plugins|logs)(/[a-zA-Z0-9_][a-zA-Z0-9._-]*)*$ ) ]]; then
  echo '页面路径应为 studio/builder 等站内路径。' >&2
  exit 2
fi
if [[ ! "$port" =~ ^[0-9]+$ ]]; then exit 2; fi
url_file="${AWARENESS_DATA:-.local/data}/harness/runtime/awareness-$port.url"
status=$(curl -fsS --noproxy '*' --max-time 3 "http://127.0.0.1:$port/api/health" 2>/dev/null || true)
if [[ "$status" != *'"authenticatedApi":true'* || ! -O "$url_file" || ! -f "$url_file" ]]; then
  echo '当前数据目录的 Harness 服务尚未就绪。请先执行 ./start.sh 并保留该终端。' >&2
  exit 1
fi
if [[ "$mode" == --open && "$status" != *'"@awareness/web"'* ]]; then
  echo '当前以无界面模式运行，工作台未启用。' >&2
  exit 1
fi
IFS= read -r entry < "$url_file"
if [[ ! "$entry" =~ ^http://localhost:${port}/\?token=[a-zA-Z0-9_-]+$ ]]; then
  echo 'Harness 登录入口格式无效。' >&2
  exit 1
fi
if [[ -n "$page" ]]; then entry="$entry#/$page"; fi
if [[ "$mode" == --login ]]; then
  if [[ ! -t 1 ]]; then
    echo '登录地址仅在交互式终端显示。' >&2
    exit 1
  fi
  printf '这是本机管理员登录链接，请勿分享。\n%s\n' "$entry"
elif command -v powershell.exe >/dev/null; then
  # 通过标准输入交给 Windows，避免把令牌写进 PowerShell 命令行。
  printf '%s\n' "$entry" | powershell.exe -NoProfile -NonInteractive -Command '
    $ErrorActionPreference = "Stop"
    try { Start-Process -FilePath ([Console]::In.ReadLine()) }
    catch { exit 1 }
  ' || { echo '无法打开默认浏览器，请在 WSL 中执行 ./start.sh --login。' >&2; exit 1; }
  echo "已请求 Windows 默认浏览器登录并打开 http://localhost:$port/${page:+#/$page}"
else
  echo '未找到 Windows PowerShell，请在 WSL 中执行 ./start.sh --login。' >&2
  exit 1
fi
