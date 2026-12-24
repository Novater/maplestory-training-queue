#!/usr/bin/env bash
# Start a clean local server for the end-to-end tests (fresh database, port 8787).
# Extra arguments go to the dev server, e.g. --var DISCORD_API:http://127.0.0.1:8799/api/v10
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/apps/worker"
pkill -f 'wrangler.* dev' 2>/dev/null; pkill -f workerd 2>/dev/null
# Wait for the old server to let go of the port (otherwise the readiness check below can see the
# old one, which then dies under the test).
for i in $(seq 30); do curl -s -o /dev/null --max-time 1 localhost:8787/api/maps || break; sleep 1; done; sleep 1
# A clean, migrated database: made once per set of migrations (13 s), then copied for each test.
TPL="/tmp/tq-test-state-$(cat migrations/*.sql | sha1sum | cut -c1-12)"
rm -rf .wrangler/state
if [ ! -d "$TPL" ]; then
  npx wrangler d1 migrations apply DB --local >/dev/null 2>&1 && rm -rf "$TPL" && cp -r .wrangler/state "$TPL"
else
  mkdir -p .wrangler && cp -r "$TPL" .wrangler/state
fi
# Training queues are on hold in the app (coming soon); the tests still cover them. NO_QUEUES=1 tests the hold.
QV=(--var QUEUES:1); [ "${NO_QUEUES:-}" = 1 ] && QV=()
(nohup npx wrangler dev --port 8787 --ip 127.0.0.1 "${QV[@]}" "$@" > /tmp/devserver.log 2>&1 &)
# Ready when both the API and the pages answer (the first page load also builds the asset index).
for i in $(seq 90); do
  a=$(curl -s --max-time 3 -o /dev/null -w '%{http_code}' localhost:8787/api/maps); p=$(curl -s --max-time 3 -o /dev/null -w '%{http_code}' localhost:8787/overlay)
  [ "$a" = 401 ] && [ "$p" = 200 ] && break; sleep 1
done; sleep 2
