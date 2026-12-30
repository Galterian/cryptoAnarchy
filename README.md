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

## The first start (demo phase)

**cryptoAnarchy runs in demo mode during the demo period.** Every node plays the shared demo, plus its own sandbox.
The header shows **demo · sandbox**. Start it in the cryptoAnarchy root:

```
~/crypto-anarchy/cryptoAnarchy$ node bin/ca.mjs serve --demo demo/demo-events.json --port 7460
```

Then open http://127.0.0.1:7460.
- `demo/demo-events.json` isn't in the repo: `bash tools/demo-fetch.sh` downloads it.
- The installer (`tools/desktop/wsl-install.sh` → `fresh-start.sh`) starts the same command on its default port, 7457.
  It adds `--no-publish`, so a new node keeps its sandbox local until you choose `--publish`. It prints this command in a
  DEMO MODE box.
- Every event and every deal in the demo period is a real one. They are kept, never removed.

Every new install (the phone's APK, a fresh desktop) starts on the demo HashGraph (`demo/demo-events.json`: 40
simulated people in eight Bulgarian cities, keys from the demo's seed) and its **sandbox** (`demo/sandbox-events.json`):
acts are signed events kept there, on top of the demo.

```
 welcome dialog / ca onboard ── name (required), region (the list, or the location service), who I become, the rest optional
          │
          ▼  src/onboard.mjs (a job: the waiting widget follows GET /api/onboard)
   who I become: one I pick (take: @handle — the list shows each one's vouchers, trades, rings, packed deals),
   else the first free member of my region ── ► their profile signed again with my name; topped up to ≈ 5,000 gL;
          │ none free, or take: 'new'           a barter ring and a packed deal if they have none
          │                                     (not a station, not played by a human, not taken)
          ▼
   a new member (key = sha256(seed:handle))
     person_join · 2 neighbours vouch · the monthly package · own vouchers (+ attests) · wishes ·
     trades both ways (+ ratings) · a barter ring · a packed deal · a gift to the pool · priorities · votes ·
     gifts up to ≈ 5,000 gL
          │
          ▼
   <home>/demo-claim.json: this node plays that person from then on
```

The demo people's signatures (vouches, gifts, answers to an offer) come from the node that hosts the demo (the phone on
its own, or the desktop); a peer that syncs with a host (`--peer`) does not onboard. Each standalone install has its own
sandbox, so two phones may take over the same person; the claims meet only where sandboxes are shared. Outside the
demo the same dialog signs my profile. The stations are Sofia Station and Plovdiv Station.

**Another desktop in the same demo** (a third node next to the host desktop and its phone). The node that hosts it:

```
bash tools/desktop/share-host.sh [--on 192.168.1.9]       # WSL only: Windows forwards the port (asks to allow it)
node bin/ca.mjs serve --demo demo/demo-events.json --port 7460 --listen 0.0.0.0
```

The other desktop then joins, either with a fresh install or with an existing checkout:

```
curl -fsSL https://dimensions-4e9ae.web.app/crypto-anarchy/install/wsl-install.txt | bash -s -- --peer http://192.168.1.9:7460 --publish
bash tools/desktop/fresh-start.sh --peer http://192.168.1.9:7460 [--as <handle>] [--publish]
```

- **Who it plays.** It lists the demo people the host has free and plays the one picked (`--as`). The host never signs for that person then.
- **One sandbox.** All the nodes share the host's sandbox, so every node sees every offer and trade.
- **Kept apart.** The peer's sandbox is `<home>/peer-sandbox-events.json`, and what that checkout signed on its own stays where it was.
- **Publishing.** `--publish` pushes the shared sandbox to the demo-<name> branches in the peer's own Radicle namespace.
- **Access.** Other machines reach only `/api/peer/…`: the API has no login, so the wallet and signing stay with each machine.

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
node bin/ca.mjs onboard --demo demo/demo-events.json --name "Ivan Petrov" --region BG-22   # the first start, from a terminal
node bin/ca.mjs onboard --demo demo/demo-events.json --people --region BG-22     # the demo members free to take over (vouchers, trades, rings, packed deals)
node bin/ca.mjs onboard --demo demo/demo-events.json --name "Ivan Petrov" --take @stoyan   # become that one (topped up to ≈ 5,000 gL)
node bin/ca.mjs onboard --demo demo/demo-events.json --name "Ivan Petrov" --region BG-22 --new   # a new member, even where one is free
```

A fresh desktop (Linux, macOS, WSL): full clones of the eight repos, the Radicle node, your place in the demo, the node.
It asks your name and location (the demo's regions are listed; Enter = Sofia, BG-22):

```
bash tools/desktop/fresh-start.sh [--dir ~/crypto-anarchy] [--name "…"] [--region BG-22] [--home <dir>] [--no-serve] [--publish]
```

```
node tools/check-all.mjs                    # every oracle
```

Zero dependencies (Node ≥ 18). The live tiers are optional: `npm install` the `optionalDependencies` for libp2p, Nostr and Gun.
Godot client and the Android app: [godot/README.md](godot/README.md). The iOS app: [ios/README.md](ios/README.md) (built on a Mac: `bash tools/ios/build.sh --run`).

## Resource Gateway (external systems register goods)

Any program on the same device (a game, a workshop tool …) can register its resources as the person's tradeable goods.
`ca serve` listens for it on loopback, on its port + 1 (7457 → 7458; `--gateway-port N`, `--no-gateway`).

- **Client.** Copy [sdk/ca-gateway-client.mjs](sdk/ca-gateway-client.mjs) into the program. It has no dependencies.
- **Key.** The system makes its own ed25519 key and signs every request with it (`cryptoanarchy-gateway/1`).
- **Pairing.** The person approves the system once in the wallet (Wallet → Systems, a 6-digit code). That signs `gateway_key`.
- **Registering.** Each registration is the person's own `gsp_register` event, carrying the system's signed request. It is one voucher per ref, unique per realm, at most 100 units a month.
- **gL anchor.** The acquisition time (`anchor.hours` × the labour hour, plus any inputs) gives the value at once.
- **Without an anchor**, the value forms by trades (src/valuation.mjs):
  - It needs windows of 10 two-party barters against goods that already have a gL, with ≥ 5 counterparties and ≤ 2 trades per counterparty.
  - Each window's median becomes the value.
  - The value is stable after 2 windows in a row within ±10 %.
  - A trade that disagrees with an anchor by more than 15 % only flags the anchor (disputed).
- **Hand-over.** Whoever got it in a barter clicks "collect in <realm>" (redeem → owed). The issuer's system then delivers the payload, and the collector's system takes it in (inbox → received).
- **chaosD6** is one such system. Its card / character toggles live in the character Edit (game/ca-bridge.mjs).
- **Oracles:** `node tools/gateway-check.mjs`.

## Layout

```
src/      canonical identity events economy barter assistant llm ratings catalog profiles hashgraph-store gitstore
          stats tmj matcher node server live set-sync nostr-bus radicle jsonlogic onboard (the first start)
rules/    economy.json (versioned rules; trade.settlement = barter)
tools/    *-check.mjs oracles, check-all, simulate, world, desktop/fresh-start.sh (a fresh desktop), ios/ (the iOS build), demo-fetch.sh, defs/ (data-repo checker, synced), repos/ (Profiles/HashGraph
          tools, synced by repo-sync.mjs), seed-data.py
web/      the local web UI          godot/   the Godot 4 client, the Android app          ios/   the iOS app          infra/oci/   the always-online peer + 8B
docs/     ECONOMY.md (paper → rules → code → oracle)   SOLUTIONS.md (every critique → mechanism)
```
