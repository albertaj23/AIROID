#!/usr/bin/env bash
# Nexus gate runner (EXECUTION_PLAN §7.1).
#   scripts/verify.sh [--level fast|merge|full] [--scope all|contracts|backend|web|harness|udp-protocol|relay|devices|android] [--quiet]
# Runs every gate for the level, keeps going after a failure (so the report is complete),
# writes reports/verify-<ts>.json, appends a row to docs/STABILITY_LOG.md, exits 1 if any gate failed.
set -uo pipefail
source "$(dirname "$0")/env.sh"
cd "$NEXUS_ROOT"

LEVEL=merge; SCOPE=all; QUIET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --level) LEVEL="$2"; shift 2 ;;
    --scope) SCOPE="$2"; shift 2 ;;
    --quiet) QUIET=1; shift ;;
    -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
case "$LEVEL" in fast|merge|full) ;; *) echo "bad --level $LEVEL" >&2; exit 2 ;; esac
case "$SCOPE" in all|contracts|backend|web|harness|udp-protocol|relay|devices|android) ;; *) echo "bad --scope $SCOPE" >&2; exit 2 ;; esac

TS=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p reports
LOGDIR="reports/verify-$TS"; mkdir -p "$LOGDIR"
RESULTS=()   # "gate|status|seconds|label"
FAILED=0

has_ts()      { [[ "$SCOPE" == all || "$SCOPE" == contracts || "$SCOPE" == backend || "$SCOPE" == web || "$SCOPE" == harness || "$SCOPE" == udp-protocol || "$SCOPE" == relay || "$SCOPE" == devices ]]; }
has_android() { [[ "$SCOPE" == all || "$SCOPE" == android ]]; }
pnpm_filter() { case "$SCOPE" in all) echo "-r" ;; devices) echo "--filter @nexus/device-node" ;; *) echo "--filter @nexus/$SCOPE" ;; esac; }
gradlew()     { (cd android && JAVA_HOME="$JAVA17_HOME" ./gradlew --console=plain -q "$@"); }

# Minutes a gate may take before it counts as stuck: well over twice its usual time.
limit_of() { case "$1" in G8|G9|G10) echo 30 ;; *) echo 15 ;; esac; }
# A gate runs in its own process group, so that stopping it stops everything it started.
GATE_PID=""
stop_gate() { kill -TERM -- "-$1" 2>/dev/null; sleep "${2:-5}"; kill -KILL -- "-$1" 2>/dev/null; }
trap '[[ -n "$GATE_PID" ]] && stop_gate "$GATE_PID" 1; exit 130' INT TERM
# Counts steps, not clock time: a Mac that slept meanwhile did not use up the limit.
watch_gate() {
  local pid="$1" steps=$(( ${NEXUS_GATE_LIMIT_SECONDS:-$(( $2 * 60 ))} / 5 )) i=0
  while (( i++ < steps )); do sleep 5; kill -0 "$pid" 2>/dev/null || return 0; done
  touch "$3.stuck"
  printf '\nSTUCK: stopped at its time limit. What was still running:\n' >> "$3"
  ps -axo pgid,pid,etime,time,command | awk -v g="$pid" '$1 == g' | cut -c1-200 >> "$3"
  stop_gate "$pid"
}

# run_gate <id> <label> <command...> — runs the command, logs output, records status
run_gate() {
  local id="$1" label="$2"; shift 2
  local log="$LOGDIR/$id.log" t0=$SECONDS status
  [[ $QUIET == 1 ]] || printf '▶ %-4s %s ... ' "$id" "$label"
  # Run in a subshell, NOT in an `if` condition: bash ignores `set -e` inside functions
  # evaluated as conditions, which would let a failing step inside a gate pass silently.
  set -m
  ( "$@" ) >"$log" 2>&1 </dev/null &
  GATE_PID=$!
  watch_gate "$GATE_PID" "$(limit_of "$id")" "$log" >/dev/null 2>&1 </dev/null &
  local watcher=$! rc
  set +m
  wait "$GATE_PID" 2>/dev/null; rc=$?
  GATE_PID=""
  # Stuck: let the watcher finish cleaning up. Otherwise it has nothing left to watch.
  [[ -f "$log.stuck" ]] || kill -TERM -- "-$watcher" 2>/dev/null
  wait "$watcher" 2>/dev/null
  if [[ $rc == 0 ]]; then status=pass; else status=fail; FAILED=1; fi
  local dt=$((SECONDS - t0))
  RESULTS+=("$id|$status|$dt|$label")
  if [[ $QUIET == 0 ]]; then
    [[ $status == pass ]] && printf '\033[32mpass\033[0m (%ss)\n' "$dt" || { printf '\033[31mFAIL\033[0m (%ss) — %s\n' "$dt" "$log"; tail -25 "$log" | sed 's/^/      /'; }
  elif [[ $status == fail ]]; then
    echo "FAIL $id $label — $log"; tail -25 "$log" | sed 's/^/      /'
  fi
}
skip_gate() { RESULTS+=("$1|skip|0|$2"); [[ $QUIET == 1 ]] || printf '· %-4s %s — skipped (%s)\n' "$1" "$2" "$3"; }

# ---------- gate bodies ----------
g2_static() {
  set -e
  if has_ts; then
    pnpm $(pnpm_filter) --if-present typecheck
    pnpm exec eslint . --max-warnings=0
    # A second git worktree kept inside this folder is checked on its own, not from here.
    pnpm exec prettier --check . '!**/worktrees/**'
    pnpm exec depcruise --config .dependency-cruiser.cjs contracts/src backend/src web/src harness/src packages/udp-protocol/src relay/src devices/node/src
  fi
  gitleaks dir --redact --no-banner --exit-code 1 \
    --config <(printf '[extend]\nuseDefault = true\n[allowlist]\npaths = ["node_modules/", "reports/", "android/.*build/", "android/.gradle/", "/dist/"]\n') .
  if has_android && [[ "$LEVEL" != fast ]]; then gradlew :app:lintDebug; fi
}
g3_build() {
  set -e
  if has_ts; then
    if [[ "$SCOPE" == all ]]; then pnpm -r --workspace-concurrency=1 build
    elif [[ "$SCOPE" == relay ]]; then pnpm --filter "@nexus/relay..." --workspace-concurrency=1 build
    elif [[ "$SCOPE" == devices ]]; then pnpm --filter "@nexus/device-node..." --workspace-concurrency=1 build
    else pnpm --filter @nexus/contracts build; pnpm --filter @nexus/udp-protocol build; pnpm --filter "@nexus/$SCOPE" build; fi
  fi
  # UI-002 bundle budget (docs/design/AIROID_DESIGN.md §12) on the fresh web build.
  if has_ts && [[ "$SCOPE" == all || "$SCOPE" == web ]] && [[ -f web/dist/index.html ]]; then node scripts/bundle-budget.mjs web/dist; fi
  if has_android; then gradlew :core:build -x test :app:assembleDebug; fi
}
g4_unit() {
  set -e
  if has_ts; then pnpm $(pnpm_filter) --if-present test; fi
  if has_android && { [[ "$LEVEL" != fast ]] || [[ "$SCOPE" == android ]]; }; then gradlew :core:test :app:testDebugUnitTest; fi
}
# The Python device client against the shared protocol vectors. NEXUS_PYTHON picks the interpreter.
PYTHON_BIN="${NEXUS_PYTHON:-python3}"
python_ready() { "$PYTHON_BIN" -c 'import sys, cryptography; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1; }
g4_python() {
  PYTHONDONTWRITEBYTECODE=1 "$PYTHON_BIN" devices/python/tests/test_vectors.py
}
g5_contract() {
  set -e
  if [[ -x scripts/contract-lock.sh ]]; then scripts/contract-lock.sh --check; else echo "contract gate: generator arrives in A-002; nothing to check yet"; fi
}
g6_integration() {
  set -e
  if [[ -d backend/tests/integration ]]; then pnpm --filter @nexus/backend exec vitest run tests/integration; else echo "no integration suite yet (Wave 2)"; fi
}
g7_smoke() {
  set -e
  # The smoke test runs the production build, which needs every package built (scoped runs skip some).
  [[ -f contracts/dist/index.js ]] || pnpm --filter @nexus/contracts build
  [[ -f backend/dist/index.js ]] || pnpm --filter @nexus/backend build
  [[ -f web/dist/index.html ]] || pnpm --filter @nexus/web build
  pnpm --filter @nexus/harness smoke
}
g8_e2e_web() {
  set -e
  # Playwright drives the installed Google Chrome (harness/playwright.config.ts); no browser download.
  [[ -f backend/dist/index.js && -f web/dist/index.html ]] || pnpm -r --workspace-concurrency=1 build
  (cd harness && pnpm exec playwright test --project=chromium)
  # Offline rule (NFR-REL-01): every page loads with all non-loopback requests blocked (HAR-002).
  pnpm --filter @nexus/harness offline-scan
}
g10_load() {
  set -e
  # NFR-PERF-01/02/03: 20 WS clients + ~50 rps REST for 30 s against a production hub (TST-002).
  [[ -f backend/dist/index.js && -f web/dist/index.html ]] || pnpm -r --workspace-concurrency=1 build
  pnpm --filter @nexus/harness load
  # NFR-REL-02/03: fault proxy, hub killed mid-command, Android real restart (TST-001; needs JDK 17).
  pnpm --filter @nexus/harness chaos
}
g9_cross() {
  set -e
  # Web (Playwright, installed Chrome) and Android :core (Gradle CrossClientIT) against one hub (HAR-002/AND-003).
  # The UDP cross-client specs also need the relay and the Node reference device (QA-002).
  [[ -f backend/dist/index.js && -f web/dist/index.html && -f relay/dist/index.js && -f devices/node/dist/index.js ]] || pnpm -r --workspace-concurrency=1 build
  pnpm --filter @nexus/harness cross
}

# ---------- run ----------
START=$SECONDS
[[ $QUIET == 1 ]] || echo "Nexus verify — level=$LEVEL scope=$SCOPE"
run_gate G0 "doctor" scripts/doctor.sh --dev
if [[ "$LEVEL" != fast ]] && has_ts; then run_gate G1 "frozen install" pnpm install --frozen-lockfile --prefer-offline; else skip_gate G1 "frozen install" "level/scope"; fi
run_gate G2 "static checks" g2_static
if [[ "$LEVEL" != fast ]]; then run_gate G3 "compile/build" g3_build; else skip_gate G3 "compile/build" "fast level"; fi
run_gate G4 "unit tests" g4_unit
if [[ "$SCOPE" == all || "$SCOPE" == devices ]]; then
  if python_ready; then run_gate G4py "python device vectors" g4_python; else skip_gate G4py "python device vectors" "needs python3 >= 3.10 with cryptography"; fi
fi
run_gate G5 "contract" g5_contract
if [[ "$LEVEL" != fast ]] && has_ts; then
  run_gate G6 "integration" g6_integration
  if [[ "$SCOPE" == all || "$SCOPE" == backend || "$SCOPE" == harness || "$SCOPE" == web ]]; then run_gate G7 "smoke (prod build)" g7_smoke; else skip_gate G7 "smoke" "scope"; fi
else
  skip_gate G6 "integration" "level/scope"; skip_gate G7 "smoke" "level/scope"
fi
if [[ "$LEVEL" == full ]]; then
  if [[ "$SCOPE" == all || "$SCOPE" == web || "$SCOPE" == harness ]] && has_ts; then run_gate G8 "e2e web" g8_e2e_web; else skip_gate G8 "e2e web" "scope"; fi
  if [[ "$SCOPE" == all ]] && has_ts && has_android; then run_gate G9 "cross-client" g9_cross; else skip_gate G9 "cross-client" "scope"; fi
  if [[ "$SCOPE" == all || "$SCOPE" == harness ]] && has_ts; then run_gate G10 "chaos/load" g10_load; else skip_gate G10 "chaos/load" "scope"; fi
  if [[ "$SCOPE" == all ]]; then run_gate G11 "requirement trace" node scripts/trace.mjs; else skip_gate G11 "requirement trace" "scope"; fi
  for g in "G12|android ui"; do
    skip_gate "${g%%|*}" "${g#*|}" "needs an Android emulator image (optional)"
  done
fi
TOTAL=$((SECONDS - START))

# ---------- report ----------
SHA=$(git rev-parse --short HEAD 2>/dev/null || echo "uncommitted")
DIRTY=$([[ -n "$(git status --porcelain 2>/dev/null)" ]] && echo "+dirty" || echo "")
OVERALL=$([[ $FAILED == 0 ]] && echo PASS || echo FAIL)
{
  printf '{"timestamp":"%s","commit":"%s%s","level":"%s","scope":"%s","result":"%s","seconds":%s,"gates":[' "$TS" "$SHA" "$DIRTY" "$LEVEL" "$SCOPE" "$OVERALL" "$TOTAL"
  sep=""; for r in "${RESULTS[@]}"; do IFS='|' read -r id st dt lb <<<"$r"; printf '%s{"id":"%s","status":"%s","seconds":%s,"label":"%s"}' "$sep" "$id" "$st" "$dt" "$lb"; sep=","; done
  printf ']}\n'
} > "reports/verify-$TS.json"

BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")
# Only the coordinator's branches record history; worker branches would conflict on this file.
if [[ "$LEVEL" != fast && ( "$BRANCH" == develop || "$BRANCH" == main || "$BRANCH" == integration/* || "${NEXUS_STABILITY_LOG:-0}" == 1 ) ]]; then
  LOG=docs/STABILITY_LOG.md
  if [[ ! -f $LOG ]]; then
    printf '# Stability Log\n\nOne row per `verify.sh` run at merge or full level (EXECUTION_PLAN §7.1). ✓ pass · ✗ fail · – skipped.\n\n| When (UTC) | Commit | Level | Scope | Result | Time | Gates |\n|---|---|---|---|---|---|---|\n' > $LOG
  fi
  gates=""; for r in "${RESULTS[@]}"; do IFS='|' read -r id st dt lb <<<"$r"; case $st in pass) m=✓;; fail) m=✗;; *) m=–;; esac; gates+="$id$m "; done
  printf '| %s | %s%s | %s | %s | %s | %ss | %s|\n' "$TS" "$SHA" "$DIRTY" "$LEVEL" "$SCOPE" "$OVERALL" "$TOTAL" "$gates" >> $LOG
fi

[[ $QUIET == 1 && $FAILED == 0 ]] || echo "verify: $OVERALL in ${TOTAL}s — report reports/verify-$TS.json"
exit $FAILED
