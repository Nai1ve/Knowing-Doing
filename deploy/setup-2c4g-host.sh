#!/usr/bin/env bash
set -euo pipefail

# Knowing-Doing (知行) S3 · 2 vCPU / 4 GB RAM Host Environment Pre-Configuration Script
# Pre-installs the lightweight Python/SQLite/Bash sandbox runtime on the host so
# WORKSPACE_RUNNER_MODE=local delivers <100ms case launch and Docker-free live PTY terminals
# with ~0 MB idle RAM overhead.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_DIR="${REPO_ROOT}/scripts/knowledge-extract/.venv"

echo "=== [知行 Knowing-Doing] 2C4G 宿主机轻量沙箱环境初始化 ==="
echo "Repo root : ${REPO_ROOT}"
echo "Target venv: ${VENV_DIR}"

if command -v apt-get >/dev/null 2>&1 && [[ "$(uname -s)" == "Linux" ]]; then
  echo "[1/3] 检测并安装系统基础工具 (python3 / python3-venv / sqlite3 / curl / procps / git)..."
  SUDO=""
  if [[ "${EUID:-$(id -u)}" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  fi
  ${SUDO} apt-get update -y -qq
  ${SUDO} apt-get install -y -qq python3 python3-venv python3-pip sqlite3 curl procps git
else
  echo "[1/3] 非 Debian/Ubuntu 环境 ($(uname -s))，跳过 apt-get，直接使用本地 python3 / sqlite3 / bash"
fi

PYTHON_BIN="${PYTHON_BIN:-$(command -v python3 || true)}"
if [[ -z "${PYTHON_BIN}" ]]; then
  echo "❌ 未检测到 python3，请先安装 Python 3.10+ 后重试。" >&2
  exit 1
fi

echo "[2/3] 初始化轻量 Python 沙箱虚拟环境 (${PYTHON_BIN})..."
mkdir -p "$(dirname "${VENV_DIR}")"
if [[ ! -x "${VENV_DIR}/bin/python" ]]; then
  "${PYTHON_BIN}" -m venv "${VENV_DIR}"
fi

echo "[3/3] 安装沙箱运行库 (pytest / fakeredis / pydantic / aiosqlite / httpx)..."
export PIP_INDEX_URL="${PIP_INDEX_URL:-https://pypi.tuna.tsinghua.edu.cn/simple}"
"${VENV_DIR}/bin/pip" install --quiet --timeout 60 pytest fakeredis pydantic aiosqlite httpx

echo ""
echo "✅ 2C4G 宿主机沙箱底座配置完成！"
echo "   Python : $("${VENV_DIR}/bin/python" --version)"
echo "   pytest : $("${VENV_DIR}/bin/pytest" --version | head -n 1)"
echo "   sqlite3: $(command -v sqlite3 >/dev/null 2>&1 && sqlite3 --version || echo 'builtin python sqlite3')"
echo ""
echo "内存预算参考 (2C4G):"
echo "  - 后端 Node.js + SQLite      : ~140 MB"
echo "  - 预装 Python 虚拟环境 (空闲) : 0 MB (运行 pytest 瞬时 ~35 MB)"
echo "  - 本地 PTY 交互终端 (每会话)  : ~15 MB (15 分钟空闲自动回收)"
echo ""
echo "推荐启动方式:"
echo "  export WORKSPACE_RUNNER_MODE=local"
echo "  cd ${REPO_ROOT}/backend && npm run start"
