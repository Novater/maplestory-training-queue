#!/usr/bin/env bash
# Run end-to-end tests against a fresh local server, each with the invite codes it needs.
#   TESTS="flow rooms exp" tools/test/run.sh        (build the web app first: pnpm build)
# Needs Chrome at /usr/bin/google-chrome and Playwright (PLAYWRIGHT_DIR, default /opt/npm-tools).
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
code() { (cd "$ROOT/apps/worker" && node scripts/invite.mjs "$@" 2>&1 | grep -oP 'Invite code: \K\S+'); }
run() { n=$1; shift; x=; [ -n "${XVFB:-}" ] && x="xvfb-run -a -s -screen\ 0\ 1600x1000x24"; out=$(cd "$ROOT" && eval timeout 500 $x node "e2e/$n.mjs" '"$@"' 2>&1 | grep -v agent-proxy); if echo "$out" | grep -q "ALL PASSED\|passed"; then echo "OK   $n $(echo "$out" | grep -c PASS)"; else echo "FAIL $n"; echo "$out" | grep -v "^PASS" | tail -8; fi; }
# The EXP clock runs 4× fast on the test server (a 15-second "minute"); the tests scale their waits to it.
export EXP_MINUTE_MS=${EXP_MINUTE_MS:-15000}
# Links the server builds (sign-in links, moves from the old address) stay on the local server.
M=(--var EXP_MINUTE_MS:$EXP_MINUTE_MS --var APP_URL:http://127.0.0.1:8787)
fails=0
for t in ${TESTS:-rooms room-away exp meter solo auto-end map-detect party phone-view window-fit window-fit-pip discord-rooms domain-move}; do
  # room-away runs the away timers with a one-second "minute".
  if [ "$t" = room-away ]; then "$ROOT/tools/test/fresh.sh" "${M[@]}" --var ROOM_MINUTE_MS:1000 >/dev/null 2>&1
  elif [ "$t" = discord-rooms ]; then
    # A stand-in Discord: a fresh signing key, and the bot pointed at the local fake API.
    mkdir -p /tmp/dtest; node -e "const c=require('crypto');const {publicKey,privateKey}=c.generateKeyPairSync('ed25519');require('fs').writeFileSync('/tmp/dtest/priv.pem',privateKey.export({type:'pkcs8',format:'pem'}));process.stdout.write(publicKey.export({type:'spki',format:'der'}).subarray(12).toString('hex'))" > /tmp/dtest/pub.hex
    "$ROOT/tools/test/fresh.sh" "${M[@]}" --var DISCORD_PUBLIC_KEY:"$(cat /tmp/dtest/pub.hex)" --var DISCORD_BOT_TOKEN:test-token --var DISCORD_CLIENT_ID:123456789012345678 --var DISCORD_API:http://127.0.0.1:8799/api/v10 >/dev/null 2>&1
  elif [ "$t" = auto-end ]; then "$ROOT/tools/test/fresh.sh" "${M[@]}" --var EXP_IDLE_MS:20000 >/dev/null 2>&1
  else "$ROOT/tools/test/fresh.sh" "${M[@]}" >/dev/null 2>&1; fi
  case $t in
    quick-start|leader-out-fit|phone-view|new-queue-blocked|window-fit) r=$(run "$t" "$(code --admin)");;
    window-fit-pip) r=$(XVFB=1 run "$t" "$(code --admin)");;
    phone-discord) r=$(run "$t" "$(code --admin)" "$(code)" "$(code)");;
    exp) r=$(run "$t" "$(code --admin)" "$(code)");;
    *) r=$(run "$t" "$(code --admin)" "$(code)" "$(code)" "$(code)" "$(code)" "$(code)");;
  esac
  echo "$r"; echo "$r" | grep -q '^FAIL' && fails=$((fails+1))
done
exit $fails
