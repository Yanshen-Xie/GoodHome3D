#!/usr/bin/env bash
# 一键验收：类型检查 → 构建单文件 → 离线打开检查 → 启动开发服务器 → 依次跑全部浏览器检查脚本 → 汇总。
# 用法：bash scripts/check_all.sh            全部检查（约 20 分钟）
#       QUICK=1 bash scripts/check_all.sh    跳过重复演示、乱点和长时间运行（约 6 分钟）
# 结果写在 dev/check/（已被 .gitignore 忽略），每个检查一份日志，最后打印汇总表。
set -uo pipefail
cd "$(dirname "$0")/.."

OUT=dev/check
PORT=5188
URL="http://127.0.0.1:$PORT/"
rm -rf "$OUT"; mkdir -p "$OUT"
declare -a NAMES=() RESULTS=()

record() { NAMES+=("$1"); RESULTS+=("$2"); printf '%-16s %s\n' "$1" "$2"; }

run() { # run 名称 命令...
  local name=$1; shift
  echo "---- $name"
  if "$@" > "$OUT/$name.log" 2>&1; then record "$name" "通过"; else record "$name" "失败（见 $OUT/$name.log）"; fi
  tail -n 3 "$OUT/$name.log"
}

run typecheck npm run -s typecheck
run build npx vite build
run offline node tools/offline_check.mjs dist/index.html

SERVER=""
cleanup_server() {
  if [ -n "$SERVER" ]; then
    pkill -P "$SERVER" 2>/dev/null || true
    kill "$SERVER" 2>/dev/null || true
    wait "$SERVER" 2>/dev/null || true
    SERVER=""
  fi
}
trap cleanup_server EXIT INT TERM

if curl -s -o /dev/null "$URL"; then
  echo "端口 $PORT 上已有服务，直接使用它"
else
  ./node_modules/.bin/vite --port "$PORT" > "$OUT/vite.log" 2>&1 &
  SERVER=$!
  for _ in $(seq 60); do curl -s -o /dev/null "$URL" && break; sleep 1; done
fi

run tour node tools/tour.mjs "$URL" "$OUT/tour"
run interact node tools/interact.mjs "$URL"
run overlap node tools/overlap_check.mjs "$URL"
run float node tools/float_check.mjs "$URL"
run points node tools/points_check.mjs "$URL"
run evac node tools/evac_check.mjs "$URL"
run assets node tools/asset_check.mjs "$URL"
run rebuild node tools/rebuild_check.mjs "$URL"
if [ "${QUICK:-0}" != 1 ]; then
  run repeat node tools/repeat_check.mjs "$URL" "$OUT/repeat_check.json"
  run monkey node tools/monkey.mjs "$URL"
  run soak node tools/soak.mjs "$URL" 3
fi

cleanup_server

echo
echo "========== 汇总 =========="
fail=0
for i in "${!NAMES[@]}"; do
  printf '%-16s %s\n' "${NAMES[$i]}" "${RESULTS[$i]}"
  [[ "${RESULTS[$i]}" == 通过 ]] || fail=1
done
grep -h "整段演示" "$OUT/tour.log" 2>/dev/null
exit $fail
