#!/usr/bin/env bash
# The demo HashGraph (demo/demo-events.json) when this checkout has none: demo/ is not in the repo (gitignored), so a
# fresh clone (tools/desktop/fresh-start.sh) or a Mac that builds the iOS app (tools/ios/build.sh) downloads the one
# everybody plays — the same 40 people, keys and events as the phones and the demo-<name> branches — from the Firebase
# site (tools/firebase/build.mjs puts it there; CA_DEMO_URL overrides). Offline: a demo of its own (ca simulate), with a
# warning (other events than everybody's).
#   bash tools/demo-fetch.sh [--force]
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=demo/demo-events.json
URL="${CA_DEMO_URL:-https://dimensions-4e9ae.web.app/crypto-anarchy/demo/demo-events.json}"
[ -f "$OUT" ] && [ "${1:-}" != --force ] && { echo "[demo] $OUT is there"; exit 0; }
mkdir -p demo
echo "[demo] downloading $URL"
if curl -sSL --fail --compressed -o "$OUT.part" "$URL" && node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if (!d.key_seed || !Array.isArray(d.events) || !d.events.length) process.exit(1); console.log(`[demo] ${d.events.length} events, ${d.profiles.length} people`)' "$OUT.part"; then
  mv "$OUT.part" "$OUT"
else
  rm -f "$OUT.part"
  echo "[demo] not downloaded: making a demo of its own (ca simulate) — not the one the phones play" >&2
  node bin/ca.mjs simulate --out "$OUT"
fi
