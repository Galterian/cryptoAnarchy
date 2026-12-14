#!/usr/bin/env bash
# Fetches nodejs-mobile v18.20.4's iOS build (NodeMobile.xcframework: the device arm64 slice and the arm64 / x86_64
# simulator slice) into ios/Frameworks/ — the same Node as the Android app's libnode.so. Cached in
# ~/.cache/cryptoanarchy-ios/; idempotent. Runs anywhere (curl, unzip); the Xcode build needs a Mac.
set -euo pipefail
cd "$(dirname "$0")/../.."

VER="18.20.4"
URL="https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v${VER}/nodejs-mobile-v${VER}-ios.zip"
CACHE="$HOME/.cache/cryptoanarchy-ios/nodejs-mobile-${VER}"
ZIP="$CACHE/ios.zip"

mkdir -p "$CACHE" ios/Frameworks
if [[ ! -f "$ZIP" ]]; then
  echo "[nodemobile] downloading $URL (~51 MB)"
  curl -L --fail -o "$ZIP.part" "$URL" && mv "$ZIP.part" "$ZIP"
fi
[[ -d "$CACHE/x/NodeMobile.xcframework" ]] || (mkdir -p "$CACHE/x" && cd "$CACHE/x" && unzip -q -o "$ZIP")
rm -rf ios/Frameworks/NodeMobile.xcframework
cp -R "$CACHE/x/NodeMobile.xcframework" ios/Frameworks/
echo "[nodemobile] ios/Frameworks/NodeMobile.xcframework ($(du -sh ios/Frameworks/NodeMobile.xcframework | cut -f1))"
