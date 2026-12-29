#!/usr/bin/env bash
# G0 — Toolchain doctor. Exits non-zero when a required tool is missing or too old.
#   scripts/doctor.sh          running the hub: Node, pnpm, git, disk are required; the Android
#                              SDK, JDK 17, adb and gitleaks are reported as warnings
#   scripts/doctor.sh --dev    contributing (and the verify gates): everything is required
set -uo pipefail
source "$(dirname "$0")/env.sh"
fail=0
dev=0; [[ "${1:-}" == "--dev" ]] && dev=1
ok()   { printf '  \033[32m✓\033[0m %-16s %s\n' "$1" "$2"; }
bad()  { printf '  \033[31m✗\033[0m %-16s %s\n' "$1" "$2"; fail=1; }
# Dev-only tools: an error with --dev, a warning otherwise.
need() { if [[ $dev == 1 ]]; then bad "$@"; else warn "$1" "$2 (only needed for Android/contributing; use --dev to require)"; fi; }
warn() { printf '  \033[33m!\033[0m %-16s %s\n' "$1" "$2"; }
major() { echo "$1" | sed -E 's/^v?([0-9]+).*/\1/'; }

[[ $dev == 1 ]] && echo "Nexus doctor (--dev: full contributor toolchain)" || echo "Nexus doctor (hub only; --dev for the contributor toolchain)"
if command -v node >/dev/null; then v=$(node -v); [[ $(major "$v") -ge 22 ]] && ok node "$v" || bad node "$v (need >= 22)"; else bad node missing; fi
if command -v pnpm >/dev/null; then v=$(pnpm -v); [[ $(major "$v") -ge 9 ]] && ok pnpm "$v" || bad pnpm "$v (need >= 9)"; else bad pnpm missing; fi
if [[ -n "${JAVA17_HOME:-}" ]]; then ok jdk17 "$("$JAVA17_HOME/bin/java" -version 2>&1 | head -1)"; else need jdk17 "missing (brew install openjdk@17)"; fi
if [[ -d "$ANDROID_HOME/platforms" ]] && ls "$ANDROID_HOME/platforms" | grep -q android-; then ok android-sdk "$ANDROID_HOME ($(ls "$ANDROID_HOME/platforms" | tr '\n' ' '))"; else need android-sdk "missing at $ANDROID_HOME"; fi
if [[ -d "$ANDROID_HOME/build-tools" ]] && [[ -n "$(ls "$ANDROID_HOME/build-tools")" ]]; then ok build-tools "$(ls "$ANDROID_HOME/build-tools" | tr '\n' ' ')"; else need build-tools missing; fi
if command -v adb >/dev/null; then ok adb "$(adb version | head -1)"; else need adb missing; fi
if command -v git >/dev/null; then ok git "$(git --version)"; else bad git missing; fi
if command -v gitleaks >/dev/null; then ok gitleaks "$(gitleaks version)"; else need gitleaks "missing (brew install gitleaks)"; fi
if command -v xcrun >/dev/null || [[ -d /Library/Developer/CommandLineTools ]]; then ok clt "Xcode command line tools present"; else need clt "needed only if a native module has no prebuilt binary"; fi
port="${NEXUS_PORT:-3000}"
if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then warn port "$port is in use (tests use ephemeral ports; dev server needs it)"; else ok port "$port free"; fi
free_gb=$(df -g "$NEXUS_ROOT" | awk 'NR==2{print $4}')
[[ "$free_gb" -ge 5 ]] && ok disk "${free_gb} GB free" || bad disk "${free_gb} GB free (need >= 5)"
fw=$(/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>/dev/null || true)
[[ -n "$fw" ]] && ok firewall "$fw"
exit $fail
