# Headless validation of the Godot client (run inside WSL / Linux):
#   bash godot/tools/headless-check.sh                 offline: the bundled sample map
#   CA_URL=http://127.0.0.1:7457 CA_WAIT=8 bash …      online: against a running `ca serve` (accept is tried once)
# Works on a copy in /tmp so the import never writes .godot/ or *.uid into the source tree.
G=${GODOT:-/home/galt/godot-android/4.5.2/Godot_v4.5.2-stable_linux.x86_64}
SRC=$(cd "$(dirname "$0")/.." && pwd)
rm -rf /tmp/ca-godot && cp -r "$SRC" /tmp/ca-godot && cd /tmp/ca-godot || exit 1
timeout 120 "$G" --headless --path . --import >/dev/null 2>&1
fail=0
for s in scripts/*.gd; do
  out=$(timeout 60 "$G" --headless --path . --check-only --script "$s" 2>&1 | grep -v "^Godot Engine\|^$")
  if [ -n "$out" ]; then echo "--- $s"; echo "$out"; fail=1; else echo "ok  $s"; fi
done
echo "=== probe (${CA_URL:-offline})"
timeout 120 "$G" --headless --path . -s tools/probe.gd -- --api=${CA_URL:-http://127.0.0.1:1} 2>&1 | grep -v "^Godot Engine\|^$"
exit $fail
