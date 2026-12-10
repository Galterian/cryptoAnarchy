#!/usr/bin/env bash
# cryptoAnarchy's own release keystore, made once by the user (it never leaves this machine; keep a backup: an APK signed
# with another key cannot update an installed one). No passphrase to type (user 2026-12-11: "I want a release without
# a passphrase"): keytool needs one, so a random one is made and kept only in the env file; nothing is printed or copied.
#   bash tools/android/make-release-keystore.sh
# Writes ~/.config/cryptoanarchy/release.keystore and ~/.config/cryptoanarchy/release-keystore.env (chmod 600), which
# build-apk.sh --release sources. An existing keystore is never overwritten. Back up BOTH files together.
set -euo pipefail
source /home/galt/godot-android/env.sh   # JDK 17 (keytool)
DIR="$HOME/.config/cryptoanarchy"; KS="$DIR/release.keystore"; ENV="$DIR/release-keystore.env"; ALIAS="${ALIAS:-cryptoanarchy}"
mkdir -p "$DIR"; chmod 700 "$DIR"
[[ -e "$KS" ]] && { echo "$KS exists — not touched"; exit 1; }
PW="$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)"
[[ ${#PW} -ge 20 ]] || { echo "could not make a random password"; exit 1; }
umask 077
keytool -genkeypair -v -keystore "$KS" -alias "$ALIAS" -keyalg RSA -keysize 4096 -validity 10000 \
  -storepass "$PW" -keypass "$PW" -dname "CN=cryptoAnarchy, O=cryptoAnarchy" >/dev/null
chmod 600 "$KS"
umask 077
printf 'export GODOT_ANDROID_KEYSTORE_RELEASE_PATH=%q\nexport GODOT_ANDROID_KEYSTORE_RELEASE_USER=%q\nexport GODOT_ANDROID_KEYSTORE_RELEASE_PASSWORD=%q\n' "$KS" "$ALIAS" "$PW" > "$ENV"
chmod 600 "$ENV"
echo "made $KS (alias $ALIAS) and $ENV — back both up together; build with: bash tools/android/build-apk.sh --release"
