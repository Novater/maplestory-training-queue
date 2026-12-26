#!/bin/bash
#
# Runs end-to-end tests against a fresh local server, each with the invite codes
# it needs. Build the web app first (pnpm build), then for example:
#   TESTS="rooms exp" tools/test/run.sh
# Needs Chrome at /usr/bin/google-chrome and Playwright in /opt/npm-tools.

set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
readonly ROOT
readonly DEFAULT_TESTS="rooms room-away exp meter solo auto-end map-detect party
  phone-view window-fit window-fit-pip discord-rooms domain-move"
readonly DISCORD_KEY_DIR="/tmp/dtest"

# The EXP clock runs 4× fast on the test server (a 15-second "minute"); the
# tests scale their waits to it.
export EXP_MINUTE_MS="${EXP_MINUTE_MS:-15000}"
# Links the server builds (sign-in links, moves from the old address) stay on
# the local server.
readonly SERVER_FLAGS=(
  --var "EXP_MINUTE_MS:${EXP_MINUTE_MS}"
  --var APP_URL:http://127.0.0.1:8787
)

#######################################
# Prints a new invite code. Arguments: flags for invite.mjs, such as --admin.
#######################################
invite_code() {
  (cd "${ROOT}/apps/worker" \
    && node scripts/invite.mjs "$@" 2>&1 | grep -oP 'Invite code: \K\S+')
}

#######################################
# Makes a fresh Discord signing key pair for the stand-in Discord: the private
# key for the test, the public key (hex) for the server.
#######################################
make_discord_key() {
  mkdir -p "${DISCORD_KEY_DIR}"
  node -e "
    const crypto = require('crypto');
    const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
    require('fs').writeFileSync('${DISCORD_KEY_DIR}/priv.pem',
      privateKey.export({type: 'pkcs8', format: 'pem'}));
    process.stdout.write(publicKey.export({type: 'spki', format: 'der'})
      .subarray(12).toString('hex'));
  " >"${DISCORD_KEY_DIR}/pub.hex"
}

#######################################
# Starts a fresh server with the settings one test needs.
# Arguments: the test name.
#######################################
start_server() {
  local name="$1"
  local fresh="${ROOT}/tools/test/fresh.sh"
  case "${name}" in
    # room-away runs the away timers with a one-second "minute".
    room-away)
      "${fresh}" "${SERVER_FLAGS[@]}" --var ROOM_MINUTE_MS:1000 ;;
    # A stand-in Discord: a fresh signing key, and the bot pointed at the
    # local fake API.
    discord-rooms)
      make_discord_key
      "${fresh}" "${SERVER_FLAGS[@]}" \
        --var DISCORD_PUBLIC_KEY:"$(cat "${DISCORD_KEY_DIR}/pub.hex")" \
        --var DISCORD_BOT_TOKEN:test-token \
        --var DISCORD_CLIENT_ID:123456789012345678 \
        --var DISCORD_API:http://127.0.0.1:8799/api/v10 ;;
    auto-end)
      "${fresh}" "${SERVER_FLAGS[@]}" --var EXP_IDLE_MS:20000 ;;
    *)
      "${fresh}" "${SERVER_FLAGS[@]}" ;;
  esac >/dev/null 2>&1
}

#######################################
# Runs one test file and prints "OK   name <checks passed>", or "FAIL name"
# with the last lines of its output.
# Globals: USE_XVFB, set to run the test on a virtual screen.
# Arguments: the test name, then its invite codes.
#######################################
run_test() {
  local name="$1"
  shift
  local command=(node "e2e/${name}.mjs" "$@")
  if [[ -n "${USE_XVFB:-}" ]]; then
    command=(xvfb-run -a -s "-screen 0 1600x1000x24" "${command[@]}")
  fi
  local output
  output="$(cd "${ROOT}" && timeout 500 "${command[@]}" 2>&1 \
    | grep -v agent-proxy)"
  if grep -q "ALL PASSED\|passed" <<<"${output}"; then
    echo "OK   ${name} $(grep -c PASS <<<"${output}")"
  else
    echo "FAIL ${name}"
    grep -v "^PASS" <<<"${output}" | tail -8
  fi
}

#######################################
# Runs one test with the invite codes it needs.
# Arguments: the test name.
#######################################
run_with_codes() {
  local name="$1"
  case "${name}" in
    quick-start | phone-view | window-fit)
      run_test "${name}" "$(invite_code --admin)" ;;
    window-fit-pip)
      USE_XVFB=1 run_test "${name}" "$(invite_code --admin)" ;;
    phone-discord)
      run_test "${name}" "$(invite_code --admin)" "$(invite_code)" \
        "$(invite_code)" ;;
    exp)
      run_test "${name}" "$(invite_code --admin)" "$(invite_code)" ;;
    *)
      run_test "${name}" "$(invite_code --admin)" "$(invite_code)" \
        "$(invite_code)" "$(invite_code)" "$(invite_code)" "$(invite_code)" ;;
  esac
}

main() {
  local failures=0
  local name result
  # The test list is split into names on purpose.
  # shellcheck disable=SC2086
  for name in ${TESTS:-${DEFAULT_TESTS}}; do
    start_server "${name}"
    result="$(run_with_codes "${name}")"
    echo "${result}"
    if grep -q '^FAIL' <<<"${result}"; then
      failures=$((failures + 1))
    fi
  done
  exit "${failures}"
}

main "$@"
