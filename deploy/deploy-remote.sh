#!/usr/bin/env bash
set -euo pipefail

# Knowing-Doing (知行) S3 · 1-Command Incremental Remote Deploy Script
# Usage:
#   bash deploy/deploy-remote.sh
#   DEPLOY_HOST=117.72.204.37 DEPLOY_USER=root DEPLOY_SSH_KEY=~/.ssh/knowing_doing_117 bash deploy/deploy-remote.sh
#   SKIP_NPM_CI=1 bash deploy/deploy-remote.sh   # fast ~10s redeploy when dependencies didn't change

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY_HOST="${DEPLOY_HOST:-117.72.204.37}"
DEPLOY_USER="${DEPLOY_USER:-root}"
DEPLOY_SSH_KEY="${DEPLOY_SSH_KEY:-$HOME/.ssh/knowing_doing_117}"
REMOTE_DIR="${REMOTE_DIR:-/opt/knowing-doing}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"

SSH_OPTS=(-o BatchMode=yes -o StrictHostKeyChecking=no)
if [[ -f "${DEPLOY_SSH_KEY}" ]]; then
  SSH_OPTS+=(-i "${DEPLOY_SSH_KEY}")
fi
SSH_RSYNC="ssh ${SSH_OPTS[*]}"
TARGET="${DEPLOY_USER}@${DEPLOY_HOST}"

echo "=== [知行 Knowing-Doing] 增量部署至 ${TARGET}:${REMOTE_DIR} ==="

echo "[1/4] 本地构建前端静态产物 (/zhixing/ + /)..."
(
  cd "${REPO_ROOT}/frontend"
  VITE_BASE_PATH=/zhixing/ ./node_modules/.bin/vite build --outDir dist-zhixing
  VITE_BASE_PATH=/ ./node_modules/.bin/vite build --outDir dist
)

echo "[2/4] 增量同步代码、知识包与前端产物..."
rsync -az --delete -e "${SSH_RSYNC}" \
  --exclude 'node_modules' --exclude 'dist' --exclude 'data' --exclude '.env' --exclude '.env.*' --exclude '*.db*' \
  "${REPO_ROOT}/backend/" "${TARGET}:${REMOTE_DIR}/backend/"

rsync -az --delete -e "${SSH_RSYNC}" \
  --exclude 'demo-assets' --exclude 'demo-assets.zip' --exclude 'CodeLab-产品说明计划书*.md' --exclude '.DS_Store' \
  "${REPO_ROOT}/docs/s3/" "${TARGET}:${REMOTE_DIR}/docs/s3/"

rsync -az --delete -e "${SSH_RSYNC}" \
  --exclude '.venv' --exclude '__pycache__' --exclude '*.pyc' --exclude '.pytest_cache' \
  "${REPO_ROOT}/scripts/knowledge-extract/" "${TARGET}:${REMOTE_DIR}/scripts/knowledge-extract/"

rsync -az --delete -e "${SSH_RSYNC}" \
  "${REPO_ROOT}/deploy/" "${TARGET}:${REMOTE_DIR}/deploy/"

rsync -az --delete -e "${SSH_RSYNC}" \
  "${REPO_ROOT}/frontend/dist-zhixing/" "${TARGET}:${REMOTE_DIR}/webroot/zhixing/"

rsync -az --delete -e "${SSH_RSYNC}" \
  "${REPO_ROOT}/frontend/dist/" "${TARGET}:${REMOTE_DIR}/webroot-root/"

echo "[3/4] 远程编译后端并重启 knowing-doing.service..."
ssh "${SSH_OPTS[@]}" "${TARGET}" SKIP_NPM_CI="${SKIP_NPM_CI:-0}" NPM_REGISTRY="${NPM_REGISTRY}" REMOTE_DIR="${REMOTE_DIR}" bash -s <<'REMOTE'
set -euo pipefail
export PATH=/opt/node-v24/bin:/usr/local/bin:/usr/bin:/bin

cd "${REMOTE_DIR}/backend"
if [[ "${SKIP_NPM_CI}" != "1" ]]; then
  npm ci --no-audit --no-fund --registry="${NPM_REGISTRY}"
  if ! node -e "import('better-sqlite3').then(m => { const db = new m.default(':memory:'); db.close(); })" --input-type=module 2>/dev/null; then
    npm rebuild better-sqlite3
  fi
fi
npm run build
chown -R knowingdoing:knowingdoing "${REMOTE_DIR}"
chmod 755 "${REMOTE_DIR}"
chmod -R a+rX "${REMOTE_DIR}/webroot" "${REMOTE_DIR}/webroot-root"
chmod 750 "${REMOTE_DIR}/data"

systemctl restart knowing-doing.service
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3001/healthz >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
systemctl is-active knowing-doing.service
REMOTE

echo "[4/4] 校验公网入口..."
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://${DEPLOY_HOST}/zhixing/")"
echo "✅ 部署完成！公网入口: http://${DEPLOY_HOST}/zhixing/ (HTTP ${HTTP_CODE})"
