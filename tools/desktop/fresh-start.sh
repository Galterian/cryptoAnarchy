#!/usr/bin/env bash
# A fresh desktop (user 2026-12-14: "generate me a script for a fresh desktop full clone, starting a radicle node and
# generate all its vouchers and activities to ~5,000.00 gL, and his events. On desktop the script will ask you for your
# Name and location (provides the choice, shows you the existing. Default is BG-22)").
#
#   bash fresh-start.sh [--dir ~/crypto-anarchy] [--name "Ivan Petrov"] [--region BG-22] [--home <dir>] [--port 7457]
#                       [--take @handle | --new] [--no-serve] [--publish] [--yes] [--skip-radicle]
#                       [--peer http://<host>:7460 [--as <handle>]]
#
#   1. checks git, Node ≥ 18 and the rad CLI (offers to install Radicle when it is missing)
#   2. your Radicle identity (the first time `rad auth` asks you to make one: your own key, kept by Radicle) and the
#      local Radicle node, started and connected to the OCI seed
#   3. full clones of the eight repos (every namespace: everybody's branches, the demo people's demo-<name>) in --dir,
#      and the demo HashGraph everybody plays (not in the repo: downloaded by tools/demo-fetch.sh)
#   4. asks your name and your location: the demo's regions are listed (members, free to take over, stations); Enter
#      takes Sofia (BG-22); a number, a code (BG-03) or a place (42.69,23.32) picks another
#   5. `ca onboard`: you take over the first free member of that region (topped up to ≈ 5,000 gL), or a new member is
#      made with its whole history — the monthly package, own vouchers, wishes, trades, ratings, votes, ≈ 5,000 gL —
#      every one a signed event in the demo sandbox (demo/sandbox-events.json); the home (--home, else
#      ~/.local/share/cryptoanarchy) plays it from then on
#   6. starts the node on http://127.0.0.1:7457 (--no-serve: not). The sandbox stays local; --publish also pushes it to
#      the demo-<name> branches in your Radicle namespace
#
#   --skip-radicle: no Radicle steps (2, 3): the clones already in --dir, offline
#   --peer <url>: join another desktop's demo as a peer (user 2026-12-30: "BLACKPINK will be a 3rd node that may trade
#      with this machine mobile and desktop"): one shared sandbox, the host's — its people, its offers, the phone's and
#      every other peer's trades. Instead of 4–5 you pick a demo person the host lists as free (--as <handle>: that one);
#      the host never signs for them then. The peer's sandbox is its own file (<home>/peer-sandbox-events.json): what this
#      home signed on its own stays in demo/sandbox-events.json, untouched (merging the two would fork people's chains).
#      --publish: this peer pushes the shared sandbox to the demo-<name> branches in your Radicle namespace too.
#      The host listens for peers with `ca serve … --listen 0.0.0.0` (on WSL: tools/desktop/share-host.sh first).
#
# Linux, macOS or WSL (on Windows: inside WSL). Get the script with `rad clone rad:ze2fzwVPpDQeHbooTowzhEQSYfVt` or from
# the Radicle explorer; it clones everything again into --dir.
set -euo pipefail
export PATH="$HOME/.radicle/bin:$HOME/.local/bin:$PATH"

SEED_NID="${CA_SEED_NID:-z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT}"
SEED_ADDR="${CA_SEED_ADDR:-92-5-138-121.sslip.io:8776}"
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

DIR="$HOME/crypto-anarchy"; NAME=""; REGION=""; PORT=7457; SERVE=1; PUBLISH=0; YES=0; RADICLE=1; PEER=""; AS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --take) TAKE="$2"; shift 2 ;;       # a demo member to take over: @handle or id (ca onboard --people lists them)
    --new) TAKE=new; shift ;;            # a new member, even where one is free
    --home) export CA_HOME="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --no-serve) SERVE=0; shift ;;
    --publish) PUBLISH=1; shift ;;
    --yes|-y) YES=1; shift ;;
    --skip-radicle) RADICLE=0; shift ;;
    --peer) PEER="${2%/}"; shift 2 ;;
    --as) AS="${2#@}"; shift 2 ;;
    -h|--help) sed -n '2,35p' "$0"; exit 0 ;;
    *) echo "unknown argument $1 (--help)" >&2; exit 2 ;;
  esac
done
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
ask() { local q="$1" d="${2:-}" a; if [ "$YES" = 1 ]; then echo "$d"; return; fi; read -r -p "$q" a </dev/tty || true; echo "${a:-$d}"; }

# ---- 1. the tools
say "1/6 the tools"
command -v git >/dev/null || { echo "git is missing: install it (apt install git / brew install git)" >&2; exit 1; }
command -v node >/dev/null || { echo "Node.js is missing: install Node 22 (https://nodejs.org or nvm)" >&2; exit 1; }
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 18 ] || { echo "Node $NODE_MAJOR is too old: Node ≥ 18 (22 recommended)" >&2; exit 1; }
RAD_VERSION="${CA_RAD_VERSION:-1.10.3}"   # the version the network runs (wsl-install.sh, seed-provision.sh)
if [ "$RADICLE" = 1 ] && ! command -v rad >/dev/null; then
  a=$(ask "The Radicle CLI is missing. Install Radicle $RAD_VERSION now (radicle.dev/install)? [Y/n] " y)
  case "$a" in [nN]*) echo "install Radicle (https://radicle.xyz) and run this again" >&2; exit 1 ;; esac
  curl -sSfL https://radicle.dev/install | sh -s -- --version="$RAD_VERSION"
  export PATH="$HOME/.radicle/bin:$PATH"
fi
echo "git $(git --version | cut -d' ' -f3) · node $(node -v) · $([ "$RADICLE" = 1 ] && rad --version || echo 'no Radicle (--skip-radicle)')"

# ---- 2. Radicle: my identity and my node
if [ "$RADICLE" = 1 ]; then
say "2/6 your Radicle identity and node"
if ! rad self --did >/dev/null 2>&1; then
  echo "no Radicle identity yet: rad auth makes one (pick an alias and a passphrase)"
  rad auth </dev/tty
fi
echo "identity $(rad self --alias) · node $(rad self --did | sed 's/^did:key://')"
# `rad node status` exits 0 for a stopped node too: --only nid answers only while it runs
if ! rad node status --only nid >/dev/null 2>&1; then
  echo "starting the Radicle node (your passphrase, if it asks)"; rad node start </dev/tty
  for _ in $(seq 1 30); do rad node status --only nid >/dev/null 2>&1 && break; sleep 1; done
fi
rad node status --only nid >/dev/null 2>&1 || { echo "!! the Radicle node did not start: rad node start, then run this again" >&2; exit 1; }
rad node connect "$SEED_NID@$SEED_ADDR" >/dev/null 2>&1 || echo "(the seed did not answer now: the clones retry through it)"

# ---- 3. the full clones
say "3/6 the eight repos (full clones) in $DIR"
mkdir -p "$DIR"
for r in "${REPOS[@]}"; do
  name=${r%% *}; rid=${r##* }
  if [ -d "$DIR/$name/.git" ]; then
    echo "-- $name: there already, fetching"
    (cd "$DIR/$name" && rad sync --fetch --seed "$SEED_NID" --replicas 1 >/dev/null 2>&1 || true; git pull --ff-only --quiet 2>/dev/null || true)
  else
    echo "-- $name ($rid)"
    (cd "$DIR" && rad clone "$rid" "$name" --scope all --seed "$SEED_NID")
  fi
done
fi
CA="$DIR/cryptoAnarchy"
DEMO="$CA/demo/demo-events.json"
# demo/ is not in the repo: the demo everybody plays comes from the Firebase site (tools/demo-fetch.sh)
(cd "$CA" && bash tools/demo-fetch.sh)
ca() { (cd "$CA" && node bin/ca.mjs "$@"); }

# ---- 4–5 as a peer: whom I play in the host's demo
HOME_DIR="${CA_HOME:-$HOME/.local/share/cryptoanarchy}"
SB="$HOME_DIR/peer-sandbox-events.json"
if [ -n "$PEER" ]; then
  say "4/6 joining the demo on $PEER as a peer"
  LIST=$(curl -fsS -m 20 "$PEER/api/peer/people") || { echo "!! $PEER does not answer: is the host running with --listen 0.0.0.0, and its port open (tools/desktop/share-host.sh on WSL)?" >&2; exit 1; }
  echo "$LIST" | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8")); if (!r.host) { console.error("!! that node is a peer itself: --peer the host (the one that answers for the demo people)"); process.exit(1); }' || exit 1
  # the person this home played last time with this host (a rerun keeps it: the host lists them as played by now)
  SAVED=$(node -e 'try { const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if (c.peer === process.argv[2]) console.log(c.as || ""); } catch {}' "$HOME_DIR/peer.json" "$PEER")
  [ -z "$AS" ] && AS="$SAVED"
  if [ -z "$AS" ]; then
    echo "Demo people free to play on that host (the host never signs for the one you pick):"
    echo "$LIST" | node -e '
      const r = JSON.parse(require("fs").readFileSync(0, "utf8")).people, gl = (m) => (m / 100).toLocaleString("en", { maximumFractionDigits: 0 });
      r.forEach((p, i) => console.log(`  ${String(i + 1).padStart(2)}. ${p.name.padEnd(14)} @${p.handle.padEnd(12)} ${(p.region || "").padEnd(6)} ${gl(p.value).padStart(7)} gL  ${String(p.vouchers).padStart(3)} vouchers  ${String(p.trades).padStart(3)} trades`));
      if (!r.length) console.log("   (none free)");'
    t=$(ask "Who you play [1]: " "1")
    AS=$(echo "$LIST" | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8")).people, t=process.argv[1]; const p=/^[0-9]+$/.test(t) ? r[t-1] : r.find(x => x.handle === t.replace(/^@/, "")); console.log(p ? p.handle : "")' "$t")
    [ -n "$AS" ] || { echo "!! no such person in the list" >&2; exit 2; }
  elif [ "$AS" != "$SAVED" ] && ! echo "$LIST" | node -e 'process.exit(JSON.parse(require("fs").readFileSync(0,"utf8")).people.some(p => p.handle === process.argv[1]) ? 0 : 1)' "$AS"; then
    echo "!! @$AS is not free on that host (a station, played by someone, or taken over): pick another (run without --as for the list)" >&2; exit 2
  fi
  mkdir -p "$HOME_DIR"
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ peer: process.argv[2], as: process.argv[3] }) + "\n")' "$HOME_DIR/peer.json" "$PEER" "$AS"
  say "5/6 you play @$AS; this peer's sandbox: $SB"
  echo "(a standalone sandbox of this checkout, demo/sandbox-events.json, stays as it is)"
else
# ---- 4. who and where
say "4/6 you"
STATUS=$(ca onboard --demo "$DEMO" --status)
if echo "$STATUS" | grep -q '"needed": false'; then
  echo "this home already plays $(echo "$STATUS" | node -e 'const s=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(`${s.name} (${s.id.slice(0, 14)}…) — ${s.home}`)')"
  echo "(another person on this desktop: --home <a new folder>)"
else
  while [ -z "$NAME" ]; do NAME=$(ask "Your name: " ""); [ "$YES" = 1 ] && [ -z "$NAME" ] && { echo "--name is needed with --yes" >&2; exit 2; }; done
  REGIONS=$(ca onboard --demo "$DEMO" --regions)
  echo "The demo's regions (you take over a free member there; where none is free you start as a new member):"
  echo "$REGIONS" | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8"));
    r.forEach((x, i) => console.log(`  ${String(i + 1).padStart(2)}. ${x.region.padEnd(6)} ${x.name.padEnd(15)} ${String(x.members).padStart(3)} members, ${x.free ? `${x.free} free to take over` : "none free: a new member"}${x.stations.length ? ` · ${x.stations.join(", ")}` : ""}${x.region === "BG-22" ? "   ← the default" : ""}`));
    console.log("   or a region code (ES-M) or a place (lat,lon)");'
  LOC=""
  if [ -z "$REGION" ]; then
    pickr=$(ask "Your location [BG-22]: " "BG-22")
    if [[ "$pickr" =~ ^[0-9]+$ ]]; then REGION=$(echo "$REGIONS" | node -e "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log((r[$pickr - 1] || {}).region || 'BG-22')")
    elif [[ "$pickr" =~ ^-?[0-9.]+,-?[0-9.]+$ ]]; then LOC="$pickr"
    else REGION=$(echo "$pickr" | tr '[:lower:]' '[:upper:]'); fi
  fi

  # who you become (user 2026-12-19: "an option to reuse some of the demo users to take his place"): a demo member of the
  # region you pick (their vouchers, trades, rings, packed deals — topped up to ≈ 5,000 gL), the first free one, or a new one
  TAKE="${TAKE:-}"
  if [ -z "$TAKE" ] && [ "$YES" != 1 ] && [ -n "$REGION" ]; then
    PEOPLE=$(ca onboard --demo "$DEMO" --people --region "$REGION")
    if [ "$(echo "$PEOPLE" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).length')" -gt 0 ]; then
      echo "Demo members free to take over in $REGION (their vouchers and history become yours, topped up to ≈ 5,000 gL):"
      echo "$PEOPLE" | node -e '
        const r = JSON.parse(require("fs").readFileSync(0, "utf8")), gl = (m) => (m / 100).toLocaleString("en", { maximumFractionDigits: 0 });
        r.forEach((p, i) => console.log(`  ${String(i + 1).padStart(2)}. ${p.name.padEnd(14)} @${p.handle.padEnd(12)} ${gl(p.value).padStart(7)} gL  ${String(p.vouchers).padStart(3)} vouchers  ${String(p.trades).padStart(3)} trades  ${p.rings} rings  ${p.packs} packed deals`));
        console.log("   Enter = the first free one · n = a new member (your own history, made now)");'
      t=$(ask "Who you become [1]: " "")
      if [[ "$t" =~ ^[0-9]+$ ]]; then TAKE=$(echo "$PEOPLE" | node -e "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log((r[$t - 1] || {}).id || '')")
      elif [[ "$t" =~ ^[nN] ]]; then TAKE=new; fi
    fi
  fi

  # ---- 5. the vouchers, trades and events
  say "5/6 making your place in the demo (signed events)"
  ARGS=(--demo "$DEMO" --name "$NAME"); [ -n "$REGION" ] && ARGS+=(--region "$REGION"); [ -n "$LOC" ] && ARGS+=(--loc "$LOC")
  if [ "$TAKE" = new ]; then ARGS+=(--new); elif [ -n "$TAKE" ]; then ARGS+=(--take "$TAKE"); fi
  ca onboard "${ARGS[@]}" | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8")), gl = (m) => (m / 100).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (r.mode === "claimed") console.log(`you have taken ${r.was}’s place (@${r.handle}, ${r.region}) with their vouchers, ratings and history: ≈ ${gl(r.value)} gL, ${r.rings} barter rings, ${r.packs} packed deals`);
    else console.log(`a new member @${r.handle} (${r.region}): ${r.vouchers} vouchers ≈ ${gl(r.value)} gL — ${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(", ")}`);'
fi
fi

# ---- 6. the node — in DEMO MODE (the demo period: the shared demo HashGraph + my sandbox), and it says so
SERVE_ARGS=(serve --demo demo/demo-events.json --port "$PORT"); [ "$PUBLISH" = 1 ] || SERVE_ARGS+=(--no-publish)
[ -n "$PEER" ] && SERVE_ARGS+=(--peer "$PEER" --as "$AS")
SERVE_CMD="$([ -n "$PEER" ] && echo "CA_SANDBOX_FILE=$SB ")node bin/ca.mjs ${SERVE_ARGS[*]}"
[ -n "$PEER" ] && export CA_SANDBOX_FILE="$SB"
demo_banner() {
  printf '\n\033[1;35m%s\033[0m\n' "  ┌─ DEMO MODE ─────────────────────────────────────────────────────────────────"
  printf '\033[1;35m  │\033[0m %s\n' "cryptoAnarchy is in its demo period: your node plays the shared demo (40 people, 8 cities)" \
    "and your place in it; what you sign is kept in your sandbox ($([ -n "$PEER" ] && echo "shared with $PEER: $SB" || echo demo/sandbox-events.json))." \
    "" "the command (again any time, in $CA):" "  $SERVE_CMD" "" "then open http://127.0.0.1:$PORT — the header shows “demo · sandbox”"
  printf '\033[1;35m%s\033[0m\n\n' "  └──────────────────────────────────────────────────────────────────────────────"
}
if [ "$SERVE" = 1 ]; then
  say "6/6 the node: http://127.0.0.1:$PORT"
  demo_banner
  cd "$CA"
  exec node bin/ca.mjs "${SERVE_ARGS[@]}"
else
  say "6/6 done"
  demo_banner
fi
