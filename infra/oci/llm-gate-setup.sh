#!/usr/bin/env bash
# One-shot (idempotent) setup of the cryptoAnarchy LLM gate on a FRESH OCI peer (copied from chaosD6
# infra/oci/llm-gate-setup.sh). infra/oci/llm-gate.mjs on 127.0.0.1:8098 becomes the one door to /llm, /llm-big and
# the peer's read API /ca: the master key (the owner's desktop) or a device-signed request (infra/oci/oci-auth.mjs,
# byte-compatible with chaosD6) by a person with a verified profile in cryptoAnarchy-Profiles.
#   - code: llm-gate.mjs + oci-auth.mjs + src/{identity,canonical,gitstore,profiles}.mjs in /opt/cryptoanarchy-llm-gate
#     (node:* only),
#   - unit cryptoanarchy-llm-gate.service, User=radicle (reads the Profiles repo / Radicle storage) + group cryptollm
#     (reads the key),
#   - caddy: one block @cagate → 127.0.0.1:8098 (path kept; the gate strips /llm, /llm-big, /ca itself), replacing the
#     direct /llm/*, /llm-big/* blocks of llm-setup.sh. Backup $SITE.bak-gate; validate fails → restored.
# Needs llm-setup.sh --public --big first, and the Profiles repo on the VM:
#   CA_PROFILES_REPO = a clone (git clone of rad://<profiles rid>), or directly the Radicle storage dir
#   /home/radicle/.radicle/storage/<profiles rid without rad:> (loadProfiles reads refs/namespaces/* too).
# After it: rotate the master key once, `systemctl kill -s HUP cryptoanarchy-llm-gate`, put it in the desktop's
# <home>/llm.json (big_key).
#
# Usage (from WSL, cryptoAnarchy root):  infra/oci/llm-gate-setup.sh            deploy / update
#                                        infra/oci/llm-gate-setup.sh --undo     put the old caddy blocks back
#   SSH_KEY=~/.ssh/id_rsa  OCI_HOST=ubuntu@<ip>  CA_PROFILES_RID=rad:…  [CHAOSD6_PROFILES_REPO=/home/radicle/profiles-work]
set -euo pipefail
cd "$(dirname "$0")/../.."
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
OCI_HOST="${OCI_HOST:?set OCI_HOST=ubuntu@<ip> of the NEW peer}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
UNDO=0; [ "${1:-}" = "--undo" ] && UNDO=1
CA_PROFILES_RID="${CA_PROFILES_RID:-}"
CHAOSD6_PROFILES_REPO="${CHAOSD6_PROFILES_REPO:-}"
FILES=(infra/oci/llm-gate.mjs infra/oci/oci-auth.mjs src/identity.mjs src/canonical.mjs src/gitstore.mjs src/profiles.mjs)

if [ "$UNDO" = 0 ]; then
  [ -n "$CA_PROFILES_RID" ] || { echo "!! set CA_PROFILES_RID=rad:… (the cryptoAnarchy-Profiles repo id)" >&2; exit 2; }
  for f in "${FILES[@]}"; do node --check "$f"; done
  ssh "${SSH_OPTS[@]}" "$OCI_HOST" 'mkdir -p /tmp/ca-gate'
  scp "${SSH_OPTS[@]}" "${FILES[@]}" "$OCI_HOST:/tmp/ca-gate/"
fi

ssh "${SSH_OPTS[@]}" "$OCI_HOST" "UNDO=$UNDO CA_PROFILES_RID='$CA_PROFILES_RID' CHAOSD6_PROFILES_REPO='$CHAOSD6_PROFILES_REPO' bash -s" <<'REMOTE'
set -euo pipefail
SITE=/etc/caddy/sites/seed.caddy
if [ "$UNDO" = 1 ]; then
  sudo test -f "$SITE.bak-gate" || { echo "!! no $SITE.bak-gate" >&2; exit 1; }
  sudo cp "$SITE.bak-gate" "$SITE"
  sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null && sudo systemctl reload caddy
  echo "== caddy back to the direct /llm, /llm-big routes (Bearer key only)"; exit 0
fi
if ! sudo test -s /etc/cryptoanarchy-llm/api-key; then echo "!! no /etc/cryptoanarchy-llm/api-key — run infra/oci/llm-setup.sh --public --big first" >&2; exit 1; fi
PROFILES=/home/radicle/.radicle/storage/${CA_PROFILES_RID#rad:}
sudo test -d "$PROFILES" || { echo "!! $PROFILES not in Radicle storage — rad seed $CA_PROFILES_RID --scope all (seed-provision.sh RIDS) first" >&2; exit 1; }

# 1. code
N=/usr/bin; [ -x /opt/cryptoanarchy-node22/bin/node ] && N=/opt/cryptoanarchy-node22/bin
"$N/node" -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' || { echo "!! node >= 18 needed ($N/node)" >&2; exit 1; }
D=/opt/cryptoanarchy-llm-gate
sudo install -d -o root -g root -m 755 $D
for f in /tmp/ca-gate/*.mjs; do sudo install -o root -g root -m 644 "$f" "$D/$(basename "$f")"; done
rm -rf /tmp/ca-gate
"$N/node" --check $D/llm-gate.mjs
sudo touch /etc/cryptoanarchy-llm/devices.allow /etc/cryptoanarchy-llm/devices.deny
sudo chown root:cryptollm /etc/cryptoanarchy-llm/devices.allow /etc/cryptoanarchy-llm/devices.deny
sudo chmod 640 /etc/cryptoanarchy-llm/devices.allow /etc/cryptoanarchy-llm/devices.deny
CHAOS_LINE=""; [ -n "$CHAOSD6_PROFILES_REPO" ] && CHAOS_LINE="Environment=CHAOSD6_PROFILES_REPO=$CHAOSD6_PROFILES_REPO"

# 2. service
sudo tee /etc/systemd/system/cryptoanarchy-llm-gate.service >/dev/null <<UNIT
[Unit]
Description=cryptoAnarchy LLM gate (master key or a person's device signature → llama; /ca → peer read API; 127.0.0.1:8098)
After=network.target cryptoanarchy-llm.service cryptoanarchy-llm-big.service

[Service]
User=radicle
SupplementaryGroups=cryptollm
WorkingDirectory=$D
Environment=PORT=8098
Environment=HOST=127.0.0.1
Environment=KEY_FILE=/etc/cryptoanarchy-llm/api-key
Environment=CA_PROFILES_REPO=$PROFILES
Environment=ALLOW_FILE=/etc/cryptoanarchy-llm/devices.allow
Environment=DENY_FILE=/etc/cryptoanarchy-llm/devices.deny
$CHAOS_LINE
Environment=GIT_CONFIG_COUNT=1
Environment=GIT_CONFIG_KEY_0=safe.directory
Environment=GIT_CONFIG_VALUE_0=*
ExecStart=$N/node $D/llm-gate.mjs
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
sudo systemctl daemon-reload
sudo systemctl enable --now cryptoanarchy-llm-gate.service
sudo systemctl restart cryptoanarchy-llm-gate.service
for _ in $(seq 1 20); do curl -fsS http://127.0.0.1:8098/llm/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:8098/llm/health >/dev/null && echo "== gate → /llm/health ok" || { echo "!! gate not healthy — caddy untouched"; sudo journalctl -u cryptoanarchy-llm-gate -n 40 --no-pager; exit 1; }
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8098/llm/v1/chat/completions)
[ "$code" = 401 ] && echo "== gate refuses an unsigned request (401) ok" || { echo "!! unsigned request gave $code, expected 401 — caddy untouched"; exit 1; }
sudo journalctl -u cryptoanarchy-llm-gate -n 5 --no-pager | grep -m1 'owners:' || true

# 3. caddy: one block to the gate instead of the direct ones
if ! sudo grep -q '^import /etc/caddy/sites/\*\.caddy' /etc/caddy/Caddyfile; then
  echo "!! /etc/caddy/Caddyfile does not import sites/*.caddy — not touching caddy" >&2; exit 1
fi
if ! grep -q '@cagate' "$SITE"; then
  sudo cp "$SITE" "$SITE.bak-gate"
  sudo python3 - "$SITE" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
nl = chr(10)
for name, head in (("/llm", r"  handle_path /llm/\* \{"), ("/llm-big", r"  handle_path /llm-big/\* \{")):
    s, n = re.subn(r"(?:  # cryptoAnarchy[^\n]*\n(?:  #[^\n]*\n)*)?" + head + r".*?\n  \}\n\n?", "", s, count=1, flags=re.S)
    print(("removed old " if n else "no old ") + name + " block")
block = nl.join([
  "  # cryptoAnarchy LLM gate (infra/oci/llm-gate-setup.sh): /llm, /llm-big (master key or a person's device",
  "  # signature, infra/oci/oci-auth.mjs) and /ca (the always-on peer's read API, GET only).",
  "  @cagate path /llm /llm/* /llm-big /llm-big/* /ca /ca/*",
  "  handle @cagate {",
  "    request_body {",
  "      max_size 512KB",
  "    }",
  "    reverse_proxy 127.0.0.1:8098 {",
  "      flush_interval -1",
  "      transport http {",
  "        read_timeout 65m",
  "      }",
  "    }",
  "  }",
  ""])
anchor = nl + "  handle {" + nl
assert s.count(anchor) == 1, "catch-all handle not found exactly once"
open(p, 'w').write(s.replace(anchor, nl + block + "  handle {" + nl))
PY
  if ! sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null; then
    sudo cp "$SITE.bak-gate" "$SITE"; echo "caddy validate failed, restored $SITE" >&2; exit 1
  fi
  sudo systemctl reload caddy
fi
HOST="$(grep -m1 -oE '^[a-z0-9.-]+\.sslip\.io' "$SITE" || hostname -f)"
sleep 1
echo "== public https://$HOST/llm/health → $(curl -s -o /dev/null -w '%{http_code}' "https://$HOST/llm/health")  (expect 200)"
echo "== public unsigned POST → $(curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' "https://$HOST/llm/v1/chat/completions")  (expect 401)"
echo "== cryptoanarchy-llm-gate.service: $(systemctl is-active cryptoanarchy-llm-gate)   log: sudo journalctl -u cryptoanarchy-llm-gate -f"
REMOTE
