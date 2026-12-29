#!/usr/bin/env bash
# Smoke test for the hub image (OPS-001). Needs docker, curl and openssl.
#
#   scripts/smoke-image.sh <image> [plain|hosted]
#
# plain (default): the container listens on 0.0.0.0 (NEXUS_LAN=1) and is reached on a random
#                  127.0.0.1 port, as with a local `docker run`.
# hosted:          NEXUS_HOSTED=1, NEXUS_PUBLIC_URL and NEXUS_SETUP_CODE. Requests carry `Host:` of
#                  the public address, `X-Real-IP` and `X-Forwarded-Proto: https`, as Railway's
#                  proxy sends them. Also checks that another host is refused and that the setup
#                  code is not in the container's log (the hub never prints it).
#
# Steps: health, first-owner setup, sign-in, the dashboard page, stop with SIGTERM (must exit 0
# within 10 s), start again on the same volume, sign in again with the same account.
# It creates one container and one volume, both named with a random suffix for this run, and
# removes only those. Secrets are written to a 0600 env file and never printed.
set -euo pipefail

IMAGE="${1:-}"
MODE="${2:-plain}"
if [[ -z "$IMAGE" || ( "$MODE" != plain && "$MODE" != hosted ) ]]; then
  echo "usage: $0 <image> [plain|hosted]" >&2
  exit 2
fi
for tool in docker curl openssl; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }
done

RUN_ID="$(openssl rand -hex 4)"
NAME="nexus-smoke-$RUN_ID"
VOLUME="nexus-smoke-data-$RUN_ID"
USERNAME="smoke-$RUN_ID"
PASSWORD="$(openssl rand -hex 16)"
SECRET_KEY="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
SETUP_CODE="$(openssl rand -hex 5 | tr 'a-f' 'A-F')"
PUBLIC_HOST="hub.smoke.test"
ENV_FILE="$(mktemp)"
BODY_FILE="$(mktemp)"
chmod 600 "$ENV_FILE" "$BODY_FILE"

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  rm -f "$ENV_FILE" "$BODY_FILE"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  # Logs are shown with the setup code and key redacted.
  docker logs --tail 60 "$NAME" 2>&1 | sed -e "s/$SETUP_CODE/[redacted]/g" -e "s/$SECRET_KEY/[redacted]/g" >&2 || true
  exit 1
}
pass() { echo "PASS: $*"; }

write_env() {
  {
    echo "NODE_ENV=production"
    echo "NEXUS_SECRET_KEY=$SECRET_KEY"
    if [[ "$MODE" == plain ]]; then
      echo "NEXUS_LAN=1"
    else
      echo "NEXUS_HOSTED=1"
      echo "NEXUS_PUBLIC_URL=https://$PUBLIC_HOST"
      echo "NEXUS_SETUP_CODE=$SETUP_CODE"
    fi
  } >"$ENV_FILE"
}

start_container() {
  docker run -d --name "$NAME" -v "$VOLUME:/data" --env-file "$ENV_FILE" \
    -p "127.0.0.1::3000" "$IMAGE" >/dev/null || fail "docker run failed"
  local line
  line="$(docker port "$NAME" 3000/tcp | head -n 1)" || fail "no published port"
  PORT="${line##*:}"
  BASE="http://127.0.0.1:$PORT"
  if [[ "$MODE" == hosted ]]; then HOST_HEADER="$PUBLIC_HOST"; else HOST_HEADER="127.0.0.1:$PORT"; fi
  wait_healthy
}

# call <method> <path> [json] [bearer-token]: sets STATUS, and the body goes to BODY_FILE.
# Only the status code is ever reported, never the body.
call() {
  local method="$1" path="$2" json="${3:-}" token="${4:-}"
  local -a args=(-sS --max-time 20 -X "$method" -o "$BODY_FILE" -w '%{http_code}' -H "Host: $HOST_HEADER")
  # A documentation address (RFC 5737) stands for the visitor.
  if [[ "$MODE" == hosted ]]; then args+=(-H "X-Forwarded-Proto: https" -H "X-Real-IP: 203.0.113.10"); fi
  if [[ -n "$json" ]]; then args+=(-H "Content-Type: application/json" --data-binary "$json"); fi
  if [[ -n "$token" ]]; then args+=(-H "Authorization: Bearer $token"); fi
  STATUS="$(curl "${args[@]}" "$BASE$path" 2>/dev/null || true)"
  [[ -n "$STATUS" ]] || STATUS=000
}

json_string() { # json_string <field>: the first string value of a field in BODY_FILE
  grep -o "\"$1\":\"[^\"]*\"" "$BODY_FILE" | head -n 1 | cut -d'"' -f4 || true
}

wait_healthy() {
  local i
  for i in $(seq 1 60); do
    call GET /api/v1/health
    if [[ "$STATUS" == 200 ]]; then return 0; fi
    sleep 1
  done
  fail "health did not answer 200 within 60 s (last status $STATUS)"
}

stop_with_sigterm() {
  local t0 t1 code
  t0="$(date +%s)"
  docker stop --time 10 "$NAME" >/dev/null || fail "docker stop failed"
  t1="$(date +%s)"
  code="$(docker inspect -f '{{.State.ExitCode}}' "$NAME")"
  (( t1 - t0 <= 10 )) || fail "stop took more than 10 s"
  # 137 means docker had to SIGKILL the process after its 10 s wait.
  [[ "$code" == 0 ]] || fail "container exited with code $code after SIGTERM (expected 0)"
  docker logs "$NAME" 2>&1 | grep -q '"signal":"SIGTERM"' || fail "hub did not log the SIGTERM shutdown"
  pass "stopped with SIGTERM: exit 0 in $((t1 - t0)) s"
}

write_env

# ---- first start: fresh volume, first-owner setup -------------------------------------------
start_container
pass "health answers 200 ($MODE)"

call GET /api/v1/auth/setup
[[ "$STATUS" == 200 ]] || fail "setup status returned $STATUS"
grep -q '"needsSetup":true' "$BODY_FILE" || fail "a fresh volume should need setup"

if [[ "$MODE" == hosted ]]; then
  grep -q '"hosted":true' "$BODY_FILE" || fail "the hub does not say it is hosted"
  grep -q '"codeRequired":true' "$BODY_FILE" || fail "the online hub must ask for the setup code"
  HOST_HEADER="127.0.0.1:$PORT" call GET /api/v1/auth/setup
  [[ "$STATUS" == 403 ]] || fail "another Host was answered with $STATUS (expected 403)"
  pass "another Host is refused"
  call GET /api/v1/auth/setup
fi

SETUP_BODY="{\"username\":\"$USERNAME\",\"password\":\"$PASSWORD\",\"clientType\":\"android\""
if grep -q '"codeRequired":true' "$BODY_FILE"; then
  if [[ "$MODE" == plain ]]; then
    # Container traffic is not loopback, so the hub asks for the code it printed at startup.
    SETUP_CODE="$(docker logs "$NAME" 2>&1 | grep -E '^ +[0-9A-Za-z]{5}-[0-9A-Za-z]{5}$' | tail -n 1 | tr -d ' ' || true)"
    [[ -n "$SETUP_CODE" ]] || fail "setup needs a code but none was printed"
  fi
  SETUP_BODY+=",\"setupCode\":\"$SETUP_CODE\""
fi
call POST /api/v1/auth/setup "$SETUP_BODY}"
[[ "$STATUS" == 200 ]] || fail "first-owner setup returned $STATUS"
pass "first-owner setup created the account"

if [[ "$MODE" == hosted ]]; then
  if docker logs "$NAME" 2>&1 | grep -qiF "$SETUP_CODE"; then fail "the setup code is in the log"; fi
  pass "the setup code is not in the log"
fi

# ---- sign-in and the dashboard page ---------------------------------------------------------
LOGIN_BODY="{\"username\":\"$USERNAME\",\"password\":\"$PASSWORD\",\"clientType\":\"android\"}"
call POST /api/v1/auth/login "$LOGIN_BODY"
[[ "$STATUS" == 200 ]] || fail "sign-in returned $STATUS"
TOKEN="$(json_string token)"
[[ -n "$TOKEN" ]] || fail "sign-in did not return a token"
call GET /api/v1/auth/me "" "$TOKEN"
[[ "$STATUS" == 200 ]] && grep -q "\"username\":\"$USERNAME\"" "$BODY_FILE" || fail "/auth/me returned $STATUS"
pass "sign-in and /auth/me work"

call GET /
[[ "$STATUS" == 200 ]] && grep -q '<html' "$BODY_FILE" || fail "the dashboard page returned $STATUS"
pass "the dashboard page is served"

# ---- stop with SIGTERM, start again on the same volume --------------------------------------
stop_with_sigterm
docker rm "$NAME" >/dev/null
start_container
pass "started again on the same volume"

call GET /api/v1/auth/setup
grep -q '"needsSetup":false' "$BODY_FILE" || fail "after restart the account is gone (data not kept)"
call POST /api/v1/auth/login "$LOGIN_BODY"
[[ "$STATUS" == 200 ]] || fail "sign-in after restart returned $STATUS"
pass "the account still signs in after restart (data kept)"

echo "smoke-image: all checks passed ($MODE)"
