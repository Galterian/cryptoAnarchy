#!/usr/bin/env bash
# The cryptoAnarchy Android APK: the Godot client (godot/) + the CaNode plugin running the cryptoAnarchy node
# (nodejs-mobile) + the CaWebView plugin showing its web UI. Same build as chaosD6's _tools/build_android_apk.sh, with
# cryptoAnarchy's own package (net.cryptoanarchy.app), plugins and output; nothing of chaosD6 is touched.
#
#   bash tools/android/build-apk.sh             debug APK  → dist/android/cryptoanarchy-debug.apk
#   bash tools/android/build-apk.sh --release   release APK (needs GODOT_ANDROID_KEYSTORE_RELEASE_{PATH,USER,PASSWORD},
#                                               cryptoAnarchy's own keystore; there is no debug-key fallback —
#                                               tools/android/make-release-keystore.sh makes it once, its env file is sourced)
#   … [--name patch|minor|major|none]           every build: version code + 1 (godot/android/version.json), version name =
#                                               package.json (bumped first with --name; --release bumps minor unless
#                                               --name says otherwise); dist/android/version.json for
#                                               the app's update check (tools/android/version.py)
#
# Needs: /home/galt/godot-android/env.sh (JDK 17, Android SDK + NDK, the debug keystore env vars), Godot $GODOT_VER
# and its export templates. Signing settings come from the environment per call, never the editor settings.
set -euo pipefail
cd "$(dirname "$0")/../.."          # cryptoAnarchy/
source /home/galt/godot-android/env.sh

GODOT_VER="${GODOT_VER:-4.5.2}"
GODOT="${GODOT:-$HOME/godot-android/$GODOT_VER/Godot_v${GODOT_VER}-stable_linux.x86_64}"
TEMPLATES="$HOME/.local/share/godot/export_templates/${GODOT_VER}.stable"
PLUGINS="godot/android/plugins"

MODE=debug; PRESET="Android"; NAME_BUMP=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --release) MODE=release; PRESET="Android Release" ;;
    --name) NAME_BUMP="$2"; shift ;;
    *) echo "unknown argument $1" >&2; exit 2 ;;
  esac; shift
done
# every release build is a new minor version (user 2026-12-11); --name patch|major|none overrides it
[[ $MODE == release && -z "$NAME_BUMP" ]] && NAME_BUMP=minor
[[ "$NAME_BUMP" == none ]] && NAME_BUMP=""
if [[ $MODE == release ]]; then
  KSENV="$HOME/.config/cryptoanarchy/release-keystore.env"
  [[ -z "${GODOT_ANDROID_KEYSTORE_RELEASE_PATH-}" && -f "$KSENV" ]] && source "$KSENV"
  : "${GODOT_ANDROID_KEYSTORE_RELEASE_PATH:?set GODOT_ANDROID_KEYSTORE_RELEASE_PATH/_USER/_PASSWORD (the cryptoAnarchy release keystore)}"
fi
# the Gradle and Kotlin daemons a build starts stay for hours, ~3.5 GB (user 2026-12-11: WSL out of memory, the node
# terminated while the 8B answered): stopped when the build ends, however it ends
stop_daemons() {
  for d in "$PLUGINS"/ca_* godot/android/build; do [[ -x "$d/gradlew" ]] && (cd "$d" && ./gradlew --stop -q >/dev/null 2>&1) || true; done
  pkill -u "$USER" -f KotlinCompileDaemon 2>/dev/null || true
}
trap stop_daemons EXIT
OUT="$(pwd)/dist/android"; APK="$OUT/cryptoanarchy-$MODE.apk"
mkdir -p "$OUT"
# 0. the version: code + 1, name from package.json — into both export presets and (stage-node.sh) the app's build.json
echo "[build] version $(python3 tools/android/version.py bump "$MODE" ${NAME_BUMP:+--name "$NAME_BUMP"})"

[[ -f "$TEMPLATES/android_source.zip" ]] || { echo "[build] Godot $GODOT_VER export templates missing in $TEMPLATES"; exit 1; }
if [[ "$(cat godot/android/.build_version 2>/dev/null)" != "${GODOT_VER}.stable" || "$(cat godot/android/.build_plugins 2>/dev/null)" != "ca_node,ca_webview,ca_radicle" ]]; then
  python3 tools/android/port-template.py "${GODOT_VER}.stable"
fi

# 1. the plugins: libnode.so, the staged node, Godot's lib, then the two AARs
[[ -f "$PLUGINS/ca_node/src/main/jniLibs/arm64-v8a/libnode.so" ]] || bash tools/android/fetch-libnode.sh
bash tools/android/stage-node.sh
# the phone's own Radicle node (godot/android/radicle-node/build.sh: radicle-node + git, cross-compiled once)
[[ -f "$PLUGINS/ca_radicle/src/main/jniLibs/arm64-v8a/libca_radicle_node_ffi.so" && -f "$PLUGINS/ca_radicle/src/main/jniLibs/arm64-v8a/libgit.so" ]] || bash godot/android/radicle-node/build.sh
for p in ca_node ca_webview ca_radicle; do
  mkdir -p "$PLUGINS/$p/libs"
  [[ -f "$PLUGINS/$p/libs/godot-lib.template_release.aar" ]] || unzip -q -j -o "$TEMPLATES/android_source.zip" libs/release/godot-lib.template_release.aar -d "$PLUGINS/$p/libs"
  echo "[build] $p.aar"
  (cd "$PLUGINS/$p" && ./gradlew -q assembleRelease && cp build/outputs/aar/$p-release.aar $p.aar)
done

# 2. the Godot export. Godot's headless export idles minutes after "export: end" (probing adb): cut it once the APK is
#    written (chaosD6's watcher).
cd godot
[[ -d .godot ]] || "$GODOT" --headless --import >/dev/null 2>&1 || true
rm -f "$APK"
LOG="$(mktemp -t ca-export.XXXXXX.log)"
"$GODOT" --headless "--export-$MODE" "$PRESET" "$APK" >"$LOG" 2>&1 &
GPID=$!; START=$(date +%s); END_SEEN=0
while kill -0 "$GPID" 2>/dev/null; do
  if [[ $END_SEEN -eq 0 ]] && grep -q "^export: end$" "$LOG" 2>/dev/null; then END_SEEN=1; fi
  if [[ $END_SEEN -eq 1 && -s "$APK" ]]; then sleep 1; kill -TERM "$GPID" 2>/dev/null || true; sleep 2; kill -KILL "$GPID" 2>/dev/null || true; break; fi
  if [[ $(( $(date +%s) - START )) -gt 900 ]]; then echo "[build] 15 min without an APK"; break; fi
  sleep 2
done
wait "$GPID" 2>/dev/null || true
grep -v -E "^(error: failed to read response from server)$" "$LOG" | tail -40 || true
rm -f "$LOG"
[[ -f "$APK" ]] || { echo "[build] export failed (open godot/ in the editor: Project > Export > Android lists the missing setting)"; exit 1; }
ls -lh "$APK"
(cd .. && python3 tools/android/version.py stamp "$APK" "$MODE")
echo "[build] install: adb install -r '$APK'   publish: bash tools/android/publish-apk.sh --apply$([[ $MODE == debug ]] && echo " --debug")"
[[ $MODE == release ]] && echo "[build] a phone with the debug build installed needs it uninstalled once (another signing key)" || true
