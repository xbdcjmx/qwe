#!/usr/bin/env bash
# ScholarPulse 一键启动（类 Unix / Git Bash）
# - 依赖缺失时输出安装指令并非零退出（不启动半套服务）
# - 有界健康检查（默认 120s，每次 3s 超时）：API 先探 /api/v1/health，失败回退 /api/health；Web 探 /
# - 超时输出端口占用提示与日志位置并非零退出
# - Ctrl+C / TERM 捕获后关闭两个子进程
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TIMEOUT_SEC="${SCHOLARPULSE_HEALTH_TIMEOUT_SEC:-120}"
API_PORT="${SCHOLARPULSE_API_PORT:-8000}"
WEB_PORT="${SCHOLARPULSE_WEB_PORT:-3000}"
SKIP_START="${SCHOLARPULSE_SKIP_START:-0}"
ONESHOT="${SCHOLARPULSE_ONESHOT:-0}"
LOG_DIR="${SCHOLARPULSE_LOG_DIR:-$ROOT/.dev-logs}"
PID_FILE="$ROOT/.dev-server-pids.txt"

PY="$ROOT/.venv/bin/python"
if [ ! -x "$PY" ]; then
  PY="$ROOT/.venv/Scripts/python.exe"
fi
if [ ! -x "$PY" ]; then
  echo "Missing virtualenv. Create it with: python3 -m venv .venv && .venv/bin/pip install -e 'apps/api[dev]'"
  exit 1
fi

if [ ! -x "node_modules/.bin/next" ] && [ ! -x "apps/web/node_modules/.bin/next" ]; then
  echo "Missing apps/web/node_modules. Install it with: npm ci"
  exit 1
fi

if [ ! -f ".env" ]; then
  echo "WARNING: .env not found. Copy .env.example to .env and fill the API keys." >&2
fi

mkdir -p "$LOG_DIR"

API_PID=""
WEB_PID=""
cleanup() {
  trap - EXIT INT TERM
  if [ -n "$WEB_PID" ]; then kill "$WEB_PID" 2>/dev/null || true; fi
  if [ -n "$API_PID" ]; then kill "$API_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT INT TERM

if [ "$SKIP_START" != "1" ]; then
  "$PY" -m uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port "$API_PORT" >"$LOG_DIR/api.log" 2>&1 &
  API_PID=$!
  npm --prefix apps/web run dev -- --port "$WEB_PORT" >"$LOG_DIR/web.log" 2>&1 &
  WEB_PID=$!
  printf '%s\n%s\n' "$API_PID" "$WEB_PID" > "$PID_FILE"
fi

probe() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$1" 2>/dev/null || true
}

API_READY=0
WEB_READY=0
DEADLINE=$(( $(date +%s) + TIMEOUT_SEC ))
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  if [ "$API_READY" -ne 1 ]; then
    CODE="$(probe "http://127.0.0.1:$API_PORT/api/v1/health")"
    if [ "$CODE" != "200" ]; then
      CODE="$(probe "http://127.0.0.1:$API_PORT/api/health")"
    fi
    if [ "$CODE" = "200" ]; then API_READY=1; fi
  fi
  if [ "$WEB_READY" -ne 1 ]; then
    CODE="$(probe "http://127.0.0.1:$WEB_PORT/")"
    if [ "$CODE" = "200" ]; then WEB_READY=1; fi
  fi
  if [ "$API_READY" -eq 1 ] && [ "$WEB_READY" -eq 1 ]; then break; fi
  sleep 1
done

if [ "$API_READY" -ne 1 ] || [ "$WEB_READY" -ne 1 ]; then
  echo "services not ready (api=$API_READY web=$WEB_READY, timeout=${TIMEOUT_SEC}s) / 服务未就绪"
  echo "check ports ${API_PORT} / ${WEB_PORT}; logs: $LOG_DIR/api.log, $LOG_DIR/web.log"
  exit 1
fi

echo "API docs : http://127.0.0.1:$API_PORT/docs"
echo "Web app  : http://127.0.0.1:$WEB_PORT"
echo "PIDs     : api=$API_PID web=$WEB_PID (Ctrl+C to stop)"
echo "Seed demo: .venv/Scripts/python.exe scripts/seed_demo.py"

if [ "$ONESHOT" = "1" ] || [ "$SKIP_START" = "1" ]; then
  trap - EXIT INT TERM
  exit 0
fi

wait