#!/usr/bin/env bash
# Fetches the nodejs-mobile v18.20.4 Android prebuilt (libnode.so + headers) into the ca_node plugin. Cached in
# ~/.cache/cryptoanarchy-android/; idempotent. Outputs (gitignored):
#   godot/android/plugins/ca_node/src/main/jniLibs/arm64-v8a/libnode.so
#   godot/android/plugins/ca_node/src/main/cpp/node-headers/
set -euo pipefail
cd "$(dirname "$0")/../.."

VER="18.20.4"
URL="https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v${VER}/nodejs-mobile-v${VER}-android.zip"
CACHE="$HOME/.cache/cryptoanarchy-android/nodejs-mobile-${VER}"
ZIP="$CACHE/nodejs-mobile-v${VER}-android.zip"
PLUGIN="godot/android/plugins/ca_node/src/main"

mkdir -p "$CACHE" "$PLUGIN/jniLibs/arm64-v8a" "$PLUGIN/cpp/node-headers"
if [[ ! -f "$ZIP" ]]; then
  echo "[libnode] downloading $URL (~57 MB)"
  curl -L --fail -o "$ZIP.part" "$URL" && mv "$ZIP.part" "$ZIP"
fi
[[ -d "$CACHE/bin" ]] || (cd "$CACHE" && unzip -q -o "$(basename "$ZIP")")
cp -f "$CACHE/bin/arm64-v8a/libnode.so" "$PLUGIN/jniLibs/arm64-v8a/libnode.so"
rsync -a --delete "$CACHE/include/node/" "$PLUGIN/cpp/node-headers/"
ls -lh "$PLUGIN/jniLibs/arm64-v8a/libnode.so"
