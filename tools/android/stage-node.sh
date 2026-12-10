#!/usr/bin/env bash
# Stages the cryptoAnarchy node into the ca_node plugin's assets/nodejs-project/ (the AAR embeds it; the APK
# extracts it on first launch). Layout = the crypto-anarchy folder, so openNode's root and the catalog work as on
# the desktop:
#   nodejs-project/mobile-entry.mjs
#   nodejs-project/cryptoAnarchy/{bin,src,web,rules,demo/demo-events.json,tools/publish/rids.json,package.json}
#   nodejs-project/cryptoAnarchy-{Goods,Services,Projects,Industry,Infrastructure}/<kind>/*.json   (defs only)
# The demo node needs no npm packages (the live tiers' libp2p / Gun are optional and off on the phone).
set -euo pipefail
cd "$(dirname "$0")/../.."          # cryptoAnarchy/
ROOT="$(cd .. && pwd)"              # crypto-anarchy/
STAGE="godot/android/plugins/ca_node/src/main/assets/nodejs-project"

rm -rf "$STAGE"
mkdir -p "$STAGE/cryptoAnarchy/demo" "$STAGE/cryptoAnarchy/tools/publish"
cp tools/android/mobile-entry.mjs "$STAGE/"
rsync -a bin src web rules package.json "$STAGE/cryptoAnarchy/"
cp demo/demo-events.json "$STAGE/cryptoAnarchy/demo/"
# the app's own version (tools/android/version.py, set by build-apk.sh): GET /api/version compares it with the published one
[ -f godot/android/version.json ] && cp godot/android/version.json "$STAGE/cryptoAnarchy/build.json"
# the phone's demo person and its desktop peer (CA_PHONE_AS="" = play no one; CA_PHONE_PEER="" = standalone, it hosts)
printf '{"as":"%s","peer":"%s"}\n' "${CA_PHONE_AS-phone}" "${CA_PHONE_PEER-http://127.0.0.1:7460}" > "$STAGE/cryptoAnarchy/demo/peer.json"
[ -f tools/publish/rids.json ] && cp tools/publish/rids.json "$STAGE/cryptoAnarchy/tools/publish/"
for r in Goods Services Projects Industry Infrastructure; do
  [ -d "$ROOT/cryptoAnarchy-$r" ] || continue
  rsync -a --prune-empty-dirs --exclude='.git/' --exclude='node_modules/' --exclude='tools/' --include='*/' --include='*.json' --exclude='*' \
    "$ROOT/cryptoAnarchy-$r/" "$STAGE/cryptoAnarchy-$r/"
done
echo "[stage] $(du -sh "$STAGE" | cut -f1) in $STAGE ($(find "$STAGE" -type f | wc -l) files)"
