#!/usr/bin/env bash
# Every check in one go.
#
#   scripts/check_all.sh          offline (free): backend tests, mock evals, mutants, frontend tests/types/build
#   scripts/check_all.sh --live   also the real-API checks: live preflight + live evals (a few cents)
#
# Prints a summary and exits non-zero if anything failed.
set -uo pipefail
cd "$(dirname "$0")/.."

results=()
run() {
  local name="$1"; shift
  echo; echo "=== $name"
  if "$@"; then results+=("PASS  $name"); else results+=("FAIL  $name"); fi
}

run "backend tests"        uv run pytest -q
run "mock evals"           uv run python evals/run_evals.py --mode mock
run "eval mutants"         uv run python evals/mutants.py
[ -d frontend/node_modules ] || (cd frontend && npm install --no-audit --no-fund)
run "frontend tests"       bash -c "cd frontend && npm test"
run "frontend types"       bash -c "cd frontend && npm run typecheck"
run "frontend build"       bash -c "cd frontend && npm run build"
if [ "${1:-}" = "--live" ]; then
  run "live preflight"     uv run python scripts/live_check.py
  run "live evals"         uv run python evals/run_evals.py --mode live
fi

echo; echo "=== summary"
printf '%s\n' "${results[@]}"
! printf '%s\n' "${results[@]}" | grep -q '^FAIL'
