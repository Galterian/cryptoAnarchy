#!/usr/bin/env bash
# Publish the eight cryptoAnarchy repos to Radicle and the OCI seed (template: chaosD6 game/tools/oci/*-rad-init.sh +
# infra/oci/effects-setup.sh). Each step is idempotent; re-running after a failure is safe.
#   bash /home/galt/crypto-anarchy/cryptoAnarchy/tools/publish/rad-publish.sh [--dry-run] [repo …]
# Per repo:
#   0. preflight   git + rad CLI, local radicle-node running, key in the ssh-agent
#   1. git         init -b main (if needed), commit everything not ignored ("first commit" or "update")
#   2. branches    long-lived topic branches from main (Industry: industry/<sector>; Infrastructure: infrastructure/<domain>)
#                  Profiles / HashGraph: main only — person and ledger branches are created by people, never here
#   3. rad init    --public --default-branch main (skipped when already a Radicle repo)
#   4. push        git push rad main + the topic branches
#   5. OCI         ssh: rad seed <rid> --scope all; wait for the storage; pin in web.pinned.repositories; restart httpd
#                  (in the background) while 6. rad sync --announce --seed <OCI> --replicas 1 hands the repo over
#   7. check       https://<OCI>/api/v1/repos/<rid>
# Writes tools/publish/rids.json (name → rid) in cryptoAnarchy.
set -euo pipefail
export PATH="$HOME/.radicle/bin:$HOME/.local/bin:$PATH"
export SSH_AUTH_SOCK="${SSH_AUTH_SOCK:-$HOME/.ssh/agent.sock}"
ROOT=/home/galt/crypto-anarchy
OCI_HOST="${OCI_HOST:-92-5-138-121.sslip.io}"
OCI_SSH="${OCI_SSH:-ubuntu@92.5.138.121}"
OCI_SEED_NID="${OCI_SEED_NID:-z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
DRY=0; ARGS=()
for a in "$@"; do [ "$a" = --dry-run ] && DRY=1 || ARGS+=("$a"); done
run() { echo "+ $*"; [ "$DRY" = 1 ] || "$@"; }

declare -A DESC=(
  [cryptoAnarchy]="cryptoAnarchy core: barter economy on a HashGraph (golden Lion = measure), matcher, 8B assistant, node, web + Godot clients"
  [cryptoAnarchy-Profiles]="cryptoAnarchy people: persons/<z6Mk> and groups/<slug>, one signed profile.json per branch"
  [cryptoAnarchy-HashGraph]="cryptoAnarchy ledger: ledger/persons/<z6Mk> and ledger/groups/<slug>, every activity as a signed located event"
  [cryptoAnarchy-Goods]="cryptoAnarchy voucher definitions: Goods"
  [cryptoAnarchy-Services]="cryptoAnarchy voucher definitions: Services"
  [cryptoAnarchy-Projects]="cryptoAnarchy voucher definitions: Projects (promises, project effort)"
  [cryptoAnarchy-Infrastructure]="cryptoAnarchy common-pool infrastructure and participation vouchers; infrastructure/<domain> branches"
  [cryptoAnarchy-Industry]="cryptoAnarchy industries, factories, products, industry-effort vouchers; industry/<sector> branches"
)
declare -A BRANCHES=(
  [cryptoAnarchy-Industry]="industry/bicycles industry/agriculture"
  [cryptoAnarchy-Infrastructure]="infrastructure/roads infrastructure/healthcare"
)
ORDER=(cryptoAnarchy cryptoAnarchy-Profiles cryptoAnarchy-HashGraph cryptoAnarchy-Goods cryptoAnarchy-Services cryptoAnarchy-Projects cryptoAnarchy-Infrastructure cryptoAnarchy-Industry)
[ ${#ARGS[@]} -gt 0 ] && ORDER=("${ARGS[@]}")

echo "== 0. preflight =="
command -v rad >/dev/null || { echo "!! rad CLI not found" >&2; exit 1; }
rad node status >/dev/null 2>&1 || { echo "!! local radicle-node is not running (rad node start)" >&2; exit 1; }
ssh-add -l >/dev/null 2>&1 || { echo "!! no key in the ssh-agent at $SSH_AUTH_SOCK (rad auth)" >&2; exit 1; }
echo "identity $(rad self --alias) $(rad self --did)"
run rad node connect "$OCI_SEED_NID@$OCI_HOST:8776" || true

RIDS="$ROOT/cryptoAnarchy/tools/publish/rids.json"
[ -f "$RIDS" ] || echo '{}' > "$RIDS"

oci_seed() {   # rid — the chaosD6 effects-setup.sh remote part
  ssh "${SSH_OPTS[@]}" "$OCI_SSH" "RID='$1' WAIT_SECS='${WAIT_SECS:-180}' bash -s" <<'REMOTE'
set -euo pipefail
BARE="${RID#rad:}"
STORE="/home/radicle/.radicle/storage/$BARE"
CFG=/home/radicle/.radicle/config.json
sudo -u radicle -H env RID="$RID" bash -c 'export PATH="$HOME/.radicle/bin:$PATH"; rad seed "$RID" --scope all --no-fetch 2>&1 || rad seed "$RID" --scope all 2>&1' | sed 's/^/  seed: /'
for i in $(seq 1 "$WAIT_SECS"); do [ -d "$STORE" ] && break; sleep 1; done
[ -d "$STORE" ] || { echo "!! $RID not in OCI storage yet" >&2; exit 3; }
sudo chown -R radicle:radicle "$STORE"
if ! sudo -u radicle jq -e --arg r "$RID" '.web.pinned.repositories // [] | index($r)' "$CFG" >/dev/null 2>&1; then
  sudo -u radicle cp "$CFG" "$CFG.bak-cryptoanarchy"
  sudo -u radicle env RID="$RID" CFG="$CFG" bash -c 'jq --arg r "$RID" ".web = (.web // {}) | .web.pinned = (.web.pinned // {}) | .web.pinned.repositories = ((.web.pinned.repositories // []) + [\$r] | unique)" "$CFG" > "$CFG.new" && mv "$CFG.new" "$CFG"'
fi
sudo systemctl restart radicle-httpd
sleep 2
echo "  pinned: $(systemctl is-active radicle-httpd) $(curl -s -m 5 "http://127.0.0.1:8080/api/v1/repos/$RID" | head -c 160)"
REMOTE
}

for NAME in "${ORDER[@]}"; do
  DIR="$ROOT/$NAME"
  echo; echo "=================== $NAME ==================="
  [ -d "$DIR" ] || { echo "!! $DIR missing" >&2; exit 1; }
  cd "$DIR"
  echo "== 1. git =="
  [ -d .git ] || run git init -q -b main
  run git add -A
  if [ "$DRY" = 1 ] || ! git diff --cached --quiet 2>/dev/null || ! git rev-parse -q --verify HEAD >/dev/null; then
    MSG="first commit"; git rev-parse -q --verify HEAD >/dev/null 2>&1 && MSG="update"
    [ "$DRY" = 1 ] && echo "+ git commit -m '$NAME: $MSG'" || git commit -q -m "$NAME: $MSG" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  fi
  echo "   $(git log --oneline -1 2>/dev/null || echo '(dry)')  files: $(git ls-files 2>/dev/null | wc -l)"
  echo "== 2. branches =="
  for B in ${BRANCHES[$NAME]:-}; do git rev-parse -q --verify "refs/heads/$B" >/dev/null 2>&1 || run git branch "$B" main; done
  echo "== 3. rad init =="
  if RID=$(rad . 2>/dev/null) && [ -n "$RID" ] && git remote get-url rad >/dev/null 2>&1; then echo "already $RID"
  else
    run rad init --name "$NAME" --description "${DESC[$NAME]}" --default-branch main --public --no-confirm
    RID=$( [ "$DRY" = 1 ] && echo "rad:zDRYRUN" || rad . )
  fi
  echo "RID $RID"
  echo "== 4. push =="
  run git push -q rad main ${BRANCHES[$NAME]:-}
  echo "== 5+6. OCI seed + announce =="
  if [ "$DRY" = 1 ]; then echo "+ ssh $OCI_SSH rad seed $RID --scope all; pin; restart httpd"; echo "+ rad sync $RID --announce --seed $OCI_SEED_NID --replicas 1"
  else
    ( oci_seed "$RID" ) & SEED_PID=$!
    sleep 6
    rad sync "$RID" --announce --seed "$OCI_SEED_NID" --replicas 1 --timeout 120sec || echo "  (announce returned non-zero; the seed step keeps waiting)"
    wait "$SEED_PID" || echo "!! OCI seed step failed for $RID — re-run this script for $NAME" >&2
    node -e "const f='$RIDS',fs=require('fs');const j=JSON.parse(fs.readFileSync(f,'utf8'));j['$NAME']='$RID';fs.writeFileSync(f,JSON.stringify(j,null,1)+'\n')"
  fi
  echo "== 7. check =="
  [ "$DRY" = 1 ] || curl -fsS -m 10 "https://$OCI_HOST/api/v1/repos/$RID" | head -c 200 || echo "(not visible on httpd yet)"
  echo
done
echo; echo "done. RIDs: $RIDS"; cat "$RIDS"
