#!/usr/bin/env bash
# Shared environment for Nexus scripts. Source it; don't execute it.
# Any variable already set in the caller's environment wins.
NEXUS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export NEXUS_ROOT
if [[ -z "${JAVA17_HOME:-}" ]]; then
  for c in /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
           "$(/usr/libexec/java_home -v 17 2>/dev/null || true)"; do
    [[ -n "$c" && -x "$c/bin/java" ]] && JAVA17_HOME="$c" && break
  done
fi
export JAVA17_HOME
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
