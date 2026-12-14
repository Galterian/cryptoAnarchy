#!/usr/bin/env bash
# Stages the cryptoAnarchy node into the ca_node plugin's assets/nodejs-project/ (the AAR embeds it; the APK
# extracts it on first launch) — or, CA_STAGE=ios/nodejs-project CA_PLATFORM=ios (tools/ios/stage-node.sh), the iOS app's. Layout = the crypto-anarchy folder, so openNode's root and the catalog work as on
# the desktop:
#   nodejs-project/mobile-entry.mjs
#   nodejs-project/cryptoAnarchy/{bin,src,web,rules,demo/demo-events.json,tools/publish/rids.json,package.json}
#   nodejs-project/cryptoAnarchy-{Goods,Services,Projects,Industry,Infrastructure}/<kind>/*.json   (defs only)
# The demo node needs no npm packages (the live tiers' libp2p / Gun are optional and off on the phone).
set -euo pipefail
cd "$(dirname "$0")/../.."          # cryptoAnarchy/
ROOT="$(cd .. && pwd)"              # crypto-anarchy/
STAGE="${CA_STAGE:-godot/android/plugins/ca_node/src/main/assets/nodejs-project}"
PLATFORM="${CA_PLATFORM:-android}"

rm -rf "$STAGE"
mkdir -p "$STAGE/cryptoAnarchy/demo" "$STAGE/cryptoAnarchy/tools/publish"
cp tools/android/mobile-entry.mjs "$STAGE/"
rsync -a bin src web rules package.json "$STAGE/cryptoAnarchy/"
cp demo/demo-events.json "$STAGE/cryptoAnarchy/demo/"
# the app's own version (tools/android/version.py, set by build-apk.sh): GET /api/version compares it with the published one
if [ "$PLATFORM" = ios ]; then
  node -e 'const p=require("./package.json"); console.log(JSON.stringify({ name: p.version, code: Number(process.env.CA_IOS_BUILD || 1), mode: process.env.CA_IOS_MODE || "debug", platform: "ios" }))' > "$STAGE/cryptoAnarchy/build.json"
elif [ -f godot/android/version.json ]; then cp godot/android/version.json "$STAGE/cryptoAnarchy/build.json"; fi
# the phone's demo person and its desktop peer. The default (user 2026-12-14: the first start's profile screen on a
# fresh install): standalone — it hosts the demo and onboards its person. CA_PHONE_AS=<handle> plays a demo person,
# CA_PHONE_PEER=http://127.0.0.1:7460 shares the sandbox with the desktop (adb reverse); <ca-home>/peer.json overrides
printf '{"as":"%s","peer":"%s"}\n' "${CA_PHONE_AS-}" "${CA_PHONE_PEER-}" > "$STAGE/cryptoAnarchy/demo/peer.json"
[ -f tools/publish/rids.json ] && cp tools/publish/rids.json "$STAGE/cryptoAnarchy/tools/publish/"
for r in Goods Services Projects Industry Infrastructure; do
  [ -d "$ROOT/cryptoAnarchy-$r" ] || continue
  rsync -a --prune-empty-dirs --exclude='.git/' --exclude='node_modules/' --exclude='tools/' --include='*/' --include='*.json' --exclude='*' \
    "$ROOT/cryptoAnarchy-$r/" "$STAGE/cryptoAnarchy-$r/"
done
echo "[stage] $(du -sh "$STAGE" | cut -f1) in $STAGE ($(find "$STAGE" -type f | wc -l) files)"
