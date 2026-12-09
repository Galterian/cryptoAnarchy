# cryptoAnarchy — Godot 4 client

A desktop/mobile client for a local cryptoAnarchy node. It shows the HashGraph map and your vouchers, lets you
barter on the market, propose and sign barter rings, and vote. It also draws a histogram of the exchanges. It is a
view and a signer front-end only. The node (`bin/ca.mjs serve`) holds the key, signs the events and validates the
ledger. The client never sees a private key.

**Nothing is traded in a currency.** Every holding is a *voucher*: a Good, a Service, project effort, industry effort
or infrastructure participation. Trades are barters, rings or gifts. The golden Lion (gL) is only a measure, so the
client always shows it second and small, after the item: `Honey jar ×2  (≈ 24.00 gL)`. It never shows a balance.

| Tab / area | API | What it shows |
|---|---|---|
| Map (left) | `GET /api/map.tmj` | The HashGraph as a Tiled map (`src/tmj.mjs`, schema `cryptoanarchy-tmj-1`). Layers are heat cells, flows coloured by kind (barter / gift / ring / trade), located events coloured by type, regional pools and persons. Drag to pan, use the wheel to zoom, click to inspect. The layer checkboxes toggle each layer. The time slider and ▶ replay the graph up to a moment, using the `at` property. |
| Inspect | — | The properties of the clicked object. Amounts appear as measures, `(≈ x gL)`. |
| Wallet | `GET /api/me` | **My vouchers** (`name ×units  (≈ gL)`) plus their total `wallet.measured_value`, ratings, what I owe the pool, and suggestions (the offers that match my wishes, and what I would give for them). |
| Market | `GET /api/market`, `POST /api/act` | Open offers: what is offered, what the seller wants (barter) or 🎁 gift. **Barter 1** signs an `accept` with `give` built from my own matching vouchers. It is disabled when I hold none. **Take 1** accepts a gift. In both cases `other_parent` = the offer. |
| Barter rings | `GET /api/barter?for=<me>`, `POST /api/act` | Open rings that include me, with a **Sign** button (`ring_sign`, `other_parent` = ring). Below them are the rings the matcher finds, with a **Propose ring** button (`ring` with the matcher's `body`). If none closes through me, it lists the rings among the others. |
| Proposals | `GET /api/proposals`, `POST /api/act` | Live tallies. The −6…+6 buttons sign a `vote`, and a minus vote needs the comment field. |
| Histogram | `GET /api/histogram?by=day\|week\|month` | Events per bucket stacked by type. Click to switch to the measured value exchanged. |
| State | `GET /api/state` | The settlement mode, the measured value of all vouchers, pools, totals (as measures), the ledger invariant, and the last rejected events. |

## Run

1. Start a node (from `cryptoAnarchy/`):
   ```sh
   node bin/ca.mjs serve                                  # your own node: reads/writes the HashGraph + Profiles repos
   node bin/ca.mjs simulate --out demo/demo-events.json   # or a demo world (barter economy)…
   node bin/ca.mjs serve --demo demo/demo-events.json     # …served read-only: the action buttons are disabled
   ```
2. Open `godot/project.godot` in Godot 4.5 (GL Compatibility renderer) and press Play. Or run it from the command
   line: `godot --path godot -- --api=http://127.0.0.1:7457`.

You can edit the node URL in the top bar and press Reload. The URL is saved to `user://settings.cfg`. If the node
can't be reached, the client opens `sample/hashgraph-map.tmj` read-only: a barter simulation of 15 persons over 40
days, with the histogram derived from the map's events layer.

The same `.tmj` opens in [Tiled](https://www.mapeditor.org/) too: `node bin/ca.mjs tmj --out hashgraph-map.tmj`.

## Validate (headless, inside WSL / Linux)

```sh
bash godot/tools/headless-check.sh            # --check-only every script + offline probe on the sample map
bash godot/tools/online-check.sh [demo.json]  # serves the demo read-only on :7462 and probes market/rings/wallet/act
```

Both copy the project to `/tmp/ca-godot` first, so the import never writes `.godot/` into the source. `GODOT=` can
override the binary. It defaults to `~/godot-android/4.5.2/Godot_v4.5.2-stable_linux.x86_64`.

## Files

- `scenes/Main.tscn` is the root scene. `scripts/Main.gd` builds the UI in code.
- `scripts/MapView.gd` (`HashMapView`) parses the TMJ and draws the map with `_draw()`: pan, zoom, pick and the time filter.
- `scripts/Histogram.gd` (`HistogramChart`) draws the bar chart with `_draw()`, with an offline bucketing fallback.
- `scripts/Api.gd` (`Api`) is the JSON client (one `HTTPRequest` per call).
- `sample/hashgraph-map.tmj` is the offline sample. Regenerate it with `node bin/ca.mjs simulate --persons 15 --days 40 --out /tmp/s.json && node bin/ca.mjs tmj --demo /tmp/s.json --out godot/sample/hashgraph-map.tmj`.
- `tools/` holds the headless validation scripts (`probe.gd` drives the UI without a window).

## Limitations

- The node binds 127.0.0.1, so on a phone the node must run on the phone itself, as in chaosD6's embedded peer.
  Pointing the client at another machine's node would mean signing with that machine's key, so it isn't supported.
- There is no map tile background (OSM). The map is the projected graticule plus the HashGraph layers.
- Creating offers and wishes, registering vouchers, `give` and profile edits aren't in the client yet. Use the web UI
  or `ca act`. Barter accepts are one unit at a time, with an automatic give list.
- The client reloads everything after each action. There is no live push from the gossip tier yet.

## Android APK

`bash tools/android/build-apk.sh` (in WSL, from `cryptoAnarchy/`) builds `dist/android/cryptoanarchy-debug.apk`
(package `net.cryptoanarchy.app`, arm64). It works the way chaosD6's phone build does, with cryptoAnarchy's own copies of the
plugins, so nothing of chaosD6 is touched:

| Piece | What it does |
|---|---|
| `godot/android/plugins/ca_node` (`CaNode`) | nodejs-mobile (Node 18) in a foreground service; runs `tools/android/mobile-entry.mjs` → `bin/ca.mjs serve --demo` on 127.0.0.1:7457. `node_ready(port)` fires on its "cryptoAnarchy … on http://127.0.0.1:N" line. |
| `godot/android/plugins/ca_webview` (`CaWebView`) | a full-screen WebView over Godot showing that node's web UI (the same `web/` as the desktop). Links to other sites (↗ Radicle) open in the phone's browser. |
| `scripts/EmbeddedNode.gd`, `scripts/MobileWebView.gd` | autoloads: start the node, then open the WebView. They do nothing on the desktop. |
| `tools/android/stage-node.sh` | copies `bin`, `src`, `web`, `rules`, the demo and the data repos' defs into the plugin's `assets/nodejs-project/` (3.8 MB, no npm packages) |
| `tools/android/fetch-libnode.sh`, `port-template.py` | the nodejs-mobile v18.20.4 `libnode.so`; the Godot 4.5.2 Android build template plus the plugin registration |

The phone's node has its own key (`user://ca-home/identity.pem`) and plays the demo sandbox: barter as itself or as
any demo person. Signing: the debug keystore comes from `/home/galt/godot-android/env.sh`. `--release` needs
cryptoAnarchy's own release keystore in `GODOT_ANDROID_KEYSTORE_RELEASE_{PATH,USER,PASSWORD}`; it never falls back to
the debug key. Install with `adb install -r dist/android/cryptoanarchy-debug.apk`.
