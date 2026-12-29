#!/bin/bash
# Run YT Inspector: backend FastAPI + serve frontend. Mở http://127.0.0.1:8123
# (dùng port 8123 để không đụng các tool khác đang chạy ở 8000/8001)
set -e
cd "$(dirname "$0")"
if [ ! -d ".venv" ]; then
  echo "→ tạo venv…"
  python3 -m venv .venv
fi
source .venv/bin/activate
echo "→ cài deps…"
pip install -q -r backend/requirements.txt
# sidecar ChatGPT (puppeteer) chạy nền — cần cho engine ChatGPT trong Studio
if command -v node >/dev/null 2>&1; then
  if [ ! -d "backend/cg-server/node_modules" ]; then
    echo "→ cài deps cg-server…"
    (npm --prefix backend/cg-server install --no-audit --no-fund || true)
  fi
  mkdir -p .logs
  nohup node backend/cg-server/server.js > .logs/cg-server.log 2>&1 &
  CG_PID=$!
  trap 'kill $CG_PID 2>/dev/null || true' INT TERM EXIT
  echo "→ cg-server nền tại http://127.0.0.1:8224 (log .logs/cg-server.log)"
fi
echo "→ chạy server tại http://127.0.0.1:8123"
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8123 --reload
