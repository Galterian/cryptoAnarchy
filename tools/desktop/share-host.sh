#!/usr/bin/env bash
# Open this desktop's demo host to the demo peers on other machines of my network (user 2026-12-30: "BLACKPINK will be a
# 3rd node that may trade with this machine mobile and desktop … add this to the install script"). The host then runs
#   node bin/ca.mjs serve --demo demo/demo-events.json --port 7460 --listen 0.0.0.0
# and a peer joins it with  bash tools/desktop/fresh-start.sh --peer http://<this machine's address>:7460 [--publish].
# Another machine reaches only the peer sync (/api/peer/…): the wallet, acts and signing stay this machine's.
#
#   bash tools/desktop/share-host.sh [--port 7460] [--on 192.168.1.9] [--remove]
#   --on: only that address of Windows (e.g. the home Wi-Fi, not a work network); default: every Wi-Fi / Ethernet one
#
# Linux / macOS: nothing to do here but --listen 0.0.0.0 (and the firewall, if one is on). WSL (NAT): Windows forwards
# the port to this WSL — a portproxy on Windows' network addresses + a firewall rule for the local subnet only, set by an
# elevated PowerShell (Windows asks to allow it). WSL's address changes when WSL restarts: run this again then.
set -euo pipefail
PORT=7460; REMOVE=0; ON=""
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --remove) REMOVE=1; shift ;;
    --on) ON="$2"; shift 2 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
done
RULE="cryptoAnarchy demo host $PORT"
if ! grep -qi microsoft /proc/version 2>/dev/null; then
  echo "not WSL: start the host with --listen 0.0.0.0; peers use http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
  exit 0
fi
command -v powershell.exe >/dev/null || { echo "powershell.exe is not reachable from this WSL (Windows interop off?)" >&2; exit 1; }
WSL_IP=$(hostname -I | awk '{print $1}')
# Windows' own addresses on my network (Wi-Fi, Ethernet): the forward listens there only — 127.0.0.1:$PORT stays WSL's
# localhost forwarding (the browser on this machine, the phone's adb reverse)
LAN=$(powershell.exe -NoProfile -Command '(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.PrefixOrigin -in "Dhcp","Manual" -and $_.IPAddress -notlike "169.254.*" -and $_.InterfaceAlias -notlike "*WSL*" -and $_.InterfaceAlias -notlike "vEthernet*" -and $_.InterfaceAlias -notlike "Loopback*" }).IPAddress' | tr -d '\r' | tr '\n' ' ')
if [ -n "$ON" ]; then [[ " $LAN " == *" $ON "* ]] || { echo "!! $ON is not one of Windows' addresses ($LAN)" >&2; exit 1; }; LAN="$ON"; fi
[ -n "${LAN// /}" ] || { echo "!! no network address on Windows (Wi-Fi / Ethernet)" >&2; exit 1; }
PS=""
for ip in $LAN; do
  PS+="netsh interface portproxy delete v4tov4 listenport=$PORT listenaddress=$ip | Out-Null; "
  [ "$REMOVE" = 1 ] || PS+="netsh interface portproxy add v4tov4 listenport=$PORT listenaddress=$ip connectport=$PORT connectaddress=$WSL_IP; "
done
PS+="Remove-NetFirewallRule -DisplayName '$RULE' -ErrorAction SilentlyContinue; "
[ "$REMOVE" = 1 ] || PS+="New-NetFirewallRule -DisplayName '$RULE' -Direction Inbound -Protocol TCP -LocalPort $PORT -RemoteAddress LocalSubnet -Action Allow | Out-Null"
echo "Windows asks to allow an elevated PowerShell: $([ "$REMOVE" = 1 ] && echo "removing the forward of port $PORT" || echo "forwarding ${LAN% }:$PORT to this WSL ($WSL_IP), local subnet only")"
powershell.exe -NoProfile -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile','-Command',\"$PS\""
[ "$REMOVE" = 1 ] && { echo "removed"; exit 0; }
echo "now start the host: node bin/ca.mjs serve --demo demo/demo-events.json --port $PORT --listen 0.0.0.0"
for ip in $LAN; do echo "a peer on that network: bash tools/desktop/fresh-start.sh --peer http://$ip:$PORT [--publish]"; done
