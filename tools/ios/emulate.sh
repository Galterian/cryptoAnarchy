#!/usr/bin/env bash
# The iOS app without a Mac (user 2026-12-14: "Test it only on the emulator on chrome"): the staged bundle as the iPhone
# runs it — read-only, nodejs-mobile's Node 18 with --jitless (iOS allows no JIT), no child processes (PATH holds only
# node), its writes in a container (CA_HOME, CA_TMP, CA_SANDBOX_FILE) — then the page in Chrome's iPhone emulation.
# The Swift shell itself is compiled only on a Mac (tools/ios/build.sh).
#
#   bash tools/ios/emulate.sh [--port 7471] [--fresh]     --fresh: a new phone (forgets the container: the first start again)
#   bash tools/ios/emulate.sh --stop
set -euo pipefail
cd "$(dirname "$0")/../.."
PORT="${CA_IOS_EMU_PORT:-7471}"; FRESH=0; STOP=0
EMU="${CA_IOS_EMU:-$HOME/.local/share/ca-ios-emu}"
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --fresh) FRESH=1; shift ;;
    --stop) STOP=1; shift ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
done
stop() { [ -f "$EMU/pid" ] && kill "$(cat "$EMU/pid")" 2>/dev/null && echo "[ios-emu] stopped"; rm -f "$EMU/pid"; }
stop
[ "$STOP" = 1 ] && exit 0

# nodejs-mobile's Node is 18: use 18 when nvm has it
NODE="$(command -v node)"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  set +u; source "$HOME/.nvm/nvm.sh" >/dev/null
  N18="$(nvm which 18 2>/dev/null || true)"; set -u
  [ -x "$N18" ] && NODE="$N18"
fi
echo "[ios-emu] node $("$NODE" --version) ($NODE)"

# the bundle: staged as for the app, copied and made read-only
CA_IOS_MODE=debug CA_IOS_BUILD="${CA_IOS_BUILD:-$(date +%y%m%d%H%M)}" bash tools/ios/stage-node.sh
[ -d "$EMU/bundle" ] && chmod -R u+w "$EMU/bundle" && rm -rf "$EMU/bundle"
[ "$FRESH" = 1 ] && rm -rf "$EMU/container" && echo "[ios-emu] a new phone"
mkdir -p "$EMU/bundle" "$EMU/bin" "$EMU/container/ca-home" "$EMU/container/tmp/ca-tmp"
cp -R ios/nodejs-project "$EMU/bundle/"
chmod -R a-w "$EMU/bundle"
ln -sf "$NODE" "$EMU/bin/node"

C="$EMU/container"
cd "$EMU"   # the node's own directory, as in the app
env -i HOME="$C" PATH="$EMU/bin" CA_HOME="$C/ca-home" CA_TMP="$C/tmp/ca-tmp" CA_SANDBOX_FILE="$C/sandbox-events.json" CA_PORT="$PORT"   /usr/bin/setsid /usr/bin/nohup "$EMU/bin/node" --jitless --stack-size=7800 "$EMU/bundle/nodejs-project/mobile-entry.mjs" < /dev/null > "$EMU/node.log" 2>&1 &
echo $! > "$EMU/pid"
echo -n "[ios-emu] starting"
for _ in $(seq 1 240); do
  curl -s -o /dev/null --fail "http://127.0.0.1:$PORT/api/version" 2>/dev/null && break
  kill -0 "$(cat "$EMU/pid")" 2>/dev/null || { echo; echo "[ios-emu] the node stopped:" >&2; tail -n 20 "$EMU/node.log" >&2; exit 1; }
  echo -n .; sleep 0.5
done
echo
curl -s --fail "http://127.0.0.1:$PORT/api/version" >/dev/null || { echo "[ios-emu] no answer in 2 min (log: $EMU/node.log)" >&2; exit 1; }
cat <<MSG
[ios-emu] the iPhone's node: http://127.0.0.1:$PORT   (log: $EMU/node.log, writes: $C)
  In Chrome: open http://127.0.0.1:$PORT, then F12 → Ctrl+Shift+M (device toolbar) → "iPhone 14 Pro Max" or another iPhone, reload.
  The first start (name, region) shows until a person is taken; again with --fresh.
  The QR scanner is native on the iPhone (Swift): in Chrome the page falls back to the browser camera.
  Stop: bash tools/ios/emulate.sh --stop
MSG
