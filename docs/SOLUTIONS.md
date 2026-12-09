# Solutions to the problems raised in the discussions

This document goes through every critique and open question in `../discussions-tree.md`, using its numbering (1.x reply to Цецо, 2.x reply to Светьо, 3.x the AO essay, 4 the monetary update, 5 GSP in the "Hollo" world). Each one is answered in four parts:

- **Problem**: what was raised, with a short quote.
- **Solution**: how the platform answers it.
- **Implemented / Proposed**: what exists in code today, and what is only proposed (marked **Proposal**).
- **Limits**: remaining risks and honest weaknesses.

Entries are numbered S-01…S-27 so code and rules can refer to them (e.g. `rules/economy.json` → `goods.note` cites S-10). For how the paper's rules map to code, see `ECONOMY.md`.

Quotes are kept in their original language (Bulgarian or English); short English glosses are added where needed.

**The barter model (2026-12-08).** The user corrected the design: *"nothing is trade in any currency, everything is
barter in vouchers that describes the good ↔ service ↔ project effort ↔ industry effort ↔ infrastructure participance.
The golden lion … is in small brackets and is used to orientate you what is the value of this, and to help measurement
to 8B when searching for your wish against other participants wishes."*

The default is therefore `trade.settlement = "barter"`:
- holdings are vouchers;
- trades are swaps (`offer.want` ↔ `accept.give`, `per` bundles), multi-party rings (`ring` / `ring_sign`) or gifts (`price: 0`, `give`);
- the golden Lion only measures;
- the 8B (Qwen3-8B: the desktop's own model, else the OCI gate) proposes barters, and `src/assistant.mjs` validates them.

The paper's money layer (start packs, lots, expiry, pools in Lions, speculation fee) is kept as `settlement = "lions"`.

**The 2026-12-09 round.** The user added voucher expiry, wealth-scaled packages and tolerance, greedy marks for
hoarding, supply chains for every made good, and projects with their backers' effort. The last phase went back through
the discussion tree with those in place; it closed three more gaps in the fold (gold and art practically never expire,
2.5; the rich keep the giver's clock, 4.2; a short pool serves the poorest first, 2.5 / 3.6). See
**"What the 2026-12-09 round solved"** before the prioritised list.
Entries below say **In barter** where the answer differs. See `ECONOMY.md` → "Barter economy (default)".

---

## 1. Reply to Цецо (an anarcho-capitalist critique)

### S-01 · 1.1 "No currency": competing currencies are safer than one coupon system

**Problem.** "The problem is not the currency itself but the centralized currency system … Universal adoption of one currency is just not anarchist — variety of competing currencies is better and safer." Цецо also wants to be able to "relocate money in another currency".

**Solution.**
1. Golden Lions have no issuer who can print at will. Money appears only through a fixed rule: start packs after vouches, and attested new Goods. Anyone can recompute every mint from the public events. This answers "central banks which print money out of thin air".
2. Each GSP def is its own priced "currency" with its own monthly market value. Barter of GSP for GSP needs no Lions at all. This is Gallin's answer: "валутите при тази система са неизброими" (the currencies in this system are countless).
3. Leaving is always possible: `exit` (counted as a long-lifespan burn) and `person_leave`.

**In barter** the answer is stronger. There is no platform currency at all, only vouchers, each with its own gL *measure*. The gL is a unit of account that no one issues or holds, so there is nothing to print and nothing to centralise. `transfer` and `exit` are refused; on `person_leave` the leaver's vouchers go to their regional pool.

**Implemented.**
- Rule-bound minting: `mintGood`, `payStartPack`, `invariant()`, checked with drift = 0 in every block.
- Per-def market values: `S.market`, `closeMonth`.
- Barter: `offer.want` / `accept.give`.
- `exit` and `person_leave`.
- `currency.convertible = false`.

**Proposed.**
- **Proposal:** competing *rulebooks*. Several networks (`CA_NETWORK`, different `rules/economy.json` versions) can run side by side over the same transport. A person can join several. Competition then happens between rule sets, not only between GSPs. The transport already namespaces by network (`/cryptoanarchy/<network>/events`, Nostr tag `cryptoanarchy:<network>`); a UI for several networks is missing.

**Limits.**
- Golden Lions can't be converted into anything inside the platform, by design. Cross-currency trades happen outside it, and the platform can only see them as `exit`.
- Large holdings of on-platform raw materials (gold …) are already marked: at each month close `closeMonth` gives +1 `greedy` to every person whose minted raw-material holdings are worth more than `ratings.greedy_raw_material_value`. The paper's wish to "mark the owners of a significant crypto-currency as greedy" (§6) can't be enforced: off-platform holdings are invisible. It should stay unimplemented unless the person declares them voluntarily.

### S-02 · 1.1 / 2.3 Automatic basket selection, and supply chains you can trace

**Problem.** Gallin's own open item: "Не съм описал фийчъри на системата като: автоматичен избор на пакет от купони при размяна на СУО" (I haven't described features such as automatic selection of a coupon basket when exchanging GSP). He also wants to trace "къде са направени дръжките и откъде е била сечена дървесината" (where the handles were made and where the wood was cut).

**Solution.** A matcher suggests, and the person signs. Supply chains are visible at two levels: the definition (what a product is made of) and the event graph (who made, attested, sold and bought each holding, where and when).

**Implemented.**
- `wish` events.
- `src/matcher.mjs` `suggestions()`: single offer ↔ wish matches, including barter, ranked by affordability, price and distance. In barter, each suggestion lists what of mine to `give` (`pay_with: barter | gift`).
- **Baskets in barter:** `src/barter.mjs` `findRings()` chooses units per leg so every party's gives and gets are about equal in gL, and the 8B (`src/assistant.mjs`) proposes concrete accepts, offers with `per` bundles, and rings from my vouchers and wishes.
- Definitions declare `inputs` (e.g. `good_bicycle` = 12 × `good_steel_kg` + 38 labour hours); the data repos check them with the fair line.
- Every holding and trade has an author, attesters, `at`, `loc`, and an `other_parent` link from accept to offer.
- **Concrete lineage (was a proposal):** `produce {def, units, inputs: [{holding, units}]}` uses up actual holdings, and `ca tree` / the chain diagram show the whole tree down to the raw materials, with places, dates and km. The demo follows every recipe: bread ← flour ← wheat, a sweater ← yarn ← wool, a solar charger ← cell, battery, board, cable, housing ← silicon, lithium, copper, plastic, aluminium, bicycles from their parts; labour is the makers' hours of the right kind. In the UI a part's box opens that part's own chain (← back); ↗ opens it on Radicle. "Where the handles were made and where the wood was cut" is now a click.
- **Pool swaps, packed deals and the assistant** pick the basket: `ca swap` takes people first, then the pool; packs give several vouchers per party; the 8B proposes, `validate()` checks.

**Proposed.**
- **Proposal:** a basket solver for *mixed* gives: cover one offer's `want` (or its gL measure, if the seller accepts substitutes) with several different vouchers of mine. Today `accept.give` must match the wanted defs exactly. The 8B can suggest substitutes, but the ledger has no "any of" want yet.
- **Proposal:** concrete lineage. `gsp_register` gains an optional `inputs: [{ holding, units }]` that burns or moves the used input units into the new holding, so a cupboard points to the actual timber holding, not just the def. This needs a burn rule (inputs consumed in production shouldn't trigger a long-lifespan charge-back).

**Limits.**
- The matcher doesn't use ratings yet (see S-09).
- Lineage is only as true as the attests (S-10).

### S-03 · 1.2 "No obligation to work": you must work to survive; charity covers the disabled

**Problem.** "Even the ameba has to move to find something to eat … If you want to help some people you should donate." Gallin's reply: a guaranteed income, and a common/local pool "от който ще произлизат социалните услуги" (from which the social services will come), instead of philanthropy.

**Solution.** The common pool replaces charity. Pools fill automatically from expired hoards, speculation fees, charge-backs, gifts and the central share of every new Good. A monthly allowance from the pool is a rule parameter, not a gift from a philanthropist.

**Implemented.**
- Regional pools and the central pool: `mintToPools`, `expireLots`, the speculation fee, `transfer` to `pool:*` (+`common_good`).
- `allowance.monthly_per_person` paid in `closeMonth`, never to the rich.
- Services marked `social_service: true` in `cryptoAnarchy-Services`; giving a service away (price 0) gives +`social`.

**Proposed.**
- The allowance is **off (0)** until a `rule_change` proposal on `allowance.monthly_per_person` passes. A passed `rule_change` is applied by the fold from the moment the proposal closes (S-23; oracle: the `rule_change` block in `tools/economy-check.mjs` turns the allowance on by a vote).
- **Proposal:** fund the allowance only from the pool's *surplus*: pool balance above a reserve of N months of approved `pool_spend`. The rule then can't drain infrastructure money.

**In barter.** Pools hold no money. They hold the vouchers people give them: road-work and clinic-volunteer hours (`infrastructure_participation`), goods for projects. A `pool_spend {holding, units, to}` hands them on by vote. `closeMonth` ignores the allowance in barter. **Implemented (was a gap):** the monthly package. A region votes a `monthly_package` proposal (what each member gets: pooled goods and services, and obligations such as an hour of care work); each month close hands it out of the regional pool, then the global one. Since 2026-12-09 it is scaled by wealth: at or under the members' average the whole package, above it exponentially less (share = 0.5^((wealth − mean) / mean)), and when the pool runs short the poorest are served first. Oracles: chain-check 4, 16, 17.

**Limits.**
- Whether a pool earns enough to pay a living allowance is an empirical question. The 40-person simulation (`tools/simulate.mjs`) shows pools collecting most of the expired start packs. That is a warning sign about expiry harshness, not a proof of sustainability.

### S-04 · 1.3 "No person should work for another one": I always work for myself

**Problem.** "When you work it's voluntary, it's your choice. Only slavery is involuntary work." Gallin: hierarchy and middlemen ("resellers/chiefs/mediators") break transparency; "no waging system. People that plays vendors of service/good are owning it."

**Solution.** Workers own the product directly. A group (cooperative or syndicate) sells as one actor, and every payment is split among its members by weight × rating. Nobody receives a wage from an owner. Projects that sell promises list their roles with share percentages.

**Implemented.**
- `ca.group/1` profiles in `cryptoAnarchy-Profiles`, with members, roles (`admin`/`member`) and weights.
- `splitToGroup` (§6).
- Consent: a member counts only if their own profile names the group.
- `cryptoAnarchy-Industry` factories with `ownership: { kind: syndicate | cooperative, shares_by }`.
- `cryptoAnarchy-Projects` `party.roles[].share_pct`.

**In barter.** `splitToGroup` splits Lions only. Vouchers that a group receives in a barter stay with the group; they are not divided among the members. **Gap / Proposal:** the group's members take turns or vote (a group-scoped proposal, S-07) to hand received vouchers on, or a `give` by an admin records the split.

**Proposed.**
- **Proposal:** group splits use the project's `share_pct` when a sale belongs to a project. Today only the profile `weight` × rating counts, and `share_pct` is informational.

**Limits.**
- Nothing stops a group admin from writing unequal weights. The defence is transparency: weights are public and signed, and members can leave the group by editing their own profile.

### S-05 · 1.4 "No violence" is wishful thinking: "if you want peace, prepare for war"

**Problem.** Peace needs a high capacity for defence; "the price for violence" must be high. Gallin: a voted, temporary militia that "решават проблема, подобряват си портфолиото и се демобилизират" (solve the problem, improve their portfolio and demobilise). During the transition, violence would be fatal for anarchists.

**Solution.** There is no standing armed body. A `militia_mandate` proposal, passed by a weighted vote, creates a public authorisation limited to one region and 1–30 days. Upheld violence disputes raise the accused's `aggression`, which costs 10 score points each, so violence is expensive in reputation everywhere on the network.

**Implemented.**
- `proposal { kind: 'militia_mandate', days ≤ 30 }` → `S.mandates` (region, purpose, from, until).
- `dispute { claim: 'violence' }` + `resolve` → `aggression`.
- The `infra_militia_mandate` definition in `cryptoAnarchy-Infrastructure`. Its own governance is enforced: `applyProposal` uses the catalog's infrastructure def whose `governance.proposal` is `militia_mandate` (or `body.def`). The stricter `min_votes: 30` wins (`p.min_votes`, used by `tally`) and the mandate is capped at `min(30, max_days)` = 14 days. Oracle: the militia block in `tools/economy-check.mjs`.

**Proposed.**
- **Proposal:** also enforce the definition's `zone.min_rating: 60` (who may vote or serve). Today only `min_votes` and `max_days` are enforced.
- **Proposal:** the members who serve under a mandate get a `common_good` bump when it closes, and a vote after it closes judges whether they used it well. This rewards "improve their portfolio and demobilise" and punishes abuse.
- **Proposal:** the weapon vault ("weapon tresor") is physical. Its custodian opens it only against a mandate whose `until` is still in the future, verified on any peer.

**Limits.**
- Software can't stop armed people. The ledger only makes authority public, temporary and accountable.
- During the transition the platform has no defensive answer to state power; Gallin's reply accepts this ("не играеш неговата игра", don't play their game).

---

## 2. Reply to Светьо (a critique of the proposal)

### S-06 · 2.1 A society where nobody must work but everyone has income is impossible today; idleness causes depression

**Problem.** "Това може да стане само ако ЦЯЛАТА работа се върши от роботи" (this is only possible if ALL the work is done by robots). Many people "изпадат в депресия" (fall into depression) without work.

**Solution.** The platform doesn't promise an unconditional living income from day one. The start pack is one month's salary, given once. The allowance is optional and off by default. Everything else must be earned by trading GSP. Ratings (`social`, `common_good`, `promise`) give recognition for useful activity that isn't a paid job: care, teaching, voting, dispute work.

**Implemented.**
- The start pack is paid once.
- `allowance.monthly_per_person = 0`.
- Rating bumps for: services given away, pool gifts, votes, dispute resolution, kept promises and pool-funded projects.

**Proposed.**
- **Proposal:** a staged allowance tied to the measured pool surplus (S-03), and a public dashboard of pool income vs allowance cost per region (the data is already in `S.totals` and `poolsView`).

**In barter.** There is no start pack at all, only membership by vouches. Everything is obtained by giving something: goods, services, effort, participation.

**Limits.**
- The psychological argument can't be settled by mechanism design. The honest position is that work stays the normal way to get Lions, and the platform only lowers the cost of choosing *which* work.

### S-07 · 2.2 Bigger undertakings (10+ people) need a leader, organisation and hierarchy by competence

**Problem.** "При по-големи начинания … трябва да има лидер и организация" (bigger undertakings need a leader and organisation). Talented people should be supported.

**Solution.** A role is not a rank. Projects list an `organiser` role with its own share, and groups have `admin` members. Coordination is a service people are paid for, not power over others. Competence shows in the public ratings and history.

**Implemented.**
- `cryptoAnarchy-Projects` `party.roles` (e.g. `prj_solar_roof`: electrician 50 %, roofer 35 %, organiser 15 %).
- Group `admin` role.
- Rating-weighted splits and votes.

**Proposed.**
- **Proposal:** a group decision event (a group-scoped `proposal`) so a syndicate can vote internally on reserves and roles. This is Prezi slide 6, "reserve incoming GSP (votable by all) for company infrastructure growth". Today proposals are regional/network-wide, and a group splits every payment at once with no reserve.

**Limits.**
- An admin can still dominate a group socially; the system only keeps the money splits transparent.

### S-08 · 2.3 The proposal is hard to understand and too complex

**Problem.** "Първо е трудно разбираема … Трето, е много сложна" (first, it's hard to understand … third, it's very complex). Selling a shoe cabinet for 20 Lions is simple; why care about coupons?

**Solution.** Hide the mechanism behind ordinary actions. In barter the user sees their vouchers and wishes, each with a small gL measure. They say what they need in plain words ("my bicycle is broken, I bake bread"); the 8B proposes concrete barters, and the person signs one. In "lions" mode the golden Lion works like money (a balance, a price, pay), and lots, serials, expiry, pools and fees happen automatically.

**Implemented.**
- The CLI (`ca act`, `ca market`).
- The local API (`src/server.mjs`: `/api/me` shows balance, flagged lots and suggestions).
- Notices (`yellow_flag`, `expired`, `promise_defaulted`).
- `POST /api/assistant` / `ca ask "…"` (the 8B, validated; the matcher when it is away), `GET /api/barter` (rings).
- The web UI (`web/`) and the Godot client (`godot/`) show vouchers first, the gL measure in small brackets, and a barter-rings view.

**Proposed.**
- **Proposal:** the UI shows the gL measure of both sides and the greedy warning (barter), or the speculation fee and the expiry date ("lions"), *before* signing an `offer`/`accept`. The values are computable from `S.market` and the lots.

**Limits.**
- The rules themselves (reprice, charge-backs, debts falling on sellers) *are* complex. Anyone auditing the system must read `ECONOMY.md`. Simplicity for users comes from automation, not from fewer rules.

### S-09 · 2.3 There's no quality rating: "if I paint a picture and Picasso paints a picture, is it the same?"

**Problem.** One def means one market value, so all paintings would be priced alike. Also: "95% от хората в една професия са абсолютни некадърници" (95% of the people in any profession are complete incompetents).

**Solution.**
- Quality of the *provider*: per-trade star ratings (Bayesian `trade` param), plus the public trade history.
- Quality of the *item*: different defs, or a per-def `quality` object.

**Implemented.**
- `rate { trade, stars 1..5 }` by either side of a trade (only once per side).
- Bayesian trade score in `src/ratings.mjs`.
- Goods defs accept an optional `quality` object (`tools/defs/defs-check.mjs`).
- Anyone may add a new def to a data repo; each def has its own market value.

**In barter** the same gap appears as a false greedy mark. A lopsided ask is measured against the def's market value, so a Picasso bartered for 100 jars of honey marks the seller greedy (+0.5) rather than charging a fee. Proposals A and B apply unchanged, with "fee" read as "greedy mark".

**Proposed.** **Gap:** the speculation fee compares the price with the *def's* market value. A Picasso registered as `good_painting` (ref 50000) and sold for 100× would pay a huge fee. Two proposals:
- **Proposal A (unique items):** a def flag `unique: true`. Each registered unit gets its own market entry (`def.id + holding id`), with the starting value set by attesters' appraisal (`attest { holding, value }`, median of attests). Repricing then follows that item's own trades.
- **Proposal B (provider premium), implemented 2026-12-09 (barter):** the seller's tolerance grows with their trade rating over the neutral 50: × (1 + `trade.provider_premium` × (trade − 50) / 50), so at 5 stars a provider may ask twice the tolerance before the greedy mark. A bad rating never shrinks it under the base (the score and greedy do that). The taker's tolerance is unchanged. `tolerances()`, chain-check 18; the wallet shows both. This is Gallin's "a 'better' person actually is a better provider" (essay 3.3).

Also: the matcher (`suggestions`) ranks by the seller's trade score at the same price, before distance (**implemented 2026-12-09**; each suggestion carries `seller_trade`).

**2026-12-09.** Two parts of the Picasso critique are now answered in the fold, the price part still is not:
- a painting (category `art`) and gold are *lasting*: they expire only after `vouchers.expire_days_lasting` (100 years), so "a coupon for gold or a Picasso practically cannot expire in your lifetime" (Gallin's reply in 2.5) holds;
- the greedy mark now looks at both sides of a deal and at the person's wealth: the poor have the whole tolerance (±15 %), the rich a share of it.
- **Still a proposal (A, issuer quality):** the market value is per def, so a Picasso and my painting measure alike. Proposal A (`unique: true`, appraisal by attesters) stays the answer; until then a famous painter should register a def of their own (`good_painting_<artist>`) whose market value follows its own trades.

**Limits.**
- Star ratings can be gamed by friends trading with each other. Mitigations: only real trades can be rated, and a Bayesian prior of 5 virtual 3-star ratings damps small samples.

### S-10 · 2.3 Why should I care who the person in front of me is? Trust, fraud, fake goods, fake people

**Problem.** "Защо аз трябва да се интересувам от това какъв е човека пред мен?" (why should I care who the person in front of me is?) Cash needs no trust. A coupon or golden Lion system creates new fraud: fake Goods that mint money, and fake persons that collect start packs.

**Solution.** You don't need to care: the protocol checks what cash checks physically.
- **Fake Goods:** a registered Good mints nothing until `attest_required` other members attest that it exists. A dispute officer can revoke it later, and then the pools burn its value and every attester loses honesty.
- **Fake persons:** a start pack is paid only after `vouches_required` vouches from members. If a `sybil` dispute is upheld, the start pack is burned and the vouchers lose honesty.
- **Forged or double-spent events:** signatures, per-author chains and fork detection.

**Implemented.**
- `goods.attest_required = 2`, `attest`, `mintGood`.
- `start_pack.vouches_required = 2`, `vouch`.
- `resolve` actions `revoke_good` and `sybil` (`applyResolve`).
- Fork detection with −5 honesty.
- Checks: "no mint before attests", "own attest rejected", "fake Good revoked", "fork detected", "tampered body rejected".

**Proposed.**
- **Proposal:** attesters must be near the Good: `attest.loc` within N km of the registration `loc`, for physical Goods. This raises the cost of remote collusion.
- **Proposal:** limit how many persons one member can vouch for per month. Today it is unlimited, so two colluding members can admit any number of fakes until a dispute catches them.

**In barter** a fake person or a fake Good mints no money, which removes the main reason for Sybil attacks. A fake voucher can still be bartered for real goods: an unattested Good can't be offered, given or put in a ring, but colluding attesters can still let one through. Vouches and attests stay required.

**Limits.**
- A ring of colluders can attest each other's fake Goods. Detection relies on disputes, and disputes rely on someone noticing. The attesters' honesty penalty raises the cost but doesn't prevent it.

### S-11 · 2.3 "I'd get a 'plumber' coupon instead of 20 Lions — what would I do with it?"

**Problem.** A GSP coupon is illiquid compared with money.

**Solution (barter, the default).** This is the double-coincidence problem; see S-26. You don't need someone who both wants your coupon and has what you want:
- **rings** find a circle (A → B → C → A) in which everyone gets a wish;
- the **8B** proposes the barters;
- a received voucher can be offered on (`offer`), given away (`give`) or put into another ring.

In **"lions"** mode, the paper's compromise applies instead: payment in golden Lions, which everyone in the system accepts.

**Implemented.**
- Barter: `offer.want` / `accept.give`, `per` bundles, `ring` / `ring_sign`, `findRings`, `src/assistant.mjs`.
- "lions": `accept` pays Lions, and `offer.want` is optional.
- Any holding, promises included, can be offered again.

**Limits.**
- A voucher is only as liquid as the wishes around it. A plumber coupon nobody nearby wants stays unused until a ring or a long chain closes.
- Short-lifespan vouchers don't expire in the fold yet (a gap).
- In "lions" mode the Lions are only liquid inside the network, and expiry (60 days) adds a "use it" pressure that cash doesn't have.

### S-12 · 2.4 Money is not the problem; it's a sustainable invention that survives every collapse

**Problem.** "Парите не са проблем … Дори в моменти на тотален обществен колапс пак е имало пари." (Money is not the problem … even in total social collapse there was still money.)

**Solution.** Agreed. The golden-Lion paper is the "compromised variation" that keeps money and changes its *rules*:
- issuance only against goods;
- no interest;
- expiry against hoarding;
- a public, recomputable supply.

Gallin's examples of local coupon systems (Düsseldorf, Angola, Bulgaria in the 1990s) are the model: a local, rule-bound medium of exchange.

**Implemented.** The whole of `src/economy.mjs` (see `ECONOMY.md`).

**In barter** the user takes Светьо's point further, in the other direction. Money is reduced to a *measure* (the gL in brackets), and exchange happens in vouchers. What survives a collapse is the unit of account and the habit of exchange, both of which remain.

**Limits.** Without a medium of exchange, every trade needs either a match or a ring. Rings plus the 8B are the answer (S-26), and how well they work at low density is still unproven.

### S-13 · 2.5 With expiring coupons you can't save for a rainy day

**Problem.** "По този начин на изтичащи купони, няма начин да спестиш пари за черни дни." (With expiring coupons there is no way to save money for rainy days.)

**Solution.** Save in *long-lifespan Goods*, not in idle Lions. Lions expire after 60 days unmoved. Long-lifespan holdings don't expire: a house, tools, a painting, gold as a raw material, or a share (promise) in a long project. Their market value is still repriced monthly. Selling them later brings fresh Lions. Bad times are also covered by the pool (allowance, pool_spend) rather than by private hoards.

**Implemented.**
- Lot expiry: `expireLots`, 30/60 days.
- `lifespan: 'long'` defs never expire as holdings.
- Repricing of holdings.
- Allowance from the pool (off by default).

**Proposed.**
- **Proposal:** an explicit "savings into the pool" receipt. A person moves Lions into their regional pool and receives a long-lifespan, non-transferable `pool_claim` holding, redeemable at most X per month. This keeps the anti-hoarding effect (the Lions circulate through pool projects) while giving individual security. It needs a new GSP kind and new rules, and must be voted.

**In barter (implemented 2026-12-09).** Vouchers expire unless bartered: a person's units expire 30 days (short lifespan: food, an hour of work) or 365 days (long: a bicycle, tools) after they got them; any barter, gift or swap starts the receiver's clock again. An expired voucher goes to the regional pool, and for a Good its previous holder owes the delivery to whoever the pool hands it to. Saving for black days works the way Gallin answered:
- **lasting stores of value** (gold, art: `vouchers.lasting_defs`, `vouchers.lasting_categories`) expire only after 100 years, "practically not in your lifetime";
- **the pool is the rainy-day fund**: the monthly package, scaled by wealth, the poorest first when it is short;
- **the rich can't park value between themselves**: to a receiver holding `keep_clock_rich` (2) × the average or more, a voucher keeps the giver's clock (paper 4.2).
Holding twice the average or more raises greedy by 1 per doubling, every month. Oracles: chain-check 15, 16, 17.

**Limits.**
- Saving in Goods exposes savers to price falls (monthly reprice), and long-lifespan Goods carry the charge-back if destroyed.
- People with nothing to buy Goods with can't save at all; the pool is their only rainy-day fund.
- Lasting vouchers are an escape hatch from the melting: a rich person can hold gold for a century. The monthly greedy mark for wealth and the smaller package are what still bite; a `rule_change` can shorten `expire_days_lasting`.

### S-14 · 2.6 Infrastructure can be voluntary, as in the Bulgarian Revival; coupons are not needed

**Problem.** "Една камара училища, църкви и читалища са построени така. Не е нужно да има купони за това." (Lots of schools, churches and community centres were built that way. There's no need for coupons.)

**Solution.** It stays voluntary. The platform adds organisation, traceability and a plan, as in Gallin's reply. Two ways to fund a project:
- **Backers:** a `cryptoAnarchy-Projects` promise (Kickstarter-like). People pre-pay shares; if the deadline passes undelivered, they are refunded and the promiser loses promise rating.
- **The pool:** a `pool_spend` / `project_funding` proposal, voted by the region.

Volunteers gain `common_good` rating.

**Implemented.**
- Promises: `gsp_register` (promise def), `accept`, `promise_fulfil`, `defaultPromise` with refunds or debt.
- `pool_spend` / `project_funding` proposals.
- `common_good` bumps.
- Data: `prj_solar_roof`, `prj_community_bikes`, `prj_school_garden`; `infra_road_repair_km`, `infra_water_well`, `infra_clinic_visit`.

**Proposed.**
- **Implemented (was a proposal):** `give {holding, units, to: 'pool:<region>'}` moves any holding, a promise share included, to the pool ("да го прехвърлят в общия пуул").
- **In barter:** infrastructure is funded by *participation vouchers*. People register hours of work (`infra_road_work_hour`, `infra_clinic_volunteer_hour`) and `give` them to the regional pool. A voted `pool_spend {holding, units, to}` hands the pooled hours to the person who runs the repair. This is the Bulgarian Revival model, with a public ledger. Project backers pay with vouchers (`accept.give`) and get them back on default (`defaultPromise` → `paid_with`). Oracles: "the pool handed the road-work vouchers to the project runner", "backer got the honey back".

**Limits.**
- Pool-funded projects depend on 10+ voters per proposal (`min_votes`). Small villages may never reach quorum. **Proposal:** a regional `min_votes` scaled to the number of members of the region.

### S-15 · 2.7 / 3.6 Equal opportunities and equal wealth are incompatible; equalising demotivates

**Problem.** "Равните възможности означава хората да правят различни избори … Всеки различен резултат е неморален и демотивиращ." (Equal opportunities mean people make different choices … every different outcome is immoral and demotivating.) Also from essay 3.6: "shouldn't this way the rich person stays rich and the poor stays poor forever?"

**Solution.** The system doesn't equalise outcomes by force. It removes the *mechanisms that let the rich grow by holding*:
- idle money expires;
- passing money between the rich doesn't reset its clock;
- speculation is taxed;
- there is no interest.

The rich can still spend, and they "melt" slowly by consuming. Gallin: "Важното е да не бъдат улеснявани богатите да стават по богати на гърба на бедните" (the important thing is not to make it easier for the rich to get richer at the expense of the poor).

**Implemented.**
- Expiry with the rich-receiver rule (`expiry.rich_multiple = 10`, `pay` → `keepClock`).
- Speculation fee.
- Positive `social`/`common_good` gains divided by `1 + wealth/threshold` (essay 3.6: "Profile Params should gain slower").
- Voting power bounded to 0.5..3, so wealth can't buy votes and rating alone can't buy a majority.
- No allowance for the rich.

**Proposed.**
- **Proposal:** "critical resources should not be as available to him as for the poor ones" (3.6). Infrastructure defs already have `logic.can_use` / `priority` JsonLogic conditions (`infra_clinic_visit`), but nothing evaluates them yet (S-19).

**In barter** the money-based levers (expiry, the rich-receiver rule, the speculation fee) have nothing to act on. What remains:
- the greedy mark, for lopsided asks and for raw-material hoards;
- bounded voting power;
- the pool's vouchers going to members by vote.

**Implemented:** in barter, the damping of `social`/`common_good` for the rich (`ratings.mjs richness()`) and `personView().rich` read the gL measure of the vouchers held (`measured_value`).

**Implemented 2026-12-09 (barter):** the levers now act on vouchers, measured at each month close (`measureWealth`, `wealthShare`):
- the package melts exponentially above the average;
- the barter tolerance is the person's share of it, so the rich are marked greedy for deals the poor may take (both sides: asking too much, or taking too much);
- holding twice the average or more raises greedy monthly;
- vouchers expire unless bartered, and a rich receiver keeps the giver's clock (the barter form of the paper's rich-receiver rule);
- a short pool serves the poorest first.
This is "бедния играе с по добри параметри, а богатия … трябва да прехвърля в общия pool" (the poor play with better parameters, the rich must pass to the common pool) from Gallin's reply in 2.5.

**Limits.**
- Wealth held in lasting vouchers (gold, art) doesn't expire (S-13); it is only marked greedy and gets a smaller package. Long-lifespan Goods do melt now (365 days unbartered).
- Rich participants may simply not join; the paper relies on them being attracted by a tax-free market.

---

## 3. Essay: problems an Anarchy Order must solve

### S-16 · 3.0 How can an AO work at a global scale?

**Problem.** "How can we have an AO works in a global scale?"

**Solution.**
- **Regions:** money and pools carry an ISO 3166-2 region; a central pool backs the regional ones (§5).
- **No central server:** every peer folds the same signed events. Radicle seeds store branches durably; libp2p gossip, the Nostr bus and Gun carry events live; digest compare-then-pull catches up after being offline.
- **Separate networks:** each network has its own rulebook (S-01).

**Implemented.**
- `regionOf`, `pool:<region>`, `pool:global`, `central_share_pct`, `burnFromPools`.
- `src/hashgraph-store.mjs`, `src/radicle.mjs`, `src/live.mjs`, `src/set-sync.mjs`.

**Proposed.**
- **Proposal:** snapshots. Today every peer folds the full history (fine for thousands of events; a 40-person, 120-day simulation has about 8,600). At large scale, a signed monthly checkpoint `{ month, state hash }`, co-signed by many members, would let new peers start from a checkpoint and verify only recent events.

- **Barter search at scale:** `findRings` works on one shard: everyone, or the rings through one `focus` person within `maxKm`. Each peer searches its own neighbourhood. The 8B runs on the desktop or on an always-online OCI peer (rate-limited per device by the gate), and every peer can be such a node.

**Limits.**
- Everyone reads everyone's events, which is a privacy cost (see "Cross-cutting risks").
- The fold is O(events) per state refresh.

### S-17 · 3.1 The electronic coupon exchange: handshake contracts, any coupon from any origin, the artist and the dentist

**Problem.** Trades should close "only with a 'handshake' crypto smart contract … in seconds". The artist pays the dentist with "a Promise for owning the 20% of one Picture", and the dentist passes it on at the supermarket.

**Solution.** The handshake is two signed events: an `offer` by one side, and an `accept` by the other that names the offer as `other_parent`. Lions and barter legs move atomically inside the `accept`. A promise is divisible into units, so "20 % of a picture" is a promise holding with 5 units, of which 1 is sold. The receiver can offer that unit on to anyone.

**Implemented.**
- `offer` / `accept`, atomic barter.
- Promise holdings with units.
- Resale of any holding.
- `offer.to` for a private offer to one person.
- Live propagation in seconds over gossip and Nostr.

**Proposed.**
- **Implemented (was a proposal):** multi-party chains in one atomic step. `ring {legs}` (2..6 parties, everyone gives and receives) is signed by every giver with `ring_sign`. The last signature re-checks all legs and swaps them at once, or the ring fails as a whole (`applyRing`, `signRing`). `findRings` proposes balanced rings. Oracles: "last signature executes the ring", "ring failed atomically", "open chain refused".

**Limits.**
- Each `accept` is final once folded. There is no escrow for physical delivery; that is handled by ratings and disputes (`refund`).

### S-18 · 3.2 What if you consume more than you provide? Guaranteed income; a promise is not a loan

**Problem.** It is "expected for 9/10 of the society". The proposal: monthly short-lived social-service coupons. "When a person consumed even more, then he exchanges the Promises for the upcoming SS coupons." A promise can't grow like a loan.

**Solution.**
- The allowance (S-03) is the monthly pack, in Lions.
- Promises can't grow: their units are fixed at registration, and there is no interest.
- A broken promise refunds what it can and records the rest as a debt to the backer.

**Implemented.**
- `allowance.monthly_per_person` (off).
- Promise units fixed at `gsp_register`.
- `defaultPromise`: refund, `promise` rating −1 per backer, debt.

**Proposed.**
- **Proposal:** short-lived allowance lots. Allowance Lions get a shorter expiry (e.g. 30 days), so they behave like the essay's consumable SS coupons. This needs a lot `kind` and a per-kind expiry in `expireLots`.
- **Proposal:** "exchanging promises for upcoming SS coupons" is an advance on next month's allowance. Proposed as `allowance_advance { months ≤ 1 }`, repaid automatically from the next allowance; no interest, limited to one month. Needs a vote; it is the closest thing to a loan the essay allows.

**In barter** the monthly package is the SS pack (S-03): voted per region, the goods short-lived (30 days), the obligations due within the month. A voucher promise (`prj_*`) is backed with vouchers and returns them on default.
- **Proposal (3.2, "he exchanges the Promises for the upcoming SS coupons"):** `package_advance {month}`: a member takes next month's package now, as a promise to the pool; at the next month close the package is not handed out to them, and a missed one is `promise` −0.5 like an unfulfilled obligation. Never more than one month ahead, no interest, and the wealth share applies as usual. It needs a vote (a new rule), so it is not built in.

**Limits.**
- An advance is a loan in disguise. Keeping it to one month and interest-free is the protection, and it must stay at that cap.

### S-19 · 3.3 The profile rating system and its benefits

**Problem.** Ratings should drop when you break promises and rise for social service. A higher rating should let you:
1. join new projects;
2. increase the value of your goods and services;
3. get better access to critical resources ("living location", "education location", "health service location");
4. have a stronger voting weight.

**Solution and status.**

| Benefit | Status |
|---|---|
| Rating params ("Promissing", "Social service", "Common good") | **Implemented**: `src/ratings.mjs`. |
| (4) Stronger voting weight | **Implemented**: `votingPower` 0.5..3, used in `tally`. |
| (1) Joining projects | **Not implemented.** **Proposal:** a project's `party` may set `min_score`; the matcher and UI filter candidates by it. It is advisory, since joining a group is the group admin's choice. |
| (2) Better providers command higher prices | **Implemented (barter)**: S-09 Proposal B, the seller's greedy tolerance grows with the trade rating; the matcher ranks the better-rated first. |
| (3) Access to critical resources | **Not implemented.** **Proposal:** evaluate the infrastructure defs' `logic.can_use` / `priority` (JsonLogic with `cond`; `src/jsonlogic.mjs` already exists) against `{ person: { start_paid, ratings, … } }` when booking a pool service. A booking is an `accept` on an offer from the pool's operator group. |

**Limits.**
- "The 'better people' could get more benefit in case of difficult choice" (utilitarian priority) risks a reputation aristocracy. The 0.5..3 bound on voting power and the damping for the rich are the safeguards; resource priority should stay need-based (e.g. `urgent_or_elder` in `infra_clinic_visit`) before rating-based.

### S-20 · 3.4 Infrastructure without government or taxes

**Problem.** "How should we have an infrastructure projects at all, since no government and no taxes are involved?" Gallin's three ways:
1. a common-good rating for volunteers;
2. an infrastructure project as a tradable GSP with a % promise for participants;
3. voting priority for infrastructure.

**Solution.** The pool replaces taxes: it is funded by rules, not by levies. The money comes from:
- the 10 % central share and the regional share of every new Good;
- expired hoards;
- speculation fees;
- charge-backs;
- gifts.

The region decides how to spend it by vote. Long-term infrastructure lives in `cryptoAnarchy-Infrastructure`, which has few branches because these projects are long-term: budget (capex, opex), capacity, zone and governance.

**Implemented.**
- (1) `common_good` bumps for pool gifts, votes and receiving a passed pool_spend.
- (2) Promise projects (`cryptoAnarchy-Projects`): "any one who participates have a % Promise of it". Backers pay with vouchers, project effort hours included, and hold shares; delivery is per share. The Projects tab lists each project's lead, status, backers, what each brought (effort marked) and got, and its supply chain (the demo: a school garden, community bicycles, a solar roof).
- `pool_spend` / `project_funding`.
- Infrastructure defs.

**Proposed.**
- (3) Voting priority isn't implemented. **Proposal:** proposals that reference an infrastructure def get a shorter `vote_days` and appear first in the UI. Their stricter per-def `governance.min_votes` is already enforced when the proposal carries `body.def` (S-23).
- **Proposal:** recurring `opex_month`. A passed infrastructure proposal could authorise a monthly payment from the pool to the operator group for N months, instead of a single `pool_spend`.

**In barter** the pool holds no money, and its income is the participation and goods vouchers people `give` it. `pool_spend` / `project_funding` take `{holding, units, to}`. Oracles: "pool_spend of vouchers passed", "the pool handed the road-work vouchers to the project runner".

**Limits.**
- Pool income is pro-cyclical: it grows when Goods are registered and shrinks in a downturn (reprice burns). There is no counter-cyclical reserve rule yet.

### S-21 · 3.5 No violence without government: crime, local officers, dispute officers

**Problem.** "How should we respect the 'No violence' principles, since there is no government structures to handle any crime activity?" Proposal: a micro-district officer, but "appointed by the people living in those micro-district"; dispute officers elected the same way; the exchanges themselves "should have the authority as well".

**Solution.**
- Regional, elected, term-limited officers: `officer_election` with role `district_officer` or `dispute_officer`, region, and a term (default 365 days).
- Only an elected dispute officer of the dispute's region can resolve it, and never their own dispute.
- Verdicts are signed events that anyone can audit.

**Implemented.**
- `officer_election` → `S.officers`.
- `isOfficer`, `applyResolve` (`revoke_good`, `sybil`, `refund`; `violence` → `aggression`).
- `infra_district_police` def (term 365 days, paid by the regional pool).
- Genesis officers for the bootstrap phase (`governance.genesis_officers`).

**Proposed.**
- **Proposal:** recall. A passed `officer_election` with `days: 0`, or a new `officer_recall` kind, ends a term early.
- **Proposal:** appeals. A second officer, or a panel of three, can overturn a verdict within N days.
- **Proposal:** "live in that micro-district" is not checked. Votes on district officers should count only voters whose last known region (or home within the def's `zone.radius_km`) matches.

**Limits.**
- `district_officer` today has no powers in the ledger at all; only `dispute_officer` does.
- Genesis officers are trusted unconditionally, which is a centralisation point until the first elections. **Proposal:** genesis officers expire after a fixed date.

### S-22 · 3.6 Coexistence of anarchist variations

**Problem.** Can ancap private property, communist co-ownership, syndicalist industries, individualists and primitivists live on one system?

**Solution and status.**

| Variation | How | Status |
|---|---|---|
| anarcho-capitalism | Private holdings and partnerships (groups), guaranteed by signatures and the event log; no taxes, only rule-based fees. | **Implemented** (holdings, groups). |
| anarcho-communism | Co-owned holdings: a group owns the holding, and income is split by weight. | **Implemented** (group as seller, `splitToGroup`). There is no per-holding co-ownership with several owners on one sale; units can be held by several persons, though. |
| anarcho-syndicalism | A whole industry as co-owned GSP: `cryptoAnarchy-Industry`, one branch per industry (`industry/bicycles`, `industry/agriculture`), factories with syndicate ownership. "A syndicate exChange" is proposed as a group-scoped market filter (**Proposal**). | Data **implemented**; the exchange is a **Proposal**. |
| individualist anarchism | Personal gain as a measure: everything is a personal trade, with a personal rating and history. | **Implemented** (default mode). |
| Green / Christian (primitivism) | Not taking part is free. Barter without any money is now the default settlement. | **Implemented** (barter is the default). |

**Limits.**
- One rulebook binds everyone in a network (expiry and fees apply to the ancap too). Real coexistence of *rule sets* needs separate networks (S-01).

### S-23 · 3.6 / §6 The "contract constitution" must be changeable by its users

**Problem.** The paper's "constitution" is "a set of created smart contracts that could be invoked to modify parameters". Several answers above depend on changing parameters (allowance, quorum, militia limits).

**Solution.** Rules are versioned (`rules/economy.json` `versions[]`, append-only). A passed `rule_change` proposal edits the rules inside the fold from the moment it closes, identically on every peer.

**Implemented** (`src/economy.mjs`).
- `foldLedger` works on its own deep copy of the rules, so a change never leaks into the built-in rules object.
- `proposal { kind: 'rule_change', path, value }` is checked at proposal time by `ruleValueProblem` / `ruleLeaf`. Only existing numeric or boolean leaves can change, the value must keep its type (numbers ≥ 0), and a bad `rule_change` is rejected as an event.
- `RULE_PROTECTED` can never change: `currency`, `start_pack.genesis`, `governance.genesis_officers`, `governance.vote_min`, `governance.vote_max`.
- `RULE_BOUNDS` keep key leaves in range, for example `governance.pass_pct` 50..95, `governance.min_votes` ≥ 3, `speculation.fee_share` 0..1, `reprice.weight` 0..1, `expiry.*_days`, `goods.attest_required` 0..20, `start_pack.vouches_required` 1..20.
- On a pass, `closeProposal` re-validates the change (an earlier change may have moved a bound) and sets the leaf from the close moment on. It records `S.rule_changes` entries `{ path, value, old, from, proposal, applied, why? }`.
- Per-def governance: a proposal with `body.def` (and any `militia_mandate`, through the Infrastructure def) obeys that definition's stricter `governance.min_votes` (`p.min_votes` in `tally`) and `max_days`.
- Oracles in `tools/economy-check.mjs`: the `rule_change` block (allowance turned on by vote; protected, out-of-bound and non-rule paths refused; built-in rules unchanged; invariant holds) and the militia block.

**Still proposed.**
- (a) A higher quorum and pass percentage for rule changes than for pool spends (today the same `governance` numbers apply).
- (b) Activation at the next month boundary instead of at the close moment, so a change never acts mid-month (the fold is deterministic either way).
- (c) Per-def `zone.min_rating` and the JsonLogic `logic.can_use` / `priority` are not enforced yet (S-19).

**Limits.**
- Majority rule over parameters is still rule by majority. The bounds in (a) are the minority protection.

### S-24 · 3.7 Conclusion, and 4.1 vs §1: motivation for needed professions; which salary is the start pack

**Problem.**
- 3.7: the new society "also needs teachers, doctors …" and the exchanges should motivate people to become them.
- Post 4.1 says "minimal salary" for the start pack; the final paper (§1) says "average salary".

**Solution.**
- Needed professions: services marked `social_service: true` (tutoring, elder care in `cryptoAnarchy-Services`) and pool-funded infrastructure services (`infra_clinic_visit`) give income from the pool via `pool_spend`/opex, plus `social`/`common_good` rating.
- The start pack is a single parameter, `start_pack.amount`. It is set to the average (230000 = 2300.00) as in the final paper. Choosing between minimal and average is a governance decision through `rule_change`, once S-23 is implemented.

**Implemented.** `social_service` flag, `start_pack.amount`. In barter the start pack is 0 (membership only), so the salary question matters only in "lions" mode, where it sets the scale of the gL measure.

**Proposed.**
- **Proposal:** a "shortage" signal. When wishes for a def outnumber its open offers in a region for a month (the data is already in `S.wishes` and `S.offers`), the UI highlights it as a needed GSP. This is a market signal, not a planner's order.

**Limits.**
- The two salary figures give very different money supplies (in Bulgaria roughly 1:2). That affects how quickly start packs expire into the pools.

---

## 3b. Problems the barter model raises

### S-26 · The double coincidence of wants

**Problem.** This is the classic objection to barter, and Светьо's 2.3 "what would I do with a plumber coupon?". A swap needs a partner who has what I want *and* wants what I have, at the same time and place, in matching amounts.

**Solution.**
- **Rings.** `findRings` closes circles in the wish graph: Ana has honey and wants a haircut, Boris cuts hair and wants eggs, Cveta has eggs and wants honey. Nobody's direct partner matches, but the circle does. It chooses units per leg (floor/ceil search) so that every party gives and gets about the same gL.
- **The 8B** reads my vouchers, my wishes, nearby offers, who wishes for what I hold and the matcher's rings, plus my own words. It proposes accepts, `per`-bundle offers ("4 loaves for 1 jar"), wishes and rings. Every proposal is validated before it is shown.
- **Bundles** (`per`) fix the amount mismatch.
- **Gifts** and **pools** take up what nobody wants in return.

**Implemented.**
- `src/barter.mjs` (`findRings`, `supplyOf`, `ringBody`).
- Events `ring` / `ring_sign`.
- `src/assistant.mjs` (`context`, `validate`, `propose`, `matcherProposals`) and `src/llm.mjs`.
- `GET /api/barter`, `POST /api/assistant`, `ca barter`, `ca ask`.
- `tools/simulate.mjs` closes rings weekly. In a default run, 40 people completed 9 rings alongside 100 two-party barters.
- Oracles: "matcher found the 3-ring", "ring is balanced in gL", "hallucinations dropped with reasons", "fallback to the matcher".

**Limits.**
- Ring search is a bounded DFS: up to 4 parties by default, with a step budget. It finds what exists in the local wish graph and no more.
- An indivisible high-value voucher (one plumbing job) may have no balanced ring. `findRings` returns such rings with `fair: false`, and the simulation only signs fair ones.
- **Proposal:** "any of" wants and top-up legs, where a second, smaller voucher evens out a ring. The 8B can already suggest them as separate offers.
- Every party must sign within `ring_days` (3), so slow parties break rings.

### S-27 · Unfair barter and information asymmetry

**Problem.** Without prices, a newcomer can't tell whether 3 jars of honey for a loaf of bread is fair. The better-informed side profits: barter's version of speculation.

**Solution.**
- **The gL measure.** Every voucher carries a market value in gL, shown in small brackets. Every barter trade records `measured: { take, give }`. Barter rates feed the monthly reprice, so the measure follows real exchange rates.
- **The greedy Param.** A seller who asks for more than `1 + barter_tolerance_pct` (15 %) of what they give is marked `greedy` (+0.5, the trade is flagged, and `totals.barter_greedy` counts it). This replaces the paper's 50 % speculation fee, since there is no money to charge.
- **The 8B and the matcher** label each proposal `fair` or not, with `gives` / `gets` in gL.

**Implemented.**
- `acceptBarter` (measure, greedy, repricing) and `findRings` (balance, `fair`).
- `validate()` (gL `gives` / `gets` / `fair` per proposal).
- Oracles: "lopsided barter flagged", "greedy Param raised for the asker", "fair and lopsided offers measured in gL".

**Limits.**
- The measure starts at the definition's `ref_value` and is only as good as the trading around it.
- Unique items get a false greedy mark (S-09).
- A buyer who knowingly accepts a lopsided deal (a gift in disguise) is not protected or penalised; only the asker is marked.
- The greedy mark is a rating penalty, not a block: a determined speculator pays in reputation only.

---

## 4. The monetary update (golden Lion)

Section 4 of the tree is an earlier version of the paper. Its rules are mapped one by one in `ECONOMY.md`. The only open differences are:
- "minimal" vs "average" salary (S-24);
- 4.2 "significantly over" is read as more than `speculation.tolerance_pct` = 10 %. This is a choice, and adjustable.

## 5. GSP in the "Hollo" world

### S-25 · 5 New GSPs as combinations or inheritance of existing ones

**Problem.** The Holochain framing (DNA, Zomes, DNA bundles) is **obsolete**. Its idea remains: "whenever you are creating a new GSP you may have it as a combination of the existing GSP", inheriting a validation ruleset, "like git branch and merge"; and "some asset could be Good, Service and Promise at the same time".

**Solution.**
- Definitions are JSON files in git (Radicle) data repos: branch and merge are literal.
- A def can declare `inputs` (a composition of existing defs) and is validated by the repo's `tools/check.mjs`, which is synced byte-for-byte from the core and pinned in `pins.json`.
- Projects link a promise to the def it delivers (`promise.delivers`), so one asset can move from Promise to Good on delivery (`promise_fulfil` creates Good holdings for the backers, attested like any new Good).

**Implemented.**
- Data repos with schemas `ca.good/1`, `ca.service/1`, `ca.product/1`, `ca.factory/1`, `ca.industry/1`, `ca.project/1`, `ca.infrastructure/1`.
- Cross-reference checks; the fair line; `index.json` sha256 manifests.
- `promise.delivers` → `promise_fulfil`.

**Proposed.**
- **Proposal:** `extends: { repo, id }` in a def, inheriting fields from the parent def, with `tools/check.mjs` validating the merged result.
- **Proposal:** a variant points to its parent, so market values can start from the parent's current value instead of a fresh `ref_value`.

**Limits.**
- A def can't be Good and Service at once in the fold: each def has exactly one `gsp`. The "at the same time" case is modelled as a Promise that delivers a Good, or a factory (Good) that produces Products.

## 6. Мариета

Personal (an anniversary poem). Not a problem to solve; intentionally not covered.

---

## Cross-cutting risks (not raised in the discussions, but real)

| Risk | Where | Mitigation today | Proposal |
|---|---|---|---|
| **Location privacy.** Every event can carry `loc` with lat/lon, and the map (`/api/map`, the TMJ export) shows each person's last location. This is the "Google map" the user asked for, and it is also a stalking map. | `src/events.mjs`, `src/stats.mjs`, `src/tmj.mjs` | `loc` is optional per event. | Default to the region only (no lat/lon). Allow coarse (about 1 km) coordinates for physical trades. Never publish home coordinates from profiles on the map unless opted in. |
| **Key loss.** Losing the ed25519 key means losing the identity and the balance. | `src/identity.mjs` | Devices listed in the profile can sign for the person. | Social recovery: k-of-n vouchers sign a key rotation event. |
| **Collusion of the first members.** Genesis members and genesis officers bootstrap everything. | `start_pack.genesis`, `governance.genesis_officers` | Public, in the rules file. | Expiry dates on genesis privileges (S-21). |
| **Pools accumulate expired start packs** ("lions" mode only). In the 120-day simulation, most money ends up in pools. | `expireLots` | Barter is the default, and it has no money to expire. | Measure with `tools/simulate.mjs --settlement lions`; consider pool spending targets or the allowance (S-03). |
| **The 8B as a single point.** Proposals depend on one model on one node. | `src/llm.mjs`, `src/assistant.mjs` | Optional everywhere: every proposal is validated, the matcher answers when the 8B is away, and any peer can run its own 8B or gate. | Several always-online peers with gates; let a client choose among them. |
| **Clock trust.** `at` is chosen by the author, and only the future is bounded (5 min skew). Back-dating within an author's own chain order is possible. | `foldLedger` | `self_parent` order must have a non-decreasing `at`. | Use `other_parent` timestamps: an `accept` can't be earlier than its `offer` (not checked today). |

## What the 2026-12-09 round solved

| Discussion | What was raised | Now |
|---|---|---|
| 1.1 / 2.3 | "where the handles were made and where the wood was cut" | every made good's supply chain, click a part for its own (S-02) |
| 1.3 / 2.2 / 3.4 | owners, not wage bosses; a % Promise for participants | projects with backers' shares and their effort hours, the Projects tab (S-04, S-20) |
| 2.3 | "why should I care who the person in front of me is?" | each rating has its reasons (click a Param); the market shows what I lack for each offer, and demo members answer fair offers |
| 2.3 | Picasso vs my painting | lasting (art, gold): ~100 years; a proven provider may ask more (Proposal B); unique-item appraisal still a proposal (S-09) |
| 3.3 | "a 'better' person actually is a better provider" | the seller tolerance grows with the trade rating; the matcher ranks by it (S-09, S-19) |
| 2.5 | expiring coupons, saving for black days | voucher expiry 30 / 365 / 36500 days; the pool package (S-13) |
| 2.5 / 2.7 / 3.6 | the rich stay rich | the wealth share: package, tolerance, greedy; poorest first; rich keep the clock (S-15) |
| 3.2 | consume more than you provide | the voted monthly package; an advance is a proposal (S-18) |
| 4.2 | rich-to-rich transfers must not restart the clock | `keepsClock`, chain-check 17 |

Still open from the tree, by weight: unique items with appraisal (2.3, S-09 Proposal A); the package advance (3.2, S-18); access to critical resources by rating and need (3.3, S-19); recall and appeals for the elected officers and militia mandates (1.4 / 3.5, S-05, S-21); several networks with their own rulebooks (1.1, S-01).

## Prioritised open work

Done since the first version of this list:
- passed `rule_change`s are applied (bounded, protected leaves);
- per-def `min_votes` / `max_days` are enforced (militia);
- the raw-material greedy mark is implemented;
- expired offers no longer count as open;
- **barter is the default settlement**: vouchers, `per` bundles, gifts, `give`, atomic multi-party rings (was item 11), pooled-voucher `pool_spend`, voucher-backed promises;
- the **8B barter assistant** with validation and the matcher fallback.

Barter-mode gaps come first, because barter is now the default:

0. **Barter-mode gaps in the fold**:
   - (a) ~~voucher expiry~~: done 2026-12-09, 30 / 365 / 36500 days (S-13);
   - (b) splitting vouchers that come into a group (S-04);
   - (c) ~~a barter allowance from pooled vouchers~~: done, the monthly package, wealth-scaled (S-03, S-18);
   - (d) ~~rich damping using `measured_value`~~: done (S-15);
   - (e) "any of" wants and top-up legs for rings (S-26).

1. **Finish per-def governance**: `zone.min_rating` and a stricter quorum for `rule_change` itself (S-05, S-20, S-23).
2. **Quality and unique items**: the `unique: true` def flag with appraisal by attesters, and a rating-aware tolerance (S-09). Without this, the greedy mark (barter) or the speculation fee ("lions") punishes skilled artists.
3. **Location privacy defaults** (cross-cutting): region-only `loc` by default.
4. ~~Matcher uses ratings~~ (done); a basket solver for `accept.give` (S-02).
5. **Sybil hardening**: a vouch rate limit, attests near the Good, an `accept`-after-`offer` time check (S-10, cross-cutting).
6. **Officers**: recall, appeals, residency check for district votes, expiry of genesis officers (S-21).
7. **Critical-resource access** through infrastructure `logic.can_use` / `priority` with `src/jsonlogic.mjs` (S-19).
8. **Group-scoped proposals and reserves** for syndicates (S-07), project `share_pct` splits (S-04), handing a promise share to the pool (S-14).
9. **Package advance** (`package_advance`, one month, S-18); a pool reserve before the package (S-03).
10. **Savings receipts** (`pool_claim`) as a rainy-day instrument (S-13).
11. Def `extends` (S-25), monthly checkpoints for scale (S-16).
12. **Physical notes and paper golden Lions** with QR serials (ECONOMY §5; "lions" mode only).
