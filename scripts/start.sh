#!/usr/bin/env bash
# Start the tutor with one command (Git Bash, macOS or Linux):
#
#   scripts/start.sh           install what's missing, rebuild the UI if its source changed, start the server
#   scripts/start.sh --check   same, but first run the live preflight (scripts/live_check.py, < US$0.01)
#
# Then open http://127.0.0.1:8000 in Chrome or Edge.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "No .env yet: run  cp .env.example .env  and set GEMINI_API_KEY." >&2
  exit 1
fi

uv sync --quiet

if [ ! -d frontend/node_modules ]; then
  (cd frontend && npm install --no-audit --no-fund)
fi
stale=""
if [ ! -f frontend/dist/index.html ]; then
  stale="no build yet"
elif [ -n "$(find frontend/src frontend/index.html frontend/package.json -newer frontend/dist/index.html -print -quit)" ]; then
  stale="source changed"
fi
if [ -n "$stale" ]; then
  echo "Building the UI ($stale)..."
  (cd frontend && npm run build)
fi

if [ "${1:-}" = "--check" ]; then
  uv run python scripts/live_check.py || { echo "Live check failed; fix the above before studying." >&2; exit 1; }
fi

echo "Starting on http://127.0.0.1:8000 (Ctrl+C to stop)"
exec uv run python -m backend.api
