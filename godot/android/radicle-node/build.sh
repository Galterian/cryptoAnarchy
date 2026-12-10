#!/usr/bin/env bash
# Cross-compile radicle-node as an in-process JNI library (ffi/ → libca_radicle_node_ffi.so) for
# aarch64-linux-android and drop it into the ca_radicle plugin's jniLibs, so it ships inside the plugin AAR.
# cryptoAnarchy's own copy of chaosD6's godot/android/radicle-node/build.sh (nothing of chaosD6 is written).
#
# The node is loaded with System.loadLibrary and run on a thread inside CaRadicleService (process ":radicle"), never
# exec()'d. It does exec one program: `git upload-pack` (+ pack-objects) to serve peers' fetches, so this script also
# runs build_git.sh, which ships git as libgit.so (a packaged binary in nativeLibraryDir; needs extracted native libs,
# i.e. export preset gradle_build/compress_native_libraries=true). The cryptoAnarchy node (nodejs-mobile) uses the
# same git to read the replicated piece from the node's storage.
#
# Linked with 16 KB max-page-size: Play rejects 4 KB-aligned native libs at targetSdk 35+.
#
# Prereqs: Android NDK r26+ (ANDROID_NDK_HOME, or ANDROID_HOME/ndk/<ver>), rustup + target aarch64-linux-android,
# cargo-ndk, git.
#
#   godot/android/radicle-node/build.sh                         # heartwood from HEARTWOOD (default: the Radicle seed)
#   godot/android/radicle-node/build.sh --clean                 # wipe & rebuild
#   godot/android/radicle-node/build.sh --tag releases/1.10.3   # pin the radicle version
#   godot/android/radicle-node/build.sh --host-test             # only `cargo test` of the ffi crate on this machine
#
# After building, check alignment:  llvm-readelf -l <so> | grep LOAD   → Align 0x4000

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"           # cryptoAnarchy/
WORK="$ROOT/godot/android/radicle-node"
SRC="$WORK/src"
OUT="$ROOT/godot/android/plugins/ca_radicle/src/main/jniLibs"
# Heartwood tags are releases/X.Y.Z. 1.10.3 = commit 7e1cb406, same as the desktop rad / radicle-node.
RADICLE_TAG="${RADICLE_TAG:-releases/1.10.3}"
# Any heartwood clone holding the tag will do (a local one is only read); the canonical seed is current.
HEARTWOOD="${HEARTWOOD:-https://seed.radicle.xyz/z3gqcJUoA1n9HaHKufZs5FCSGazv5.git}"
TARGET="aarch64-linux-android"
MIN_SDK="${MIN_SDK:-24}"
CRATE="ca-radicle-node-ffi"

CLEAN=0; HOST_TEST=0
while [ $# -gt 0 ]; do
  case "$1" in
    --clean) CLEAN=1 ;;
    --tag)   shift; RADICLE_TAG="$1" ;;
    --host-test) HOST_TEST=1 ;;
    *) echo "unknown flag $1" >&2; exit 2 ;;
  esac
  shift
done

if [ "$CLEAN" = "1" ]; then
  rm -rf "$SRC" "$OUT/arm64-v8a/libca_radicle_node_ffi.so"
fi

# 1. Toolchain checks.
command -v rustup >/dev/null || { echo "rustup not found. Install from https://rustup.rs" >&2; exit 1; }
if [ "$HOST_TEST" = "0" ]; then
  command -v cargo-ndk >/dev/null || { echo "cargo-ndk not found. Run: cargo install cargo-ndk" >&2; exit 1; }
  : "${ANDROID_NDK_HOME:=${ANDROID_NDK:-}}"
  if [ -z "${ANDROID_NDK_HOME:-}" ] && [ -n "${ANDROID_HOME:-}" ]; then
    ANDROID_NDK_HOME="$(ls -d "$ANDROID_HOME"/ndk/* 2>/dev/null | sort -V | tail -1)"
  fi
  [ -d "${ANDROID_NDK_HOME:-}" ] || { echo "ANDROID_NDK_HOME not set and no NDK found under ANDROID_HOME/ndk/." >&2; exit 1; }
  export ANDROID_NDK_HOME
fi

# 2. Heartwood at the pinned tag.
if [ ! -d "$SRC/.git" ]; then
  mkdir -p "$SRC"
  git clone --depth 1 --branch "$RADICLE_TAG" "$HEARTWOOD" "$SRC"
fi
[ -f "$SRC/crates/radicle-node/Cargo.toml" ] || { echo "crates/radicle-node not found in heartwood $RADICLE_TAG" >&2; ls "$SRC/crates" >&2 || true; exit 1; }

# 3. The wrapper into the workspace (members = crates/*), so it builds against heartwood's Cargo.lock.
rm -rf "$SRC/crates/$CRATE"
cp -r "$WORK/ffi" "$SRC/crates/$CRATE"

# 3b. libgit2 without hard links on Android. Its p_rename() (src/util/posix.c) tries link()+unlink() before rename();
#     SELinux denies link() in app data, so every object write logged a denial before falling back. A patched copy of
#     the locked libgit2-sys, wired in with [patch.crates-io]; desktop builds are unaffected (__ANDROID__).
cd "$SRC"
LG2_VER="$(awk '/^name = "libgit2-sys"$/ { getline; gsub(/"/, "", $3); print $3; exit }' Cargo.lock)"
cargo fetch -q
LG2_SRC="$(ls -d "${CARGO_HOME:-$HOME/.cargo}"/registry/src/*/"libgit2-sys-$LG2_VER" | head -1)"
[ -d "$LG2_SRC" ] || { echo "libgit2-sys $LG2_VER not in the cargo registry" >&2; exit 1; }
rm -rf vendor/libgit2-sys && mkdir -p vendor && cp -r "$LG2_SRC" vendor/libgit2-sys
perl -0pi -e 's/(\tif \(!link\(from, to\)\) \{\n\t\tp_unlink\(from\);\n\t\treturn 0;\n\t\}\n)/#ifndef __ANDROID__ \/* cryptoAnarchy: SELinux denies link() in Android app data *\/\n$1#endif\n/' \
  vendor/libgit2-sys/libgit2/src/util/posix.c
grep -q 'cryptoAnarchy: SELinux' vendor/libgit2-sys/libgit2/src/util/posix.c \
  || { echo "libgit2 p_rename patch did not apply (libgit2-sys $LG2_VER)" >&2; exit 1; }
grep -q '^libgit2-sys = { path = "vendor/libgit2-sys" }' Cargo.toml \
  || printf '\n[patch.crates-io]\nlibgit2-sys = { path = "vendor/libgit2-sys" }\n' >> Cargo.toml

if [ "$HOST_TEST" = "1" ]; then
  echo "== cargo test -p $CRATE (host)"
  exec cargo test -q -p "$CRATE"
fi

# 4. Build. cargo-ndk wires linker + sysroot; git2 vendors libgit2 and sqlite is bundled, so no system C libs are
#    needed. heartwood pins its toolchain (rust-toolchain file), so the Android target is added to that one.
rustup target add "$TARGET" >/dev/null
echo "== cross-compiling $CRATE ($RADICLE_TAG) for $TARGET (min-sdk $MIN_SDK)"
RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-Wl,-z,max-page-size=16384" \
cargo ndk --platform "$MIN_SDK" --target "$TARGET" -o "$OUT" build --release -p "$CRATE"

SO="$OUT/arm64-v8a/libca_radicle_node_ffi.so"
[ -f "$SO" ] || { echo "cargo-ndk did not produce $SO" >&2; find "$OUT" -maxdepth 3 >&2; exit 1; }
echo
echo "== built: $SO"
file "$SO" | head -1
du -h "$SO"

# git for `git upload-pack` (see build_git.sh); built once, kept across runs.
[ -f "$OUT/arm64-v8a/libgit.so" ] || bash "$WORK/build_git.sh"
