#!/usr/bin/env bash
# The public demo on a FRESH cryptoAnarchy OCI peer (user 2026-12-18: "install a new OCI with the setup of all used and
# the demo"): the demo everybody plays (the 40 people, their events) served READ-ONLY by `ca serve --demo` on
# 127.0.0.1:7470, behind its own Caddy site https://demo.<host> (sslip.io resolves demo.<ip-dashed>.sslip.io to the
# same IP; Let's Encrypt gives it its own certificate). Read-only: the served copy has no key_seed, so nobody signs
# anything as a demo person there — visitors browse every wallet, the market, the map, governance; playing stays on
# their own node (tools/desktop/wsl-install.sh, the app). Additive and idempotent; refuses the chaosD6 host.
# Needs peer-setup.sh first (Node 22 in /opt/cryptoanarchy-node22, the code and the data repos in /opt/cryptoanarchy-peer).
#
# Usage (from WSL, cryptoAnarchy root):  infra/oci/demo-setup.sh
#   SSH_KEY=…  OCI_HOST=ubuntu@<ip>  SEED_HOST=<ip-dashed>.sslip.io  DEMO_FILE=demo/demo-events.json (else downloaded)
set -euo pipefail
cd "$(dirname "$0")/../.."
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
OCI_HOST="${OCI_HOST:?set OCI_HOST=ubuntu@<ip> of the NEW peer}"
SEED_HOST="${SEED_HOST:?set SEED_HOST=<ip-dashed>.sslip.io (its public hostname)}"
case "$OCI_HOST" in *@92.5.138.121|*@92-5-138-121.sslip.io) echo "refusing: that is the running chaosD6 node" >&2; exit 2 ;; esac
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
DEMO_FILE="${DEMO_FILE:-demo/demo-events.json}"
[ -f "$DEMO_FILE" ] || bash tools/demo-fetch.sh
# the read-only copy: everything but the key seed (the demo people's keys come from it)
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
node -e 'const fs=require("fs"), d=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); delete d.key_seed; fs.writeFileSync(process.argv[2], JSON.stringify(d)); console.log(`demo: ${d.events.length} events, ${d.profiles.length} people (read-only copy)`)' "$DEMO_FILE" "$TMP/demo-public.json"
gzip -9 "$TMP/demo-public.json"
scp "${SSH_OPTS[@]}" "$TMP/demo-public.json.gz" "$OCI_HOST:/tmp/ca-demo-public.json.gz" >/dev/null

ssh "${SSH_OPTS[@]}" "$OCI_HOST" "SEED_HOST='$SEED_HOST' bash -s" <<'REMOTE'
set -euo pipefail
N=/opt/cryptoanarchy-node22 R=/opt/cryptoanarchy-peer D=/opt/cryptoanarchy-demo
[ -x $N/bin/node ] && [ -f $R/cryptoAnarchy/bin/ca.mjs ] || { echo "!! no peer here: run peer-setup.sh first" >&2; exit 1; }
sudo install -d -o radicle -g radicle -m 755 $D
gunzip -c /tmp/ca-demo-public.json.gz | sudo -u radicle tee $D/demo-public.json >/dev/null && rm -f /tmp/ca-demo-public.json.gz
sudo tee /etc/systemd/system/cryptoanarchy-demo.service >/dev/null <<UNIT
[Unit]
Description=cryptoAnarchy public demo, read-only (ca serve --demo on 127.0.0.1:7470 → https://demo.$SEED_HOST)
After=network-online.target

[Service]
User=radicle
Environment=HOME=/home/radicle
Environment=CA_HOME=/var/lib/cryptoanarchy-demo
Environment=CA_ROOT=$R
Environment=CA_HOST=127.0.0.1
Environment=CA_PORT=7470
Environment=CA_LLM_BIG_URL=0
Environment=CA_LLM_SMALL_URL=0
StateDirectory=cryptoanarchy-demo
WorkingDirectory=$R/cryptoAnarchy
ExecStart=$N/bin/node $R/cryptoAnarchy/bin/ca.mjs serve --demo $D/demo-public.json --no-sandbox-file --no-publish --no-live
Restart=always
RestartSec=5
Nice=10
MemoryMax=1G
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/cryptoanarchy-demo

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now cryptoanarchy-demo.service
sudo systemctl restart cryptoanarchy-demo.service
for _ in $(seq 1 60); do curl -fsS http://127.0.0.1:7470/api/me >/dev/null 2>&1 && break; sleep 2; done
curl -fsS http://127.0.0.1:7470/api/me >/dev/null 2>&1 || { echo "!! the demo does not answer"; sudo journalctl -u cryptoanarchy-demo -n 40 --no-pager; exit 1; }
echo "== cryptoanarchy-demo.service: $(systemctl is-active cryptoanarchy-demo)"

# its own Caddy site (the Caddyfile imports sites/*.caddy — seed-provision.sh); removed again if caddy rejects it
S=/etc/caddy/sites/cryptoanarchy-demo.caddy
sudo install -d /etc/caddy/sites
sudo tee $S >/dev/null <<CADDY
# cryptoAnarchy public demo (infra/oci/demo-setup.sh), read-only
demo.$SEED_HOST {
	encode gzip
	# nothing is signed or written here (the drafts and lookups that only read still pass)
	@write {
		method POST PUT DELETE PATCH
		path /api/act /api/onboard /api/profile /api/chat /api/chat-filter /api/gsp-branch /api/gsp-define /api/sync /api/peer/* /api/sandbox/* /api/demo/* /api/swap /api/redeem /api/pickup /api/station/* /api/courier/* /api/radicle-node /api/hashgraph/piece
	}
	respond @write "read-only demo: play on your own node (https://dimensions-4e9ae.web.app/crypto-anarchy/install)" 403
	reverse_proxy 127.0.0.1:7470
}
CADDY
if sudo caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then sudo systemctl reload caddy && echo "== caddy: https://demo.$SEED_HOST"
else sudo rm -f $S; echo "!! caddy rejected the demo site — removed it" >&2; exit 1; fi
REMOTE
sleep 5
printf '   https://demo.%s/api/me → %s\n' "$SEED_HOST" "$(curl -s -m 30 -o /dev/null -w '%{http_code}' "https://demo.$SEED_HOST/api/me" || echo fail)"
