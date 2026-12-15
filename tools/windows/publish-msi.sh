#!/usr/bin/env bash
# Puts the Windows MSI on cryptoAnarchy's own OCI site, next to the APK: https://$CA_HOST/apk/cryptoanarchy-windows-x64.msi
# and its version-windows.json (the Windows app's update check). Firebase's Spark plan refuses executables: the
# Firebase pages link there. Only /srv/cryptoanarchy/apk is touched (its /apk/* route exists: tools/android/publish-apk.sh).
#   bash tools/windows/publish-msi.sh            # dry run: the plan
#   bash tools/windows/publish-msi.sh --apply
# Build it first on Windows: node tools/windows/build-msi.mjs
# Env: OCI_SSH (ubuntu@92.5.138.121)  CA_HOST (ca.92-5-138-121.sslip.io)  SSH_KEY (~/.ssh/id_rsa)
set -euo pipefail
APPLY=0
for a in "$@"; do case "$a" in --apply) APPLY=1 ;; -h|--help) sed -n '2,8p' "$0"; exit 0 ;; *) echo "unknown argument $a" >&2; exit 2 ;; esac; done
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OCI_SSH="${OCI_SSH:-ubuntu@92.5.138.121}"
CA_HOST="${CA_HOST:-ca.92-5-138-121.sslip.io}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
MSI="$ROOT/dist/windows/cryptoanarchy-windows-x64.msi"; VJ="$ROOT/dist/windows/version.json"; NAME="$(basename "$MSI")"
[ -f "$MSI" ] || { echo "no $MSI: on Windows, node tools/windows/build-msi.mjs" >&2; exit 1; }
grep -q "\"file\": \"$NAME\"" "$VJ" 2>/dev/null || { echo "$VJ is not $NAME's (rebuild: node tools/windows/build-msi.mjs)" >&2; exit 1; }
# the MSI is the one version.json describes (not one built after it)
SHA="$(sha256sum "$MSI" | cut -d' ' -f1)"
grep -q "\"sha256\": \"$SHA\"" "$VJ" || { echo "$MSI does not match $VJ's sha256 (rebuild)" >&2; exit 1; }
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

echo "plan on $OCI_SSH (nothing of chaosD6 is changed):"
echo "  $MSI ($(du -h "$MSI" | cut -f1), sha256 ${SHA:0:16}…) → /srv/cryptoanarchy/apk/$NAME"
echo "  $VJ ($(grep -o '"msi": "[^"]*"' "$VJ")) → /srv/cryptoanarchy/apk/version-windows.json"
echo "  → https://$CA_HOST/apk/$NAME"
[ "$APPLY" = 1 ] || { echo "(dry run: --apply to do it)"; exit 0; }

scp "${SSH_OPTS[@]}" -q "$MSI" "$OCI_SSH:/tmp/$NAME"
scp "${SSH_OPTS[@]}" -q "$VJ" "$OCI_SSH:/tmp/ca-version-windows.json"
ssh "${SSH_OPTS[@]}" "$OCI_SSH" "NAME=$NAME bash -s" <<'REMOTE'
set -euo pipefail
sudo install -d -m 755 /srv/cryptoanarchy/apk
sudo install -m 644 "/tmp/$NAME" "/srv/cryptoanarchy/apk/$NAME" && rm -f "/tmp/$NAME"
sudo install -m 644 /tmp/ca-version-windows.json /srv/cryptoanarchy/apk/version-windows.json && rm -f /tmp/ca-version-windows.json
grep -q 'handle /apk/\*' /etc/caddy/sites/cryptoanarchy.caddy || echo "!! no /apk route yet: bash tools/android/publish-apk.sh --apply adds it"
ls -l /srv/cryptoanarchy/apk/
REMOTE
for _ in $(seq 1 15); do curl -fsSI -m 10 "https://$CA_HOST/apk/$NAME" >/dev/null 2>&1 && break; sleep 2; done
curl -sSI -m 10 "https://$CA_HOST/apk/$NAME" | grep -iE '^(HTTP|content-length|content-type)'
curl -fsS -m 10 "https://$CA_HOST/apk/version-windows.json"
