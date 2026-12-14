#!/usr/bin/env bash
# Builds the iOS app on a Mac (user 2026-12-14: "make a fully working iOS app as well"): NodeMobile.xcframework, the
# staged node, the Xcode project from ios/project.yml (XcodeGen), then xcodebuild.
#
#   bash tools/ios/build.sh                       the simulator app, unsigned → dist/ios/CryptoAnarchy-simulator.app
#   bash tools/ios/build.sh --run [--device-name "iPhone 15"]   … and boots a simulator, installs and starts it
#   bash tools/ios/build.sh --release --team ABCDE12345 [--export development|ad-hoc|app-store]
#                                                 a signed .ipa → dist/ios/CryptoAnarchy.ipa (your Apple developer team)
#   bash tools/ios/build.sh --project-only        only the Xcode project (open ios/CryptoAnarchy.xcodeproj in Xcode)
#
# Elsewhere (Linux, WSL) --run starts tools/ios/emulate.sh: the iPhone's node for Chrome's iPhone emulation.
# Needs macOS with Xcode 15+ (and its command line tools), Node 18+, Homebrew for XcodeGen (installed when missing).
# The version: package.json's; the build number: CA_IOS_BUILD (else the time, yymmddHHMM).
set -euo pipefail
cd "$(dirname "$0")/../.."
RUN=0; RELEASE=0; TEAM="${CA_IOS_TEAM:-}"; EXPORT=development; ONLY=0; DEVNAME="${CA_IOS_SIM:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --run) RUN=1; shift ;;
    --device-name) DEVNAME="$2"; shift 2 ;;
    --release) RELEASE=1; shift ;;
    --team) TEAM="$2"; shift 2 ;;
    --export) EXPORT="$2"; shift 2 ;;
    --project-only) ONLY=1; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
done
if [ "$(uname)" != Darwin ]; then
  # no Xcode off a Mac: --run plays the app's node as the iPhone does, for Chrome's iPhone emulation
  echo "[ios] the Swift app is compiled only on macOS with Xcode."
  [ "$RUN" = 1 ] && { echo "[ios] here: the iPhone's node for Chrome (tools/ios/emulate.sh)"; exec bash tools/ios/emulate.sh; }
  echo "[ios] here: bash tools/ios/build.sh --run (or tools/ios/emulate.sh) for Chrome's iPhone emulation; node tools/ios-check.mjs" >&2; exit 1
fi
command -v xcodebuild >/dev/null || { echo "Xcode is missing (App Store → Xcode, then: sudo xcode-select -s /Applications/Xcode.app)" >&2; exit 1; }
command -v xcodegen >/dev/null || { echo "[ios] installing XcodeGen"; brew install xcodegen; }
[ "$RELEASE" = 1 ] && [ -z "$TEAM" ] && { echo "--release needs --team <your Apple developer team id> (Xcode → Settings → Accounts)" >&2; exit 2; }

export CA_IOS_VERSION="$(node -p 'require("./package.json").version')"
export CA_IOS_BUILD="${CA_IOS_BUILD:-$(date +%y%m%d%H%M)}"
export CA_IOS_MODE=$([ "$RELEASE" = 1 ] && echo release || echo debug)
export CA_IOS_TEAM="$TEAM"
echo "[ios] cryptoAnarchy $CA_IOS_VERSION ($CA_IOS_BUILD, $CA_IOS_MODE)"
bash tools/ios/fetch-nodemobile.sh
bash tools/ios/stage-node.sh
(cd ios && xcodegen generate --quiet)
echo "[ios] ios/CryptoAnarchy.xcodeproj"
[ "$ONLY" = 1 ] && exit 0
mkdir -p dist/ios ios/build
# xcodebuild's whole log in ios/build/xcodebuild.log; on a failure its errors are shown
xb() { xcodebuild "$@" > ios/build/xcodebuild.log 2>&1 || { echo "[ios] xcodebuild failed (ios/build/xcodebuild.log):" >&2; grep -E '(error|fatal):' -A3 ios/build/xcodebuild.log | head -80 >&2; tail -n 25 ios/build/xcodebuild.log >&2; exit 1; }; tail -n 2 ios/build/xcodebuild.log; }
if [ "$RELEASE" = 0 ]; then
  xb -project ios/CryptoAnarchy.xcodeproj -scheme CryptoAnarchy -configuration Debug -sdk iphonesimulator \
    -derivedDataPath ios/build CODE_SIGNING_ALLOWED=NO build
  APP=ios/build/Build/Products/Debug-iphonesimulator/CryptoAnarchy.app
  rm -rf dist/ios/CryptoAnarchy-simulator.app && cp -R "$APP" dist/ios/CryptoAnarchy-simulator.app
  echo "[ios] dist/ios/CryptoAnarchy-simulator.app"
  if [ "$RUN" = 1 ]; then
    UDID=$(xcrun simctl list devices available | grep -E "${DEVNAME:-iPhone}" | grep -oE '[0-9A-F-]{36}' | head -1)
    [ -n "$UDID" ] || { echo "no simulator matching ${DEVNAME:-iPhone} (Xcode → Settings → Platforms: add iOS)" >&2; exit 1; }
    xcrun simctl boot "$UDID" 2>/dev/null || true
    open -a Simulator
    xcrun simctl install "$UDID" dist/ios/CryptoAnarchy-simulator.app
    xcrun simctl launch "$UDID" net.cryptoanarchy.app
    echo "[ios] running in the simulator $UDID (the node's log: xcrun simctl spawn $UDID log stream --predicate 'process == \"CryptoAnarchy\"')"
  fi
else
  ARCHIVE=ios/build/CryptoAnarchy.xcarchive
  xb -project ios/CryptoAnarchy.xcodeproj -scheme CryptoAnarchy -configuration Release -sdk iphoneos \
    -archivePath "$ARCHIVE" -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM" archive
  cat > ios/build/ExportOptions.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>$EXPORT</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST
  xb -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist ios/build/ExportOptions.plist -exportPath ios/build/export -allowProvisioningUpdates
  cp ios/build/export/*.ipa dist/ios/CryptoAnarchy.ipa
  echo "[ios] dist/ios/CryptoAnarchy.ipa ($EXPORT)"
fi
