#!/usr/bin/env bash
# Everyday sync of all eight cryptoAnarchy repos: rad auth → (commit) → git push rad → OCI seeding policy → announce.
# (First-time publishing: rad-publish.sh. This one assumes every repo is already a Radicle repo.)
#
#   bash /home/galt/crypto-anarchy/cryptoAnarchy/tools/publish/rad-push-all.sh [flags] [repo …]
#     --commit "msg"   commit uncommitted changes in each repo first (otherwise dirty repos are pushed as they are + warned)
#     --no-seed        skip the OCI `rad seed --scope all` step (ssh); push + announce only
#     --fetch          also pull other people's branches from the seed (rad sync --fetch)
#     --dry-run        print what would run
#   repo …             only these (default: all eight)
#
# Env: OCI_HOST (92-5-138-121.sslip.io)  OCI_SSH (ubuntu@92.5.138.121)  OCI_SEED_NID  SSH_KEY (~/.ssh/id_rsa)
set -uo pipefail
export PATH="$HOME/.radicle/bin:$HOME/.local/bin:$PATH"
export SSH_AUTH_SOCK="${SSH_AUTH_SOCK:-$HOME/.ssh/agent.sock}"
ROOT=/home/galt/crypto-anarchy
OCI_HOST="${OCI_HOST:-92-5-138-121.sslip.io}"
OCI_SSH="${OCI_SSH:-ubuntu@92.5.138.121}"
OCI_SEED_NID="${OCI_SEED_NID:-z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
REPOS_ALL=(cryptoAnarchy cryptoAnarchy-Profiles cryptoAnarchy-HashGraph cryptoAnarchy-Goods cryptoAnarchy-Services cryptoAnarchy-Projects cryptoAnarchy-Infrastructure cryptoAnarchy-Industry)

COMMIT=""; SEED=1; FETCH=0; DRY=0; REPOS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --commit) COMMIT="$2"; shift 2 ;;
    --no-seed) SEED=0; shift ;;
    --fetch) FETCH=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    -*) echo "unknown flag $1" >&2; exit 2 ;;
    *) REPOS+=("$1"); shift ;;
  esac
done
[ ${#REPOS[@]} -gt 0 ] || REPOS=("${REPOS_ALL[@]}")
run() { echo "+ $*"; [ "$DRY" = 1 ] || "$@"; }
FAILED=()

echo "== rad auth =="
command -v rad >/dev/null || { echo "!! rad CLI not found" >&2; exit 1; }
if ! ssh-add -l >/dev/null 2>&1; then
  echo "key not in the agent ($SSH_AUTH_SOCK) — rad auth asks for your passphrase"
  rad auth || { echo "!! rad auth failed" >&2; exit 1; }
fi
echo "identity $(rad self --alias) $(rad self --nid)"
rad node status >/dev/null 2>&1 || { echo "local radicle-node not running — starting it"; run rad node start; sleep 3; }
run rad node connect "$OCI_SEED_NID@$OCI_HOST:8776" >/dev/null 2>&1 || true

declare -A RID
for NAME in "${REPOS[@]}"; do
  DIR="$ROOT/$NAME"
  echo; echo "=================== $NAME ==================="
  [ -d "$DIR/.git" ] || { echo "!! $DIR is not a git repo (first time? run rad-publish.sh)"; FAILED+=("$NAME"); continue; }
  cd "$DIR"
  R=$(rad . 2>/dev/null) || { echo "!! not a Radicle repo (run rad-publish.sh $NAME)"; FAILED+=("$NAME"); continue; }
  RID[$NAME]=$R
  if [ -n "$(git status --porcelain)" ]; then
    if [ -n "$COMMIT" ]; then run git add -A; run git commit -q -m "$COMMIT"
    else echo "   warning: uncommitted changes are NOT pushed ($(git status --porcelain | wc -l) files; use --commit \"msg\")"; fi
  fi
  BRANCHES=$(git for-each-ref --format='%(refname:short)' refs/heads/)
  echo "   $R  branches: $(echo $BRANCHES)"
  run git push rad $BRANCHES 2>&1 | grep -v '^$' | tail -3 || true
  [ "${PIPESTATUS[0]}" = 0 ] || [ "$DRY" = 1 ] || FAILED+=("$NAME")
done

if [ "$SEED" = 1 ] && [ ${#RID[@]} -gt 0 ]; then
  echo; echo "== OCI seeding policy (rad seed --scope all, pinned) =="
  LIST="${RID[*]}"
  if [ "$DRY" = 1 ]; then echo "+ ssh $OCI_SSH rad seed {$LIST} --scope all + pin + restart radicle-httpd"
  else
    ssh -i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "$OCI_SSH" "RIDS='$LIST' bash -s" <<'REMOTE' || echo "!! OCI seed step failed (push + announce still run)"
set -uo pipefail
CFG=/home/radicle/.radicle/config.json
CHANGED=0
for RID in $RIDS; do
  sudo -u radicle -H env RID="$RID" bash -c 'export PATH="$HOME/.radicle/bin:$PATH"; rad seed "$RID" --scope all --no-fetch >/dev/null 2>&1 || rad seed "$RID" --scope all >/dev/null 2>&1' && echo "  seeded $RID" || echo "  !! seed $RID failed"
  if ! sudo -u radicle jq -e --arg r "$RID" '.web.pinned.repositories // [] | index($r)' "$CFG" >/dev/null 2>&1; then
    sudo -u radicle cp "$CFG" "$CFG.bak-cryptoanarchy"
    sudo -u radicle env RID="$RID" CFG="$CFG" bash -c 'jq --arg r "$RID" ".web = (.web // {}) | .web.pinned = (.web.pinned // {}) | .web.pinned.repositories = ((.web.pinned.repositories // []) + [\$r] | unique)" "$CFG" > "$CFG.new" && mv "$CFG.new" "$CFG"'
    echo "  pinned $RID"; CHANGED=1
  fi
done
[ "$CHANGED" = 1 ] && sudo systemctl restart radicle-httpd && echo "  radicle-httpd restarted"
exit 0
REMOTE
  fi
fi

echo; echo "== announce to the seed =="
for NAME in "${!RID[@]}"; do
  R=${RID[$NAME]}
  [ "$FETCH" = 1 ] && run rad sync "$R" --fetch --seed "$OCI_SEED_NID" --replicas 1 --timeout 60sec 2>&1 | tail -1
  printf '%-30s ' "$NAME"
  if [ "$DRY" = 1 ]; then echo "+ rad sync $R --announce --seed $OCI_SEED_NID --replicas 1"
  else rad sync "$R" --announce --seed "$OCI_SEED_NID" --replicas 1 --timeout 90sec 2>&1 | tail -1 || FAILED+=("$NAME"); fi
done

echo; echo "== check on https://$OCI_HOST =="
[ "$DRY" = 1 ] || for NAME in "${!RID[@]}"; do
  R=${RID[$NAME]}
  HEAD=$(curl -s -m 10 "https://$OCI_HOST/api/v1/repos/$R/remotes" | grep -o '"main":"[0-9a-f]\{7\}' | head -1 | cut -d'"' -f4)
  LOCAL=$(git -C "$ROOT/$NAME" rev-parse --short=7 main 2>/dev/null)
  printf '%-30s local %s  seed %s  %s\n' "$NAME" "$LOCAL" "${HEAD:-?}" "$([ "$LOCAL" = "$HEAD" ] && echo ok || echo 'NOT YET')"
done

[ ${#FAILED[@]} -eq 0 ] && echo "all done" || { echo "problems: ${FAILED[*]}"; exit 1; }
