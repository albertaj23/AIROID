#!/usr/bin/env bash
# G5 contract gate (ADR-0002, EXECUTION_PLAN §5.5).
#   scripts/contract-lock.sh --check   regenerate into a temp dir, fail on any drift from the
#                                      committed artefacts or from CONTRACT.lock; run fixture tests
#   scripts/contract-lock.sh --update  regenerate in place and rewrite CONTRACT.lock (coordinator, via CCR)
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$NEXUS_ROOT"
MODE="${1:---check}"
LOCK=contracts/CONTRACT.lock

hash_tree() { # sha256 over generated files + API spec, path-sorted
  local base="$1"
  (cd "$base" && find contracts/generated docs/API_SPECIFICATION.md -type f | LC_ALL=C sort | xargs shasum -a 256) | shasum -a 256 | awk '{print $1}'
}

case "$MODE" in
  --update)
    (cd contracts && npx tsx scripts/generate.ts)
    printf '%s\n' "$(hash_tree .)" > "$LOCK"
    echo "CONTRACT.lock updated: $(cat $LOCK)"
    ;;
  --check)
    tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
    (cd contracts && npx tsx scripts/generate.ts --out "$tmp" >/dev/null)
    status=0
    if ! diff -r "$tmp/contracts/generated" contracts/generated >"$tmp/diff.txt" 2>&1 || \
       ! diff "$tmp/docs/API_SPECIFICATION.md" docs/API_SPECIFICATION.md >>"$tmp/diff.txt" 2>&1; then
      echo "✗ generated contract artefacts are stale — schemas changed without regenerating."
      echo "  Coordinator: scripts/contract-lock.sh --update (via CCR). Diff:"
      head -40 "$tmp/diff.txt"; status=1
    fi
    [[ -f $LOCK ]] || { echo "✗ $LOCK missing"; exit 1; }
    want=$(cat $LOCK); got=$(hash_tree .)
    if [[ "$want" != "$got" ]]; then
      echo "✗ CONTRACT.lock mismatch (lock $want, tree $got): contract changed outside the CCR process"; status=1
    fi
    pnpm --filter @nexus/contracts exec vitest run tests/fixtures.test.ts || status=1
    # Database schema drift: schema.ts must match the committed migrations (A-003).
    mig=backend/migrations
    cp "$mig/meta/_journal.json" "$tmp/journal.bak"
    list_mig() { (cd "$mig" && find . -type f | LC_ALL=C sort); }
    before=$(list_mig)
    drift=$(cd backend && npx drizzle-kit generate --name drift_probe 2>&1 || true)
    after=$(list_mig)
    if [[ "$before" != "$after" ]]; then
      echo "✗ backend/src/database/schema.ts changed without a migration (coordinator: CCR + pnpm --filter @nexus/backend db:generate)"
      comm -13 <(echo "$before") <(echo "$after") | while read -r f; do rm -f "$mig/$f"; done
      cp "$tmp/journal.bak" "$mig/meta/_journal.json"
      status=1
    elif ! grep -qi "no schema changes" <<<"$drift"; then
      echo "✗ drizzle-kit drift check did not run cleanly:"; echo "$drift" | tail -5; status=1
    fi
    [[ $status == 0 ]] && echo "✓ contract artefacts, lock and fixtures are consistent"
    exit $status
    ;;
  *) echo "usage: $0 --check|--update" >&2; exit 2 ;;
esac
