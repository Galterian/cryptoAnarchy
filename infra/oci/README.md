# infra/oci: the always-online cryptoAnarchy peer

These are copies of the chaosD6 OCI scripts (`chaosD6/infra/oci`, `chaosD6/tools/llm`), adapted for cryptoAnarchy.
They are for a **fresh** always-online peer later. **Today the running chaosD6 VM is shared**: cryptoAnarchy runs its
own gate and relay there, on its own host `ca.92-5-138-121.sslip.io` (see [Reuse now](#reuse-now)).

**cryptoAnarchy shares no cryptography with chaosD6.** It has its own device header `X-CA-Device` and its own
signature domain `cryptoanarchy-oci/1`, so a cryptoAnarchy signature never verifies at the chaosD6 gate, and a chaosD6
one never verifies here. It also has its own master key, its own Nostr kind 29518 (chaosD6 uses 29517), its own
services, user, ports and Caddy site. `ca-services-deploy.sh` only adds files. It never changes a chaosD6 file, unit
or key. The single exception is reading: the gate gets a copy of the llama-servers' key, because those models are
shared.

## Decentralisation first

The OCI node is **just one more peer that never goes offline**. It has no authority:

- It holds no one's keys. It signs only its own events, under its own identity.
- It decides nothing. Every peer folds the same HashGraph to the same state (`src/economy.mjs foldLedger`).
- It is not the source of truth. That is Radicle: every person's own `ledger/<id>` and `persons/<id>` branches.

Phones and desktops work without it. They use public Nostr relays, libp2p between each other, and any Radicle seed.

The only thing it does that a phone cannot is **serve the 8B** (Qwen3-8B, about 5 GB of RAM) through its gateway
`/llm-big`. Even that is optional: a desktop uses its own `http://127.0.0.1:8096` first, and without any 8B the
matcher answers (`src/assistant.mjs`). Everything else on the node is a convenience any other always-on peer could
provide too: a Radicle seed, a Nostr fast relay, a HashGraph holder.

## Roles of the chaosD6 OCI node, and what cryptoAnarchy reuses

"Reused now" means the role on the running chaosD6 node `92-5-138-121.sslip.io` serves cryptoAnarchy today, as-is or
after the one-line step in [Reuse now](#reuse-now).

| chaosD6 role | What it is | Reused now? | Fresh node (this directory) |
|---|---|---|---|
| **Radicle seed** `:8776` | `radicle-node`, gossip, `seedingPolicy` block + an explicit `rad seed <rid> --scope all` per repo | **Yes**, after you run `rad seed` for the 8 cryptoAnarchy repos there | `seed-provision.sh` (`RIDS` = the 8 cryptoAnarchy repos, required) |
| **radicle-httpd** | read-only HTTP API of the seeded repos (`/api/v1/…`), 127.0.0.1:8080 behind Caddy | **Yes**, once the repos are seeded | `seed-provision.sh` |
| **Caddy TLS** | Let's Encrypt on `<ip-dashed>.sslip.io`; `/etc/caddy/Caddyfile` imports `sites/*.caddy`, and every route goes before the catch-all `handle {` | **Yes** (it fronts everything below) | `seed-provision.sh`, reference `seed.caddy` |
| **static `/downloads`, `/pack`, `/rules`** | APK, Godot asset pack, rules editor (`/var/www`) | **No**: game content. A cryptoAnarchy Godot export or APK *could* go in `/downloads` | only `/downloads` is kept |
| **profiles-push** `:8090` | git smart-HTTP write endpoint for chaosD6-Profiles `profiles/<id>` + `teams/*` (phones cannot run `rad`) | **No**: chaosD6 schema and branch names | not copied (see the proposed *phone writer* below) |
| **llama 1.7B** `:8095` | `chaosd6-llm.service`, Qwen3-1.7B, 2 slots (`LLM_SLOTS`), route `/llm` | **Yes**, through the gate (bots and short prompts) | `llm-setup.sh --public` → `cryptoanarchy-llm.service` |
| **the 8B** `:8096` | `chaosd6-llm-big.service`, Qwen3-8B Q4_K_M (sha256 `120307ba…b449bd4`), llama.cpp b12626, 1 slot × 16384, Nice 15, CPUWeight 20, MemoryMax 14G; route `/llm-big` | **Yes**: this is *the* reason cryptoAnarchy uses OCI | `llm-setup.sh --public --big` → `cryptoanarchy-llm-big.service` (needs ≥ 20 GB: A1.Flex 4 OCPU / 24 GB) |
| **LLM gate** `:8098` | chaosD6's `llm-gate.mjs`: its master key or an `X-Chaos-Device` signature (domain `chaosd6-oci/1`) | **No**: chaosD6's credentials. cryptoAnarchy runs **its own gate** `cryptoanarchy-llm-gate.service` on **:8099** (`ca-services-deploy.sh`): its own master key, `X-CA-Device` / `cryptoanarchy-oci/1`, cryptoAnarchy **persons** only (verified `persons/<id>` in the Profiles storage) + allow list − deny list, `/ca` read API | `llm-gate-setup.sh` (same gate, :8099) |
| **gen-test** `:8097` | plays a generated chaosD6 effect draft in a private test game | **No**: game-only | dropped |
| **Nostr fast relay** `:7447` `/nostr` | chaosD6's `bus-relay.mjs`, kind 29517, d-tags `chaosd6:` | **No**. cryptoAnarchy runs **its own relay** `cryptoanarchy-bus.service` on **:7448**, kind **29518**, d-tags `cryptoanarchy:` only, at `wss://ca.92-5-138-121.sslip.io/nostr` | `bus-relay-deploy.sh` (same relay, :7448) |

## Proposed new roles (for the fresh peer)

| Role | Why | Where |
|---|---|---|
| **Always-on HashGraph holder** (headless `ca serve`) | Holds every branch, the live tiers (libp2p, Nostr, Gun) and the inbox of live events Radicle has not brought yet. Pulls set-sync from peers whose heads it sees. So a phone that comes online finds the latest state even when every desktop is off. Its read API is public through the gate as `GET /ca/api/{state,market,catalog,map,map.tmj,histogram,barter,proposals,events,network,person/<id>}`. POSTs never pass: the peer signs only for itself | `peer-setup.sh` → `cryptoanarchy-peer.service` (127.0.0.1:7457). **Untested.** |
| **libp2p bootstrap / relay** (`CA_P2P_BOOTSTRAP`) | A stable public multiaddr for gossipsub, so phones behind NAT find each other | the same `ca serve` listens on `CA_P2P_PORT` (4001: `seed-provision.sh P2P_PORT`, terraform `p2p_port`). Clients set `CA_P2P_BOOTSTRAP=/ip4/<ip>/tcp/4001/p2p/<peer id>`. A circuit-relay-v2 server would be a `src/live.mjs` change, not done |
| **Gun relay** (`CA_GUN_PEERS`) | The heads tier (`gun.get('cryptoanarchy').get(<network>).get('heads')`) needs at least one reachable Gun peer | not written: a ~20-line `gun` HTTP server on 127.0.0.1:8765 plus a Caddy `/gun` route. Clients then set `CA_GUN_PEERS=https://<host>/gun` |
| **Witness / notary** for barter rings and disputes | A third-party, always-reachable signer that countersigns "ring closed" or "dispute opened" events. It is evidence, never a judge: the fold decides | needs an event type in the rules (`rules/economy.json`) first. Until then the peer's events are ordinary |
| **Phone writer** (the cryptoAnarchy profiles-push) | Phones cannot run `rad`. A git smart-HTTP endpoint that accepts exactly one signed fast-forward to `persons/<id>` or `ledger/<id>`, then `git push rad` | not written; chaosD6 `profiles-push.mjs` is the model |
| **Backups and monitoring** | The Radicle storage *is* the data (everyone has copies). Back up the node key (`/home/radicle/.radicle/keys`), `/etc/cryptoanarchy-llm/api-key` and the peer identity (`/var/lib/cryptoanarchy-peer/identity.pem`). Monitor with the health URLs (`/llm/health`, `/llm-big/health`, `/ca/api/state`, `/nostr`, `/api/v1`) plus `systemctl is-active` | `terraform/deploy.sh status` lists the units. A timer and an alert are not written |

## Reuse now

What cryptoAnarchy uses on the **running chaosD6 VM** today. The chaosD6 services stay as they are.

1. **Seed the 8 repos.** After publishing them (`rad init` on the desktop, then `rad sync --announce`), run this once
   per repo on the node:
   ```sh
   sudo -u radicle -i rad seed <rid> --scope all     # all 8: cryptoAnarchy, -Profiles, -HashGraph, -Goods,
                                                     # -Services, -Infrastructure, -Industry, -Projects
   ```
   (`seedingPolicy` there is `block` by default, so an unseeded repo is never fetched.)
2. **cryptoAnarchy's own services** (done 2026-12-08). Run `bash infra/oci/ca-services-deploy.sh --apply` from WSL. It
   is a dry run without `--apply`, and it is idempotent. It sets up:
   - user `cryptoanarchy`, `/opt/cryptoanarchy-llm-gate`, `/opt/cryptoanarchy-bus`, `/etc/cryptoanarchy-llm/`;
   - `cryptoanarchy-llm-gate.service` on 127.0.0.1:8099 and `cryptoanarchy-bus.service` on 127.0.0.1:7448;
   - `/etc/caddy/sites/cryptoanarchy.caddy`: its own site `ca.92-5-138-121.sslip.io` with its own certificate
     (`/llm`, `/llm-big`, `/ca` → the gate; `/nostr` → the relay). The script runs `caddy validate` before it
     reloads, and removes the file again if validation fails.

   The upstream models are the llama-servers already on the VM (:8095, :8096). The gate sends them their own key, a copy
   in `/etc/cryptoanarchy-llm/upstream-key`. Clients never see that key. If the llama key is rotated, re-run the script.
3. **Let your device use the 8B.** Do one of:
   - Publish your profile (`ca profile …`, `ca sync`). The gate lets in every verified `persons/<id>` of
     cryptoAnarchy-Profiles, and a new profile is seen within about 15 s.
   - Before you publish, add the device id (`ca whoami`, z6Mk…) to **`/etc/cryptoanarchy-llm/devices.allow`**. The
     gate re-reads the file on every request.
   - Desktop only: put the cryptoAnarchy master key (`sudo cat /etc/cryptoanarchy-llm/api-key`) in **`<home>/llm.json`**
     as `big_key`, file mode 600, never committed.

## Fresh node: install order

Install from WSL, in the cryptoAnarchy root. `new-seed.sh` runs every step in this order. It refuses the chaosD6 host
and has no default host.

1. **VM:** `infra/oci/terraform/deploy.sh init && … plan && … apply`.
   - Defaults: A1.Flex 4 OCPU / 24 GB, Ubuntu 22.04 ARM.
   - Security list: 22, 80, 443, 8776 and 4001.
   - The cloud-init is minimal: packages and iptables.
   - Fill `terraform.tfvars` from `terraform.tfvars.example` first.
   - Always Free covers 4 OCPU / 24 GB *in total*, and the chaosD6 VM already uses part of it. A second full-size VM is
     paid, or it needs a smaller shape without the 8B.
2. **Seed:** `seed-provision.sh` with `RIDS="<8 rids>"`, `UPSTREAM=none` or the chaosD6 seed, and `P2P_PORT=4001`.
   - Installs `radicle-node` and `radicle-httpd`, Caddy TLS, the firewall and pins.
   - Writes `/home/radicle/seeder.json`.
3. **Models:** `llm-setup.sh --public --big`.
   - 1.7B on :8095, 8B on :8096.
   - Creates the master key in `/etc/cryptoanarchy-llm/api-key`.
   - Adds temporary direct `/llm`, `/llm-big` routes that need the key.
4. **Node 22 + peer:** `peer-setup.sh`, with `CA_HASHGRAPH_RID`, `CA_PROFILES_RID` and `CA_DATA_RIDS`.
   - `--node-only` installs only `/opt/cryptoanarchy-node22`, which the gate needs.
5. **Gate:** `llm-gate-setup.sh` with `CA_PROFILES_RID`.
   - Replaces the direct routes with one `@cagate` block (`/llm`, `/llm-big`, `/ca`) → :8099.
   - `--undo` restores the previous routes.
   - Afterwards, rotate the key once and send `systemctl kill -s HUP cryptoanarchy-llm-gate`.
6. **Relay:** `bus-relay-deploy.sh --apply` with `SEED_HOST=<host>`.
   - Adds `wss://<host>/nostr`.
   - It is a dry run without `--apply`.
7. **Clients:** set the environment from [Client settings](#client-settings), and add
   `<nid>@<host>:8776` to `preferredSeeds` / `node.connect`.

**Everything (2026-12-19):** `bash infra/oci/install-oci.sh` with no host first creates the VM with terraform. It installs the Terraform CLI if missing, makes `terraform/keys/oci_seeder` and writes `terraform.tfvars` from `~/.oci/config` (the user's API key). On "Out of host capacity" it tries the region's next availability domain (`ad_index`, kept in tfvars; `--tf-rounds N`). It then goes on as below, with `--upstream` defaulting to the current seed.

**One line (2026-12-18):** `bash infra/oci/install-oci.sh ubuntu@<ip> [--key …]` runs `new-seed.sh` with the 8 RIDs of `tools/publish/rids.json`. It installs the 1.7B **and** the 8B, and stops before installing anything if the VM has under 20 GB, unless you pass `--no-big`. Then `demo-setup.sh` serves the demo read-only at `https://demo.<ip-dashed>.sslip.io`. That copy has no `key_seed`, and Caddy refuses the write routes. Pass `--dry-run` to see the plan first.

All in one go:
```sh
infra/oci/new-seed.sh --host ubuntu@<ip> --rids "rad:… ×8" \
  --profiles-rid rad:… --hashgraph-rid rad:… \
  --data-rids "cryptoAnarchy-Goods=rad:… cryptoAnarchy-Services=rad:… cryptoAnarchy-Infrastructure=rad:… cryptoAnarchy-Industry=rad:… cryptoAnarchy-Projects=rad:…"
```

## Client settings

How `src/llm.mjs` finds the 8B, with the defaults in `oci-auth.mjs`:

| Setting | Meaning | Default |
|---|---|---|
| `<home>/llm.json` `local_big_url` | the desktop's own llama-server | `http://127.0.0.1:8096` (**tried first on a desktop**) |
| `<home>/llm.json` `big_url` | the OCI gate | `https://<CA_OCI_HOST>/llm-big` |
| `<home>/llm.json` `big_key` | the master key (desktop only; mode 600) | none → device signature |
| `CA_LLM_BIG_URL` | that URL only (`0` = no 8B) | unset |
| `CA_LLM_BIG_KEY` | overrides `big_key` | unset |
| `CA_LLM_MODEL` | model alias sent to llama-server | `qwen3-8b` |
| `CA_OCI_HOST` | the OCI peer's cryptoAnarchy host | `ca.92-5-138-121.sslip.io` |
| `CA_NOSTR_FAST_RELAYS` | fast relay(s), listed first | `wss://ca.92-5-138-121.sslip.io/nostr` |
| `CA_SEED_ADDR`, `CA_SEED_HTTPD` | the Radicle seed (shared with chaosD6; Radicle is project-neutral) | `92-5-138-121.sslip.io:8776`, `https://92-5-138-121.sslip.io` |
| `CA_P2P_BOOTSTRAP`, `CA_GUN_PEERS` | the live tiers' entry points | unset |

Without a key, every https request carries `X-CA-Device`: an ed25519 signature by `<home>/identity.pem` over
`cryptoanarchy-oci/1\n<id>\n<METHOD>\n<path+query>\n<sha256 body>\n<ts>\n<nonce>`. That is cryptoAnarchy's own
domain, and the chaosD6 gate rejects it. `tools/gate-check.mjs` proves that a chaosD6-domain signature by the same key
is rejected here. To switch to a fresh peer, set only `CA_OCI_HOST=<new host>`.

## Files

| File | From chaosD6 | Notes |
|---|---|---|
| `seed-provision.sh` | `infra/oci/seed-provision.sh` | `RIDS` required; only `/downloads` static; `P2P_PORT`; alias `ca-seed-<host>` |
| `seed.caddy` | `infra/oci/seed.caddy` | reference of the final site, `<HOST>` placeholder |
| `new-seed.sh` | `infra/oci/new-seed.sh` | no game content steps; adds peer, gate, relay; refuses the chaosD6 host |
| `llm-setup.sh`, `llm/install-llama.sh`, `llm/llama-run.sh` | `infra/oci/llm-setup.sh`, `tools/llm/*` | user `cryptollm`, `/opt` + `/etc/cryptoanarchy-llm`, same model pins |
| `ca-services-deploy.sh` | — (new) | cryptoAnarchy's gate + relay + Caddy site beside chaosD6 on a shared VM; additive only |
| `llm-gate.mjs`, `llm-gate-setup.sh` | `infra/oci/llm-gate*.{mjs,sh}` | :8099; persons of cryptoAnarchy-Profiles only; own master key + separate `UPSTREAM_KEY_FILE`; `/ca` read API; `@cagate` |
| `oci-auth.mjs` | `game/oci-auth.mjs` | own header `X-CA-Device`, own domain `cryptoanarchy-oci/1`; `CA_OCI_HOST` |
| `bus-relay.mjs`, `bus-relay-deploy.sh` | `game/tools/oci/bus-relay*` | :7448, kind 29518 (`BUS_RELAY_KIND`), d-tags `cryptoanarchy:` only (`BUS_RELAY_D_PREFIXES`); curl probe instead of `bus-relay-probe.mjs` |
| `install-oci.sh` | — (new) | one line: `new-seed.sh` with `rids.json`, both models, then `demo-setup.sh` |
| `demo-setup.sh` | — (new) | `cryptoanarchy-demo.service`: read-only `ca serve --demo` on 127.0.0.1:7470, its own Caddy site `demo.<host>` |
| `peer-setup.sh` | — (new) | Node 22 + headless `ca serve`; **untested** |
| `terraform/{main,variables}.tf`, `cloud-init.yaml`, `deploy.sh`, `terraform.tfvars.example`, `.gitignore` | `infra/oci/*.tf`, `deploy.sh` | 4 OCPU / 24 GB, libp2p ingress, the raw :8080 ingress removed, minimal cloud-init |
