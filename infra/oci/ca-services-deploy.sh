#!/usr/bin/env bash
# ca-services-deploy.sh — cryptoAnarchy's OWN services on an OCI peer that may also run chaosD6, side by side and
# strictly additive (no chaosD6 file, unit, user or key is changed):
#   cryptoanarchy-llm-gate.service  127.0.0.1:8099  infra/oci/llm-gate.mjs (X-CA-Device, domain cryptoanarchy-oci/1,
#                                                   cryptoAnarchy-Profiles persons only, its own master key)
#   cryptoanarchy-bus.service       127.0.0.1:7448  infra/oci/bus-relay.mjs (Nostr kind 29518, d-tags cryptoanarchy: only)
#   /etc/caddy/sites/cryptoanarchy.caddy           its own site ca.<ip-dashed>.sslip.io (own TLS certificate):
#                                                   /llm, /llm-big, /ca → :8099   /nostr → :7448
# Upstream models: the llama-servers already on the node (:8095 1.7B, :8096 8B). The gate sends them THEIR key, a
# read-only copy of LLM_KEY_SRC into /etc/cryptoanarchy-llm/upstream-key; clients never see it. If the owner of the
# llama-servers rotates their key, re-run this script.
# System user `cryptoanarchy`; files in /opt/cryptoanarchy-llm-gate, /opt/cryptoanarchy-bus, /etc/cryptoanarchy-llm.
# Idempotent; a Caddy config that does not validate is removed again before any reload.
#
#   bash infra/oci/ca-services-deploy.sh            # dry run: the plan
#   bash infra/oci/ca-services-deploy.sh --apply
# Env: OCI_SSH (ubuntu@92.5.138.121)  CA_HOST (ca.92-5-138-121.sslip.io)  SSH_KEY (~/.ssh/id_rsa)
#      PROFILES_RID (from tools/publish/rids.json)  LLM_KEY_SRC (/etc/chaosd6-llm/api-key: llama-server's --api-key file)
#      WS_DIR (a node_modules/ws: ./node_modules/ws, else the chaosD6 checkout's game/node_modules/ws)
set -euo pipefail
APPLY=0
for a in "$@"; do case "$a" in --apply) APPLY=1 ;; -h|--help) sed -n '2,20p' "$0"; exit 0 ;; *) echo "unknown argument $a" >&2; exit 2 ;; esac; done
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OCI_SSH="${OCI_SSH:-ubuntu@92.5.138.121}"
CA_HOST="${CA_HOST:-ca.92-5-138-121.sslip.io}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
LLM_KEY_SRC="${LLM_KEY_SRC:-/etc/chaosd6-llm/api-key}"
PROFILES_RID="${PROFILES_RID:-$(grep -o '"cryptoAnarchy-Profiles": *"rad:[A-Za-z0-9]*' "$ROOT/tools/publish/rids.json" | grep -o 'rad:.*')}"
WS_DIR="${WS_DIR:-}"
for d in "$ROOT/node_modules/ws" "$ROOT/../../repo_radicle_clone2/chaosD6/game/node_modules/ws"; do if [ -z "$WS_DIR" ] && [ -d "$d" ]; then WS_DIR="$d"; fi; done
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
[ -n "$PROFILES_RID" ] || { echo "no PROFILES_RID" >&2; exit 1; }
[ -n "$WS_DIR" ] && [ -f "$WS_DIR/package.json" ] || { echo "no ws module — npm install ws, or set WS_DIR" >&2; exit 1; }

echo "plan on $OCI_SSH (nothing of chaosD6 is changed):"
echo "  user cryptoanarchy; /opt/cryptoanarchy-llm-gate (gate :8099), /opt/cryptoanarchy-bus (relay :7448, kind 29518)"
echo "  /etc/cryptoanarchy-llm/{api-key (new), upstream-key (copy of $LLM_KEY_SRC), devices.allow, devices.deny}"
echo "  persons from /home/radicle/.radicle/storage/${PROFILES_RID#rad:} (read-only)"
echo "  /etc/caddy/sites/cryptoanarchy.caddy → https://$CA_HOST/{llm,llm-big,ca,nostr}; caddy validate, then reload"
[ "$APPLY" = 1 ] || { echo "(dry run — add --apply)"; exit 0; }

PKG=$(mktemp -d)
mkdir -p "$PKG/gate" "$PKG/bus/node_modules"
cp "$ROOT/infra/oci/llm-gate.mjs" "$ROOT/infra/oci/oci-auth.mjs" "$PKG/gate/"
cp "$ROOT"/src/{identity,canonical,gitstore,profiles}.mjs "$PKG/gate/"
cp "$ROOT/infra/oci/bus-relay.mjs" "$PKG/bus/"
cp -r "$WS_DIR" "$PKG/bus/node_modules/ws"
printf '{"type":"module"}\n' > "$PKG/gate/package.json"; cp "$PKG/gate/package.json" "$PKG/bus/"
tar -czf "$PKG.tgz" -C "$PKG" gate bus
scp "${SSH_OPTS[@]}" -q "$PKG.tgz" "$OCI_SSH:/tmp/cryptoanarchy-services.tgz"
rm -rf "$PKG" "$PKG.tgz"

ssh "${SSH_OPTS[@]}" "$OCI_SSH" "CA_HOST='$CA_HOST' LLM_KEY_SRC='$LLM_KEY_SRC' STORE='/home/radicle/.radicle/storage/${PROFILES_RID#rad:}' bash -s" <<'REMOTE'
set -euo pipefail
NODE=$(command -v node); [ "$($NODE -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { echo "node >= 18 needed" >&2; exit 1; }
echo "== user + files ($NODE $($NODE -v))"
id cryptoanarchy >/dev/null 2>&1 || sudo useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin cryptoanarchy
# the gate reads the published profiles (Radicle storage, owned by radicle): read-only ACLs for cryptoanarchy, also on
# objects written later (default ACL) — else every device is "no verified profile" (2026-12-09)
command -v setfacl >/dev/null || { sudo apt-get update -qq; sudo apt-get install -y acl; }
if sudo test -d "$STORE"; then
  sudo setfacl -m u:cryptoanarchy:x /home/radicle /home/radicle/.radicle /home/radicle/.radicle/storage
  sudo setfacl -R -m u:cryptoanarchy:rX "$STORE"
  sudo setfacl -R -d -m u:cryptoanarchy:rX "$STORE"
  sudo -u cryptoanarchy git --git-dir="$STORE" rev-parse --git-dir >/dev/null 2>&1 && echo "  profiles readable by cryptoanarchy" || echo "  !! cryptoanarchy still cannot read $STORE" >&2
else echo "  !! no profiles repo at $STORE yet (seed it, then rerun)" >&2; fi
T=$(mktemp -d); tar -xzf /tmp/cryptoanarchy-services.tgz -C "$T"; rm -f /tmp/cryptoanarchy-services.tgz
for x in gate:/opt/cryptoanarchy-llm-gate bus:/opt/cryptoanarchy-bus; do
  S=${x%%:*}; D=${x#*:}
  sudo mkdir -p "$D"; sudo rm -rf "$D/node_modules"; sudo cp -r "$T/$S/." "$D/"; sudo chown -R root:root "$D"; sudo chmod -R a+rX "$D"
done
rm -rf "$T"
$NODE --check /opt/cryptoanarchy-llm-gate/llm-gate.mjs; $NODE --check /opt/cryptoanarchy-bus/bus-relay.mjs

echo "== keys (/etc/cryptoanarchy-llm)"
K=/etc/cryptoanarchy-llm
sudo install -d -m 750 -o root -g cryptoanarchy "$K"
sudo test -s "$K/api-key" || { openssl rand -hex 32 | sudo tee "$K/api-key" >/dev/null; echo "  new cryptoAnarchy master key"; }
sudo test -s "$LLM_KEY_SRC" || { echo "!! no $LLM_KEY_SRC — set LLM_KEY_SRC to llama-server's key file" >&2; exit 1; }
sudo cat "$LLM_KEY_SRC" | sudo tee "$K/upstream-key.new" >/dev/null && sudo mv "$K/upstream-key.new" "$K/upstream-key"
for f in devices.allow devices.deny; do sudo test -f "$K/$f" || echo "# one z6Mk… id per line" | sudo tee "$K/$f" >/dev/null; done
sudo sh -c "chown root:cryptoanarchy $K/*; chmod 640 $K/*"

echo "== units"
sudo tee /etc/systemd/system/cryptoanarchy-llm-gate.service >/dev/null <<UNIT
[Unit]
Description=cryptoAnarchy LLM gate (cryptoAnarchy master key or X-CA-Device person signature → llama; 127.0.0.1:8099)
After=network.target

[Service]
User=cryptoanarchy
WorkingDirectory=/opt/cryptoanarchy-llm-gate
Environment=PORT=8099
Environment=HOST=127.0.0.1
Environment=KEY_FILE=$K/api-key
Environment=UPSTREAM_KEY_FILE=$K/upstream-key
Environment=ALLOW_FILE=$K/devices.allow
Environment=DENY_FILE=$K/devices.deny
Environment=CA_PROFILES_REPO=$STORE
Environment=GIT_CONFIG_COUNT=1
Environment=GIT_CONFIG_KEY_0=safe.directory
Environment=GIT_CONFIG_VALUE_0=$STORE
ExecStart=$NODE /opt/cryptoanarchy-llm-gate/llm-gate.mjs
ExecReload=/bin/kill -HUP \$MAINPID
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=true
MemoryMax=256M

[Install]
WantedBy=multi-user.target
UNIT
sudo tee /etc/systemd/system/cryptoanarchy-bus.service >/dev/null <<UNIT
[Unit]
Description=cryptoAnarchy bus relay (Nostr kind 29518, d-tags cryptoanarchy: only; 127.0.0.1:7448)
After=network.target

[Service]
User=cryptoanarchy
WorkingDirectory=/opt/cryptoanarchy-bus
Environment=BUS_RELAY_HOST=127.0.0.1
Environment=BUS_RELAY_PORT=7448
Environment=BUS_RELAY_KIND=29518
Environment=BUS_RELAY_D_PREFIXES=cryptoanarchy:
ExecStart=$NODE /opt/cryptoanarchy-bus/bus-relay.mjs
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
MemoryMax=192M

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable -q cryptoanarchy-llm-gate cryptoanarchy-bus
sudo systemctl restart cryptoanarchy-llm-gate cryptoanarchy-bus
for _ in $(seq 1 20); do curl -fsS http://127.0.0.1:8099/llm-big/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:7448/ >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:8099/llm-big/health >/dev/null && echo "  gate :8099 → /llm-big/health ok" || { echo "!! gate not healthy — caddy untouched"; sudo journalctl -u cryptoanarchy-llm-gate -n 20 --no-pager; exit 1; }
R=$(curl -fsS http://127.0.0.1:7448/) && echo "  relay :7448 $R" || { echo "!! relay not up — caddy untouched"; sudo journalctl -u cryptoanarchy-bus -n 20 --no-pager; exit 1; }
sudo journalctl -u cryptoanarchy-llm-gate -n 3 --no-pager -o cat | sed 's/^/  gate: /'

echo "== caddy: /etc/caddy/sites/cryptoanarchy.caddy ($CA_HOST)"
grep -q 'import /etc/caddy/sites/\*.caddy' /etc/caddy/Caddyfile || { echo "!! the Caddyfile does not import sites/*.caddy — add the site by hand" >&2; exit 1; }
SITE=/etc/caddy/sites/cryptoanarchy.caddy
[ -f "$SITE" ] && sudo cp "$SITE" "$SITE.bak-$(date +%Y%m%d-%H%M%S)"
sudo tee "$SITE" >/dev/null <<CADDY
# cryptoAnarchy's own site (infra/oci/ca-services-deploy.sh). Separate host + certificate; chaosD6's seed.caddy is untouched.
$CA_HOST {
  handle /nostr* {
    reverse_proxy 127.0.0.1:7448
  }
  @cagate path /llm /llm/* /llm-big /llm-big/* /ca /ca/*
  handle @cagate {
    request_body {
      max_size 512KB
    }
    reverse_proxy 127.0.0.1:8099 {
      flush_interval -1
      transport http {
        read_timeout 65m
      }
    }
    header >Access-Control-Allow-Origin "*"
  }
  handle /apk/* {
    root * /srv/cryptoanarchy
    file_server
  }
  handle {
    respond "cryptoAnarchy peer: /llm-big (8B, signed), /nostr (kind 29518), /ca (read API), /apk (Android app)" 404
  }
}
CADDY
if sudo caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile >/tmp/ca-caddy-validate.log 2>&1; then
  sudo systemctl reload caddy && echo "  caddy validated + reloaded"
else
  echo "!! caddy validate failed — removing $SITE again"; tail -5 /tmp/ca-caddy-validate.log; sudo rm -f "$SITE"; exit 1
fi
REMOTE

echo "== from outside"
for _ in $(seq 1 30); do curl -fsS -m 10 "https://$CA_HOST/llm-big/health" >/dev/null 2>&1 && break; sleep 2; done
echo "  GET  /llm-big/health   $(curl -s -m 10 -o /dev/null -w '%{http_code}' "https://$CA_HOST/llm-big/health")"
echo "  POST /llm-big unsigned $(curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "https://$CA_HOST/llm-big/v1/chat/completions") (401 expected)"
echo "  GET  /nostr            $(curl -s -m 10 "https://$CA_HOST/nostr")"
