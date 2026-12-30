#!/usr/bin/env bash
# A brand-new WSL Ubuntu → a whole cryptoAnarchy desktop (user 2026-12-18: "a script that will clone and install
# everything on a new WSL ubuntu instance + 1.7B"). Run it as your normal user inside the new Ubuntu; sudo is asked for
# the packages only:
#
#   curl -fsSL https://dimensions-4e9ae.web.app/crypto-anarchy/install/wsl-install.txt | bash
#   bash tools/desktop/wsl-install.sh [--dir ~/crypto-anarchy] [--no-llm] [--big] [--no-radicle] [--no-start] [--yes]
#                                     [--name "Ivan Petrov"] [--region BG-22] [--take @handle | --new] [--publish]
#                                     [--peer http://<host>:7460 [--as <handle>]]   (join another desktop's demo: fresh-start.sh)
#
#   1. packages: git, curl, build tools, python3 (apt)
#   2. Node 22 (nvm, in your home; nothing system-wide)
#   3. Radicle: the CLI (radicle.dev/install), your identity — `rad auth` asks you to make your own key the first
#      time (it stays in ~/.radicle, nobody else sees it) — and your node, connected to the OCI seed
#   4. the eight repos, full clones (every namespace) in --dir; --no-radicle: plain git clones over https from the
#      seed instead (read-only: you cannot push your branches from them)
#   5. the optional modules (npm install: libp2p, Nostr, Gun) and the demo HashGraph everybody plays (tools/demo-fetch.sh)
#   6. the 1.7B: llama.cpp's llama-server + Qwen3-1.7B Q4_K_M (1.1 GB, sha256-pinned, infra/oci/llm/install-llama.sh)
#      in ~/.local/share/cryptoanarchy-llm, a user service `cryptoanarchy-llm` on 127.0.0.1:8095 (the app's local
#      1.7B: src/llm.mjs looks there first); --big also the 8B on :8096 (5 GB download, needs ≥ 12 GB of RAM for WSL);
#      --no-llm: none (the app then uses the OCI gate's)
#   7. tools/desktop/fresh-start.sh: your name and region, your place in the demo, and the node in DEMO MODE on
#      http://127.0.0.1:7457 (node bin/ca.mjs serve --demo demo/demo-events.json --port 7457 --no-publish)
#      (--no-start: everything but this step)
#
# Idempotent: run it again to update (pulls the repos, re-checks the model's hash).
set -euo pipefail

DIR="$HOME/crypto-anarchy"; LLM=1; BIG=0; RADICLE=1; START=1; YES=0; FS=()
SEED_NID="${CA_SEED_NID:-z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT}"
SEED_ADDR="${CA_SEED_ADDR:-92-5-138-121.sslip.io:8776}"
SEED_HTTP="${CA_SEED_HTTPD:-https://92-5-138-121.sslip.io}"
# the Radicle the network runs: 1.10.3 = heartwood commit 7e1cb406, the same as the desktop rad / radicle-node, the
# Windows build (the MSI) and the Android FFI (godot/android/radicle-node/build.sh RADICLE_TAG) — keep them together
RAD_VERSION="${CA_RAD_VERSION:-1.10.3}"
REPOS=(
  "cryptoAnarchy rad:ze2fzwVPpDQeHbooTowzhEQSYfVt"
  "cryptoAnarchy-Profiles rad:z2MHRZGtvjKb63fWWWNwUa3PMbr1Z"
  "cryptoAnarchy-HashGraph rad:zNEavLHkv46nHkbVnAk1asJNkMcb"
  "cryptoAnarchy-Goods rad:zeZDakqFXsngyTyBUTmhKvxcxrRh"
  "cryptoAnarchy-Services rad:z1EoMMN17S5ozj38cQeLDiCnrTnq"
  "cryptoAnarchy-Projects rad:z4WV9sy7R3nmE1VdP1614RBBXdNCa"
  "cryptoAnarchy-Infrastructure rad:z3p9fB27nJHfxXRn9Hp26TzPz3YR6"
  "cryptoAnarchy-Industry rad:z3bWwFRtUgc9gqF8sSToBSvgPVwrX"
)
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift ;;
    --no-llm) LLM=0 ;;
    --big) BIG=1 ;;
    --no-radicle) RADICLE=0 ;;
    --no-start) START=0 ;;
    --yes|-y) YES=1; FS+=(--yes) ;;
    --name|--region|--home|--port|--take|--peer|--as) FS+=("$1" "$2"); shift ;;
    --new|--publish) FS+=("$1") ;;
    -h|--help) sed -n '2,27p' "$0" 2>/dev/null || true; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
  shift
done
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
[ "$(id -u)" != 0 ] || { echo "run this as your normal user, not root (sudo is asked for when needed)" >&2; exit 1; }
grep -qi microsoft /proc/version 2>/dev/null || echo "(this is not WSL — it works on any Ubuntu / Debian too)"
# WSL appends Windows' PATH (/mnt/c/…): a Windows node / npm there breaks nvm ("npm error … C:\Users\…\AppData\Roaming\npm")
# — this script uses only the Linux ones
PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd: -)"; export PATH

# ---- 1. packages
say "1/7 packages"
need=()
for p in git curl ca-certificates build-essential python3 python3-pip xz-utils; do dpkg -s "$p" >/dev/null 2>&1 || need+=("$p"); done
if [ ${#need[@]} -gt 0 ]; then
  echo "installing: ${need[*]} (sudo)"
  sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${need[@]}"
else echo "all there"; fi

# ---- 2. Node 22
say "2/7 Node 22 (nvm)"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] || curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# nvm is not written for `set -eu`: loaded and used without it
set +eu
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh"
# a Node 22 already there is kept (and your default too); else the latest 22 becomes the default
if nvm ls 22 >/dev/null 2>&1; then nvm use 22 >/dev/null; else nvm install 22 >/dev/null; fi
[ -s "$NVM_DIR/alias/default" ] || nvm alias default 22 >/dev/null
set -eu
command -v node >/dev/null || { echo "!! Node 22 did not install (nvm): open a new terminal and run this again" >&2; exit 1; }
echo "node $(node -v) · npm $(npm -v)"

# ---- 3. Radicle
export PATH="$HOME/.radicle/bin:$HOME/.local/bin:$PATH"
if [ "$RADICLE" = 1 ]; then
  say "3/7 Radicle: the CLI, your identity, your node"
  if [ "$(rad --version 2>/dev/null | cut -d" " -f2)" != "$RAD_VERSION" ]; then
    echo "installing Radicle $RAD_VERSION (the version the network runs)"
    curl -sSfL https://radicle.dev/install | sh -s -- --version="$RAD_VERSION"
  fi
  rad --version
  # rad and radicle-node in every new terminal too (the installer does not always add them)
  grep -qs '.radicle/bin' "$HOME/.bashrc" || { printf '\n# Radicle (cryptoAnarchy wsl-install.sh)\nexport PATH="$HOME/.radicle/bin:$PATH"\n' >> "$HOME/.bashrc"; echo "added ~/.radicle/bin to PATH in ~/.bashrc"; }
  if ! rad self --did >/dev/null 2>&1; then
    echo "no Radicle identity yet: rad auth makes your own (an alias and a passphrase; the key stays in ~/.radicle)"
    rad auth </dev/tty
  fi
  echo "identity $(rad self --alias) · node $(rad self --did | sed 's/^did:key://')"
  # `rad node status` exits 0 for a stopped node too: --only nid answers only while it runs. Starting it asks for
  # the passphrase (from the terminal: this script may come through a pipe)
  if ! rad node status --only nid >/dev/null 2>&1; then
    echo "starting your Radicle node (your passphrase, if it asks)"
    rad node start </dev/tty
    for _ in $(seq 1 30); do rad node status --only nid >/dev/null 2>&1 && break; sleep 1; done
  fi
  rad node status --only nid >/dev/null 2>&1 || { echo "!! the Radicle node did not start: rad node start, then run this again (rad node logs shows why)" >&2; exit 1; }
  echo "node running"
  rad node connect "$SEED_NID@$SEED_ADDR" >/dev/null 2>&1 || echo "(the seed did not answer now: the clones retry through it)"
else say "3/7 Radicle: skipped (--no-radicle)"; fi

# ---- 4. the eight repos
say "4/7 the eight repos in $DIR"
mkdir -p "$DIR"
for r in "${REPOS[@]}"; do
  name=${r%% *}; rid=${r##* }
  if [ -d "$DIR/$name/.git" ]; then
    echo "-- $name: there, updating"
    (cd "$DIR/$name" && { [ "$RADICLE" = 1 ] && rad sync --fetch --seed "$SEED_NID" --replicas 1 >/dev/null 2>&1 || true; } && git pull --ff-only --quiet 2>/dev/null || true)
  elif [ "$RADICLE" = 1 ]; then
    echo "-- $name ($rid)"
    (cd "$DIR" && rad clone "$rid" "$name" --scope all --seed "$SEED_NID")
  else
    echo "-- $name ($rid, git over https)"
    git clone --quiet "$SEED_HTTP/${rid#rad:}.git" "$DIR/$name"
  fi
done
CA="$DIR/cryptoAnarchy"

# ---- 5. the optional modules and the demo
say "5/7 the optional modules and the demo HashGraph"
(cd "$CA" && npm install --omit=dev --no-audit --no-fund --loglevel=error) || echo "!! npm install failed: the node still runs, without the live tiers whose modules are missing"
(cd "$CA" && bash tools/demo-fetch.sh)

# ---- 6. the 1.7B (and the 8B)
LLM_HOME="$HOME/.local/share/cryptoanarchy-llm"
unit() {   # name tier port
  local f="$HOME/.config/systemd/user/$1.service"
  mkdir -p "$(dirname "$f")"
  cat > "$f" <<UNIT
[Unit]
Description=cryptoAnarchy $2 (llama-server on 127.0.0.1:$3)

[Service]
Environment=LLM_HOME=$LLM_HOME
Environment=LLM_TIER=$2
Environment=LLM_PORT=$3
ExecStart=$LLM_HOME/bin/llama-run.sh
Restart=on-failure
RestartSec=5
Nice=10

[Install]
WantedBy=default.target
UNIT
}
if [ "$LLM" = 1 ]; then
  say "6/7 the 1.7B$([ "$BIG" = 1 ] && echo ' and the 8B') (llama.cpp)"
  LLM_HOME="$LLM_HOME" bash "$CA/infra/oci/llm/install-llama.sh"
  [ "$BIG" = 1 ] && LLM_HOME="$LLM_HOME" LLM_TIER=big bash "$CA/infra/oci/llm/install-llama.sh"
  if [ "$(ps -p 1 -o comm= 2>/dev/null)" = systemd ] && systemctl --user show-environment >/dev/null 2>&1; then
    unit cryptoanarchy-llm bot 8095
    [ "$BIG" = 1 ] && unit cryptoanarchy-llm-big big 8096
    systemctl --user daemon-reload
    systemctl --user enable --now cryptoanarchy-llm.service
    [ "$BIG" = 1 ] && systemctl --user enable --now cryptoanarchy-llm-big.service
    for _ in $(seq 1 60); do curl -fsS http://127.0.0.1:8095/health >/dev/null 2>&1 && break; sleep 2; done
    curl -fsS http://127.0.0.1:8095/health >/dev/null 2>&1 && echo "the 1.7B answers on http://127.0.0.1:8095" || echo "(the 1.7B is still loading: systemctl --user status cryptoanarchy-llm)"
    echo "it starts with WSL (systemctl --user …); logs: journalctl --user -u cryptoanarchy-llm -f"
  else
    echo "no systemd in this WSL (add [boot] systemd=true to /etc/wsl.conf, then wsl --shutdown): starting it in the background now"
    nohup env LLM_HOME="$LLM_HOME" "$LLM_HOME/bin/llama-run.sh" > "$LLM_HOME/llm.log" 2>&1 &
    echo "next time: nohup $LLM_HOME/bin/llama-run.sh > $LLM_HOME/llm.log 2>&1 &"
  fi
else say "6/7 the 1.7B: skipped (--no-llm: the app uses the OCI gate's)"; fi

# ---- 7. you, and the node
if [ "$START" = 1 ]; then
  say "7/7 you and your node (tools/desktop/fresh-start.sh)"
  exec bash "$CA/tools/desktop/fresh-start.sh" --dir "$DIR" --skip-radicle "${FS[@]}"
fi
say "7/7 done — your place in the demo and the node: bash $CA/tools/desktop/fresh-start.sh --dir $DIR --skip-radicle"
echo "the node runs in DEMO MODE (the demo period): cd $CA && node bin/ca.mjs serve --demo demo/demo-events.json --port 7457 --no-publish"
