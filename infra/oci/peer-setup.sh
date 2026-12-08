#!/usr/bin/env bash
# One-shot (idempotent) setup of the always-on cryptoAnarchy peer on a FRESH OCI VM: a headless `ca serve` that holds
# the HashGraph for everyone (UNTESTED on a VM so far — written from src/{node,live,server}.mjs, check it once).
# The VM is just one more peer: it signs nothing for others, it only stays online so phones find the HashGraph, the
# live tiers and the read API when their friends' desktops are off.
#   - Node 22 in /opt/cryptoanarchy-node22 (official build, sha256-checked; nothing installed system-wide) — the gate
#     (llm-gate-setup.sh) uses it too. `--node-only` stops after this step.
#   - code: cryptoAnarchy/{bin,src,rules,web,package.json} → /opt/cryptoanarchy-peer/cryptoAnarchy (CA_ROOT), then
#     `npm install --omit=dev` there (the optional libp2p / Nostr / Gun modules),
#   - the data repos (Goods, Services, Infrastructure, Industry, Projects): git clones of the Radicle storage beside
#     it, pulled at every start (the catalog reads working trees),
#   - HashGraph + Profiles: read straight from the Radicle storage (CA_HASHGRAPH_RID / CA_PROFILES_RID, User=radicle),
#   - unit cryptoanarchy-peer.service: User=radicle, CA_HOME=/var/lib/cryptoanarchy-peer (its own identity.pem + the
#     live inbox), 127.0.0.1:7457 — public only as GET /ca/api/… through the gate. Live tiers: libp2p on CA_P2P_PORT
#     (open it: seed-provision.sh P2P_PORT + the terraform security list), Nostr fast relay (this VM's /nostr first),
#     Gun peers (CA_GUN_PEERS, optional).
# Needs seed-provision.sh first (with RIDS = the 8 cryptoAnarchy repos, so they are in the Radicle storage).
#
# Usage (from WSL, cryptoAnarchy root):  infra/oci/peer-setup.sh [--node-only]
#   SSH_KEY=~/.ssh/id_rsa  OCI_HOST=ubuntu@<ip>  CA_HASHGRAPH_RID=rad:…  CA_PROFILES_RID=rad:…
#   CA_DATA_RIDS="cryptoAnarchy-Goods=rad:… cryptoAnarchy-Services=rad:… …"  (optional; empty catalog without)
#   CA_P2P_PORT=4001  CA_P2P_BOOTSTRAP=/ip4/…/tcp/4001/p2p/…  CA_GUN_PEERS=https://…/gun  CA_NETWORK=main
#   SEED_HOST=<ip-dashed>.sslip.io (for the fast relay wss://<SEED_HOST>/nostr)
set -euo pipefail
cd "$(dirname "$0")/../.."
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
OCI_HOST="${OCI_HOST:?set OCI_HOST=ubuntu@<ip> of the NEW peer}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
NODE_ONLY=0; [ "${1:-}" = "--node-only" ] && NODE_ONLY=1
CA_HASHGRAPH_RID="${CA_HASHGRAPH_RID:-}"; CA_PROFILES_RID="${CA_PROFILES_RID:-}"; CA_DATA_RIDS="${CA_DATA_RIDS:-}"
CA_P2P_PORT="${CA_P2P_PORT:-4001}"; CA_P2P_BOOTSTRAP="${CA_P2P_BOOTSTRAP:-}"; CA_GUN_PEERS="${CA_GUN_PEERS:-}"
CA_NETWORK="${CA_NETWORK:-}"; SEED_HOST="${SEED_HOST:-}"

if [ "$NODE_ONLY" = 0 ]; then
  [ -n "$CA_HASHGRAPH_RID" ] && [ -n "$CA_PROFILES_RID" ] || { echo "!! set CA_HASHGRAPH_RID and CA_PROFILES_RID (rad:…)" >&2; exit 2; }
  for f in bin/ca.mjs src/*.mjs; do node --check "$f"; done
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  tar -czf "$TMP/peer.tgz" bin src rules web package.json
  scp "${SSH_OPTS[@]}" "$TMP/peer.tgz" "$OCI_HOST:/tmp/ca-peer.tgz"
fi

ssh "${SSH_OPTS[@]}" "$OCI_HOST" "NODE_ONLY=$NODE_ONLY CA_HASHGRAPH_RID='$CA_HASHGRAPH_RID' CA_PROFILES_RID='$CA_PROFILES_RID' CA_DATA_RIDS='$CA_DATA_RIDS' CA_P2P_PORT='$CA_P2P_PORT' CA_P2P_BOOTSTRAP='$CA_P2P_BOOTSTRAP' CA_GUN_PEERS='$CA_GUN_PEERS' CA_NETWORK='$CA_NETWORK' SEED_HOST='$SEED_HOST' bash -s" <<'REMOTE'
set -euo pipefail
# 1. Node 22 (shared with the gate)
N=/opt/cryptoanarchy-node22
if [ ! -x $N/bin/node ]; then
  case "$(uname -m)" in x86_64) A=x64 ;; aarch64|arm64) A=arm64 ;; *) echo "unknown arch $(uname -m)" >&2; exit 1 ;; esac
  V=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -oE "node-v22\.[0-9]+\.[0-9]+-linux-$A\.tar\.xz" | head -1)
  [ -n "$V" ] || { echo "!! could not find the Node 22 build" >&2; exit 1; }
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$V" -o "/tmp/$V"
  (cd /tmp && curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep " $V\$" | sha256sum -c -)
  sudo mkdir -p $N && sudo tar -xJf "/tmp/$V" -C $N --strip-components=1 && rm -f "/tmp/$V"
fi
echo "== node $($N/bin/node -v) in $N"
[ "$NODE_ONLY" = 1 ] && exit 0

ST=/home/radicle/.radicle/storage
for rid in "$CA_HASHGRAPH_RID" "$CA_PROFILES_RID"; do
  sudo test -d "$ST/${rid#rad:}" || { echo "!! $rid not in the Radicle storage — seed-provision.sh RIDS first" >&2; exit 1; }
done

# 2. code + optional modules
R=/opt/cryptoanarchy-peer
sudo install -d -o radicle -g radicle -m 755 $R $R/cryptoAnarchy
sudo -u radicle tar -xzf /tmp/ca-peer.tgz -C $R/cryptoAnarchy && rm -f /tmp/ca-peer.tgz
(cd $R/cryptoAnarchy && sudo -u radicle env PATH="$N/bin:$PATH" HOME=/home/radicle npm install --omit=dev --no-audit --no-fund --loglevel=error) \
  || echo "!! npm install failed — the peer still runs, without the live tiers whose modules are missing"

# 3. data repos: working-tree clones of the Radicle storage (the catalog)
for pair in $CA_DATA_RIDS; do
  name="${pair%%=*}"; rid="${pair#*=}"; src="$ST/${rid#rad:}"
  sudo test -d "$src" || { echo "   skip $name: $rid not in the storage"; continue; }
  if [ ! -d "$R/$name/.git" ]; then sudo -u radicle git -c safe.directory='*' clone -q "$src" "$R/$name" && echo "   cloned $name"
  else echo "   have $name"; fi
done

# 4. service
P2P_LINE="Environment=CA_P2P_PORT=$CA_P2P_PORT"
EXTRA=""
[ -n "$CA_P2P_BOOTSTRAP" ] && EXTRA+="Environment=CA_P2P_BOOTSTRAP=$CA_P2P_BOOTSTRAP"$'\n'
[ -n "$CA_GUN_PEERS" ] && EXTRA+="Environment=CA_GUN_PEERS=$CA_GUN_PEERS"$'\n'
[ -n "$CA_NETWORK" ] && EXTRA+="Environment=CA_NETWORK=$CA_NETWORK"$'\n'
[ -n "$SEED_HOST" ] && EXTRA+="Environment=CA_NOSTR_FAST_RELAYS=wss://$SEED_HOST/nostr"$'\n'
PULLS=""
for pair in $CA_DATA_RIDS; do PULLS+="ExecStartPre=-/usr/bin/git -c safe.directory=* -C $R/${pair%%=*} pull -q --ff-only"$'\n'; done
sudo tee /etc/systemd/system/cryptoanarchy-peer.service >/dev/null <<UNIT
[Unit]
Description=cryptoAnarchy always-on peer (headless ca serve: HashGraph holder, live tiers, read API on 127.0.0.1:7457)
After=network-online.target radicle-node.service
Wants=network-online.target

[Service]
User=radicle
Environment=HOME=/home/radicle
Environment=CA_HOME=/var/lib/cryptoanarchy-peer
Environment=CA_ROOT=$R
Environment=CA_HOST=127.0.0.1
Environment=CA_PORT=7457
Environment=CA_HASHGRAPH_RID=$CA_HASHGRAPH_RID
Environment=CA_HASHGRAPH_DIR=$ST/${CA_HASHGRAPH_RID#rad:}
Environment=CA_PROFILES_RID=$CA_PROFILES_RID
Environment=CA_LLM_BIG_URL=http://127.0.0.1:8096
Environment=GIT_CONFIG_COUNT=1
Environment=GIT_CONFIG_KEY_0=safe.directory
Environment=GIT_CONFIG_VALUE_0=*
$P2P_LINE
$EXTRA$PULLS
StateDirectory=cryptoanarchy-peer
WorkingDirectory=$R/cryptoAnarchy
ExecStart=$N/bin/node $R/cryptoAnarchy/bin/ca.mjs serve
Restart=always
RestartSec=5
Nice=5
MemoryMax=1G
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$R

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now cryptoanarchy-peer.service
sudo systemctl restart cryptoanarchy-peer.service
for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:7457/api/state >/dev/null 2>&1 && break; sleep 1; done
if curl -fsS http://127.0.0.1:7457/api/state >/dev/null 2>&1; then
  echo "== peer → /api/state ok; its id: $(curl -fsS http://127.0.0.1:7457/api/me | $N/bin/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).id||JSON.parse(s).me?.id||"?")}catch{console.log("?")}})')"
  curl -fsS http://127.0.0.1:7457/api/llm 2>/dev/null | head -c 300; echo
else
  echo "!! peer not answering"; sudo journalctl -u cryptoanarchy-peer -n 40 --no-pager; exit 1
fi
echo "== cryptoanarchy-peer.service: $(systemctl is-active cryptoanarchy-peer)   log: sudo journalctl -u cryptoanarchy-peer -f"
echo "   public read API (after llm-gate-setup.sh): https://<host>/ca/api/state"
REMOTE
