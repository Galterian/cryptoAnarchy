#!/usr/bin/env bash
# cryptoAnarchy's own release keystore, made once by the user (it never leaves this machine; keep a backup: an APK signed
# with another key cannot update an installed one). keytool asks for the password; nothing is printed or copied.
#   bash tools/android/make-release-keystore.sh
# Writes ~/.config/cryptoanarchy/release.keystore and ~/.config/cryptoanarchy/release-keystore.env (chmod 600), which
# build-apk.sh --release sources. An existing keystore is never overwritten.
set -euo pipefail
source /home/galt/godot-android/env.sh   # JDK 17 (keytool)
DIR="$HOME/.config/cryptoanarchy"; KS="$DIR/release.keystore"; ENV="$DIR/release-keystore.env"; ALIAS="${ALIAS:-cryptoanarchy}"
mkdir -p "$DIR"; chmod 700 "$DIR"
[[ -e "$KS" ]] && { echo "$KS exists — not touched"; exit 1; }
read -r -s -p "release keystore password (≥ 6 chars): " PW; echo
read -r -s -p "again: " PW2; echo
[[ "$PW" == "$PW2" && ${#PW} -ge 6 ]] || { echo "passwords differ or too short"; exit 1; }
keytool -genkeypair -v -keystore "$KS" -alias "$ALIAS" -keyalg RSA -keysize 4096 -validity 10000 \
  -storepass "$PW" -keypass "$PW" -dname "CN=cryptoAnarchy, O=cryptoAnarchy" >/dev/null
chmod 600 "$KS"
umask 077
printf 'export GODOT_ANDROID_KEYSTORE_RELEASE_PATH=%q\nexport GODOT_ANDROID_KEYSTORE_RELEASE_USER=%q\nexport GODOT_ANDROID_KEYSTORE_RELEASE_PASSWORD=%q\n' "$KS" "$ALIAS" "$PW" > "$ENV"
echo "made $KS (alias $ALIAS) and $ENV — back the keystore up; build with: bash tools/android/build-apk.sh --release"
