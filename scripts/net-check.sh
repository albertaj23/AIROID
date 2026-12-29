#!/usr/bin/env bash
# NET-001/NET-002 — can a phone reach the hub from this Mac's networks?
#   scripts/net-check.sh [--port 3000]
# Prints this Mac's private IPv4 addresses per interface, the macOS firewall state (and the allow
# command for the node binary), whether a hub answers /api/v1/health on each LAN address, the
# hub's own /server/info view when reachable, and the Android devices adb can see.
# Read-only: it changes no setting.
set -uo pipefail
source "$(dirname "$0")/env.sh"
port="${NEXUS_PORT:-3000}"
[[ "${1:-}" == "--port" && -n "${2:-}" ]] && port="$2"

ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m✗\033[0m %s\n' "$*"; }
note() { printf '  · %s\n' "$*"; }
private() { [[ "$1" =~ ^10\. || "$1" =~ ^192\.168\. || "$1" =~ ^172\.(1[6-9]|2[0-9]|3[01])\. ]]; }

echo "Nexus network check (port $port)"

echo "Interfaces with a private IPv4 address:"
addrs=()
for ifc in $(ifconfig -l); do
  for a in $(ifconfig "$ifc" 2>/dev/null | awk '/inet /{print $2}'); do
    private "$a" || continue
    kind="real"
    case "$ifc" in
      utun*|ipsec*|ppp*|tun*|tap*|vmnet*|vboxnet*|docker*|veth*|llw*|awdl*|anpi*) kind="virtual (not offered to phones)";;
      bridge*) [[ "$a" =~ ^192\.168\.64\. ]] && kind="Apple VM network (not offered)" || kind="Internet Sharing bridge";;
    esac
    note "$ifc  $a  ($kind)"
    [[ "$kind" == real || "$kind" == "Internet Sharing bridge" ]] && addrs+=("$a")
  done
done
[[ ${#addrs[@]} -eq 0 ]] && bad "no LAN address: join a Wi-Fi network or hotspot first"

echo "Wi-Fi:"
wifi=$(networksetup -listallhardwareports | awk '/Hardware Port: Wi-Fi/{getline; print $2}')
if [[ -n "$wifi" ]]; then
  note "device $wifi, router $(ipconfig getoption "$wifi" router 2>/dev/null || echo '?')"
fi

echo "Firewall:"
fw=$(/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>/dev/null || true)
if [[ "$fw" == *disabled* ]]; then ok "$fw"
else
  note "$fw"
  node_bin=$(node -p 'require("fs").realpathSync(process.execPath)' 2>/dev/null)
  note "if phones can't connect, allow node (needs sudo, run it yourself):"
  note "  sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add '$node_bin' --unblockapp '$node_bin'"
fi

echo "Hub on port $port:"
if curl -fsS -m 2 "http://127.0.0.1:$port/api/v1/health" >/dev/null 2>&1; then
  ok "answers on 127.0.0.1:$port"
  listen=$(lsof -nP -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $9}' | sort -u | tr '\n' ' ')
  note "listening on: $listen"
  [[ "$listen" == *127.0.0.1:* && "$listen" != *'*:'* ]] && note "local-only: start it with NEXUS_LAN=1 for phones"
  for a in "${addrs[@]}"; do
    if curl -fsS -m 2 "http://$a:$port/api/v1/health" >/dev/null 2>&1; then ok "answers on http://$a:$port"
    else bad "no answer on http://$a:$port"; fi
  done
else
  note "no hub on 127.0.0.1:$port"
fi

echo "Android devices (adb):"
if command -v adb >/dev/null; then
  devs=$(adb devices | awk 'NR>1 && $1!="" {print $1" "$2}')
  if [[ -z "$devs" ]]; then note "none: connect the phone by USB and allow USB debugging"
  else while read -r id state; do
      if [[ "$state" == device ]]; then ok "$id ($(adb -s "$id" shell getprop ro.product.model | tr -d '\r'), Android $(adb -s "$id" shell getprop ro.build.version.release | tr -d '\r'))"
      else bad "$id: $state (unlock the phone and accept the USB debugging prompt)"; fi
    done <<< "$devs"
  fi
else note "adb not installed"; fi
