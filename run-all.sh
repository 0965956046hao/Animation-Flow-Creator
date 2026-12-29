#!/bin/bash
# YT Inspector — chạy cả Backend + Client trong 1 lệnh.
#   BE:     FastAPI (API + serve sẵn frontend) tại http://127.0.0.1:8123
#   Client: static server cho thư mục frontend tại http://127.0.0.1:5173
# Nhấn Ctrl+C để tắt cả hai.
set -e
cd "$(dirname "$0")"

BE_PORT=8123
FE_PORT=5173
CG_PORT=8224
mkdir -p .logs

# 1) venv + deps cho backend
if [ ! -d ".venv" ]; then
  echo "→ tạo venv…"
  python3 -m venv .venv
fi
# shellcheck disable=SC1091
source .venv/bin/activate
echo "→ cài deps backend…"
pip install -q -r backend/requirements.txt

# 2) dọn port cũ (nếu chạy dở lần trước)
for p in "$BE_PORT" "$FE_PORT" "$CG_PORT"; do
  pid=$(lsof -ti tcp:"$p" 2>/dev/null || true)
  if [ -n "$pid" ]; then
    echo "→ dọn tiến trình cũ trên port $p (pid $pid)"
    kill "$pid" 2>/dev/null || true
  fi
done
sleep 1

# 3) chạy BE (nền, log vào file) + Client static (nền) + tail log BE ra terminal
echo "→ chạy Backend  http://127.0.0.1:$BE_PORT"
nohup python -m uvicorn backend.main:app --host 127.0.0.1 --port "$BE_PORT" > .logs/backend.log 2>&1 &
BE_PID=$!
echo "→ chạy Client   http://127.0.0.1:$FE_PORT"
nohup python -m http.server "$FE_PORT" --directory frontend > .logs/client.log 2>&1 &
FE_PID=$!
# 3b) sidecar ChatGPT (puppeteer) — chỉ cần cho engine ChatGPT trong Studio
if command -v node >/dev/null 2>&1; then
  if [ ! -d "backend/cg-server/node_modules" ]; then
    echo "→ cài deps cg-server…"
    (npm --prefix backend/cg-server install --no-audit --no-fund || true)
  fi
  echo "→ chạy CG-sidecar http://127.0.0.1:$CG_PORT"
  nohup node backend/cg-server/server.js > .logs/cg-server.log 2>&1 &
  CG_PID=$!
else
  echo "→ bỏ qua cg-server (chưa cài node)"
  CG_PID=""
fi
sleep 1
# tắt cả khi Ctrl+C / thoát
cleanup() {
  echo; echo "→ dừng Backend (pid $BE_PID) + Client (pid $FE_PID) + CG (pid $CG_PID)…"
  kill "$BE_PID" "$FE_PID" "$CG_PID" "$TAIL_PID" 2>/dev/null || true
  exit 0
}
trap cleanup INT TERM EXIT

# 4) chờ BE sẵn sàng
echo -n "→ chờ backend"
for _ in $(seq 1 30); do
  if curl -sf -m 2 "http://127.0.0.1:$BE_PORT/api/health" >/dev/null 2>&1; then
    echo " OK"
    break
  fi
  echo -n "."; sleep 1
done
curl -sf -m 2 "http://127.0.0.1:$BE_PORT/api/health" >/dev/null || {
  echo " FAIL — xem .logs/backend.log"; tail -n 20 .logs/backend.log; exit 1;
}

echo "✔ Backend: http://127.0.0.1:$BE_PORT  (API + web dự phòng)"
echo "✔ Client:  http://127.0.0.1:$FE_PORT"
echo "  log BE live bên dưới (đồng thời ghi .logs/backend.log) — Ctrl+C để tắt"
echo "────────────────────────────────────────────"

# 5) tự mở trình duyệt (macOS)
if command -v open >/dev/null 2>&1; then
  open "http://127.0.0.1:$FE_PORT" 2>/dev/null || true
fi

tail -F .logs/backend.log &
TAIL_PID=$!
wait
