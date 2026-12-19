#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export PATH="$PWD/.local/runtime/node_modules/node-linux-x64/bin:$PATH"
export AWARENESS_DATA="${AWARENESS_DATA:-$PWD/.local/data}"
export DSH_HOME="$(realpath -m "$AWARENESS_DATA")/harness"
profile="$DSH_HOME/profiles/awareness"
build=dist
if [[ "${AWARENESS_TEST_FIXTURES:-0}" == 1 ]]; then
  if [[ "$(realpath -m "$AWARENESS_DATA")" == "$(realpath -m .local/data)" ]]; then
    echo '测试需要独立的数据目录' >&2
    exit 1
  fi
  build=.local/test-build
fi
mkdir -p "$profile"
# 只更新 Awareness 自己管理的 profile 文件。会话与其他 DSH_HOME 互相隔离。
if [[ ! -f "$profile/package.json" ]]; then cp profiles/awareness/package.json "$profile/"; fi
cp profiles/awareness/{platform.mjs,api.mjs} "$profile/"
mkdir -p "$profile/node_modules/@awareness"
for addon in web studio workflow-studio plugin-builder; do
 ln -sfn "$PWD/$build/$addon" "$profile/node_modules/@awareness/$addon"
done
ln -sfn "$PWD/$build/native" "$profile/native"
node scripts/profile.mjs "$profile"
export PATH="$PWD/node_modules/.bin:$PATH"
# 业务插件由官方 profile 加载。额外配置属于部署目录，构建不会改写。
args=(--profile awareness)
if [[ -f "$AWARENESS_DATA/plugins.patch.yml" ]]; then
  args+=(--patch "$(realpath "$AWARENESS_DATA/plugins.patch.yml")")
fi
exec dsh "${args[@]}"
