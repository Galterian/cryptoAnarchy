# The cryptoAnarchy economy: from the paper to the code

This document links each rule of the paper (`../paper-golden-standard.md`, sections 1–6) and of the Prezi's first 15 slides (`../prezi/prezi-transcript.md`) to the mechanism that implements it:

- the parameter in `rules/economy.json`;
- the signed HashGraph event that triggers it;
- the function in `src/economy.mjs`;
- the oracle in `tools/economy-check.mjs` (or `tools/exchange-check.mjs`).

Slides 16–29 are out of scope. The Holochain / Holo / HoloFuel / DNA / Zome technical vision in the Prezi is obsolete and is not used anywhere. The transport stack is described in [Stack](#stack).

All amounts are integer **minor units**: `currency.minor_units = 100`, so 230000 = 2300.00 golden Lions (gL).

## Barter economy (default)

The user's correction (2026-12-08) is the governing rule: *"nothing is trade in any currency, everything is barter in
vouchers that describes the good ↔ service ↔ project effort ↔ industry effort ↔ infrastructure participance. The golden
lion … is in small brackets and is used to orientate you what is the value of this, and to help measurement to 8B
when searching for your wish against other participants wishes."*

So with `trade.settlement = "barter"` (the default in `rules/economy.json`):

- every holding is a **voucher**;
- a trade swaps vouchers, closes a ring, or gives a voucher away;
- the golden Lion is only a **measure**: market values in gL say what a voucher is worth, and the UIs show them in small brackets (`Honey jar ×2 (≈ 24.00 gL)`);
- no money lots exist at all.

Oracles are in `tools/barter-check.mjs` (38 checks) and `tools/assistant-check.mjs` (13 checks).

| Rule | Mechanism | rules key | Event(s) | Code | Check |
|---|---|---|---|---|---|
| Nothing is paid in any currency | `barter(R)` switches the money paths off. No start-pack mint, no Good mint into pools, no reprice mint/burn, no allowance. `transfer` and `exit` are refused. | `trade.settlement` = `"barter"` | `transfer`, `exit` (refused) | `barter()`, `payStartPack`, `mintGood`, `closeMonth`, cases `transfer` / `exit` | "barter is the default settlement", "Lion transfer refused", "no money exists" |
| Vouchers and their kinds | A holding (`gsp_register`) is a voucher for a definition in a data repo. The optional `voucher` field of a definition names what it stands for: `good`, `service`, `project_effort`, `industry_effort` or `infrastructure_participation`. Examples are `infra_road_work_hour`, `infra_clinic_volunteer_hour`, `prod_bicycle_assembly_hour` and `prod_greenhouse_shift`. A Good must still be attested before it can change hands. | `goods.attest_required` | `gsp_register`, `attest` | `VOUCHER_KINDS` in `tools/defs/defs-check.mjs`, `mintGood` (marks `minted`, measures only) | data repo checks |
| Membership without money | Vouches still make a member (anti-Sybil), but the start pack is 0: `start_paid` is set and nothing is minted. | `start_pack.vouches_required` | `person_join`, `vouch` | `payStartPack` | "vouched person is a member with 0 Lions" |
| Barter offer | An offer must say what it wants per unit (`want: [{def, units}]`), or be a gift (`price: 0`). `price`, if given, is only a reference value in gL; it defaults to the market value. | n/a | `offer` | case `offer` | "offer without want refused" |
| Bundles | `per` = how many units the `want` is asked for ("4 loaves for 1 jar" = `units 4, per 4, want 1 jar`). `per` must divide `units`, and an accept takes whole bundles only. | n/a | `offer {per}`, `accept` | cases `offer` / `accept` | "bundle size must divide the units", "half a bundle refused", "bundle measured in gL" |
| Accept = swap | `accept {offer, units, give: [{holding, units}]}` hands over the wanted vouchers and takes the offered ones, in one event or not at all. | n/a | `accept` (other_parent = the offer) | `acceptBarter` | "boris got a honey jar", "ana got two dozen eggs" |
| Gifts | Taking a `price: 0` offer moves the voucher with nothing in return. The giver's `social` rating rises by points bound to the gift's value (see *Ratings bound to value*). | n/a | `offer {price: 0}`, `accept` | `acceptBarter` | "service given away", "giving away raises social" |
| Give | `give {holding, units, to}` gives vouchers directly to a person, a group or a pool. Infrastructure participation (road-work hours) is given to `pool:<region>`; this raises `infrastructure`. Other vouchers given to a pool raise `common_good`, and a gift to a person raises `social`. All three are bound to the value given. | n/a | `give` | case `give`, `S.gifts` | "road work given to the pool raises the infrastructure rating" |
| Ratings bound to value (user 2026-12-08) | A gift or an infrastructure effort earns `value / point_value` rating points, at most `max_points_per_event`, times its kind's weight: infrastructure ×1.5, a service given ×1.2, other gifts ×1. `point_value` is one labour hour (start_pack.amount / 168 = 1369 = 13.69 gL), so one road-work hour to the pool earns 1.5 points. Gains are still divided by `1 + wealth / (rich_multiple × start pack)`. Governance acts earn fixed values in `governance`: a vote +0.2, a passed proposal +1 for its author, an elected officer +1. Proposing alone earns nothing, so spam does not pay. `infrastructure` and `governance` are their own rating parts. | `ratings.point_value` = 1369, `max_points_per_event` = 8, `weights`, `governance`, `score_weights` | `give`, `accept` (gift), `vote`, proposal close | `valuePoints`, `ratingConfig`, `createRatings` | "4 road-work hours earn 4× the points of one", "a big gift is capped", "a vote earns governance", "a passed proposal earns its author", "being elected officer earns governance" |
| The gL measure | Every barter trade records `measured: { take, give }` (gL value of what was taken and of what was given). Barter trades feed the monthly reprice: the bought def at the value given, each given def at its share. Values therefore follow real barter rates; nothing is minted. | `reprice.weight` | `accept`, `ring_sign` | `acceptBarter`, `signRing`, `closeMonth` | "trade measured in gL, fair" |
| Speculation in barter | There is no money, so there is no fee. A seller whose `want` is worth more than `(1 + barter_tolerance_pct)` × what they give gets +0.5 `greedy`, the trade is marked `greedy`, and `totals.barter_greedy` counts it. | `trade.barter_tolerance_pct` = 15 | `accept` | `acceptBarter` | "lopsided barter flagged", "greedy Param raised for the asker" |
| Barter rings | `ring {legs: [{from, to, holding, units}]}` sets up a closed barter among 2..`ring_max_legs` parties, where every party gives and receives. Each giver signs with `ring_sign` (other_parent = the ring). The last signature re-checks every leg (the giver still holds the free units) and swaps all of them at once. If any leg fails, the ring is `failed` and nothing moves. After `ring_days` it is `expired`. Fulfilled wishes are removed. | `trade.ring_days` = 3, `trade.ring_max_legs` = 6 | `ring`, `ring_sign` | `applyRing`, `signRing` | "matcher found the 3-ring", "not executed before every giver signed", "last signature executes the ring", "open chain refused", "ring failed atomically" |
| Swap at a station (user 2026-12-08) | `swap {give, want, pool?, station?, tolerance_pct?, days?}` exchanges my vouchers for the wanted ones. People's open offers come first, oldest first; each is taken like an accept, if its `want` is covered by what I give and it balances within tolerance. The common pool (`pool:<region>`) fills the rest from the vouchers it holds and stores what I gave that nobody took. Tolerance holds everywhere: what I get vs what I give, and the pool never pays out more than it takes in plus tolerance. Otherwise nothing moves. The pool hands out no promises. A pool swap does not reprice (no price is revealed). With `station` the swap waits, its units reserved, and the phone shows the signed event as a QR code (`cryptoanarchy:swap:<event>`). The station scans it, previews, and signs `station_ack`, which runs the swap against the state at that moment. A station is any member (an always-on kiosk peer); it has no authority, because the fold decides. | `trade.barter_tolerance_pct` = 15 | `swap`, `station_ack` | `applySwap`, `runSwap`, `ackSwap` | swap-check (30): "pool swap applied", "outside tolerance → rejected, nothing moves", "Cveta's offer filled; the pool untouched", "offer + pool, leftover honey stored", "the station's ack runs it", "an unacked swap expires"; station-check (13) end to end over HTTP |
| Voucher QR cards | Every voucher has a shareable QR code: a signed card (`ca.voucher/1`, domain `cryptoanarchy-voucher/1`) with the holding, def, name, voucher kind, units held, gL value per unit, ~100 m location and the signer. Whoever scans it verifies the signature offline, then their own fold (units can have moved since). `src/qr.mjs` is a zero-dependency encoder. | — | — | `src/voucher-card.mjs`, `src/qr.mjs` | qr-check (26): ISO vectors, an independent decoder, tampering caught |
| Stations are stores; the chain completes (user 2026-12-08) | A station is a market store without people. Goods handed in at a station swap are stocked on its shelf (`S.stock`: holding → station → units); `station_stock` records other deliveries. The pool hands out what the acking station physically holds first, and each got leg says where the goods are (`stocked_at`). `redeem` uses a voucher up: eaten at home (no station), picked up at a station (pick-up QR `cryptoanarchy:pickup:<signed redeem>`, the station acks and its stock drops), or a service received from its issuer (`provider`: the haircutter's promise rating rises). Every redeem burns the vouchers; when all of a holding is burned its chain is complete (`voucherTrace`: register → swaps / barters / gifts / rings → shelf → burn; `GET /api/voucher/:h/trace`). Stock never exceeds the units in circulation. | n/a | `redeem`, `station_ack {redeem}`, `station_stock` | `applyRedeem`, `runRedeem`, `applyStock`, `clampStock`, `voucherTrace` | chain-check: "the tomatoes handed in are stocked at that station", "the got leg tells where the goods are", "units waiting for pick-up are reserved", "the station handed out 3 kg: burned, out of its stock", "the chain completes", "service received: the voucher is burned", "stock cannot exceed the vouchers in circulation"; station-check end to end over HTTP |
| Take home and keep (user 2026-12-08) | At a station I can hand in goods and barter them for the station's vouchers. What I eat is burned (`redeem`, the ice cream); what I keep stays my voucher as long as I possess it and can be re-traded later (the bicycle): `pickup {holding, units, station}` takes it off the shelf (the station acks `{pickup}`), or `swap {take: true}` does it at once. Handing it in again later puts it back on a shelf. | n/a | `pickup`, `station_ack {pickup}`, `swap.take` | `applyPickup`, `runPickup`, `runSwap` | chain-check: "take: they left the shelf with her", "the ice cream is eaten: burned", "the bicycle stays my voucher, taken home", "a take-home is acked as {pickup}", "re-traded later: the bicycle is on the shelf again" |
| Barter online, deliver later (user 2026-12-08) | At the station without my goods: `swap {deliver: true, take: true}` — I get the goods for real now, and every Good I gave is owed (`S.deliveries`) to the partner or the station within the retention period (`trade.delivery_days` = 1). Accepting is a swap: `accept {deliver: true}` in the app owes the Goods of both sides; in a swap a partner's Goods on no shelf are owed to me as well. Handing over to the courier in time counts as on time; there is no bonus for delivering, only penalties, and when a delivery fails the one holding the goods pays (the sender, or the courier who picked them up). I send it by courier or by hand. The courier scans my signed delivery QR (`GET /api/delivery/:id`, `cryptoanarchy:delivery:`) and signs `courier {status: picked_up}`; the receiver (or that courier) signs `delivered`, and at a station the goods go on its shelf. Not handed over by the deadline → late: promise −`ratings.late_delivery` (1), notices to both. Still not delivered `trade.delivery_fail_days` (7) later → failed: whoever holds it loses promise again, and the notice points to a dispute. | `trade.delivery_days` = 1, `delivery_max_days` = 7, `delivery_fail_days` = 7, `ratings.late_delivery` = 1 | `swap.deliver`, `accept.deliver`, `courier` | `runSwap`, `oweDeliveries`, `applyCourier`, `deliveryTimer`, voucher-card `deliveryQr` / `verifyDelivery` | chain-check: "his honey is owed to the station, not on its shelf yet", "one day of retention", "the delivery QR verifies", "the sender does not confirm their own delivery", "the courier picked it up and delivered it in time", "not sent in time: late, promise penalty", "never delivered: failed", "online, no station: owed to the person", "accept with deliver: honey owed to Ana, bread owed to Boris", "handed to the courier in time: on time for the sender", "failed while the courier held it: the courier pays, not the sender", "no bonus for delivering on time", "swap online: both ways"; station-check: courier over HTTP |
| Provenance: everything is traceable (user 2026-12-08) | Every voucher's life is a chain of signed events, each one file on its author's branch of the HashGraph in Radicle (`ledger/persons/<id>/events/<YYYY-MM>/<seq>-<hash>.json`): registered where it was made (the tomato in the garden, with its owner), `move` when carried, swaps / barters / gifts / rings, shelves, courier pick-up · `checkpoint` · delivery, and the burn. `produce` turns inputs into a product, so a supply chain is a tree: `provenanceTree` gives the product, its inputs, theirs …, each with its timeline, places, route and km, and the Radicle file of every step (`GET /api/voucher/:h/tree`, `GET /api/event/:hash`; web: click a product; `ca tree <holding>`). | n/a | `produce`, `move`, `courier {checkpoint}` | `applyProduce`, `provenanceTree`, `routeOf`, `voucherTrace` | chain-check: "a move records where the good is now", "only what I hold goes into a product", "the inputs are burned into the product", "the tree: basket ← ketchup (← tomatoes, cooking) + honey", "the tomato's owner and the garden it came from", "its travel to the station and into the ketchup", "the route garden → road → station", "every step points to its signed HashGraph event", "a service hour is traced into the product too" |
| The monthly package (user 2026-12-08) | Governance votes a list per region (`proposal {kind: monthly_package, items: [{def, units, obligation?}]}`; default `rules.package.monthly`). At every month close each member gets the goods and services out of the common pool (region, then global) while it lasts — only existing vouchers, so only existing goods; what is missing is logged as short. Infrastructure participation comes as obligations: new, non-transferable vouchers owed to the commons (no give, offer, swap, ring or burn). Doing the hours = `redeem` with `station` (someone at the site confirms): burned, infrastructure rating +value points. Hours left at the next month close expire: promise −0.5 each and a notice. | `package.monthly` | `proposal`, month close, `redeem` | `distributePackages`, `packageOf`, `packageProblem` | chain-check: "the package passed and is set for the region", "bread comes out of the common pool", "an obligation is not given or offered away", "an obligation needs someone to confirm the work", "doing the obligation raises the infrastructure rating", "the missed hour expires at the month close" |
| Packed deals (user 2026-12-08) | A ring in which each party gives a pack and gets a pack of several vouchers (goods, services, project / industry effort, infrastructure participation). `findPacks` takes party groups from the wish graph (cycles up to 3), makes every wished voucher inside the group an item, then tunes units ±1 until every party's pack out and pack in are within the barter tolerance, keeping all items when it can. At least one party gives or gets 2+ kinds. Posted and signed as a `ring` (up to `trade.pack_max_legs` = 16 legs, at most `ring_max_legs` parties). | `trade.pack_max_legs` = 16 | `ring`, `ring_sign` | `findPacks` (barter.mjs), `applyRing` | chain-check: "a packed deal with 4 legs is found", "each side gives and gets a pack, balanced within tolerance", "all four legs moved at once", "obligations never go into a pack" |
| Finding rings | `findRings(S)` builds a giver → taker graph from free vouchers and wish lists. It finds simple cycles of up to `maxLen` parties by bounded DFS, then picks the units per leg (floor/ceil search) that make the worst party's gives and gets closest in gL. It returns `{legs, parties, balance, imbalance, fair, km}`, fair first. It only suggests: anyone may post a suggestion as a `ring`. | `trade.barter_tolerance_pct` | n/a | `src/barter.mjs` `findRings`, `supplyOf`, `ringBody` | "ring is balanced in gL" |
| Common pool in barter | A pool holds the vouchers given to it. `pool_spend {holding, units, to}` hands pooled vouchers to the person a vote puts in charge (regional pool first, then `pool:global`). | `governance.*` | `give`, `proposal {kind: pool_spend}`, `vote` | `applyProposal`, `closeProposal` | "pool_spend of vouchers passed", "the pool handed the road-work vouchers to the project runner" |
| Promises backed with vouchers | Backers accept a promise offer with `give`; what they gave is kept in `h.paid_with`. On default, each backer gets their vouchers back from the promiser as far as the promiser still holds them. The rest is recorded as a debt in units, and the promise rating falls. | `promises.default_deliver_days` | `accept`, clock | `acceptBarter`, `defaultPromise` | "promise defaulted", "backer got the honey back", "promise rating hit" |
| Burn and leave | Burning a minted Good is only measured (`totals.goods_burned`); destroying a long-lifespan Good costs −0.5 `common_good`. On `person_leave` the leaver's vouchers go to their regional pool. | n/a | `burn`, `person_leave` | cases `burn` / `person_leave` | none yet |
| Invariant in barter | No money exists, so `supply = 0 = expected` and `drift = 0`. `invariant(S).measured_value` (= `backing`) is the gL measure of all attested Goods; `personView().measured_value` is one person's vouchers. | n/a | n/a | `invariant`, `personView` | "invariant (no money) holds", "the vouchers are measured in gL" |

### Not yet barter-aware (code gaps)

- **Group split.** Vouchers that come into a group stay with the group; `splitToGroup` splits only Lions (`lions` mode).
- **Voucher expiry.** Short-lifespan Goods have `expiry_days` in their definitions, but the fold doesn't expire holdings. The lot expiry has nothing to work on in barter.
- **Allowance.** `allowance.monthly_per_person` is ignored in barter. A barter allowance would hand out pooled vouchers.
- **Rich damping:** done. `ratings.mjs richness()` and `personView().rich` read the gL measure of the vouchers held under barter. The rich-receiver lot clock is a lions-only notion.
- **Speculation fee.** The paper's fee is replaced by the greedy mark. There is no pool income from speculation in barter.

### The 8B assistant

The "8B" is the Qwen3-8B model on llama.cpp (the chaosD6 setup). Clients try the desktop's own model at
`http://127.0.0.1:8096` first, else the always-online OCI peer through its gate at `https://<host>/llm-big`. It
**proposes** barters; it never acts.

- **What it reads** (`src/assistant.mjs` `context()`). A compact prompt containing:
  - my vouchers (`v#`, with the gL measure each);
  - my wishes;
  - the 25 nearest open offers (`o#`, with distance, what they want, or "gift");
  - who wishes for what I hold;
  - the matcher's rings that include me (`r#`, with imbalance);
  - up to 60 catalog entries (those matching my words first);
  - optional free text ("my bicycle is broken, I bake bread").
- **The answer** is held to `ANSWER_SCHEMA`: up to 8 proposals `{kind: accept|ring|offer|wish|give, offer|ring|holding|def|to, units, want, why}`. The request is an OpenAI-compatible `POST /v1/chat/completions` with `response_format: json_schema`, `enable_thinking: false` and `/no_think`.
- **Validation** (`validate()`). Each proposal is checked against the folded ledger before anyone sees it:
  - ids must exist (open offer, my voucher, catalog def);
  - I must hold the units to give, and bundles must be whole;
  - no promise for a promise.

  It is then turned into a ready-to-sign event (`accept` with `give` and `other_parent`, `ring` or `ring_sign`, `offer` with `per`, `wish`, `give`) with its gL `gives` / `gets` and `fair` flag. Invalid proposals are returned in `dropped` with the reason. Checks: "hallucinations dropped with reasons", "fair and lopsided offers measured in gL".
- **Fallback.** If no 8B is configured or it is unreachable (local unreachable → OCI once, then the matcher), `matcherProposals()` answers with the matcher's affordable offers and fair rings. Checks: "fallback to the matcher", "no 8B configured → matcher".
- **Device signature** (`src/llm.mjs`). On https the request carries `X-Chaos-Device`, an ed25519 signature by the person key over `"chaosd6-oci/1\n<id>\n<METHOD>\n<path+query>\n<sha256(body)>\n<ts>\n<nonce>"`. This is byte-compatible with the chaosD6 gate. A master key in `<home>/llm.json` (`big_key`) is sent as Bearer when set. Check: "device signature verifies (chaosd6-oci/1)".
- **Access.** `POST /api/assistant {text, for}`, `GET /api/llm` (where the 8B is, plus `/health`), `ca ask "…"`, `ca llm`.

## The paper's money layer (settlement `"lions"` only)

Everything below describes the paper's golden-standard money mechanics: start packs, lots, expiry, pools, speculation
fee and the §4 invariant with backing. They apply only when `trade.settlement = "lions"`. `tools/economy-check.mjs`
and `tools/exchange-check.mjs` run in that mode, and `node tools/simulate.mjs --settlement lions` simulates it.

## How the ledger works, in one paragraph

There is no bank, no server and no key for the common pool. Every person appends signed events to their own chain, published as a Radicle branch in `cryptoAnarchy-HashGraph`. Each peer independently runs `foldLedger(events, { rules, catalog, profiles, asOf })` (`src/economy.mjs`):

1. Verify every signature and drop duplicates.
2. Detect forks and gaps in each author's chain.
3. Sort the events in a deterministic total order (`compareEvents`: at, author, seq, hash).
4. Apply them one by one. Between events, `sweepTo()` fires the clock-driven rules: month close, proposal close, promise deadline and lot expiry.

Peers that hold the same events compute the same balances, pools, market values, flags and ratings. The check *"Determinism: any order of the same events gives the same state"* proves it. A rejected event stays in the log with its reason (`S.rejected`), so nobody can silently disappear an event.

Money lives in **lots**: `{ serial, owner, amount, since, parent, flagged_at, region }`. This is the paper's "each golden Lion has a serial number" (§2). Paying splits a lot; the paid part becomes a child lot with a new serial and keeps `parent`. The ownership history therefore stays traceable. A lot is owned by one of:
- a person id (`z6Mk…`);
- a group (`group:<slug>`);
- a pool (`pool:<ISO 3166-2 region>`, or `pool:global` for the central pool).

## Rule map

### §1 Initial phase

| Paper / slide | Mechanism | rules key | Event(s) | Code | Check |
|---|---|---|---|---|---|
| "Use the average salary (for one month) as a startup package in golden Lion tokens for each user." (§1, slide 12) | A member gets `start_pack.amount` once, minted into their own lot. Anti-Sybil: a new person gets it only after `vouches_required` vouches from members who already have their start pack. Genesis members (`start_pack.genesis`) get it at once. | `start_pack.amount` = 230000, `start_pack.vouches_required` = 2, `start_pack.genesis` | `person_join`, `vouch` | `applyEvent` cases `person_join` / `vouch`, `payStartPack`, `mint` | §1 block: "genesis start pack", "no start pack before vouches", "one vouch is not enough", "two vouches pay the start pack", "self vouch rejected" |
| "Each GSP costs the same amount of golden Lions as that GSP costs in Lions in the current country (the government regulated value)." | Every GSP definition in the data repos (`cryptoAnarchy-Goods/-Services/-Industry/-Projects/-Infrastructure`) has a `ref_value`. A def's market value starts at `ref_value`. The data repos' `tools/check.mjs` keeps `ref_value` near the inputs plus the labour hours ("fair line": hour value 1369 = 230000/168). | n/a (data repos, `policy.json`) | `gsp_register` names `def: { repo, id }` | `marketOf` (value starts at `def.ref_value`), `src/catalog.mjs` `normaliseDef` | data repos: `node tools/check.mjs` |
| "The promise … is equalized to a debt or stock exchange share." | A Promise is a holding with `gsp: 'promise'`. Its units are sold like shares. What the backers paid is recorded per holder (`h.paid`), so a default can refund them. | `promises.default_deliver_days` = 90 | `gsp_register` (promise def), `offer`, `accept` | `gsp_register` branch for `def.gsp === 'promise'` | Promises block |
| "The common pool has no budget initially." | Pools start with no lots. They only receive money from new Goods, speculation fees, expiry, charge-backs, gifts and the balance of persons who leave. | `pools.regional` = true | n/a | `newState` (empty `lots`) | every block checks `invariant(S).drift === 0` |

### §2 Economic regulation and inflation/deflation

| Paper / slide | Mechanism | rules key | Event(s) | Code | Check |
|---|---|---|---|---|---|
| "Whenever a new good is added the same … value is added to the system as golden Lions … into the common pool." (§2, slides 6, 13) | `gsp_register` of a Good creates a holding. It is **minted only after `attest_required` other members attest it**; the author can't attest their own Good. The mint is `value × units`, paid into the author's regional pool, and `central_share_pct` of it goes to `pool:global`. Services and promises never mint (§4: "only the new Goods are expanding the economy"). | `goods.attest_required` = 2, `pools.central_share_pct` = 10 | `gsp_register`, `attest` | `mintGood`, `mintToPools` | §2 block: "no mint before attests", "own attest rejected", "pool minted the Good value", "central pool share 10 %" |
| "Trading a GSP significantly over the country market value: the seller must pay 50% of the difference." | When an `accept` happens at a price above `value × (1 + tolerance_pct/100)`, the seller pays `floor(fee_share × (price − value) × units)` to the regional pool. "Significantly" is read as more than `tolerance_pct`. | `speculation.tolerance_pct` = 10, `speculation.fee_share` = 0.5 | `accept` | `applyEvent` case `accept`, `S.totals.speculation_fees` | §2 block: "within tolerance: no fee", "speculation fee = 50 % of the difference", "seller balance after fee" |
| "Each month the GSP market values are updated based on the sellers speculations (50% on the top difference …)." | At each UTC month boundary, every def that traded that month moves halfway to its average traded price: `value += weight × (avg − value)`. For Goods, the change in backing is minted into the pools (price rise) or burned from them (price fall), so money keeps tracking goods value. | `reprice.weight` = 0.5 | none (clock) | `closeMonth`, `mintToPools` / `burnFromPools` | §2 block: "reprice towards the month average", "reprice mint", "invariant after reprice" |
| "If the golden Lion does not change its owner for one month a yellow flag … After … the second month … it becomes expired … a new golden Lion is generated … in the common pool (history preserved)." | A person's or group's lot that hasn't moved for `yellow_days` gets `flagged_at` and a `yellow_flag` notice. At `expire_days` it is replaced by a new lot (new serial, `parent` = old serial, `expired_from` = old owner) owned by the pool of the lot's region. The owner gets an `expired` notice and +1 `greedy`. Pool lots never expire. Spending resets the clock, because the payee's lot gets `since = now`. | `expiry.yellow_days` = 30, `expiry.expire_days` = 60 | none (clock) | `sweepTo`, `expireLots` | expiry block: "yellow flag after 30 days", "idle start pack expired, fresh transfers stay", "expired lot in the pool with its parent serial", "greedy param after expiry" |
| "Transferring the golden Lion towards the user above some social status criteria does not restart the expiration counting." | If the payee holds more than `rich_multiple × start_pack.amount`, the moved lot keeps its old `since` and `flagged_at`. Rich people therefore can't refresh each other's money by passing it around. The "social status criterion" is implemented as wealth only. | `expiry.rich_multiple` = 10 | any payment | `pay` (`keepClock = isRich(ctx, to)`), `isRich` | expiry block: "lot sent to a rich user kept its old clock and expired" |

### §3 Golden standard protection measures

| Paper / slide | Mechanism | rules key | Event(s) | Code | Check |
|---|---|---|---|---|---|
| "Burning a GSP with long expiration lifespan … she/he is charged back to pay the GSP value … to the common pool, and those Golden Lions are burned from the common pool." | Burning minted long-lifespan Good units charges the burner `value × units` (as much as they hold) into the regional pool. The pool then burns the same value. Any unpaid rest becomes a **debt** `{ amount, holding, pool, sellers[] }`. | `lifespan: 'long'` on the def | `burn` | `applyEvent` case `burn`, `burnFromPools`, `S.debts` | §3 block: "destroyer paid what it had", "rest is a charge-back debt" |
| "If the malicious user does not pay and delete his user, the direct sellers of that GSP are charged back." | On `person_leave`, debts are paid first from the leaver's balance, then from each **direct seller** of the destroyed holding (taken from `S.trades`). The rest of the balance goes to the regional pool. After leaving, the author's events are rejected. | n/a | `person_leave` | case `person_leave` | §3 block: "direct seller charged back on leave", "no events after leaving" |
| "A GSP with short expiration lifespan is burned … the same amount of golden Lions is burned from the common pool." | Burning minted short-lifespan Good units burns `value × units` from the pools. There is no charge-back: consuming food is normal. | `lifespan: 'short'` | `burn` | case `burn` → `burnFromPools` | §2 block: "short burn: pool burns the value" |
| "Each transaction towards the users out of the system is counted as burning a long lifespan GSP." | `exit { amount }` destroys the author's own golden Lions and is counted in `totals.exited`, which the invariant subtracts. The platform has no exchange into other currencies (`currency.convertible = false`). What happens outside is between people. | `currency.convertible` = false | `exit` | case `exit`, `burn` | §3 block: "exit counted", "invariant after exit" |
| When a pool must burn more than it holds | The regional pool burns what it has, then the central pool covers the rest (§5 "a central common pool that guards and helps the local common pools"). If even that is not enough, the shortfall is recorded as **pool debt**. Pool debt is repaid first from the pool's next mint. | n/a | n/a | `burnFromPools`, `burn` (pool debt), `mint` (pays pool debt first) | governance block: "invariant after revoke (pool burned its value, pool debt if it had spent it)" |

### §4 The math model (the invariant)

> "The amount of the golden Lions available is nearly equal to the current month summary of the available goods value … plus the sum of the users starting packs."

Implemented exactly, not "nearly":

```
supply − pool_debt = start_packs + backing − exited
```

- `supply` is the sum of all lots, including pools.
- `backing` is the sum over minted, non-revoked Good holdings of `market value × outstanding units`.
- `exited` is the total destroyed by `exit`.

`invariant(S)` returns `drift`. Every block of `economy-check.mjs` and `exchange-check.mjs` asserts `drift === 0`, and `tools/simulate.mjs` reports it for a 40-person, 120-day world. Reprice keeps the invariant because the value change of every outstanding Good is minted or burned. Expiry keeps it because the money only changes owner (to the pool). Revoke keeps it because the pool burns the revoked value.

"Product based economy … services and promises are rotating the Lions": only Goods are in `backing`. Services and promises move existing Lions.

### §5 Other edge approaches

| Paper | Status |
|---|---|
| Government-blessed conversion: "crypto legalization of each paper currency item by its serial number" | **Not implemented.** Lots already carry serials and parent lineage, so registering physical notes would be a new event type (proposal: `note_register { serial, value }`, attested like a Good). Out of scope for v0.1. |
| Paper golden Lions "as long as the seller/buyers scans the golden Lions and register the transaction" (§4) | **Not implemented.** A printed lot serial with a QR code could be paid in person through the mobile UI. The event would still be a normal signed `transfer`/`accept`. |
| Global "Golden" with an "origin region"; regional pools; a central pool that guards the local ones | **Implemented.** Every event may carry `loc.region` (ISO 3166-2, e.g. `BG-22`). Pools are `pool:<region>` with a central `pool:global`. Each lot carries `region`, and expired money returns to its lot's region. Burns fall on the region of the holding, with the central pool as backstop. Region resolution: `regionOf()` takes the event's `loc.region`, else the person's join region, else the profile region, else `global`. |

### §6 Syndicate anarchy, ratings, raw materials, violence

| Paper / slide | Mechanism | rules key | Event(s) | Code | Check |
|---|---|---|---|---|---|
| "Software company consists of rated partners … The bigger the person rate the bigger the ownership % of the incoming to the pool GSP." (§6, slide 6) | A group (`group:<slug>`, signed `ca.group/1` profile in `cryptoAnarchy-Profiles`) sells like a person. Each payment to it is split at once between its members, with weight `(member.weight or 1) × (0.5 + score/100)`. A member counts only if their own profile lists the group (no conscription). | `groups.auto_split` = true | `accept` on a group offer | `splitToGroup`, `isMember` in `foldLedger` | groups block: "group pool split out", "members got the whole payment", "heavier member got more" |
| "Each person rating as a set of numbers … like a hotels booking rate." (§6, slide 9, essay 3.3) | `src/ratings.mjs` tracks these parameters: `trade` (Bayesian stars), `promise`, `social`, `common_good`, `infrastructure`, `governance`, `disputes`, `greedy`, `honesty`, `aggression`. The 0–100 score is `0.25·trade + 0.2·promise + 0.15·social + 0.15·common_good + 0.1·infrastructure + 0.1·governance + 0.05·disputes − 3·greedy − 10·aggression + 8·min(0, honesty)` (weights: `ratings.score_weights`). Positive `social`/`common_good`/`infrastructure` gains are divided by `1 + wealth/(rich_multiple × start pack)`. | `ratings.*`, `governance.voting_power` | `rate`, plus side effects of many events | `createRatings`: `bump`, `trade`, `score`, `votingPower` | promise, fork, dispute and group blocks |
| "Each coupon has an expiration date, quality and other parameters." (§6, slide 7) | Defs carry `lifespan`, `expiry_days` and an optional `quality` object (Goods). Lots carry `since` and `flagged_at`. Holdings carry `deliver_by` (promises). | n/a | n/a | `normaliseDef` | data repo checks |
| Gold: "identify it only as a raw material … join the existing gold to the common pool … mark the owners of a significant gold … by some greedy Param." | Gold is the def `good_gold_g` with `raw_material: true` (`cryptoAnarchy-Goods`). Giving it to the pool works with an ordinary `transfer` of Lions or an offer to a pool project. At each month close every person whose minted, non-revoked `raw_material` holdings × market value exceed the threshold gets +1 `greedy` (as does a hoarded lot that expires). | `ratings.greedy_raw_material_value` = 10000000 | (month close) | `closeMonth` | greedy block: "large gold holder marked greedy", "small holder not marked" |
| Cryptocurrencies: "only the (2) [greedy mark] is applicable." | **Not implemented.** Holdings outside the platform are invisible to it. See SOLUTIONS S-01. | n/a | n/a | n/a | n/a |
| "Contract constitution: a set of created smart contracts that could be invoked to modify parameters of persons rating." | Governance proposals: `pool_spend`, `project_funding`, `rule_change`, `officer_election`, `militia_mandate`, `text`. Votes run from `vote_min`..`vote_max`. A minus vote needs a comment, nobody votes on their own proposal, and each vote is weighted by voting power (0.5..3 from the score). At `closes_at`: fewer than `min_votes` → `not_enough_votes`; mean ≤ `rework_mean` → `rework`; weighted positive share above `pass_pct` → `passed`; anything else → `rejected`. | `governance.vote_min` = −6, `vote_max` = 6, `min_votes` = 10, `pass_pct` = 60, `rework_mean` = −3, `default_days` = 14 | `proposal`, `vote` | `applyProposal`, `tally`, `closeProposal`, `ruleValueProblem` | governance block: "minus vote without comment rejected", "proposal passed", "pool paid the project"; rule_change block: "rule_change applied to the fold", "protected rule refused", "out-of-bounds rule refused" |
| A passed `rule_change` edits the rules from the moment it closes (the fold works on its own copy). Only numeric/boolean leaves can change; `currency`, `start_pack.genesis`, `governance.genesis_officers`, `vote_min`/`vote_max` are protected (`RULE_PROTECTED`), and key leaves are bounded (`RULE_BOUNDS`, e.g. `pass_pct` 50..95, `min_votes` ≥ 3). Bad changes are rejected at proposal time; `S.rule_changes` keeps `{ path, value, old, from, proposal, applied }`. | any numeric/boolean leaf except the protected ones | `proposal {kind: rule_change, path, value}` | `ruleLeaf`, `ruleValueProblem`, `closeProposal` | rule_change block |
| Disputes and their officers (slide 1 "disputes voting", essay 3.5) | Any member can open a dispute about any event. Only an **elected** `dispute_officer` of that region (or a genesis officer) can resolve it, and never their own dispute. An upheld dispute costs the accused `honesty` (or `aggression` for `violence`) and can carry an action: `revoke_good` (the pool burns its value; the attesters lose honesty), `sybil` (the start pack is burned and the vouchers lose honesty) or `refund`. A dismissed dispute costs the claimant a little honesty. | `governance.genesis_officers` | `dispute`, `resolve`, `proposal {kind: officer_election}` | `applyResolve`, `isOfficer` | governance block: "dispute upheld by officer", "fake Good revoked", "faker honesty hit" |
| "Enforce an eventual very temporal authorization of a milicia (with an access to a weapon tresor)." | A passed `militia_mandate` is recorded in `S.mandates` with region, purpose, from and until, visible to everyone, and expires by itself. **The weapon vault itself is off-ledger.** The ledger only provides the public, time-limited authorisation that a physical custodian would check. The `infra_militia_mandate` def's own governance applies: quorum `min_votes: 30` (stricter wins, `p.min_votes` in `tally`) and at most `min(30, max_days)` = 14 days. | `infra_militia_mandate` def (Infrastructure repo): `governance.min_votes`, `governance.max_days` | `proposal {kind: militia_mandate, days}`, `vote` | `applyProposal`, `tally`, `closeProposal` | militia block: "mandate longer than the definition allows refused", "13 votes < the 30 the definition needs" |

### Exchange in "lions" mode: barter legs, wishes, matcher (Prezi slides 8–10, essay 3.1)

In barter mode, see [Barter economy](#barter-economy-default) above; `src/matcher.mjs` suggestions there carry `pay_with: barter|gift` and the `give` to hand over.


| Slide | Mechanism | Event(s) | Code | Check |
|---|---|---|---|---|
| "Each Good, Service or Promise … is a different tradable currency." (slide 10) | Every def has its own market value (`S.market`), repriced monthly. | `offer`, `accept` | `marketOf`, `closeMonth` | §2 block |
| "eXchange your digiCoupons for wished ones or golden currency." (slide 8) | An offer may carry `want: [{def, units}]` (1..8 items), with the price in Lions possibly 0. The accept must `give` matching holdings. Lions and units move atomically in **one** event, or not at all. | `offer.want`, `accept.give` | case `accept` (barter legs) | exchange-check: "short barter rejected", "no golden Lions moved in a pure barter" |
| "No promise for promise" (slide 8) | An offer of a promise that wants a promise is rejected. | `offer` | case `offer` | exchange-check: "promise-for-promise rejected" |
| Semi-automatic matching ("your phone vibrates …", essay 1.1/2.3) | `wish { def, units, max_price }` builds a wish list. `src/matcher.mjs` `suggestions()` returns open offers that match the wishes, ranked by affordable first, then price, then distance in km. It only suggests; the person signs the `accept`. | `wish` | `suggestions`, `km` | exchange-check: "matcher suggests the barter offer" |
| "Vital amount of such GSP is provided for everyone from the common pool (guaranteed income)" (slide 10, essay 3.2) | At each month close the regional pool pays `allowance.monthly_per_person` to each member who is not rich. **Off by default (0)**; turning it on is a governance decision. | none (clock) | `closeMonth` | none yet |

### Integrity rules

| Rule | Code | Check |
|---|---|---|
| Every event is signed (ed25519 did:key, domain `cryptoanarchy-event/1`, canonical JSON) by the author or by a device listed in the author's profile. | `src/events.mjs` `verifyEvent`, `src/identity.mjs` | "tampered body rejected", "foreign signer rejected" |
| Equivocation: two different events with one `seq` from the same author → that author's chain stops at the fork, and they get −5 honesty. | `foldLedger` stage 1 | "fork detected", "neither forked transfer applied", "honesty penalty" |
| Gaps (a later `seq` arrived before an earlier one) are held, not applied. | `foldLedger` → `S.gaps` | none yet |
| Events dated more than 5 minutes in the future are rejected. | `foldLedger` (`maxSkewMs`) | n/a |

## Stack

- **HashGraph events** (`ca.event/1`, `src/events.mjs`). Each event carries:
  - `seq` and `self_parent`: the author's own chain;
  - an optional `other_parent`: the event being answered, e.g. an `accept` points to its `offer`;
  - `at`;
  - an optional `loc { lat, lon, region }`;
  - the `body`;
  - `sig`.
- **Radicle** (durable storage). `cryptoAnarchy-HashGraph` keeps one branch per author: `ledger/persons/<id>` and `ledger/groups/<slug>`, with files `events/YYYY-MM/<seq8>-<hash16>.json` and `head.json` (`src/hashgraph-store.mjs`, `src/gitstore.mjs`). Profiles live in `cryptoAnarchy-Profiles` on `persons/<id>` / `groups/<slug>` (`src/profiles.mjs`). Sync is `rad sync` against the OCI seed (`src/radicle.mjs`).
- **libp2p gossipsub** (live, LAN/direct). Topic `/cryptoanarchy/<network>/events` (`src/live.mjs`).
- **Nostr bus** (live, crosses NAT). Kind 29518 (cryptoAnarchy's own; chaosD6 uses 29517). The fast relay is cryptoAnarchy's own `wss://ca.92-5-138-121.sslip.io/nostr`, tag `cryptoanarchy:<network>` (`src/nostr-bus.mjs`).
- **GunDB** (slim heads that survive reconnects). Path `cryptoanarchy/<network>/heads/<author>` (`src/live.mjs`).
- **Catch-up after being offline**: digest compare-then-pull over the event-hash set (`src/set-sync.mjs`, the chaosD6 map-sync).
- **Every carrier moves the same signed events.** A relay can delay or drop an event but can't forge one (`liveValid`). Live events wait in `<home>/inbox` until Radicle brings the author's branch.
- **The 8B** (optional). Qwen3-8B, local first, else the OCI gate `/llm-big` with device signatures (`src/llm.mjs`, `src/assistant.mjs`); see [The 8B assistant](#the-8b-assistant).
- **Map, histogram, TMJ**. In barter, amounts are gL measures (`amountOf()`), and flows have kind `barter` | `gift` | `ring` | `trade`. `src/stats.mjs` provides points, flows, heat grid, last location and histogram by day/week/month. `src/tmj.mjs` `toTmj()` exports the map as a Tiled JSON map (chaosD6 TMJ format, flat properties, `schema_version: cryptoanarchy-tmj-1`, equirectangular), with object layers `heat`, `flows`, `events`, `pools` and `persons`. It is served at `GET /api/map.tmj` and written by `ca tmj`.

## Known gaps (code vs paper)

Barter-mode gaps are listed under [Not yet barter-aware](#not-yet-barter-aware-code-gaps).

Fixed since the first version: passed `rule_change`s are applied (bounded, protected leaves); the raw-material greedy mark is implemented; per-def `governance.min_votes` / `max_days` are enforced for proposals (militia); expired offers no longer count as open in `/api/state` and `personView`.

1. **Some Infrastructure def rules are still not enforced by the fold**: `zone.min_rating` and the `logic.can_use` / `priority` JsonLogic. `src/jsonlogic.mjs` exists, but `src/` doesn't import it.
2. **"Social status criteria" for the rich-receiver rule** uses wealth only, not rating.
3. **Physical notes and paper golden Lions (§4, §5)** are not implemented.
4. **The paper says "average salary" (§1), the earlier post 4.1 says "minimal salary".** The rules use one monthly amount; which salary it should be is a governance decision (SOLUTIONS S-24).
