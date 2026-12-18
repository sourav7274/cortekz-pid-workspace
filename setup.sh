#!/usr/bin/env bash
# Checks dependencies, sets up the backend and frontend, and starts the Cortekz workspace.
# Safe to run every time: each step is skipped when it is already up to date.
#
#   ./setup.sh                 start on port 8000 and open the browser
#   ./setup.sh --port 8010     use another port
#   ./setup.sh --no-browser    do not open the browser
#   ./setup.sh --check         set everything up, then exit without starting
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
VENV="$BACKEND/.venv"
PORT=8000
BROWSER=1
CHECK=0

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --no-browser) BROWSER=0; shift ;;
    --check) CHECK=1; shift ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

step() { printf '\033[36m==> %s\033[0m\n' "$1"; }
done_() { printf '    %s\n' "$1"; }
warn() { printf '\033[33m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31mSetup stopped: %s\033[0m\n' "$1" >&2; exit 1; }
hash_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

venv_python() {
  if [ -x "$VENV/bin/python" ]; then echo "$VENV/bin/python"; else echo "$VENV/Scripts/python.exe"; fi
}

# Prints "minor" for a supported 64-bit Python 3.11-3.14, or nothing.
supported_minor() {
  "$1" -c 'import struct,sys;v=sys.version_info;print(v[1] if v[0]==3 and 11<=v[1]<=14 and struct.calcsize("P")==8 else "")' 2>/dev/null || true
}

printf '\nCortekz Drawing Workspace\n\n'

# 1. Python
step "Checking Python"
PY="$(venv_python)"
if [ -x "$PY" ] && [ -n "$(supported_minor "$PY")" ]; then
  done_ "Using backend/.venv"
else
  FOUND=""
  for name in python3.12 python3.13 python3.11 python3.14 python3 python; do
    if command -v "$name" >/dev/null 2>&1 && [ -n "$(supported_minor "$(command -v "$name")")" ]; then
      FOUND="$(command -v "$name")"; break
    fi
  done
  if [ -z "$FOUND" ] && command -v uv >/dev/null 2>&1; then
    FOUND="$(uv python find 3.12 2>/dev/null || true)"
  fi
  [ -n "$FOUND" ] || fail "64-bit Python 3.11 to 3.14 was not found. Install Python 3.12 and run this again."
  done_ "Found $("$FOUND" --version) at $FOUND"
  rm -rf "$VENV"
  step "Creating backend/.venv"
  "$FOUND" -m venv "$VENV" || fail "could not create backend/.venv (on Debian or Ubuntu, install python3-venv)."
  PY="$(venv_python)"
fi

# 2. Backend packages
REQ_HASH="$(hash_of "$BACKEND/requirements.txt")"
if [ "$(cat "$VENV/.requirements.sha256" 2>/dev/null || true)" != "$REQ_HASH" ]; then
  step "Installing backend packages"
  if ! "$PY" -m pip --version >/dev/null 2>&1; then
    # Virtual environments made by uv have no pip.
    "$PY" -m ensurepip --upgrade >/dev/null 2>&1 || fail "backend/.venv has no pip. Delete backend/.venv and run this again."
  fi
  "$PY" -m pip install --disable-pip-version-check -q -r "$BACKEND/requirements.txt" || fail "pip could not install backend/requirements.txt."
  echo "$REQ_HASH" > "$VENV/.requirements.sha256"
else
  done_ "Backend packages are up to date"
fi

# 3. Node.js and frontend packages
step "Checking Node.js"
command -v node >/dev/null 2>&1 || fail "Node.js was not found. Install Node.js 22.12 or newer from https://nodejs.org/."
NODE_VERSION="$(node -v | sed 's/^v//')"
NODE_MAJOR="${NODE_VERSION%%.*}"
NODE_MINOR="$(echo "$NODE_VERSION" | cut -d. -f2)"
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
  fail "Node.js $NODE_VERSION is too old. Install Node.js 22.12 or newer."
fi
done_ "Node.js $NODE_VERSION"

LOCK_HASH="$(hash_of "$FRONTEND/package-lock.json")"
if [ "$(cat "$FRONTEND/node_modules/.package-lock.sha256" 2>/dev/null || true)" != "$LOCK_HASH" ]; then
  step "Installing frontend packages"
  npm --prefix "$FRONTEND" ci --no-audit --no-fund --loglevel=error || fail "npm ci failed in frontend/."
  echo "$LOCK_HASH" > "$FRONTEND/node_modules/.package-lock.sha256"
else
  done_ "Frontend packages are up to date"
fi

# 4. Frontend build
BUILT="$FRONTEND/dist/index.html"
STALE=0
if [ ! -f "$BUILT" ]; then
  STALE=1
elif [ -n "$(find "$FRONTEND/src" "$FRONTEND/index.html" "$FRONTEND/package-lock.json" "$FRONTEND/vite.config.ts" "$FRONTEND/tsconfig.json" -newer "$BUILT" -type f 2>/dev/null | head -1)" ]; then
  STALE=1
fi
if [ "$STALE" -eq 1 ]; then
  step "Building the frontend"
  npm --prefix "$FRONTEND" run build --silent || fail "the frontend build failed."
else
  done_ "Frontend build is up to date"
fi

# 5. Gateway settings
if [ ! -f "$BACKEND/.env" ]; then
  cp "$BACKEND/.env.example" "$BACKEND/.env"
  echo
  warn "Created backend/.env from backend/.env.example. Add ANTHROPIC_BASE_URL and ANTHROPIC_API_KEY to it to enable analysis,"
  warn "then restart. Upload, review and export work without them."
elif [ "$(grep -cE '^\s*(ANTHROPIC_BASE_URL|ANTHROPIC_API_KEY)\s*=\s*\S' "$BACKEND/.env" || true)" -lt 2 ]; then
  echo
  warn "backend/.env has no gateway URL or key yet: analysis is off until you add them and restart."
else
  done_ "Gateway settings found in backend/.env"
fi

if [ "$CHECK" -eq 1 ]; then
  printf '\n\033[32mEverything is installed. Run ./run.sh to start the workspace.\033[0m\n'
  exit 0
fi

# 6. Start
URL="http://127.0.0.1:$PORT"
health() { "$PY" -c "import urllib.request,sys;urllib.request.urlopen(sys.argv[1]+'/api/health',timeout=1)" "$URL" >/dev/null 2>&1; }
open_browser() {
  [ "$BROWSER" -eq 1 ] || return 0
  if command -v open >/dev/null 2>&1; then open "$URL"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 &
  elif command -v cmd.exe >/dev/null 2>&1; then cmd.exe /c start "" "$URL"
  fi
}
if health; then
  printf '\n\033[32mThe workspace is already running at %s\033[0m\n' "$URL"
  open_browser
  exit 0
fi

step "Starting the workspace at $URL (Ctrl+C to stop)"
cd "$ROOT"
"$PY" -m uvicorn backend.app.main:app --host 127.0.0.1 --port "$PORT" &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true' INT TERM EXIT
for _ in $(seq 1 60); do
  kill -0 "$SERVER" 2>/dev/null || break
  if health; then printf '\n\033[32mReady: %s\033[0m\n' "$URL"; open_browser; break; fi
  sleep 0.5
done
wait "$SERVER"
