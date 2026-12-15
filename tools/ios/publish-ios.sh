#!/usr/bin/env bash
# Puts the iOS simulator build on cryptoAnarchy's own OCI site, next to the APK and the MSI:
# https://$CA_HOST/apk/cryptoanarchy-ios-simulator.zip and its version-ios.json. Firebase's Spark plan refuses
# executables: the Firebase pages link there. Only /srv/cryptoanarchy/apk is touched (its /apk/* route exists:
# tools/android/publish-apk.sh).
#   bash tools/ios/publish-ios.sh            # dry run: the plan
#   bash tools/ios/publish-ios.sh --apply
# Package it first from the iOS workflow's artifact: node tools/ios/package-ios.mjs [CryptoAnarchy-ios-<run>.zip]
# Env: OCI_SSH (ubuntu@92.5.138.121)  CA_HOST (ca.92-5-138-121.sslip.io)  SSH_KEY (~/.ssh/id_rsa)
set -euo pipefail
APPLY=0
for a in "$@"; do case "$a" in --apply) APPLY=1 ;; -h|--help) sed -n '2,9p' "$0"; exit 0 ;; *) echo "unknown argument $a" >&2; exit 2 ;; esac; done
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OCI_SSH="${OCI_SSH:-ubuntu@92.5.138.121}"
CA_HOST="${CA_HOST:-ca.92-5-138-121.sslip.io}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
ZIP="$ROOT/dist/ios/cryptoanarchy-ios-simulator.zip"; VJ="$ROOT/dist/ios/version.json"; NAME="$(basename "$ZIP")"
[ -f "$ZIP" ] || { echo "no $ZIP: node tools/ios/package-ios.mjs" >&2; exit 1; }
grep -q "\"file\": \"$NAME\"" "$VJ" 2>/dev/null || { echo "$VJ is not $NAME's (repackage: node tools/ios/package-ios.mjs)" >&2; exit 1; }
# the zip is the one version.json describes
SHA="$(sha256sum "$ZIP" | cut -d' ' -f1)"
grep -q "\"sha256\": \"$SHA\"" "$VJ" || { echo "$ZIP does not match $VJ's sha256 (repackage)" >&2; exit 1; }
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

echo "plan on $OCI_SSH (nothing of chaosD6 is changed):"
echo "  $ZIP ($(du -h "$ZIP" | cut -f1), sha256 ${SHA:0:16}…) → /srv/cryptoanarchy/apk/$NAME"
echo "  $VJ ($(grep -o '"name": "[^"]*"' "$VJ"), $(grep -o '"code": [0-9]*' "$VJ"), $(grep -o '"source": "[^"]*"' "$VJ")) → /srv/cryptoanarchy/apk/version-ios.json"
echo "  → https://$CA_HOST/apk/$NAME"
[ "$APPLY" = 1 ] || { echo "(dry run: --apply to do it)"; exit 0; }

scp "${SSH_OPTS[@]}" -q "$ZIP" "$OCI_SSH:/tmp/$NAME"
scp "${SSH_OPTS[@]}" -q "$VJ" "$OCI_SSH:/tmp/ca-version-ios.json"
ssh "${SSH_OPTS[@]}" "$OCI_SSH" "NAME=$NAME bash -s" <<'REMOTE'
set -euo pipefail
sudo install -d -m 755 /srv/cryptoanarchy/apk
sudo install -m 644 "/tmp/$NAME" "/srv/cryptoanarchy/apk/$NAME" && rm -f "/tmp/$NAME"
sudo install -m 644 /tmp/ca-version-ios.json /srv/cryptoanarchy/apk/version-ios.json && rm -f /tmp/ca-version-ios.json
grep -q 'handle /apk/\*' /etc/caddy/sites/cryptoanarchy.caddy || echo "!! no /apk route yet: bash tools/android/publish-apk.sh --apply adds it"
ls -l /srv/cryptoanarchy/apk/
REMOTE
for _ in $(seq 1 15); do curl -fsSI -m 10 "https://$CA_HOST/apk/$NAME" >/dev/null 2>&1 && break; sleep 2; done
curl -sSI -m 10 "https://$CA_HOST/apk/$NAME" | grep -iE '^(HTTP|content-length|content-type)'
curl -fsS -m 10 "https://$CA_HOST/apk/version-ios.json"
