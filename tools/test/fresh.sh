#!/bin/bash
#
# Starts a clean local server for the end-to-end tests: a fresh database on port 8787.
# Extra arguments go to the dev server, for example:
#   tools/test/fresh.sh --var DISCORD_API:http://127.0.0.1:8799/api/v10

set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
readonly ROOT
readonly SERVER="localhost:8787"
readonly LOG_FILE="/tmp/devserver.log"

#######################################
# Stops any running dev server and waits for it to let go of the port, so the readiness
# check can't see the old server, which would then die under the test.
#######################################
stop_old_server() {
  pkill -f 'wrangler.* dev' 2>/dev/null
  pkill -f workerd 2>/dev/null
  local _
  for _ in $(seq 30); do
    curl -s -o /dev/null --max-time 1 "${SERVER}/api/maps" || break
    sleep 1
  done
  sleep 1
}

#######################################
# Puts a clean, migrated database in place. The migrated database is made once per set of
# migrations (about 13 s) and copied for each test after that.
#######################################
reset_database() {
  local template
  template="/tmp/tq-test-state-$(cat migrations/*.sql | sha1sum | cut -c1-12)"
  rm -rf .wrangler/state
  if [[ ! -d "${template}" ]]; then
    npx wrangler d1 migrations apply DB --local >/dev/null 2>&1 \
      && rm -rf "${template}" \
      && cp -R .wrangler/state "${template}"
  else
    mkdir -p .wrangler
    cp -R "${template}" .wrangler/state
  fi
}

#######################################
# Waits until both the API and the pages answer. The first page load also builds the
# asset index.
#######################################
wait_until_ready() {
  local _ api_status page_status
  for _ in $(seq 90); do
    api_status="$(curl -s --max-time 3 -o /dev/null -w '%{http_code}' "${SERVER}/api/maps")"
    page_status="$(curl -s --max-time 3 -o /dev/null -w '%{http_code}' "${SERVER}/overlay")"
    [[ "${api_status}" == 401 && "${page_status}" == 200 ]] && break
    sleep 1
  done
  sleep 2
}

main() {
  cd "${ROOT}/apps/worker" || exit 1
  stop_old_server
  reset_database
  (nohup npx wrangler dev --port 8787 --ip 127.0.0.1 "$@" >"${LOG_FILE}" 2>&1 &)
  wait_until_ready
}

main "$@"
