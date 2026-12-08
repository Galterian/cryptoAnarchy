# Online validation inside WSL: serve a demo ledger read-only on :7462 and run the headless probe against it.
#   bash godot/tools/online-check.sh [demo-events.json]     (default /tmp/ca-godot-sample.json)
# WSL's node must be able to run bin/ca.mjs (Windows-side servers on 127.0.0.1 are not reachable from WSL NAT mode).
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE/../.." || exit 1
DEMO=${1:-/tmp/ca-godot-sample.json}
CA_PORT=7462 HOME=/tmp/ca-godot-home node bin/ca.mjs serve --demo "$DEMO" > /tmp/ca-serve.log 2>&1 &
SP=$!
sleep 4
cat /tmp/ca-serve.log
CA_URL=http://127.0.0.1:7462 CA_WAIT=${CA_WAIT:-8} bash "$HERE/headless-check.sh"
rc=$?
kill $SP
exit $rc
