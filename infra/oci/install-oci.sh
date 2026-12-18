#!/usr/bin/env bash
# A whole new cryptoAnarchy OCI peer from one line (user 2026-12-18: "one script that will install a new OCI with the
# setup of all used and the demo … The OCI install script should have 8B and 1B setted up as well. I want to set the
# link to the OCI and then the script to do it all via ssh"). From WSL, in the cryptoAnarchy root:
#
#   bash infra/oci/install-oci.sh ubuntu@<public-ip> [--key ~/.ssh/oci] [--no-demo] [--dry-run] [new-seed.sh options]
#   bash infra/oci/install-oci.sh --terraform           # create the VM first (infra/oci/terraform/terraform.tfvars)
#
# Everything over ssh (key: --key, else infra/oci/terraform/keys/oci_seeder, ~/.ssh/id_ed25519, ~/.ssh/id_rsa):
#   1. new-seed.sh with the 8 repos of tools/publish/rids.json: Radicle seed + radicle-httpd + Caddy TLS + firewall
#      (seed-provision.sh), the 1.7B on :8095 AND the 8B on :8096 (llm-setup.sh --public --big; the 8B needs the
#      4 OCPU / 24 GB shape — below 20 GB this stops, unless --no-big), Node 22 + the always-on peer (peer-setup.sh),
#      the LLM gate :8099 for /llm, /llm-big, /ca (llm-gate-setup.sh), the Nostr fast relay /nostr (bus-relay-deploy.sh)
#   2. demo-setup.sh: the demo everybody plays, read-only, at https://demo.<ip-dashed>.sslip.io (--no-demo: not)
#   3. prints the client settings (CA_OCI_HOST …) and the checks
# Refuses the running chaosD6 VM (92.5.138.121). Idempotent: run it again to update the code, the demo and the units.
set -euo pipefail
cd "$(dirname "$0")/../.."

HOSTSPEC=""; KEY=""; DEMO=1; DRY=0; BIG=1; PASS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY="$2"; PASS+=(--key "$2"); shift ;;
    --no-demo) DEMO=0 ;;
    --no-big) BIG=0; PASS+=(--no-big) ;;
    --no-llm) echo "the OCI peer always gets its models here (the 1.7B and the 8B): drop --no-llm" >&2; exit 2 ;;
    --dry-run) DRY=1; PASS+=(--dry-run) ;;
    --terraform|--force-caddy|--no-peer|--no-gate|--no-relay) PASS+=("$1") ;;
    --hostname|--alias|--email|--upstream|--p2p-port) PASS+=("$1" "$2"); shift ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    -*) echo "unknown option $1 (--help)" >&2; exit 2 ;;
    *) HOSTSPEC="$1" ;;
  esac
  shift
done
if [ -n "$HOSTSPEC" ]; then case "$HOSTSPEC" in *@*) ;; *) HOSTSPEC="ubuntu@$HOSTSPEC" ;; esac; PASS+=(--host "$HOSTSPEC"); fi
case "$HOSTSPEC" in *@92.5.138.121|*@92-5-138-121.sslip.io) echo "refusing: $HOSTSPEC is the running chaosD6 node" >&2; exit 2 ;; esac
[ -n "$HOSTSPEC" ] || printf '%s\n' "${PASS[@]}" | grep -qx -- --terraform || { echo "usage: $0 ubuntu@<public-ip> (or --terraform) — --help" >&2; exit 2; }
command -v node >/dev/null || { echo "node is needed here (it reads tools/publish/rids.json)" >&2; exit 2; }

# the 8 repos, from the one list every tool uses
eval "$(node -e '
  const r = require("./tools/publish/rids.json");
  const q = (s) => JSON.stringify(s);
  const data = ["cryptoAnarchy-Goods", "cryptoAnarchy-Services", "cryptoAnarchy-Infrastructure", "cryptoAnarchy-Industry", "cryptoAnarchy-Projects"];
  console.log(`RIDS=${q(Object.values(r).join(" "))}`);
  console.log(`PROFILES_RID=${q(r["cryptoAnarchy-Profiles"])}`);
  console.log(`HASHGRAPH_RID=${q(r["cryptoAnarchy-HashGraph"])}`);
  console.log(`DATA_RIDS=${q(data.map(n => `${n}=${r[n]}`).join(" "))}`);')"
echo "== the 8 repos: $RIDS"

# the 8B is part of it: check the shape before anything is installed (new-seed.sh would only skip it)
if [ "$BIG" = 1 ] && [ "$DRY" = 0 ] && [ -n "$HOSTSPEC" ]; then
  if [ -z "$KEY" ]; then for k in infra/oci/terraform/keys/oci_seeder "$HOME/.ssh/id_ed25519" "$HOME/.ssh/id_rsa"; do [ -f "$k" ] && { KEY="$k"; break; }; done; fi
  MEM_GB="$(ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 "$HOSTSPEC" "free -g | awk '/Mem:/{print \$2}'")" \
    || { echo "!! cannot ssh to $HOSTSPEC with $KEY" >&2; exit 1; }
  if [ "${MEM_GB:-0}" -lt 20 ]; then
    echo "!! $HOSTSPEC has ${MEM_GB} GB: the 8B needs the A1.Flex 4 OCPU / 24 GB shape. Resize it in the OCI console, or run with --no-big (only the 1.7B)" >&2
    exit 1
  fi
  echo "== $HOSTSPEC: ${MEM_GB} GB — the 1.7B and the 8B"
fi

bash infra/oci/new-seed.sh --rids "$RIDS" --profiles-rid "$PROFILES_RID" --hashgraph-rid "$HASHGRAPH_RID" --data-rids "$DATA_RIDS" "${PASS[@]}"
[ "$DRY" = 1 ] && { [ "$DEMO" = 1 ] && echo "[dry-run] then: infra/oci/demo-setup.sh (read-only demo at https://demo.<host>)"; exit 0; }

if [ "$DEMO" = 1 ]; then
  # the host new-seed.sh just made (terraform: the VM it created)
  [ -n "$HOSTSPEC" ] || HOSTSPEC="ubuntu@$(cd infra/oci/terraform && terraform output -raw public_ip)"
  if [ -z "$KEY" ]; then for k in infra/oci/terraform/keys/oci_seeder "$HOME/.ssh/id_ed25519" "$HOME/.ssh/id_rsa"; do [ -f "$k" ] && { KEY="$k"; break; }; done; fi
  PUB_HOST="$(ssh -i "$KEY" -o IdentitiesOnly=yes -o ConnectTimeout=15 "$HOSTSPEC" 'sudo cat /home/radicle/seeder.json' | python3 -c 'import json,sys; print(json.load(sys.stdin)["hostname"])')"
  echo "== the public demo (infra/oci/demo-setup.sh) → https://demo.$PUB_HOST"
  SSH_KEY="$KEY" OCI_HOST="$HOSTSPEC" SEED_HOST="$PUB_HOST" bash infra/oci/demo-setup.sh
  echo "   the demo, read-only: https://demo.$PUB_HOST"
fi
