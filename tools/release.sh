#!/usr/bin/env bash
# The Android, iOS and Windows releases at once, in parallel, all in demo mode (user 2026-12-15: "a script that will
# publish the Android, the iOS and the windows release in demo mode (--demo demo/demo-events.json) … in parallel"):
# every app starts `ca serve --demo <its bundled demo/demo-events.json>` (mobile-entry.mjs, desktop-entry.mjs), and
# each build here must bundle exactly this checkout's demo/demo-events.json (its sha256 is checked).
#
#   bash tools/release.sh                     # the plan only: versions, the demo, the tools, what would run
#   bash tools/release.sh --build             # build all three (in parallel), no upload
#   bash tools/release.sh --apply             # build, then publish all three (in parallel) to https://$CA_HOST/apk/
#        [--no-build]                         # with --apply: publish what dist/ holds
#        [--only android,ios,windows]         # some of them
#        [--name minor|patch|major|none]      # the version bump, once for all (default minor; none = as package.json)
#        [--ios-zip <CryptoAnarchy-ios-N.zip> | --ios-run <run id> | --ios-build]
#                                             # iOS is built on GitHub (macOS runner): the newest successful run's
#                                             # artifact (gh), else the newest zip beside the repo; --ios-build starts
#                                             # the workflow on main and waits (main must carry this version: push first)
#
#   android: tools/android/build-apk.sh --release --name none → tools/android/publish-apk.sh --apply --no-build
#   windows: tools/windows/build-msi.mjs (Windows' node)        → tools/windows/publish-msi.sh --apply
#   ios:     the workflow's artifact → tools/ios/package-ios.mjs → tools/ios/publish-ios.sh --apply
# Logs: dist/release/<platform>.log. Afterwards: node tools/firebase/build.mjs && node tools/firebase/publish.mjs
# (the download buttons show the new versions). Run it in WSL (the Android build lives there).
set -uo pipefail
cd "$(dirname "$0")/.."              # cryptoAnarchy/
ROOT="$(cd .. && pwd)"
MODE=plan; BUILD=1; ONLY="android,ios,windows"; BUMP=minor; IOS_ZIP=""; IOS_RUN=""; IOS_BUILD=0
while [ $# -gt 0 ]; do case "$1" in
  --build) MODE=build ;; --apply) MODE=apply ;; --no-build) BUILD=0 ;;
  --only) ONLY="$2"; shift ;; --name) BUMP="$2"; shift ;;
  --ios-zip) IOS_ZIP="$2"; shift ;; --ios-run) IOS_RUN="$2"; shift ;; --ios-build) IOS_BUILD=1 ;;
  -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
  *) echo "unknown argument $1" >&2; exit 2 ;;
esac; shift; done
on() { [[ ",$ONLY," == *",$1,"* ]]; }
REPO="${CA_GITHUB_REPO:-Galterian/cryptoAnarchy}"
CA_HOST="${CA_HOST:-ca.92-5-138-121.sslip.io}"
LOGS=dist/release; mkdir -p "$LOGS"
DEMO=demo/demo-events.json
GH="$(command -v gh || command -v gh.exe || true)"
sha() { sha256sum "$1" | cut -d' ' -f1; }
field() { node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; console.log(v ?? "") } catch { console.log("") }' "$1" "$2"; }

# ---- the demo all three play ----
[ -f "$DEMO" ] || bash tools/demo-fetch.sh
DEMO_SHA="$(sha "$DEMO")"
echo "[release] demo: $DEMO ($(du -h "$DEMO" | cut -f1), sha256 ${DEMO_SHA:0:16}…, $(node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(`${d.events.length} events, ${d.profiles.length} people`)' "$DEMO"))"
# the iOS runner downloads the demo from the Firebase site (tools/demo-fetch.sh): it must be this one
if on ios; then
  WEB_SHA="$(curl -fsSL --compressed -m 60 https://dimensions-4e9ae.web.app/crypto-anarchy/demo/demo-events.json 2>/dev/null | sha256sum | cut -d' ' -f1)"
  [ "$WEB_SHA" = "$DEMO_SHA" ] && echo "[release] the Firebase site serves the same demo (the iOS build fetches it there)" \
    || echo "[release] !! the Firebase site's demo differs (${WEB_SHA:0:16}…): a new iOS build would carry that one — publish Firebase first (node tools/firebase/build.mjs && node tools/firebase/publish.mjs)"
fi

# ---- the version, once for all ----
CUR="$(field package.json version)"
NEXT="$(node -e 'const [a,b,c]=process.argv[1].split(".").map(Number), p=process.argv[2]; console.log(p==="major"?`${a+1}.0.0`:p==="minor"?`${a}.${b+1}.0`:p==="patch"?`${a}.${b}.${c+1}`:`${a}.${b}.${c}`)' "$CUR" "$BUMP")"
[ "$BUILD" = 1 ] || NEXT="$CUR"
echo "[release] version $CUR → $NEXT$([ "$MODE" = plan ] && echo " (on --build / --apply)")  (platforms: $ONLY; $MODE$([ "$BUILD" = 0 ] && echo ', no build'))"

if [ "$MODE" = plan ]; then
  on android && echo "  android: build-apk.sh --release --name none, then publish-apk.sh --apply --no-build  (now: $(field dist/android/version.json name) code $(field dist/android/version.json code))"
  on windows && echo "  windows: build-msi.mjs on Windows' node $(cmd.exe /d /c 'node --version' 2>/dev/null | tr -d '\r' || echo '(none!)'), WiX $(cmd.exe /d /c 'wix --version' 2>/dev/null | tr -d '\r' || echo 'missing: cmd.exe /c dotnet tool install --global wix --version 5.0.2'), then publish-msi.sh --apply  (now: $(field dist/windows/version.json name) build $(field dist/windows/version.json code))"
  on ios && echo "  ios:     the GitHub iOS workflow's artifact ($([ -n "$GH" ] && echo "gh: $GH" || echo 'no gh: the newest CryptoAnarchy-ios-N.zip beside the repo')), package-ios.mjs, then publish-ios.sh --apply  (now: $(field dist/ios/version.json name) code $(field dist/ios/version.json code))"
  echo "(plan only: --build to build, --apply to build and publish)"; exit 0
fi

if [ "$BUILD" = 1 ] && [ "$NEXT" != "$CUR" ]; then
  node -e 'const fs=require("fs"), p=JSON.parse(fs.readFileSync("package.json","utf8")); p.version=process.argv[1]; fs.writeFileSync("package.json", JSON.stringify(p, null, 1) + "\n")' "$NEXT"
  echo "[release] package.json → $NEXT"
fi

# ---- the builds, in parallel ----
build_android() { bash tools/android/build-apk.sh --release --name none; }
build_windows() { node tools/windows/build-msi.mjs; }
build_ios() {
  local zip="$IOS_ZIP" run="$IOS_RUN"
  if [ -z "$zip" ] && [ -n "$GH" ]; then
    if [ "$IOS_BUILD" = 1 ]; then
      "$GH" workflow run ios.yml -R "$REPO" --ref main || return 1
      sleep 15
      run="$("$GH" run list -R "$REPO" --workflow ios.yml --limit 1 --json databaseId -q '.[0].databaseId')"
      echo "[ios] run $run started: waiting for it"
      "$GH" run watch "$run" -R "$REPO" --exit-status || return 1
    fi
    [ -n "$run" ] || run="$("$GH" run list -R "$REPO" --workflow ios.yml --status success --limit 1 --json databaseId -q '.[0].databaseId')"
    [ -n "$run" ] || { echo "[ios] no successful iOS run on $REPO"; return 1; }
    local num aid
    num="$("$GH" run view "$run" -R "$REPO" --json number -q .number)"
    aid="$("$GH" api "repos/$REPO/actions/runs/$run/artifacts" -q '.artifacts[] | select(.name | startswith("CryptoAnarchy-ios-")) | .id' | head -1)"
    [ -n "$aid" ] || { echo "[ios] run $run has no CryptoAnarchy-ios artifact (expired after 14 days?)"; return 1; }
    zip="$ROOT/CryptoAnarchy-ios-$num.zip"
    echo "[ios] run $run (#$num): artifact $aid → $zip"
    "$GH" api "repos/$REPO/actions/artifacts/$aid/zip" > "$zip.part" && mv "$zip.part" "$zip" || return 1
  fi
  node tools/ios/package-ios.mjs ${zip:+"$zip"}
}
declare -A PID STATUS
if [ "$BUILD" = 1 ]; then
  for p in android windows ios; do on "$p" || continue
    ( "build_$p" ) > "$LOGS/$p.log" 2>&1 & PID[$p]=$!
    echo "[release] building $p (pid ${PID[$p]}, log $LOGS/$p.log)"
  done
  for p in "${!PID[@]}"; do
    if wait "${PID[$p]}"; then STATUS[$p]=built; else STATUS[$p]=failed; echo "[release] !! $p build failed — the end of $LOGS/$p.log:"; tail -15 "$LOGS/$p.log" | sed 's/^/    /'; fi
  done
else
  for p in android windows ios; do on "$p" && STATUS[$p]=built; done
fi

# ---- each one: its version and its demo ----
VJ_android=dist/android/version.json; VJ_windows=dist/windows/version.json; VJ_ios=dist/ios/version.json
demo_of() { case "$1" in
  android) f=godot/android/plugins/ca_node/src/main/assets/nodejs-project/cryptoAnarchy/demo/demo-events.json; [ -f "$f" ] && sha "$f" ;;
  *) v="VJ_$1"; field "${!v}" demo ;;
esac; }
for p in android windows ios; do on "$p" || continue
  [ "${STATUS[$p]:-}" = built ] || continue
  v="VJ_$p"; name="$(field "${!v}" name)"; d="$(demo_of "$p")"
  [ "$(field "${!v}" mode)" = release ] || [ "$p" = ios ] || { echo "[release] !! $p: ${!v} is not a release build"; STATUS[$p]=failed; continue; }
  if [ "$d" != "$DEMO_SHA" ]; then echo "[release] !! $p plays another demo (${d:0:16}…, not ${DEMO_SHA:0:16}…): not published"; STATUS[$p]=failed; continue; fi
  [ "$name" = "$NEXT" ] || echo "[release] note: $p is v$name, not v$NEXT$([ "$p" = ios ] && echo ' (built from GitHub main: push the version bump and use --ios-build)')"
  echo "[release] $p: v$name code $(field "${!v}" code), demo ✓"
done
if [ "$MODE" != apply ]; then
  for p in android windows ios; do on "$p" && [ "${STATUS[$p]:-}" != built ] && { echo "[release] !! $p: not built"; exit 1; }; done
  echo "[release] built (no upload: --apply to publish)"; exit 0
fi

# ---- publish, in parallel ----
unset PID; declare -A PID
pub_android() { bash tools/android/publish-apk.sh --apply --no-build; }
pub_windows() { bash tools/windows/publish-msi.sh --apply; }
pub_ios() { bash tools/ios/publish-ios.sh --apply; }
for p in android windows ios; do on "$p" || continue
  [ "${STATUS[$p]:-}" = built ] || continue
  ( "pub_$p" ) > "$LOGS/$p-publish.log" 2>&1 & PID[$p]=$!
  echo "[release] publishing $p (log $LOGS/$p-publish.log)"
done
for p in "${!PID[@]}"; do
  if wait "${PID[$p]}"; then STATUS[$p]=published; else STATUS[$p]=failed; echo "[release] !! $p publish failed:"; tail -10 "$LOGS/$p-publish.log" | sed 's/^/    /'; fi
done
echo "[release] —"
FAILED=0
for p in android windows ios; do on "$p" || continue; echo "  $p: ${STATUS[$p]:-skipped}"; [ "${STATUS[$p]:-}" = published ] || FAILED=1; done
echo "  → https://$CA_HOST/apk/   next: node tools/firebase/build.mjs && node tools/firebase/publish.mjs"
exit "$FAILED"
