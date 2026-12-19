#!/usr/bin/env bash
# A whole new cryptoAnarchy OCI peer from one line (user 2026-12-18: "one script that will install a new OCI with the
# setup of all used and the demo … The OCI install script should have 8B and 1B setted up as well. I want to set the
# link to the OCI and then the script to do it all via ssh"; 2026-12-19: "update … install-oci.sh … to do it all").
# From WSL, in the cryptoAnarchy root:
#
#   bash infra/oci/install-oci.sh                       # everything: creates the VM (terraform), then installs it all
#   bash infra/oci/install-oci.sh ubuntu@<public-ip> [--key ~/.ssh/oci]   # a VM you made in the console: installs it all
#   options: [--no-demo] [--no-big] [--dry-run] [--region eu-frankfurt-1] [--upstream NID@host:port|none] [new-seed.sh options]
#
# Before (once, the Firebase install page shows it with pictures-in-words): an OCI Always Free account, and its API key
# in ~/.oci/config (console: profile icon → My profile → API keys → Add API key → Generate API key pair → Add → paste
# the snippet). Without a host the script then:
#   0. installs the Terraform CLI if missing (HashiCorp's apt repo, sudo), makes the ssh key
#      infra/oci/terraform/keys/oci_seeder if missing, writes infra/oci/terraform/terraform.tfvars from ~/.oci/config,
#      and creates the VM: A1.Flex 4 OCPU / 24 GB, Ubuntu 22.04, 50 GB, its VCN with 22, 80, 443, 8776, 4001 open —
#      on "Out of host capacity" it tries the region's next availability domain (--tf-rounds N: N passes, 10 min apart)
#   then, over ssh (key: --key, else infra/oci/terraform/keys/oci_seeder, ~/.ssh/id_ed25519, ~/.ssh/id_rsa):
#   1. new-seed.sh with the 8 repos of tools/publish/rids.json: Radicle 1.10.3 seed + radicle-httpd + Caddy TLS +
#      firewall (seed-provision.sh), the repos fetched first from the current seed (--upstream; none = by gossip),
#      the 1.7B on :8095 AND the 8B on :8096 (llm-setup.sh --public --big; below 20 GB this stops, unless --no-big),
#      Node 22 + the always-on peer (peer-setup.sh), the LLM gate :8099 for /llm, /llm-big, /ca (llm-gate-setup.sh),
#      the Nostr fast relay /nostr (bus-relay-deploy.sh)
#   2. demo-setup.sh: the demo everybody plays, read-only, at https://demo.<ip-dashed>.sslip.io (--no-demo: not)
#   3. prints the client settings (CA_OCI_HOST …) and the checks
# Refuses the running chaosD6 VM (92.5.138.121). Idempotent: run it again to update the code, the demo and the units
# (terraform keeps the same VM: its state is in infra/oci/terraform/).
set -euo pipefail
cd "$(dirname "$0")/../.."

CURRENT_SEED="z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT@92-5-138-121.sslip.io:8776"
HOSTSPEC=""; KEY=""; DEMO=1; DRY=0; BIG=1; UPSTREAM="$CURRENT_SEED"; REGION=""; ROUNDS=1; PASS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY="$2"; shift ;;
    --no-demo) DEMO=0 ;;
    --no-big) BIG=0; PASS+=(--no-big) ;;
    --no-llm) echo "the OCI peer always gets its models here (the 1.7B and the 8B): drop --no-llm" >&2; exit 2 ;;
    --dry-run) DRY=1; PASS+=(--dry-run) ;;
    --terraform) ;;   # the default without a host
    --upstream) UPSTREAM="$2"; shift ;;
    --region) REGION="$2"; shift ;;
    --tf-rounds) ROUNDS="$2"; shift ;;
    --force-caddy|--no-peer|--no-gate|--no-relay) PASS+=("$1") ;;
    --hostname|--alias|--email|--p2p-port) PASS+=("$1" "$2"); shift ;;
    -h|--help) sed -n '2,29p' "$0"; exit 0 ;;
    -*) echo "unknown option $1 (--help)" >&2; exit 2 ;;
    *) HOSTSPEC="$1" ;;
  esac
  shift
done
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
if [ -n "$HOSTSPEC" ]; then case "$HOSTSPEC" in *@*) ;; *) HOSTSPEC="ubuntu@$HOSTSPEC" ;; esac; fi
case "$HOSTSPEC" in *@92.5.138.121|*@92-5-138-121.sslip.io) echo "refusing: $HOSTSPEC is the running chaosD6 node" >&2; exit 2 ;; esac
command -v node >/dev/null || { echo "node is needed here (it reads tools/publish/rids.json): run the WSL install first" >&2; exit 2; }
SSH_OPTS=(-o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)

# ---- 0. no host: make the VM with terraform
TFD=infra/oci/terraform
if [ -z "$HOSTSPEC" ]; then
  say "0. the VM (terraform, in $TFD)"
  # the API key (the user's own: made in the console, never by this script)
  CFG="$HOME/.oci/config"
  if [ ! -f "$CFG" ] || ! grep -q '^tenancy=' "$CFG"; then
    cat >&2 <<'HOW'
!! no OCI API key yet (~/.oci/config). No account yet: https://signup.oraclecloud.com/ (Always Free).
   Then once, in the OCI console of your Always Free account:
   1. profile icon (top right) → My profile → API keys → Add API key
   2. "Generate API key pair" → Download private key → save it as ~/.oci/oci_api_key.pem   (chmod 600 ~/.oci/oci_api_key.pem)
   3. Add → the "Configuration file preview" snippet: copy it into ~/.oci/config and set  key_file=~/.oci/oci_api_key.pem
   then run this again. (The steps with more words: https://dimensions-4e9ae.web.app/crypto-anarchy/install)
HOW
    exit 2
  fi
  KF="$(sed -n 's/^key_file *= *//p' "$CFG" | head -1)"; KF="${KF/#\~/$HOME}"
  [ -f "$KF" ] || { echo "!! ~/.oci/config names key_file=$KF, which is not there (the private key you downloaded)" >&2; exit 2; }
  TENANCY="$(sed -n 's/^tenancy *= *//p' "$CFG" | head -1)"
  [ -n "$REGION" ] || REGION="$(sed -n 's/^region *= *//p' "$CFG" | head -1)"
  [ -n "$REGION" ] || { echo "!! no region in ~/.oci/config: pass --region <your home region>" >&2; exit 2; }
  # the API key, checked before terraform (its "401-NotAuthenticated, Failed to verify the HTTP(S) Signature" says
  # nothing about why): a private key, its fingerprint the one in the config, and this machine's clock right
  grep -q 'PRIVATE KEY' "$KF" || { echo "!! $KF is not a private key (the one from \"Download private key\", not the public one)" >&2; exit 2; }
  FP_CFG="$(sed -n 's/^fingerprint *= *//p' "$CFG" | head -1 | tr -d ' ')"
  FP_KEY="$(openssl rsa -pubout -outform DER -in "$KF" 2>/dev/null | openssl md5 -c | sed 's/^.*= *//')"
  if [ -n "$FP_KEY" ] && [ "$FP_CFG" != "$FP_KEY" ]; then
    echo "!! the fingerprint in ~/.oci/config ($FP_CFG) is not the one of $KF ($FP_KEY):" >&2
    echo "   the config preview belongs to another key. In the console (My profile → API keys) find the key with" >&2
    echo "   fingerprint $FP_KEY — or add this key again and paste ITS preview into ~/.oci/config" >&2
    exit 2
  fi
  OCI_DATE="$(curl -sI -m 15 "https://identity.$REGION.oci.oraclecloud.com/" | sed -n 's/^[Dd]ate: *//p' | tr -d '\r')"
  if [ -n "$OCI_DATE" ]; then
    SKEW=$(( $(date -u +%s) - $(date -u -d "$OCI_DATE" +%s) )); SKEW=${SKEW#-}
    if [ "$SKEW" -gt 120 ]; then
      echo "!! this machine's clock is ${SKEW}s off Oracle's (OCI refuses signatures more than ~5 min off). In WSL after a sleep:" >&2
      echo "   sudo hwclock -s     (or in Windows PowerShell: wsl --shutdown, then open Ubuntu again)" >&2
      exit 2
    fi
  fi
  echo "API key: fingerprint $FP_KEY matches ~/.oci/config · clock ok · region $REGION"
  # the Terraform CLI
  if ! command -v terraform >/dev/null; then
    echo "installing the Terraform CLI (HashiCorp's apt repository; sudo)"
    sudo apt-get install -y -qq gnupg lsb-release wget >/dev/null
    wget -qO- https://apt.releases.hashicorp.com/gpg | sudo gpg --dearmor --yes -o /usr/share/keyrings/hashicorp.gpg
    echo "deb [signed-by=/usr/share/keyrings/hashicorp.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/hashicorp.list >/dev/null
    sudo apt-get update -qq && sudo apt-get install -y -qq terraform
  fi
  terraform version | head -1
  # the ssh key of the VM (yours, made here once; terraform puts its public half on the VM)
  if [ ! -f "$TFD/keys/oci_seeder" ]; then
    mkdir -p "$TFD/keys"; ssh-keygen -q -t ed25519 -f "$TFD/keys/oci_seeder" -N '' -C cryptoanarchy-oci-peer
    echo "ssh key: $TFD/keys/oci_seeder (keep it: it is how you reach the VM)"
  fi
  if [ ! -f "$TFD/terraform.tfvars" ]; then
    printf 'compartment_ocid = "%s"\nssh_public_key   = "%s"\nregion           = "%s"\n' "$TENANCY" "$(cat "$TFD/keys/oci_seeder.pub")" "$REGION" > "$TFD/terraform.tfvars"
    echo "wrote $TFD/terraform.tfvars (tenancy and region from ~/.oci/config)"
  fi
  (cd "$TFD" && { [ -d .terraform ] || terraform init -input=false >/dev/null; })
  if [ "$DRY" = 1 ]; then (cd "$TFD" && terraform plan -input=false); echo "[dry-run] then: the VM's install over ssh"; exit 0; fi
  # the free A1 is often out of capacity in one availability domain: try the others (a made VM keeps its own)
  if (cd "$TFD" && terraform state list 2>/dev/null | grep -q oci_core_instance.seeder); then
    (cd "$TFD" && terraform apply -input=false -auto-approve >/dev/null)
  else
    made=0
    for round in $(seq 1 "$ROUNDS"); do
      for ad in 0 1 2; do
        echo "creating the VM in availability domain $((ad + 1)) (round $round/$ROUNDS)…"
        if (cd "$TFD" && terraform apply -input=false -auto-approve -var "ad_index=$ad" > /tmp/ca-tf.log 2>&1); then
          grep -q '^ad_index' "$TFD/terraform.tfvars" || echo "ad_index         = $ad" >> "$TFD/terraform.tfvars"
          made=1; break 2
        fi
        if grep -qi 'out of host capacity\|OutOfCapacity' /tmp/ca-tf.log; then echo "   out of capacity there"
        elif grep -qi 'LimitExceeded\|QuotaExceeded\|service limit' /tmp/ca-tf.log; then
          echo "!! the account's A1 limit is used up (Always Free: 4 OCPU / 24 GB in all): free some, or --no-big with a smaller shape in terraform.tfvars" >&2; tail -20 /tmp/ca-tf.log >&2; exit 1
        else echo "!! terraform failed:" >&2; tail -30 /tmp/ca-tf.log >&2; exit 1; fi
      done
      [ "$round" -lt "$ROUNDS" ] && { echo "every availability domain is full now: again in 10 minutes"; sleep 600; }
    done
    [ "$made" = 1 ] || { echo "!! out of capacity everywhere in $REGION now: run this again later (or --tf-rounds 12: tries for 2 hours)" >&2; exit 1; }
  fi
  IP="$(cd "$TFD" && terraform output -raw public_ip)"
  HOSTSPEC="ubuntu@$IP"; [ -n "$KEY" ] || KEY="$TFD/keys/oci_seeder"
  echo "the VM: $IP — waiting for ssh (the first boot takes a few minutes)"
  for _ in $(seq 1 60); do ssh -i "$KEY" "${SSH_OPTS[@]}" "$HOSTSPEC" 'cloud-init status --wait >/dev/null 2>&1; true' 2>/dev/null && break; sleep 10; done
fi
case "$HOSTSPEC" in *@92.5.138.121|*@92-5-138-121.sslip.io) echo "refusing: $HOSTSPEC is the running chaosD6 node" >&2; exit 2 ;; esac
if [ -z "$KEY" ]; then for k in "$TFD/keys/oci_seeder" "$HOME/.ssh/id_ed25519" "$HOME/.ssh/id_rsa"; do [ -f "$k" ] && { KEY="$k"; break; }; done; fi
[ -n "$KEY" ] && [ -f "$KEY" ] || { echo "no ssh private key: pass --key ~/.ssh/<the key you gave the VM>" >&2; exit 2; }
PASS+=(--host "$HOSTSPEC" --key "$KEY" --upstream "$UPSTREAM")

# the 8 repos, from the one list every tool uses
eval "$(node -e '
  const r = require("./tools/publish/rids.json");
  const q = (s) => JSON.stringify(s);
  const data = ["cryptoAnarchy-Goods", "cryptoAnarchy-Services", "cryptoAnarchy-Infrastructure", "cryptoAnarchy-Industry", "cryptoAnarchy-Projects"];
  console.log(`RIDS=${q(Object.values(r).join(" "))}`);
  console.log(`PROFILES_RID=${q(r["cryptoAnarchy-Profiles"])}`);
  console.log(`HASHGRAPH_RID=${q(r["cryptoAnarchy-HashGraph"])}`);
  console.log(`DATA_RIDS=${q(data.map(n => `${n}=${r[n]}`).join(" "))}`);')"
say "1. $HOSTSPEC — the 8 repos: $RIDS"

# the 8B is part of it: check the shape before anything is installed (new-seed.sh would only skip it)
if [ "$BIG" = 1 ] && [ "$DRY" = 0 ]; then
  MEM_GB="$(ssh -i "$KEY" "${SSH_OPTS[@]}" "$HOSTSPEC" "free -g | awk '/Mem:/{print \$2}'")" \
    || { echo "!! cannot ssh to $HOSTSPEC with $KEY" >&2; exit 1; }
  if [ "${MEM_GB:-0}" -lt 20 ]; then
    echo "!! $HOSTSPEC has ${MEM_GB} GB: the 8B needs the A1.Flex 4 OCPU / 24 GB shape. Resize it in the OCI console, or run with --no-big (only the 1.7B)" >&2
    exit 1
  fi
  echo "$HOSTSPEC: ${MEM_GB} GB — the 1.7B and the 8B"
fi

bash infra/oci/new-seed.sh --rids "$RIDS" --profiles-rid "$PROFILES_RID" --hashgraph-rid "$HASHGRAPH_RID" --data-rids "$DATA_RIDS" "${PASS[@]}"
[ "$DRY" = 1 ] && { [ "$DEMO" = 1 ] && echo "[dry-run] then: infra/oci/demo-setup.sh (read-only demo at https://demo.<host>)"; exit 0; }

if [ "$DEMO" = 1 ]; then
  PUB_HOST="$(ssh -i "$KEY" "${SSH_OPTS[@]}" "$HOSTSPEC" 'sudo cat /home/radicle/seeder.json' | python3 -c 'import json,sys; print(json.load(sys.stdin)["hostname"])')"
  say "2. the public demo (infra/oci/demo-setup.sh) → https://demo.$PUB_HOST"
  SSH_KEY="$KEY" OCI_HOST="$HOSTSPEC" SEED_HOST="$PUB_HOST" bash infra/oci/demo-setup.sh
  echo "   the demo, read-only: https://demo.$PUB_HOST"
fi
say "done — $HOSTSPEC (ssh -i $KEY $HOSTSPEC); the client settings are above (CA_OCI_HOST=…)"
