#!/usr/bin/env bash
# Set up a FRESH always-online cryptoAnarchy peer (an OCI VM, or any Ubuntu 22.04+/24.04 server with a public IP) from
# your workstation (WSL/Linux, cryptoAnarchy root). Copied from chaosD6 infra/oci/new-seed.sh, without the game's
# content steps (rules site, asset pack, APK). Today the running chaosD6 node is reused instead (README.md, "Reuse
# now") — run this only for the NEW VM; there is no default host on purpose.
#
#   infra/oci/new-seed.sh --host ubuntu@<public-ip> --rids "rad:… rad:…" [options]
#   infra/oci/new-seed.sh --terraform --rids "…" [options]     # create the VM first (infra/oci/terraform/deploy.sh)
#
# Steps (README.md "Fresh node: install order")
#   1. preflight: ssh key, ssh reachability, sudo, memory
#   2. seed-provision.sh: radicle-node + radicle-httpd + caddy (TLS) + firewall, seeding the 8 repos --scope all
#   3. llm-setup.sh --public [--big]: llama-server 1.7B (:8095) and the 8B (:8096, needs ≥ 20 GB)
#   4. peer-setup.sh: Node 22 + the always-on `ca serve` (:7457); --no-peer → only Node 22 (the gate needs it)
#   5. llm-gate-setup.sh: the gate (:8099) in front of /llm, /llm-big, /ca
#   6. bus-relay-deploy.sh --apply: the Nostr fast relay (wss://<host>/nostr)
#   7. writes infra/oci/seeder-<host>.json and prints the client settings
#
# Options
#   --host USER@IP          the VM (required unless --terraform)
#   --key PATH              ssh private key (default infra/oci/terraform/keys/oci_seeder, ~/.ssh/id_ed25519, ~/.ssh/id_rsa)
#   --rids "rad:… …"        REQUIRED: the 8 cryptoAnarchy RIDs (rad ls on the publishing desktop)
#   --profiles-rid rad:…    the cryptoAnarchy-Profiles RID (gate + peer)
#   --hashgraph-rid rad:…   the cryptoAnarchy-HashGraph RID (peer)
#   --data-rids "Name=rad:… …"  the data repos the peer clones for its catalog (cryptoAnarchy-Goods=rad:…, …)
#   --hostname FQDN         public hostname (default <ip-dashed>.sslip.io)
#   --alias NAME            node alias (default ca-seed-<host>)
#   --email ADDR            Let's Encrypt e-mail (default admin@sslip.io)
#   --upstream NID@H:P|none seed to fetch the repos from first (default none: they arrive by gossip)
#   --p2p-port N            libp2p port of the peer (default 4001; 0 = no libp2p listener opened)
#   --no-llm | --no-big     skip both models | only the 1.7B
#   --no-peer | --no-gate | --no-relay   skip that step
#   --force-caddy           rewrite the caddy site even if the VM already has one
#   --dry-run               print the plan, change nothing
set -euo pipefail
cd "$(dirname "$0")/../.."

HOSTSPEC=""; KEY=""; HOSTNAME_ARG=""; ALIAS_ARG=""; EMAIL="admin@sslip.io"; UPSTREAM="none"
RIDS=""; PROFILES_RID=""; HASHGRAPH_RID=""; DATA_RIDS=""; P2P_PORT=4001
LLM=1; BIG=1; PEER=1; GATE=1; RELAY=1; FORCE_CADDY=0; DRY=0; TF=0
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOSTSPEC="$2"; shift ;;
    --key) KEY="$2"; shift ;;
    --rids) RIDS="$2"; shift ;;
    --profiles-rid) PROFILES_RID="$2"; shift ;;
    --hashgraph-rid) HASHGRAPH_RID="$2"; shift ;;
    --data-rids) DATA_RIDS="$2"; shift ;;
    --hostname) HOSTNAME_ARG="$2"; shift ;;
    --alias) ALIAS_ARG="$2"; shift ;;
    --email) EMAIL="$2"; shift ;;
    --upstream) UPSTREAM="$2"; shift ;;
    --p2p-port) P2P_PORT="$2"; shift ;;
    --no-llm) LLM=0; BIG=0 ;;
    --no-big) BIG=0 ;;
    --no-peer) PEER=0 ;;
    --no-gate) GATE=0 ;;
    --no-relay) RELAY=0 ;;
    --force-caddy) FORCE_CADDY=1 ;;
    --terraform) TF=1 ;;
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,37p' "$0"; exit 0 ;;
    *) echo "unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$RIDS" ] || { echo "--rids \"rad:… rad:…\" is required (the 8 cryptoAnarchy repos)" >&2; exit 2; }
[ "$GATE" = 0 ] || [ -n "$PROFILES_RID" ] || { echo "--profiles-rid is required for the gate (or --no-gate)" >&2; exit 2; }
[ "$PEER" = 0 ] || { [ -n "$PROFILES_RID" ] && [ -n "$HASHGRAPH_RID" ]; } || { echo "--profiles-rid and --hashgraph-rid are required for the peer (or --no-peer)" >&2; exit 2; }
[ "$GATE" = 0 ] || [ "$LLM" = 1 ] || { echo "the gate needs the models (llm-setup.sh --public): drop --no-llm or add --no-gate" >&2; exit 2; }
[ "$P2P_PORT" = 0 ] && P2P_PORT=""

# ------------------------------------------------------------------ 0. key + host
if [ -z "$KEY" ]; then
  for k in infra/oci/terraform/keys/oci_seeder "$HOME/.ssh/id_ed25519" "$HOME/.ssh/id_rsa"; do [ -f "$k" ] && { KEY="$k"; break; }; done
fi
[ -n "$KEY" ] && [ -f "$KEY" ] || { echo "no ssh private key — pass --key (generate one: ssh-keygen -t ed25519 -f infra/oci/terraform/keys/oci_seeder -N '')" >&2; exit 2; }
chmod 600 "$KEY" 2>/dev/null || true

if [ "$TF" = 1 ]; then
  command -v terraform >/dev/null || { echo "terraform not installed" >&2; exit 2; }
  [ -f infra/oci/terraform/terraform.tfvars ] || { echo "create infra/oci/terraform/terraform.tfvars from terraform.tfvars.example first" >&2; exit 2; }
  if [ "$DRY" = 1 ]; then echo "[dry-run] would run: infra/oci/terraform/deploy.sh init && infra/oci/terraform/deploy.sh apply"
  else
    bash infra/oci/terraform/deploy.sh init
    bash infra/oci/terraform/deploy.sh apply
    HOSTSPEC="ubuntu@$(cd infra/oci/terraform && terraform output -raw public_ip)"
    echo "VM created: $HOSTSPEC — waiting 90 s for cloud-init/sshd"; sleep 90
  fi
fi
[ -n "$HOSTSPEC" ] || { echo "--host USER@IP is required (or --terraform)" >&2; exit 2; }
case "$HOSTSPEC" in *@*) ;; *) HOSTSPEC="ubuntu@$HOSTSPEC" ;; esac
case "$HOSTSPEC" in
  *@92.5.138.121|*@92-5-138-121.sslip.io) echo "refusing: $HOSTSPEC is the running chaosD6 node — reuse it by hand (README.md \"Reuse now\")" >&2; exit 2 ;;
esac
SSH_OPTS=(-i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -o ServerAliveInterval=30)
rsh() { ssh "${SSH_OPTS[@]}" "$HOSTSPEC" "$@"; }

echo "== plan"
echo "   vm $HOSTSPEC  key $KEY  hostname ${HOSTNAME_ARG:-<ip>.sslip.io}  upstream $UPSTREAM  p2p ${P2P_PORT:-off}"
echo "   repos: $RIDS"
echo "   llm: $LLM (8B: $BIG)  peer: $PEER  gate: $GATE  relay: $RELAY"
if [ "$DRY" = 1 ]; then echo "[dry-run] nothing changed"; exit 0; fi

# ------------------------------------------------------------------ 1. preflight
echo "== preflight"
MEM_GB="$(rsh 'set -e; . /etc/os-release; echo "   $PRETTY_NAME $(uname -m), $(nproc) cpu" >&2; sudo -n true || exit 1; free -g | awk "/Mem:/{print \$2}"')" \
  || { echo "!! cannot ssh/sudo to $HOSTSPEC with $KEY" >&2; exit 1; }
echo "   ${MEM_GB} GB"
if [ "$BIG" = 1 ] && [ "${MEM_GB:-0}" -lt 20 ]; then echo "   < 20 GB: skipping the 8B (resize to A1.Flex 4 OCPU / 24 GB, then llm-setup.sh --public --big)"; BIG=0; fi

# ------------------------------------------------------------------ 2. provision
echo "== provision (infra/oci/seed-provision.sh on the VM — takes a few minutes)"
scp "${SSH_OPTS[@]}" infra/oci/seed-provision.sh "$HOSTSPEC:/tmp/seed-provision.sh" >/dev/null
rsh "HOST='$HOSTNAME_ARG' ALIAS='$ALIAS_ARG' ACME_EMAIL='$EMAIL' UPSTREAM='$UPSTREAM' RIDS='$RIDS' P2P_PORT='$P2P_PORT' FORCE_CADDY='$FORCE_CADDY' bash /tmp/seed-provision.sh"
SEED_JSON="$(rsh 'sudo cat /home/radicle/seeder.json')"
PUB_HOST="$(printf '%s' "$SEED_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["hostname"])')"
NID="$(printf '%s' "$SEED_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["nid"])')"
OUT="infra/oci/seeder-$PUB_HOST.json"
printf '%s\n' "$SEED_JSON" > "$OUT"
echo "   saved $OUT"

# ------------------------------------------------------------------ 3.–6. services (the separate scripts)
export SSH_KEY="$KEY" OCI_HOST="$HOSTSPEC"
if [ "$LLM" = 1 ]; then
  echo "== llama-server (infra/oci/llm-setup.sh --public$([ "$BIG" = 1 ] && echo ' --big'))"
  bash infra/oci/llm-setup.sh --public $([ "$BIG" = 1 ] && echo --big)
fi
if [ "$PEER" = 1 ]; then
  echo "== always-on peer (infra/oci/peer-setup.sh)"
  CA_HASHGRAPH_RID="$HASHGRAPH_RID" CA_PROFILES_RID="$PROFILES_RID" CA_DATA_RIDS="$DATA_RIDS" CA_P2P_PORT="${P2P_PORT:-0}" SEED_HOST="$PUB_HOST" \
    bash infra/oci/peer-setup.sh
elif [ "$GATE" = 1 ]; then
  bash infra/oci/peer-setup.sh --node-only
fi
if [ "$GATE" = 1 ]; then
  echo "== LLM gate (infra/oci/llm-gate-setup.sh)"
  CA_PROFILES_RID="$PROFILES_RID" bash infra/oci/llm-gate-setup.sh
fi
if [ "$RELAY" = 1 ]; then
  echo "== Nostr fast relay (infra/oci/bus-relay-deploy.sh --apply)"
  SEED_HOST="$PUB_HOST" bash infra/oci/bus-relay-deploy.sh --apply
fi

# ------------------------------------------------------------------ 7. checks + wiring
echo "== checks from here (Let's Encrypt may need a minute on the first run)"
sleep 5
for p in /api/v1 /api/v1/repos /downloads/ /llm/health /llm-big/health /ca/api/state /nostr; do
  printf '   %-16s %s\n' "$p" "$(curl -s -m 20 -o /dev/null -w '%{http_code}' "https://$PUB_HOST$p" || echo fail)"
done
printf '   gossip %-9s %s\n' "8776" "$( (exec 3<>"/dev/tcp/${HOSTSPEC#*@}/8776") 2>/dev/null && echo open || echo 'CLOSED (cloud firewall / security list?)')"
[ -n "$P2P_PORT" ] && printf '   libp2p %-9s %s\n' "$P2P_PORT" "$( (exec 3<>"/dev/tcp/${HOSTSPEC#*@}/$P2P_PORT") 2>/dev/null && echo open || echo 'CLOSED (security list / peer not listening?)')"

cat <<EOF

============================================================================
NEW PEER: $NID@$PUB_HOST:8776      api https://$PUB_HOST/      (saved in $OUT)

Desktops / phones (README.md "Client settings"):
  CA_OCI_HOST=$PUB_HOST                    (oci-auth.mjs → https://$PUB_HOST/llm-big)
  CA_NOSTR_FAST_RELAYS=wss://$PUB_HOST/nostr
  rad: preferredSeeds / node.connect += $NID@$PUB_HOST:8776
  libp2p bootstrap: sudo journalctl -u cryptoanarchy-peer | grep -m1 /p2p/   → CA_P2P_BOOTSTRAP
Master key (desktop <home>/llm.json big_key): ssh $HOSTSPEC sudo cat /etc/cryptoanarchy-llm/api-key
Publish to it:  rad sync --announce <rid> --seed $NID --replicas 1
============================================================================
EOF
