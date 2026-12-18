#!/usr/bin/env bash
# Starts the workspace without any checks. Run ./setup.sh once first to install everything.
# Optional: ./run.sh 8010   (another port)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
PORT="${1:-8000}"
PY=backend/.venv/bin/python
[ -x "$PY" ] || PY=backend/.venv/Scripts/python.exe
[ -x "$PY" ] || { echo "backend/.venv is missing. Run ./setup.sh once to set everything up."; exit 1; }
[ -f frontend/dist/index.html ] || { echo "frontend/dist is missing. Run ./setup.sh once to build the frontend."; exit 1; }
echo "Cortekz workspace: http://127.0.0.1:$PORT  (Ctrl+C to stop)"
exec "$PY" -m uvicorn backend.app.main:app --host 127.0.0.1 --port "$PORT"
