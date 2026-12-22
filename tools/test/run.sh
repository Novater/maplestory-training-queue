#!/usr/bin/env bash
# Run end-to-end tests against a fresh local server, each with the invite codes it needs.
#   TESTS="flow rooms exp" tools/test/run.sh        (build the web app first: pnpm build)
# Needs Chrome at /usr/bin/google-chrome and Playwright (PLAYWRIGHT_DIR, default /opt/npm-tools).
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
code() { (cd "$ROOT/apps/worker" && node scripts/invite.mjs "$@" 2>&1 | grep -oP 'Invite code: \K\S+'); }
run() { n=$1; shift; out=$(cd "$ROOT" && timeout 500 node "e2e/$n.mjs" "$@" 2>&1 | grep -v agent-proxy); if echo "$out" | grep -q "ALL PASSED\|passed"; then echo "OK   $n $(echo "$out" | grep -c PASS)"; else echo "FAIL $n"; echo "$out" | grep -v "^PASS" | tail -8; fi; }
fails=0
for t in ${TESTS:-flow rooms exp overlay-polish}; do "$ROOT/tools/test/fresh.sh" >/dev/null 2>&1
  case $t in
    flow) r=$(run flow "$(code --admin)" "$(code --uses 20)");;
    quick-start|leader-out-fit|phone-view|new-queue-blocked) r=$(run "$t" "$(code --admin)");;
    phone-discord) r=$(run "$t" "$(code --admin)" "$(code)" "$(code)");;
    exp) r=$(run "$t" "$(code --admin)" "$(code)");;
    *) r=$(run "$t" "$(code --admin)" "$(code)" "$(code)" "$(code)" "$(code)" "$(code)");;
  esac
  echo "$r"; echo "$r" | grep -q '^FAIL' && fails=$((fails+1))
done
exit $fails
