#!/usr/bin/env bash
# Puts the APK on cryptoAnarchy's own OCI site: https://$CA_HOST/apk/cryptoanarchy-release.apk (the Firebase pages link
# there; Firebase's Spark plan refuses executables). Only /srv/cryptoanarchy/apk and cryptoAnarchy's own Caddy site
# (/etc/caddy/sites/cryptoanarchy.caddy, which gets the /apk route of infra/oci/ca-services-deploy.sh) are touched.
#   bash tools/android/publish-apk.sh            # dry run: the plan (the release APK when built, else the debug one)
#   bash tools/android/publish-apk.sh --apply [--debug] [--no-build]
# --apply first builds a new release (build-apk.sh --release: the next minor version; user 2026-12-11: "publish-apk.sh
# --apply does not increase the version"); --no-build publishes the APK already in dist/android. With it goes dist/android/version.json → https://$CA_HOST/apk/version.json: the app's update check reads it.
# Env: OCI_SSH (ubuntu@92.5.138.121)  CA_HOST (ca.92-5-138-121.sslip.io)  SSH_KEY (~/.ssh/id_rsa)  APK (dist/android/cryptoanarchy-<mode>.apk)
set -euo pipefail
APPLY=0
DEBUG=0
BUILD=1
for a in "$@"; do case "$a" in --apply) APPLY=1 ;; --debug) DEBUG=1 ;; --no-build) BUILD=0 ;; -h|--help) sed -n '2,10p' "$0"; exit 0 ;; *) echo "unknown argument $a" >&2; exit 2 ;; esac; done
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
if [ "$APPLY" = 1 ] && [ "$BUILD" = 1 ] && [ "$DEBUG" = 0 ] && [ -z "${APK-}" ]; then
  echo "[publish] building a new release first (--no-build to publish the one in dist/android)"
  (cd "$ROOT" && bash tools/android/build-apk.sh --release)
fi
OCI_SSH="${OCI_SSH:-ubuntu@92.5.138.121}"
CA_HOST="${CA_HOST:-ca.92-5-138-121.sslip.io}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
if [ -z "${APK-}" ]; then APK="$ROOT/dist/android/cryptoanarchy-release.apk"; { [ "$DEBUG" = 1 ] || [ ! -f "$APK" ]; } && APK="$ROOT/dist/android/cryptoanarchy-debug.apk"; fi
NAME="$(basename "$APK")"; VJ="$(dirname "$APK")/version.json"
[ -f "$VJ" ] && grep -q "\"file\": \"$NAME\"" "$VJ" || { echo "$VJ is not $NAME's (rebuild: bash tools/android/build-apk.sh)" >&2; exit 1; }
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
[ -f "$APK" ] || { echo "no $APK: bash tools/android/build-apk.sh" >&2; exit 1; }

echo "plan on $OCI_SSH (nothing of chaosD6 is changed):"
echo "  $APK ($(du -h "$APK" | cut -f1)) → /srv/cryptoanarchy/apk/$NAME"
echo "  $VJ ($(grep -o '"name": "[^"]*"' "$VJ"), $(grep -o '"code": [0-9]*' "$VJ")) → /srv/cryptoanarchy/apk/version.json"
echo "  any other /srv/cryptoanarchy/apk/cryptoanarchy-*.apk removed (the new one replaces it)"
echo "  /apk/* route in /etc/caddy/sites/cryptoanarchy.caddy (if missing; validated, else restored)"
echo "  → https://$CA_HOST/apk/$NAME"
[ "$APPLY" = 1 ] || { echo "(dry run: --apply to do it)"; exit 0; }

scp "${SSH_OPTS[@]}" -q "$APK" "$OCI_SSH:/tmp/$NAME"
scp "${SSH_OPTS[@]}" -q "$VJ" "$OCI_SSH:/tmp/ca-version.json"
ssh "${SSH_OPTS[@]}" "$OCI_SSH" "NAME=$NAME bash -s" <<'REMOTE'
set -euo pipefail
sudo install -d -m 755 /srv/cryptoanarchy/apk
sudo install -m 644 "/tmp/$NAME" "/srv/cryptoanarchy/apk/$NAME" && rm -f "/tmp/$NAME"
sudo install -m 644 /tmp/ca-version.json /srv/cryptoanarchy/apk/version.json && rm -f /tmp/ca-version.json
# the new APK replaces the old one (user 2026-12-11): no other cryptoanarchy-*.apk is left to download
for old in /srv/cryptoanarchy/apk/cryptoanarchy-*.apk; do [ "$old" = "/srv/cryptoanarchy/apk/$NAME" ] || { sudo rm -f "$old" && echo "  removed the old $(basename "$old")"; }; done
SITE=/etc/caddy/sites/cryptoanarchy.caddy
[ -f "$SITE" ] || { echo "!! no $SITE: run infra/oci/ca-services-deploy.sh --apply first" >&2; exit 1; }
if ! grep -q 'handle /apk/\*' "$SITE"; then
  BAK="$SITE.bak-$(date +%Y%m%d-%H%M%S)"; sudo cp "$SITE" "$BAK"
  # the /apk route goes right before the catch-all `handle {`
  sudo awk '/^  handle \{$/ && !done { print "  handle /apk/* {\n    root * /srv/cryptoanarchy\n    file_server\n  }"; done=1 } { print }' "$BAK" | sudo tee "$SITE" >/dev/null
  if sudo caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile >/tmp/ca-caddy-validate.log 2>&1; then
    sudo systemctl reload caddy && echo "  caddy: /apk route added, validated + reloaded"
  else
    echo "!! caddy validate failed — restoring $SITE"; tail -5 /tmp/ca-caddy-validate.log; sudo cp "$BAK" "$SITE"; exit 1
  fi
fi
ls -l /srv/cryptoanarchy/apk/
REMOTE
for _ in $(seq 1 15); do curl -fsSI -m 10 "https://$CA_HOST/apk/$NAME" >/dev/null 2>&1 && break; sleep 2; done
curl -sSI -m 10 "https://$CA_HOST/apk/$NAME" | grep -iE '^(HTTP|content-length|content-type)'
curl -fsS -m 10 "https://$CA_HOST/apk/version.json"
