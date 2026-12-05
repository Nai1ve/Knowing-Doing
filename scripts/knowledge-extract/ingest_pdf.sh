#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
PYTHON_BIN="$SCRIPT_DIR/.venv/bin/python"

if [[ ! -x "$PYTHON_BIN" ]]; then
  echo "[ingest_pdf] 缺少虚拟环境 $PYTHON_BIN，请先在 $SCRIPT_DIR 创建 .venv 并安装 requirements.txt" >&2
  exit 1
fi

DEFAULT_DB="$REPO_ROOT/backend/data/zhixing-product.db"
HAS_DB=0
HAS_MODE=0
for arg in "$@"; do
  [[ "$arg" == "--db" ]] && HAS_DB=1
  [[ "$arg" == "--mode" ]] && HAS_MODE=1
done

EXTRA_ARGS=()
[[ $HAS_MODE -eq 0 ]] && EXTRA_ARGS+=(--mode llm)
[[ $HAS_DB -eq 0 ]] && EXTRA_ARGS+=(--db "$DEFAULT_DB")

exec "$PYTHON_BIN" "$SCRIPT_DIR/run_pipeline.py" "$@" "${EXTRA_ARGS[@]}"
