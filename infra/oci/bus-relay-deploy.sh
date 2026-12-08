#!/usr/bin/env bash
# bus-relay-deploy.sh — put the cryptoAnarchy bus relay (infra/oci/bus-relay.mjs, copied from chaosD6; relays both the
# chaosd6: and cryptoanarchy: d-tags of kind 29517) on an OCI peer, behind Caddy at wss://<SEED_HOST>/nostr.
# Clients list that URL first (src/nostr-bus.mjs FAST_RELAYS / CA_NOSTR_FAST_RELAYS) and still send every item to the
# public relays, so while this relay is not deployed or is down nothing changes. DRY RUN by default.
#
# What --apply does on the VM:
#   1. copies bus-relay.mjs + a `ws` module (WS_DIR) to /opt/cryptoanarchy-bus (old file kept as *.bak-<time>);
#   2. Node: uses the VM's `node` when it is >= 18, else downloads the official Node 22 build for the VM's
#      architecture to /opt/cryptoanarchy-bus/node (nothing installed system-wide);
#   3. a system user `cabus` and the unit cryptoanarchy-bus.service (127.0.0.1:7447 only, Restart=always);
#   4. Caddy: a `handle /nostr* { reverse_proxy 127.0.0.1:7447 }` block at the top of the $SEED_HOST site block
#      (any layout inside it; marker-guarded, so a re-run does not add it twice), `caddy validate` before the reload — on a failed
#      validation the old Caddyfile is put back;
#   5. checks: the relay's health on the VM and through the public URL.
# Never touches radicle, the other services, the firewall (443 is open already), or any key; never prints a secret.
#
# Usage (from WSL):
#   bash infra/oci/bus-relay-deploy.sh            # dry run: prints the plan + the remote script
#   bash infra/oci/bus-relay-deploy.sh --apply    # does it (the user runs this; SSH key needed)
# Env: SSH_KEY (~/.ssh/id_rsa), OCI_HOST (ubuntu@<ip>, required), SEED_HOST (<ip-dashed>.sslip.io, required),
#      WS_DIR (a node_modules/ws directory: ./node_modules/ws, else the chaosD6 checkout's game/node_modules/ws)
# Rollback (on the VM): sudo systemctl disable --now cryptoanarchy-bus; sudo cp /etc/caddy/Caddyfile.bak-<time>
#   /etc/caddy/Caddyfile; sudo systemctl reload caddy. Clients then simply use the public relays.
set -euo pipefail

APPLY=0
for a in "$@"; do
  case "$a" in
    --apply) APPLY=1 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "unknown argument: $a (use --apply, or nothing for a dry run)" >&2; exit 2 ;;
  esac
done

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WS_DIR="${WS_DIR:-}"
for d in "$ROOT/node_modules/ws" "$ROOT/../../repo_radicle_clone2/chaosD6/game/node_modules/ws"; do if [ -z "$WS_DIR" ] && [ -d "$d" ]; then WS_DIR="$d"; fi; done
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
OCI_HOST="${OCI_HOST:?set OCI_HOST=ubuntu@<ip> of the peer}"
SEED_HOST="${SEED_HOST:?set SEED_HOST to its public hostname, e.g. <ip-dashed>.sslip.io}"
NODE="${NODE:-$(ls -d "$HOME"/.nvm/versions/node/v2*/bin/node 2>/dev/null | tail -1 || command -v node)}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

[ -f "$ROOT/infra/oci/bus-relay.mjs" ] || { echo "missing $ROOT/infra/oci/bus-relay.mjs" >&2; exit 1; }
[ -n "$WS_DIR" ] && [ -d "$WS_DIR" ] || { echo "no ws module — npm install ws (in cryptoAnarchy/) or set WS_DIR" >&2; exit 1; }
"$NODE" --check "$ROOT/infra/oci/bus-relay.mjs"

STAMP="$(date +%Y%m%d-%H%M%S)"
read -r -d '' REMOTE <<EOF || true
set -euo pipefail
STAMP=$STAMP
D=/opt/cryptoanarchy-bus
echo "== files"
sudo mkdir -p \$D/node_modules
[ -f \$D/bus-relay.mjs ] && sudo cp \$D/bus-relay.mjs \$D/bus-relay.mjs.bak-\$STAMP || true
sudo rm -rf \$D/node_modules/ws
sudo tar -xzf /tmp/cryptoanarchy-bus.tgz -C \$D
rm -f /tmp/cryptoanarchy-bus.tgz
echo "== node"
NODEBIN=""
if command -v node >/dev/null && [ "\$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ]; then NODEBIN="\$(command -v node)";
elif [ -x \$D/node/bin/node ]; then NODEBIN=\$D/node/bin/node;
else
  case "\$(uname -m)" in x86_64) A=x64 ;; aarch64|arm64) A=arm64 ;; *) echo "unknown arch \$(uname -m)" >&2; exit 1 ;; esac
  V=\$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -oE "node-v22\\.[0-9]+\\.[0-9]+-linux-\$A\\.tar\\.xz" | head -1)
  [ -n "\$V" ] || { echo "could not find the Node 22 build" >&2; exit 1; }
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/\$V" -o /tmp/\$V
  (cd /tmp && curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep " \$V\\\$" | sha256sum -c -)
  sudo mkdir -p \$D/node && sudo tar -xJf /tmp/\$V -C \$D/node --strip-components=1 && rm -f /tmp/\$V
  NODEBIN=\$D/node/bin/node
fi
echo "node \$NODEBIN \$(\$NODEBIN -v)"
\$NODEBIN --check \$D/bus-relay.mjs
echo "== service"
id cabus >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin cabus
sudo tee /etc/systemd/system/cryptoanarchy-bus.service >/dev/null <<UNIT
[Unit]
Description=cryptoAnarchy bus relay (Nostr kind 29517, d-tags chaosd6: + cryptoanarchy:, behind Caddy /nostr)
After=network.target
[Service]
User=cabus
Environment=BUS_RELAY_HOST=127.0.0.1
Environment=BUS_RELAY_PORT=7447
ExecStart=\$NODEBIN \$D/bus-relay.mjs
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
MemoryMax=256M
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable cryptoanarchy-bus.service >/dev/null
sudo systemctl restart cryptoanarchy-bus.service
sleep 1
systemctl is-active cryptoanarchy-bus.service
echo "== caddy"
echo "caddy runs: \$(systemctl cat caddy 2>/dev/null | grep -m1 '^ExecStart=[^ ]' || echo '?')"
# outline of the config (block / import / route lines only; anything hash-like masked)
for f in \$(sudo find /etc/caddy -maxdepth 3 -type f ! -name '*.bak-*' 2>/dev/null); do
  echo "-- \$f"; sudo grep -nE '\{|\}|^[[:space:]]*(import|reverse_proxy|handle|route|file_server|root)\b' "\$f" | sed -E 's/\\\$2[aby]\\\$[^ ]+/<hash>/g' | head -40
done
if sudo grep -rqsE 'chaosd6-bus-relay|cryptoanarchy-bus-relay' /etc/caddy --exclude='*.bak-*'; then echo "route already there"; else
  # the file + line that opens the seed host's site block (any indentation, any file under /etc/caddy)
  HIT=\$(sudo grep -rnE --exclude='*.bak-*' '(^|[[:space:],/])$SEED_HOST(:443)?([[:space:],].*)?\{[[:space:]]*\$' /etc/caddy | head -1 || true)
  if [ -z "\$HIT" ]; then echo "no site block for $SEED_HOST under /etc/caddy — paste the outline above to Claude" >&2; exit 1; fi
  CF=\${HIT%%:*}; REST=\${HIT#*:}; N=\${REST%%:*}
  echo "inserting into \$CF after line \$N: \$(sudo sed -n "\${N}p" "\$CF")"
  IND=\$(sudo sed -n "\${N}p" "\$CF" | sed -E 's/^([[:space:]]*).*/\1/')
  sudo cp "\$CF" "\$CF.bak-\$STAMP"
  # a path-matched handle runs before the block's other handle / reverse_proxy routes (Caddy sorts by specificity)
  sudo sed -i "\${N}a\\\\\${IND}  # cryptoanarchy-bus-relay: the Nostr fast lane (infra/oci/bus-relay.mjs), wss://$SEED_HOST/nostr\\n\${IND}  handle /nostr* {\\n\${IND}    reverse_proxy 127.0.0.1:7447\\n\${IND}  }" "\$CF"
  if ! sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/tmp/caddy-validate.txt 2>&1; then
    sudo cp "\$CF.bak-\$STAMP" "\$CF"; echo "caddy validate failed — old file restored:" >&2; tail -3 /tmp/caddy-validate.txt >&2; exit 1
  fi
  sudo systemctl reload caddy
  echo "route added to \$CF (backup \$CF.bak-\$STAMP)"
fi
echo "== health"
curl -fsS http://127.0.0.1:7447/ && echo
curl -fsS https://$SEED_HOST/nostr && echo
EOF

echo "plan: bus relay → $OCI_HOST:/opt/cryptoanarchy-bus, service cryptoanarchy-bus (127.0.0.1:7447), Caddy wss://$SEED_HOST/nostr"
if [ "$APPLY" != 1 ]; then
  echo "--- remote script (dry run; add --apply to run it)"
  echo "$REMOTE"
  exit 0
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/pkg/node_modules"
cp "$ROOT/infra/oci/bus-relay.mjs" "$TMP/pkg/"
cp -r "$WS_DIR" "$TMP/pkg/node_modules/ws"
tar -czf "$TMP/cryptoanarchy-bus.tgz" -C "$TMP/pkg" .
scp "${SSH_OPTS[@]}" -q "$TMP/cryptoanarchy-bus.tgz" "$OCI_HOST:/tmp/cryptoanarchy-bus.tgz"
ssh "${SSH_OPTS[@]}" "$OCI_HOST" bash <<<"$REMOTE"

echo "== from here: $(curl -s -m 10 "https://$SEED_HOST/nostr" || echo 'no answer — clients keep using the public relays')"
