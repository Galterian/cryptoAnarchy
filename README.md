# cryptoAnarchy

A decentralised barter economy. Nothing is traded in any currency. Every holding is a **voucher** that describes a
Good, a Service, project effort, industry effort or infrastructure participation. People swap vouchers, close
multi-party barter rings, or give vouchers away. At a station (a public store's kiosk) a phone shows a swap QR code:
people's offers are matched first, and otherwise the common pool takes the vouchers and hands out the wished ones of
the same value, always within tolerance (±15 %).

The **golden Lion** (gL) is only the measure. It appears in small brackets (`Honey jar ×2 (≈ 24.00 gL)`) and lets
the matcher and the **8B** assistant balance one wish against another. The paper's money layer (start packs, lots
with serials, expiry, pools, speculation fee) is still in the code as settlement `"lions"`.

Sources: `../paper-golden-standard.md` (the golden-standard paper), the first 15 slides of the Prezi
(`../prezi/`), and the critiques in `../discussions-tree.md`, answered in [docs/SOLUTIONS.md](docs/SOLUTIONS.md).
The architecture is reused from chaosD6.

## The repos (all inside `crypto-anarchy/`, published on Radicle)

| repo | what | branches |
|---|---|---|
| **cryptoAnarchy** | this: ledger fold, barter matcher, 8B assistant, node, API, web UI, Godot client, tools | `main` |
| **cryptoAnarchy-Profiles** | one signed profile per person / group | `persons/<z6Mk…>`, `groups/<slug>` |
| **cryptoAnarchy-HashGraph** | every activity of every person, signed events with location | `ledger/persons/<z6Mk…>`, `ledger/groups/<slug>` |
| cryptoAnarchy-Goods / -Services / -Projects | voucher definitions anyone may add | `main` |
| cryptoAnarchy-Infrastructure | common-pool infrastructure, participation vouchers (road-work hours …) | `main`, `infrastructure/<domain>` |
| cryptoAnarchy-Industry | industries, factories, products, industry-effort vouchers | `main`, `industry/<sector>` |

## Stack (chaosD6)

- **Radicle**: the durable layer; git branches in each person's namespace, seeded by the OCI peer.
- **libp2p gossipsub**, the **Nostr bus** (kind 29518, tag `cryptoanarchy:<network>`) and **GunDB** heads carry live
  propagation. Peers that were offline catch up by compare-then-pull over event-hash digests (`src/set-sync.mjs`).
- **HashGraph**: each event has a `self_parent` and an `other_parent`. The total order is (at, author, seq, hash), and equivocation is detected.
- **TMJ**: the economy map exports as a Tiled JSON map (`ca tmj`, `GET /api/map.tmj`), which the Godot client and Tiled open.
- **The 8B**: Qwen3-8B on llama.cpp, the desktop's own model first, then the always-online OCI peer through its gate
  (`https://ca.92-5-138-121.sslip.io/llm-big`, ed25519 device signatures under cryptoAnarchy's own domain
  `cryptoanarchy-oci/1`; nothing is shared with chaosD6's keys or signatures). It proposes barters, and every proposal is
  validated against the ledger before it is shown. Without the 8B, the deterministic matcher answers.
  See [infra/oci/README.md](infra/oci/README.md).

Every peer is equal. The OCI node is just an always-online peer: it seeds, relays and holds the HashGraph for its
location. The one difference from a phone is that it serves 8B requests through its gateway.

## Run

```
node bin/ca.mjs profile --handle ana --region BG-22 --home 42.69,23.32
node bin/ca.mjs act gsp_register '{"def":{"repo":"goods","id":"good_bread_loaf"},"units":20}'
node bin/ca.mjs serve                       # http://127.0.0.1:7457: wallet, market, barter rings, map, histogram, pool, network
node bin/ca.mjs ask "my bicycle is broken, I bake bread"      # the 8B proposes barters
node bin/ca.mjs barter                      # the matcher's rings for me
node bin/ca.mjs voucher <holding>           # a voucher's signed card as a QR code (also: web Wallet → QR)
node bin/ca.mjs swap --give <holding>:2 --want goods/good_eggs_dozen:4 --station any   # QR to show at a station
node bin/ca.mjs station "cryptoanarchy:swap:…" --ack                                  # be the station: exchange it
node bin/ca.mjs tmj --out map.tmj           # the HashGraph map for Tiled / Godot
node bin/ca.mjs sync                        # Radicle fetch + push my branches

node bin/ca.mjs simulate --out demo/demo-events.json && node bin/ca.mjs serve --demo demo/demo-events.json
node tools/check-all.mjs                    # every oracle
```

Zero dependencies (Node ≥ 18). The live tiers are optional: `npm install` the `optionalDependencies` for libp2p, Nostr and Gun.
Godot client: [godot/README.md](godot/README.md).

## Layout

```
src/      canonical identity events economy barter assistant llm ratings catalog profiles hashgraph-store gitstore
          stats tmj matcher node server live set-sync nostr-bus radicle jsonlogic
rules/    economy.json (versioned rules; trade.settlement = barter)
tools/    *-check.mjs oracles, check-all, simulate, world, defs/ (data-repo checker, synced), repos/ (Profiles/HashGraph
          tools, synced by repo-sync.mjs), seed-data.py
web/      the local web UI          godot/   the Godot 4 client          infra/oci/   the always-online peer + 8B
docs/     ECONOMY.md (paper → rules → code → oracle)   SOLUTIONS.md (every critique → mechanism)
```
