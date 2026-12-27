#!/usr/bin/env bash
# Deploy Callgeist to Railway, but only after the exact code passes a production-mode
# smoke test locally; then check the live site. Usage: bun run deploy
set -euo pipefail
cd "$(dirname "$0")"
LIVE=${LIVE:-https://www.callgeist.com}
PORT=4419
fail() { echo "✗ $*" >&2; exit 1; }

[ -z "$(git status --porcelain -- .)" ] || fail "Uncommitted changes in server/. Commit first, so what is deployed is what is in git."

echo "0/4 Railway settings match .railway/railway.ts"
railway config plan 2>&1 | grep -q "already up to date" || { railway config plan; fail "Railway settings differ from .railway/railway.ts: review, then railway config apply"; }

echo "1/4 Type check, lint and format check (all files)"
bun check >/dev/null || { bun check; fail "type check"; }
bun lint >/dev/null || { bun lint; fail "lint"; }
bun fmt --check >/dev/null || fail "unformatted files: run bun fmt"

echo "2/4 Build the executable and smoke test it (fresh database, run from outside the repo)"
# Railway builds the same on Linux; here it shows that every page and file is in the executable.
bun run build >/dev/null || { bun run build; fail "build"; }
TMP=$(mktemp -d)
cp dist/callgeist "$TMP/callgeist"
(cd "$TMP" && NODE_ENV=production PORT=$PORT CALLGEIST_URL=http://localhost:$PORT CALLGEIST_DATA=$TMP/data exec ./callgeist >"$TMP/log" 2>&1) &
PID=$!
trap 'kill $PID 2>/dev/null || true; rm -rf "$TMP"' EXIT
for _ in $(seq 1 40); do curl -sf "http://localhost:$PORT/healthz" >/dev/null && break; kill -0 $PID 2>/dev/null || { cat "$TMP/log"; fail "server exited"; }; sleep 0.5; done
check() { # path expected-status [curl args]
  local got; got=$(curl -s -o /dev/null -w '%{http_code}' "${@:3}" "$1"); [ "$got" = "$2" ] || { cat "$TMP/log"; fail "$1 gave $got, expected $2"; }
}
base=http://localhost:$PORT
check $base/healthz 200
for p in / /docs /index.md /login /consent /developer /settings /apps /favicon.ico /icons/icon-512.png /brand/claude.svg; do check $base$p 200; done
check $base/mcp 401 -X POST -H 'content-type: application/json' -d '{}'
check $base/mcp 302 -H 'accept: text/html'
check $base/.well-known/oauth-protected-resource/mcp 200
kill $PID; wait $PID 2>/dev/null || true
echo "  ok"

echo "3/4 Deploy to Railway"
DEP=$(railway up --service server --detach --json | tail -1 | python3 -c "import json,sys; print(json.load(sys.stdin)['deploymentId'])")
for _ in $(seq 1 60); do
  STATUS=$(railway api "query { deployment(id: \"$DEP\") { status } }" | python3 -c "import json,sys; print(json.load(sys.stdin)['data']['deployment']['status'])")
  case $STATUS in SUCCESS|FAILED|CRASHED|REMOVED) break;; esac; sleep 10
done
[ "$STATUS" = SUCCESS ] || fail "Railway deployment $DEP: $STATUS (the previous version keeps serving)"

echo "4/4 Live check $LIVE"
check $LIVE/healthz 200
for p in / /login /consent /favicon.ico; do check $LIVE$p 200; done
check $LIVE/mcp 401 -X POST -H 'content-type: application/json' -d '{}'
echo "✓ Deployed $(git rev-parse --short HEAD) and live"
