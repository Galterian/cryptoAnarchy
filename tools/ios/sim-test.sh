#!/usr/bin/env bash
# The compiled app in an iPhone simulator (a Mac; the GitHub macOS runner: .github/workflows/ios.yml): installs
# dist/ios/CryptoAnarchy-simulator.app (tools/ios/build.sh), starts it, and checks that its node answers — the
# simulator shares the Mac's 127.0.0.1, so the app's http://127.0.0.1:7457 is reachable here. Then the first start
# (the name, the region), a restart that keeps the person, and screenshots of both.
#   bash tools/ios/sim-test.sh [--out dist/ios/sim-test] [--device-name "iPhone 16"]
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=dist/ios/sim-test; DEVNAME="${CA_IOS_SIM:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --device-name) DEVNAME="$2"; shift 2 ;;
    *) echo "unknown argument $1" >&2; exit 2 ;;
  esac
done
APP=dist/ios/CryptoAnarchy-simulator.app; ID=net.cryptoanarchy.app; B="${CA_IOS_SIM_URL:-http://127.0.0.1:7457}"
[ -d "$APP" ] || { echo "no $APP (bash tools/ios/build.sh)" >&2; exit 1; }
mkdir -p "$OUT"
fail() { echo "[sim] FAIL $*" >&2; xcrun simctl io "$UDID" screenshot "$OUT/failed.png" >/dev/null 2>&1 || true; exit 1; }
js() { node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); $1"; }

UDID=$(xcrun simctl list devices available | grep -E "${DEVNAME:-iPhone}" | grep -oE '[0-9A-F-]{36}' | head -1)
[ -n "$UDID" ] || { echo "no simulator matching ${DEVNAME:-iPhone}" >&2; xcrun simctl list devices available >&2; exit 1; }
echo "[sim] $(xcrun simctl list devices available | grep "$UDID" | sed 's/^ *//')"
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl uninstall "$UDID" "$ID" 2>/dev/null || true
xcrun simctl install "$UDID" "$APP"
# the location granted and set to Sofia (else iOS's prompt covers the screenshots)
xcrun simctl privacy "$UDID" grant location "$ID" 2>/dev/null || echo "[sim] location not granted (older simctl)"
xcrun simctl location "$UDID" set 42.6977,23.3219 2>/dev/null || true

launch() {   # the app, its node's output in $OUT/node-<n>.log; ready when /api/version answers
  xcrun simctl launch --terminate-running-process --stdout="$PWD/$OUT/node-$1.log" --stderr="$PWD/$OUT/node-$1.log" "$UDID" "$ID" >/dev/null
  local t0=$SECONDS
  until curl -s -m 5 --fail "$B/api/version" > "$OUT/version.json" 2>/dev/null; do
    [ $((SECONDS - t0)) -gt 180 ] && { tail -n 30 "$OUT/node-$1.log" >&2 || true; fail "the node did not answer in 3 min (launch $1)"; }
    sleep 1
  done
  echo "[sim] launch $1: the node answered in $((SECONDS - t0)) s: $(cat "$OUT/version.json")"
}

# 1. the first start: the profile screen
launch 1
js 'if (d.platform !== "ios" || d.update) process.exit(1)' < "$OUT/version.json" || fail "version.json: platform ios, no update prompt"
curl -s -m 30 "$B/api/onboard" > "$OUT/onboard-before.json"
js 'if (!d.needed) process.exit(1); console.log("[sim] the first start is asked; regions:", d.regions.map(r => r.region + " " + r.free).join(", "))' < "$OUT/onboard-before.json" || fail "the first start is not asked"
sleep 12   # the page: the splash, then the dialog
xcrun simctl io "$UDID" screenshot "$OUT/1-first-start.png" >/dev/null

# 2. the profile filled (as the dialog does): a person of BG-22 taken over, about 5,000 gL
curl -s -m 30 -X POST "$B/api/onboard" -H 'content-type: application/json' -d '{"name":"Test iPhone","region":"BG-22"}' > /dev/null
t0=$SECONDS
while :; do
  curl -s -m 30 "$B/api/onboard" > "$OUT/onboard-after.json"
  js 'process.exit(d.job && !d.job.running ? 0 : 1)' < "$OUT/onboard-after.json" && break
  [ $((SECONDS - t0)) -gt 240 ] && fail "the first start's job still running after 4 min"
  sleep 2
done
js 'if (d.job.error) { console.error(d.job.error); process.exit(1); } console.log("[sim] the first start:", JSON.stringify(d.job.result).slice(0, 300))' < "$OUT/onboard-after.json" || fail "the first start's job failed"
curl -s -m 30 "$B/api/me" > "$OUT/me-1.json"
js 'const n = d.profile?.display_name; console.log("[sim] I am", n); if (n !== "Test iPhone") process.exit(1)' < "$OUT/me-1.json" || fail "the person is not named Test iPhone"

# 3. a restart: the same person, the wallet on the screen
launch 2
curl -s -m 30 "$B/api/me" > "$OUT/me-2.json"
js 'if (d.profile?.display_name !== "Test iPhone" || d.onboard) process.exit(1); console.log("[sim] after the restart: still", d.profile.display_name)' < "$OUT/me-2.json" || fail "the person was not kept over the restart"
sleep 15
xcrun simctl io "$UDID" screenshot "$OUT/2-wallet.png" >/dev/null
xcrun simctl terminate "$UDID" "$ID" || true
echo "[sim] all simulator checks passed (screenshots and logs: $OUT)"
