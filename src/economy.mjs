// The golden Lion ledger: a pure fold over HashGraph events (paper-golden-standard.md). Every peer that holds the
// same events computes the same balances, pools, market values, flags and ratings — there is no bank and no key
// for the common pool: the pool is whatever the rules say it is.
//
//   foldLedger(events, { rules, catalog, profiles, asOf }) → state
//
// Money is integer minor units (1 gL = rules.currency.minor_units). Every golden Lion amount lives in a LOT
// { serial, owner, amount, since, parent, flagged_at, region }: a lot is "a banknote with a serial number" (§2).
// Spending splits a lot: the paid part becomes a child lot (new serial, parent kept) owned by the payee.
// Owners: a person id, 'group:<slug>', or 'pool:<region>' ('pool:global' = the central pool).
//
// Settlement (rules.trade.settlement):
//   'barter' (default) — nothing is traded in any currency. Every holding is a VOUCHER that describes a Good, a
//            Service, project effort, industry effort or infrastructure participation; trades swap vouchers (offer.want
//            ↔ accept.give, or a multi-party `ring`), or give them away. The golden Lion is only the MEASURE: market
//            values in gL tell what a voucher is worth and let the matcher balance one wish against another. No lots
//            are minted, so start packs, expiry and pool money are idle; membership still needs vouches.
//   'lions'  — the paper's money layer: start packs, lots with serials, expiry, pools, speculation fee (§1–§6).
import { verifyEvent, eventHash, compareEvents, GROUP_RE } from './events.mjs';
import { sha256Hex, hashOf, canonicalJson } from './canonical.mjs';
import { normaliseDef, groupOf } from './catalog.mjs';
import { defineProblem, normDefine } from './gsp-define.mjs';
import { ID_RE, verifyRecord } from './identity.mjs';
import { GW_DOMAIN, GW_SCOPES, GW_PAYLOAD_MAX, REALM_RE, gwDefId, registerProblem, requestProblem } from './gateway-request.mjs';
import { gwRules, anchorValue, newValuation, addAnchor, observe, unpriced, forming, referenced, valuationView } from './valuation.mjs';
import { createRatings } from './ratings.mjs';
import { normRecipe } from './project-tree.mjs';
import { GSP_KINDS, DIRECTION_RE, GSP_ID, NEXT_PHASE, isIn, openProblem, templateReady } from './gsp.mjs';

const DAY = 86_400_000;
const POOL = (region) => `pool:${region || 'global'}`;
const isPool = (o) => typeof o === 'string' && o.startsWith('pool:');
const ms = (iso) => Date.parse(iso);
const iso = (t) => new Date(t).toISOString();
/** First instant of the month after `t` (UTC). */
const nextDay = (t) => Math.floor(t / DAY) * DAY + DAY;
const nextMonth = (t) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
const monthKey = (t) => iso(t).slice(0, 7);
// the time being folded (an event's at, or a timer's): moveUnits stamps when a person got units. Set and cleared by
// foldLedger only, so the fold stays pure.
let NOW = null;
// the state being folded, for moveUnits' rich-receiver rule (S.wealth of the last month close). Same lifetime as NOW.
let FOLD = null;
const barter = (R) => (R.trade?.settlement || 'lions') === 'barter';

// A rules section with `from` (ISO time) is in force for the events and timers from then on — for every node alike, so
// what a new rules version brings switches on at one moment of the ledger, not whenever each node is updated; the
// history before it folds the same everywhere (2026-12-29). Without `from` a section is always in force.
export const inForce = (sec, at) => !!sec && (typeof sec.from !== 'string' || !(at < Date.parse(sec.from)));
/** { version, from }: the newest canonical rules version, and the latest `from` of its sections (null: none) — what a
 * published version.json carries, so an app behind the network's rules can say so (src/server.mjs appVersion). */
export function rulesStamp(rules) {
  const v = rules?.versions?.filter(x => x.status === 'canonical').at(-1);
  if (!v) return null;
  const froms = Object.values(v.data || {}).map(s => s?.from).filter(f => typeof f === 'string' && !Number.isNaN(Date.parse(f))).sort();
  return { version: v.version, from: froms.at(-1) || null };
}
/** a < b for 1.2.3 versions (missing parts are 0) */
export const versionBelow = (a, b) => { const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };

export function rulesData(rules) {
  if (rules?.versions) return rules.versions.filter(v => v.status === 'canonical').at(-1).data;
  return rules;
}

// Signature checks are half a fold (ed25519, 5,700 demo events ≈ 0.7 s; user 2026-12-09 "loading a wallet is really
// slow"), and every act refolds everything. A person's own event verifies the same every time — the result depends on
// the event alone (hash + sig) — so it is remembered. Group and device signers depend on profiles: always checked.
const VERIFIED = new Map();
function verifyCached(e, h, opts) {
  if (!e || typeof e !== 'object' || (e.signer && e.signer !== e.author) || GROUP_RE.test(String(e.author))) return verifyEvent(e, opts);
  const k = `${h}:${e.sig}`;
  let why = VERIFIED.get(k);
  if (why === undefined) { why = verifyEvent(e, opts); if (VERIFIED.size > 200_000) VERIFIED.clear(); VERIFIED.set(k, why); }
  return why;
}
// the good ones kept across restarts by the node (its home, src/node.mjs; user 2026-12-10 "taking too much to load"):
// a key is the event's hash with its signature, so a changed event or signature is checked again
export const verifiedKeys = (max = 60_000) => [...VERIFIED].filter(([, why]) => why === '').map(([k]) => k).slice(-max);
export const rememberVerified = (keys) => { for (const k of keys || []) if (typeof k === 'string' && !VERIFIED.has(k)) VERIFIED.set(k, ''); };

// The catalog as the ledger sees it: the data repos' definitions, and the new Goods / Services defined in the ledger
// (src/gsp-define.mjs: a produce / gsp_register with `define`; S.new_defs) — named by later events like any other.
export function ledgerCatalog(base, S) {
  const mine = (repo) => [...(S?.new_defs?.values() || [])].filter(d => !repo || d.repo === repo);
  return {
    ...base,
    resolve(ref) {
      const d = base.resolve(ref);
      if (d || !ref || typeof ref !== 'object') return d;
      const n = S?.new_defs?.get(`${ref.repo}/${ref.id}`);
      return n && (!ref.sha256 || ref.sha256 === n.sha256) ? n : null;
    },
    list(repo) { return [...base.list(repo), ...mine(repo)]; },
    group(d) { return base.group ? base.group(d) : groupOf(d); },
    size: () => base.size() + (S?.new_defs?.size || 0),
  };
}

export function foldLedger(events, { rules, catalog, profiles = new Map(), asOf = new Date().toISOString(), maxSkewMs = 5 * 60_000 } = {}) {
  const R = JSON.parse(JSON.stringify(rulesData(rules)));   // own copy: a passed rule_change edits it mid-fold
  const S = newState(R);
  const ratings = createRatings(R, S);
  S.ratings = ratings;

  // ---- 1. verify, dedupe, detect forks and gaps -------------------------------------------------------------
  // A group member counts only if the member's own profile (when we have it) names the group: no conscription.
  const isMember = (group, signer) => (profiles.get(group)?.members || []).some(m => m.id === signer)
    && (!profiles.has(signer) || (profiles.get(signer).groups || []).includes(group));
  const isDevice = (person, signer) => (profiles.get(person)?.devices || []).some(d => d.id === signer);
  const byHash = new Map();
  for (const e of events) {
    const h = eventHash(e);
    if (byHash.has(h)) continue;
    const why = verifyCached(e, h, { isMember, isDevice });
    if (why) { S.rejected.push({ hash: h, author: e?.author, type: e?.type, why }); continue; }
    if (ms(e.at) > ms(asOf) + maxSkewMs) { S.rejected.push({ hash: h, author: e.author, type: e.type, why: 'from the future' }); continue; }
    byHash.set(h, { ...e, _hash: h });
  }
  const chains = new Map();
  for (const e of byHash.values()) (chains.get(e.author) || chains.set(e.author, new Map()).get(e.author)).set(e.seq, [...(chains.get(e.author).get(e.seq) || []), e]);
  const accepted = [];
  for (const [author, seqs] of chains) {
    let prev = null;
    for (let seq = 1; seqs.has(seq); seq++) {
      const at = seqs.get(seq);
      if (at.length > 1) { S.forks.push({ author, seq, hashes: at.map(e => e._hash) }); break; }
      const e = at[0];
      if (seq > 1 && (e.self_parent !== prev._hash || e.at < prev.at)) { S.rejected.push({ hash: e._hash, author, type: e.type, why: 'broken self_parent chain' }); break; }
      accepted.push(e); prev = e;
    }
    const last = prev ? prev.seq : 0, held = [...seqs.keys()].filter(s => s > last);   // the chain is 1..last
    if (held.length && !S.forks.some(f => f.author === author)) S.gaps.push({ author, waiting_for: Math.min(...held) - 1 });
  }
  accepted.sort(compareEvents);
  for (const f of S.forks) ratings.bump(f.author, 'honesty', -5, 'equivocation (two events with one seq)');

  // ---- 2. fold ------------------------------------------------------------------------------------------------
  const ctx = { R, S, catalog: ledgerCatalog(catalog, S), profiles, ratings, byHash };
  FOLD = S;
  for (const e of accepted) {
    sweepTo(ctx, ms(e.at));
    ratings.at(e);
    NOW = ms(e.at);
    const why = applyEvent(ctx, e);
    if (why) S.rejected.push({ hash: e._hash, author: e.author, type: e.type, at: e.at, why });
    else S.applied.push(e._hash);
  }
  sweepTo(ctx, ms(asOf));
  NOW = null; FOLD = null;
  S.as_of = asOf;
  // what foldMore needs to go on from here (not enumerable: the state's JSON and its copies stay as they were)
  const tips = new Map();
  for (const e of accepted) tips.set(e.author, e);
  Object.defineProperty(S, '_more', { value: { ctx, tips, last: accepted.at(-1) || null, asOf, maxSkewMs, isMember, isDevice }, writable: true });
  return S;
}

/**
 * The state folded on with new events, from where foldLedger (or the last foldMore) left it — the same as folding them
 * all again, so only when each one continues its author's chain and comes after everything folded (user 2026-12-13:
 * each click on the demo took 2 s, the whole demo folded again). → S (changed in place) | null: fold them all again.
 */
export function foldMore(S, events, { asOf } = {}) {
  const m = S?._more;
  if (!m || !events.length || !asOf || ms(asOf) < ms(m.asOf)) return null;
  const { ctx } = m, tips = new Map(), fresh = [];
  let last = m.last;
  for (const e0 of events) {
    const h = eventHash(e0);
    if (ctx.byHash.has(h) || verifyCached(e0, h, { isMember: m.isMember, isDevice: m.isDevice })) return null;
    if (ms(e0.at) > ms(asOf) + m.maxSkewMs || ms(e0.at) < ms(m.asOf)) return null;
    if (S.forks.some(f => f.author === e0.author) || S.gaps.some(g => g.author === e0.author)) return null;
    const tip = tips.get(e0.author) || m.tips.get(e0.author) || null;
    if (e0.seq !== (tip ? tip.seq + 1 : 1) || (tip && (e0.self_parent !== tip._hash || e0.at < tip.at))) return null;
    const e = { ...e0, _hash: h };
    if (last && compareEvents(last, e) >= 0) return null;
    tips.set(e.author, e); fresh.push(e); last = e;
  }
  FOLD = S;
  try {
    for (const e of fresh) {
      ctx.byHash.set(e._hash, e);
      sweepTo(ctx, ms(e.at));
      ctx.ratings.at(e);
      NOW = ms(e.at);
      const why = applyEvent(ctx, e);
      if (why) S.rejected.push({ hash: e._hash, author: e.author, type: e.type, at: e.at, why });
      else S.applied.push(e._hash);
      m.tips.set(e.author, e); m.last = e;
    }
    sweepTo(ctx, ms(asOf));
  } finally { NOW = null; FOLD = null; }
  S.as_of = m.asOf = asOf;
  return S;
}

function newState(R) {
  return {
    rules: R, as_of: null,
    persons: new Map(), lots: new Map(), holdings: new Map(), offers: new Map(), trades: new Map(),
    market: new Map(),          // def id → { value, month: { units, total } }
    proposals: new Map(), disputes: new Map(), officers: [], mandates: [], wishes: new Map(), wishes_got: new Map(),
    pending_vouches: new Map(), // person → Set(voucher)
    pool_debt: new Map(),       // pool owner → minor units the pool owes (it had to burn more than it held)
    debts: new Map(),           // person → [{ amount, holding, sellers[] }] charge-backs not paid yet
    notices: [],                // { to, kind: 'yellow_flag'|'expired'|..., at, ... }
    totals: { start_packs: 0, goods_minted: 0, goods_burned: 0, reprice_minted: 0, reprice_burned: 0, exited: 0, speculation_fees: 0, expired_to_pool: 0, allowance_paid: 0 },
    rejected: [], applied: [], forks: [], gaps: [],
    clock: { last: null, next_month: null, next_day: null },
    serial_n: 0,
  };
}

// ---- lots ---------------------------------------------------------------------------------------------------
export function balanceOf(S, owner) {
  let b = 0;
  for (const l of S.lots.values()) if (l.owner === owner) b += l.amount;
  return b;
}
const lotsOf = (S, owner) => [...S.lots.values()].filter(l => l.owner === owner).sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : a.serial < b.serial ? -1 : 1));
const newSerial = (S, seed) => sha256Hex(`${seed}:${++S.serial_n}`).slice(0, 20);

function mint(ctx, owner, amount, at, seed, region) {
  if (amount <= 0) return 0;
  const { S } = ctx;
  if (isPool(owner)) {            // a pool that owes first pays its debt with new money (the burn it could not make)
    const debt = S.pool_debt.get(owner) || 0, pay = Math.min(debt, amount);
    if (pay) { S.pool_debt.set(owner, debt - pay); amount -= pay; }
    if (!amount) return pay;
  }
  const serial = newSerial(S, seed);
  S.lots.set(serial, { serial, owner, amount, since: iso(at), parent: null, flagged_at: null, region: region || 'global' });
  return amount;
}

function richThreshold(ctx) { return ctx.R.expiry.rich_multiple * ctx.R.start_pack.amount; }
const isRich = (ctx, owner) => !isPool(owner) && balanceOf(ctx.S, owner) > richThreshold(ctx);

/** Move `amount` from `from` to `to`, oldest lots first. false (nothing moved) when `from` has less. */
function pay(ctx, from, to, amount, at, seed) {
  const { S } = ctx;
  if (amount <= 0) return true;
  if (balanceOf(S, from) < amount) return false;
  const keepClock = isRich(ctx, to);   // §2: a lot sent to a rich user keeps counting towards expiry
  let left = amount;
  for (const lot of lotsOf(S, from)) {
    if (!left) break;
    const take = Math.min(lot.amount, left);
    left -= take;
    const since = isPool(to) || !keepClock ? iso(at) : lot.since;
    if (take === lot.amount) {
      Object.assign(lot, { owner: to, since, flagged_at: keepClock ? lot.flagged_at : null });
      lot.hops = (lot.hops || 0) + 1;
    } else {
      lot.amount -= take;
      const serial = newSerial(S, `${seed}:${lot.serial}`);
      S.lots.set(serial, { serial, owner: to, amount: take, since, parent: lot.serial, flagged_at: keepClock ? lot.flagged_at : null, region: lot.region });
    }
  }
  return true;
}

/** Destroy `amount` held by `owner`. A pool that holds less records the rest as pool debt. → burned now. */
function burn(ctx, owner, amount) {
  const { S } = ctx;
  let left = amount;
  for (const lot of lotsOf(S, owner)) {
    if (!left) break;
    const take = Math.min(lot.amount, left);
    left -= take;
    if (take === lot.amount) S.lots.delete(lot.serial); else lot.amount -= take;
  }
  if (left && isPool(owner)) S.pool_debt.set(owner, (S.pool_debt.get(owner) || 0) + left);
  return amount - left;
}

// ---- regions, values ----------------------------------------------------------------------------------------
function regionOf(ctx, e, person = e?.author) {
  const R = ctx.R;
  if (!R.pools.regional) return 'global';
  return e?.loc?.region || ctx.S.persons.get(person)?.region || ctx.profiles.get(person)?.region || 'global';
}
/** Money for the pool of `region`: central_share_pct of it goes to the central pool. */
function mintToPools(ctx, amount, at, seed, region) {
  if (amount <= 0) return;
  const central = region === 'global' ? amount : Math.floor(amount * ctx.R.pools.central_share_pct / 100);
  mint(ctx, POOL('global'), central, at, `${seed}:central`, 'global');
  mint(ctx, POOL(region), amount - central, at, `${seed}:regional`, region);
}
function burnFromPools(ctx, amount, region) {
  if (amount <= 0) return;
  const own = Math.min(amount, balanceOf(ctx.S, POOL(region)));
  burn(ctx, POOL(region), own);
  if (amount > own) burn(ctx, POOL('global'), amount - own);   // the central pool guards the local ones (§5)
}
function marketOf(ctx, def) {
  let m = ctx.S.market.get(def.id);
  if (!m) { m = { id: def.id, gsp: def.gsp, value: def.ref_value, history: [], month: { units: 0, total: 0 } }; ctx.S.market.set(def.id, m); }
  return m;
}
const unitsOf = (h, owner) => h.owners.get(owner) || 0;
function moveUnits(h, from, to, units) {
  const fromSince = from && !isPool(from) && unitsOf(h, from) > 0 ? sinceOf(h, from) : null;
  const toSince = to && unitsOf(h, to) > 0 ? sinceOf(h, to) : null;
  h.owners.set(from, unitsOf(h, from) - units);
  if (!h.owners.get(from)) { h.owners.delete(from); h.since?.delete(from); }
  if (to) h.owners.set(to, unitsOf(h, to) + units);
  // bartered or given: the receiver's expiry clock starts now (user 2026-12-09: "nullified once bartered") — except
  // for a rich receiver (discussions 4.2: "transfering … towards the user above some social status criteria does not
  // restart the expiration counting, so the still rich people cannot transfer … between themselves"): they keep the
  // older of the giver's clock and their own.
  if (to && !isPool(to) && NOW !== null) {
    const m = h.since || (h.since = new Map());
    m.set(to, fromSince !== null && keepsClock(FOLD, to) ? Math.min(fromSince, toSince ?? Infinity) : NOW);
  }
}
// units promised elsewhere: open offers + swaps waiting for a station (until they expire)
export function reserved(S, holding, seller) {      // plain loops: it runs for every give, offer and swap
  let n = 0;
  // an expired offer no longer holds its units (user 2026-12-09: "take" was refused for aluminium an offer of April held)
  for (const o of S.offers.values()) if (o.open && o.holding === holding && o.seller === seller && ms(o.expires_at) >= S.clock.last) n += o.units_left;
  if (S.pending_swaps) for (const p of S.pending_swaps.values()) {
    if (p.status !== 'pending' || p.by !== seller || ms(p.expires_at) < S.clock.last) continue;
    for (const g of p.give) if (g.holding === holding) n += g.units;
  }
  return n;
}
const outstanding = (h) => [...h.owners.values()].reduce((a, b) => a + b, 0);

// ---- time: expiry, month close, proposals, promise deadlines -------------------------------------------------
function sweepTo(ctx, t) {
  const { S, R } = ctx;
  openForkDisputes(ctx, t);
  if (S.clock.last === null) { S.clock.last = t; S.clock.next_month = nextMonth(t); S.clock.next_day = nextDay(t); return; }
  for (let guard = 0; guard < 1_000_000; guard++) {
    const timers = [];
    timers.push({ at: S.clock.next_month, kind: 0 });
    if (barter(R)) timers.push({ at: S.clock.next_day, kind: 5 });
    for (const p of S.proposals.values()) if (p.status === 'open') timers.push({ at: ms(p.closes_at), kind: 1, p });
    for (const h of S.holdings.values()) if (h.gsp === 'promise' && !h.fulfilled && !h.defaulted) timers.push({ at: ms(h.deliver_by), kind: 2, h });
    let lotNext = Infinity;
    for (const l of S.lots.values()) {
      if (isPool(l.owner)) continue;
      const s = ms(l.since);
      const due = l.flagged_at ? s + R.expiry.expire_days * DAY : s + R.expiry.yellow_days * DAY;
      if (due < lotNext) lotNext = due;
    }
    if (lotNext !== Infinity) timers.push({ at: lotNext, kind: 3 });
    for (const d of S.deliveries?.values() || []) { const due = deliveryDue(R, d); if (due !== Infinity) timers.push({ at: due, kind: 4, d }); }
    timers.sort((a, b) => a.at - b.at || a.kind - b.kind);
    const next = timers[0];
    if (!next || next.at > t) break;
    ctx.ratings.at({ at: iso(next.at) });
    NOW = next.at;
    if (next.kind === 0) closeMonth(ctx, next.at);
    else if (next.kind === 5) { expireVouchers(ctx, next.at); capacityWatch(ctx, next.at); officerVacancy(ctx, next.at); S.clock.next_day = next.at + DAY; }
    else if (next.kind === 1) closeProposal(ctx, next.p, next.at);
    else if (next.kind === 2) defaultPromise(ctx, next.h, next.at);
    else if (next.kind === 4) deliveryTimer(ctx, next.d, next.at);
    else expireLots(ctx, next.at);
  }
  S.clock.last = Math.max(S.clock.last, t);
}

function expireLots(ctx, at) {
  const { S, R } = ctx;
  for (const l of [...S.lots.values()]) {
    if (isPool(l.owner)) continue;
    const s = ms(l.since);
    if (!l.flagged_at && s + R.expiry.yellow_days * DAY <= at) {
      l.flagged_at = iso(s + R.expiry.yellow_days * DAY);
      S.notices.push({ to: l.owner, kind: 'yellow_flag', serial: l.serial, amount: l.amount, at: l.flagged_at, expires_at: iso(s + R.expiry.expire_days * DAY) });
    }
    if (l.flagged_at && s + R.expiry.expire_days * DAY <= at) {
      const owner = l.owner, when = s + R.expiry.expire_days * DAY;
      const serial = newSerial(S, `expire:${l.serial}`);
      S.lots.delete(l.serial);
      S.lots.set(serial, { serial, owner: POOL(l.region), amount: l.amount, since: iso(when), parent: l.serial, flagged_at: null, region: l.region, expired_from: owner });
      S.totals.expired_to_pool += l.amount;
      S.notices.push({ to: owner, kind: 'expired', serial: l.serial, new_serial: serial, amount: l.amount, at: iso(when) });
      if (ID_RE.test(owner)) ctx.ratings.bump(owner, 'greedy', 1, 'hoarded lot expired');
    }
  }
}

// ---- vouchers expire (user 2026-12-09): "each goods, service, project, industry effort coupons have an expiration date,
// nullified once bartered, if not bartered in time it joins the common pool with the obligation for its previous holder
// to deliver it". Barter only. A person's units of a voucher expire vouchers.expire_days_short (short lifespan) or
// _long days after they got them (registered, made, bartered, given); then they go to the pool of the person's region,
// their open offers on it close, and for a Good the previous holder owes its delivery to whoever the pool hands it to
// (takeFromPool). Not: obligations, infrastructure participation (they have their own month), project shares (they
// wait for their delivery), units in a pool.
// Lasting stores of value (discussions 2.5: "спокойно можеш да притежаваш купон за злато или картина на Пикасо които
// практически не могат да изтекат в твоя живот" — gold or a Picasso practically never expire in your lifetime):
// the defs in lasting_defs and the categories in lasting_categories expire only after expire_days_lasting (100 years).
// A long-lifespan voucher (a bicycle, tools) lasts a year; a short one (food, an hour of work) 30 days.
const voucherRules = (R) => ({ short: R.vouchers?.expire_days_short ?? 30, long: R.vouchers?.expire_days_long ?? 365,
  lasting: R.vouchers?.expire_days_lasting ?? 36500, lasting_defs: R.vouchers?.lasting_defs ?? ['good_gold_g'],
  lasting_categories: R.vouchers?.lasting_categories ?? ['art'], keep_clock_rich: R.vouchers?.keep_clock_rich ?? R.wealth?.greedy_from ?? 2 });
const sinceOf = (h, o) => h.since?.get(o) ?? ms(h.at);
export const lastingDef = (R, def) => { const V = voucherRules(R); return V.lasting_defs.includes(def.id) || V.lasting_categories.includes(def.category); };
/** A receiver at or over keep_clock_rich × the members' average wealth (last month close) keeps the giver's clock. */
function keepsClock(S, id) {
  const W = S?.wealth;
  if (!W?.mean || !barter(S.rules)) return false;
  return (W.by.get(id) ?? 0) >= voucherRules(S.rules).keep_clock_rich * W.mean;
}
export function expiresAt(S, h, o) {
  // a gateway resource never expires: it stands for something its system keeps locked until it is handed over
  if (!barter(S.rules) || h.obligation || h.revoked || h.gw || h.gsp === 'promise' || h.def.voucher === 'infrastructure_participation' || isPool(o)) return null;
  const V = voucherRules(S.rules);
  return sinceOf(h, o) + (lastingDef(S.rules, h.def) ? V.lasting : h.lifespan === 'long' ? V.long : V.short) * DAY;
}
function expireVouchers(ctx, at) {
  const { S } = ctx;
  for (const h of S.holdings.values()) {
    if (h.gsp === 'good' && !h.minted) continue;
    for (const [o, u] of [...h.owners]) {
      if (!u || !ID_RE.test(o)) continue;
      const due = expiresAt(S, h, o);
      if (due === null || due > at) continue;
      const pool = POOL(S.persons.get(o)?.region || h.region);
      for (const of of S.offers.values()) if (of.open && of.holding === h.id && of.seller === o) { of.open = false; of.closed = 'voucher expired'; }
      moveUnits(h, o, pool, u);
      if (h.gsp === 'good') (h.pool_owed || (h.pool_owed = [])).push({ from: o, units: u, pool, at: iso(due) });
      const value = marketOf(ctx, h.def).value * u;
      (S.expired || (S.expired = [])).push({ holding: h.id, def: h.def.id, name: h.title, from: o, units: u, pool, value, at: iso(due) });
      S.notices.push({ to: o, kind: 'voucher_expired', holding: h.id, units: u, amount: value, at: iso(due),
        text: `${h.title} ×${u}: not bartered in time, now in ${pool}${h.gsp === 'good' ? ' — you deliver it to whoever the pool hands it to' : ''}` });
      S.totals.vouchers_expired = (S.totals.vouchers_expired || 0) + u;
    }
  }
}
/** Units leave a pool for a person; expired Goods among them are owed by their previous holder (FIFO). */
function takeFromPool(ctx, h, pool, to, n, at, ref) {
  const { S, R } = ctx;
  moveUnits(h, pool, to, n);
  if (!h.pool_owed?.length || h.gsp !== 'good') return;
  let left = n, k = 0;
  for (const q of h.pool_owed) {
    if (left <= 0) break;
    if (q.pool !== pool || q.units <= 0) continue;
    const u = Math.min(left, q.units);
    q.units -= u; left -= u;
    if (q.from === to || !S.persons.get(q.from) || S.persons.get(q.from).left) continue;
    const id = `${ref}:pool:${h.id.slice(0, 16)}:${k++}`;
    (S.deliveries || (S.deliveries = new Map())).set(id, { id, swap: ref, kind: 'pool_expired', holding: h.id, def: h.def.id, name: h.title, units: u, from: q.from, to, pool, at: iso(at),
      due_by: iso(at + (R.trade?.delivery_days ?? 1) * DAY), status: 'owed', courier: null, history: [{ status: 'owed', at: iso(at), by: q.from, event: ref, loc: null }], loc: null });
    S.notices.push({ to: q.from, kind: 'delivery_owed', holding: h.id, units: u, at: iso(at), text: `deliver ${h.title} ×${u} (expired into ${pool}) to its new holder` });
  }
  h.pool_owed = h.pool_owed.filter(q => q.units > 0);
}

// ---- wealth (user 2026-12-09): "People with more value of GSP are getting exponentially less from the common pool per
// month and its trade tolerance mark them as greedy if they take deals that are more beneficial to them, unlike the
// people with less coupons value." At each month close: every member's wealth = the market value of the vouchers they
// hold. At or below the members' average the share is 1; above it, it halves every wealth.halving × average more:
// share = 0.5^((wealth − mean) / (halving × mean)). It scales the package goods (not the obligations) and the barter
// tolerance a person has before taking a deal marks them greedy. Holding greedy_from × the average or more raises
// greedy by 1 per doubling, every month.
const wealthRules = (R) => ({ halving: R.wealth?.halving ?? 1, greedy_from: R.wealth?.greedy_from ?? 2 });
function wealthOf(S, id) {
  let v = 0;
  for (const h of S.holdings.values()) { const u = h.owners.get(id); if (u > 0 && !h.revoked && !h.obligation && (h.gsp !== 'good' || h.minted)) v += (S.market.get(h.def.id)?.value || 0) * u; }
  return v;
}
function measureWealth(ctx, at) {
  const { S } = ctx;
  const by = new Map();
  for (const p of S.persons.values()) if (p.start_paid && !p.left) by.set(p.id, 0);
  for (const h of S.holdings.values()) {
    if (h.revoked || h.obligation || (h.gsp === 'good' && !h.minted)) continue;
    const v = S.market.get(h.def.id)?.value || 0;
    for (const [o, u] of h.owners) if (by.has(o) && u > 0) by.set(o, by.get(o) + v * u);
  }
  const mean = by.size ? [...by.values()].reduce((a, b) => a + b, 0) / by.size : 0;
  S.wealth = { month: monthKey(at - 1), at: iso(at), mean: Math.round(mean), by };
}
// A proven provider may ask more (S-09 Proposal B; essay 3.3: "a 'better' person actually is a better provider"):
// the seller's tolerance grows with their trade rating over the neutral 50 (3 stars), up to (1 + provider_premium) ×
// at 5 stars. The Bayesian prior (5 virtual 3-star ratings) keeps a few friendly stars from buying much.
export function providerFactor(S, id) {
  const p = S.rules.trade?.provider_premium ?? 1;
  const t = S.ratings?.view(id)?.trade ?? 50;
  return 1 + p * Math.max(0, (t - 50) / 50);
}
/** The barter tolerance (fraction) of a person as the seller and as the taker. */
export function tolerances(S, id) {
  const tol = (S.rules.trade?.barter_tolerance_pct ?? S.rules.speculation?.tolerance_pct ?? 15) / 100, w = wealthShare(S, id);
  return { seller: tol * w * providerFactor(S, id), taker: tol * w };
}
/** 0..1: a person's share of the package and of the barter tolerance (1 = at or under the average). */
export function wealthShare(S, id) {
  const W = S.wealth;
  if (!W || !W.mean || !barter(S.rules)) return 1;
  const w = W.by.get(id) ?? 0, { halving } = wealthRules(S.rules);
  return w <= W.mean ? 1 : Math.pow(0.5, (w - W.mean) / (halving * W.mean));
}

function closeMonth(ctx, at) {
  const { S, R } = ctx;
  const month = monthKey(at - 1);
  for (const m of S.market.values()) {
    const old = m.value;
    if (m.month.units > 0 && !forming(gwVal(S, m.id))) {   // a gateway resource's value still forming: its trade windows set it
      const avg = m.month.total / m.month.units;
      m.value = Math.max(1, Math.round(old + R.reprice.weight * (avg - old)));
    }
    m.history.push({ month, value: old, traded_units: m.month.units, avg_price: m.month.units ? Math.round(m.month.total / m.month.units) : null, next_value: m.value });
    m.month = { units: 0, total: 0 };
    if (m.value === old || m.gsp !== 'good' || barter(R)) continue;
    // §4: the money stays equal to the goods it stands for — a repriced Good mints or burns the difference in its pool.
    for (const h of S.holdings.values()) {
      if (h.def.id !== m.id || !h.minted) continue;
      const delta = (m.value - old) * outstanding(h);
      if (delta > 0) { mintToPools(ctx, delta, at, `reprice:${month}:${h.id}`, h.region); S.totals.reprice_minted += delta; }
      else if (delta < 0) { burnFromPools(ctx, -delta, h.region); S.totals.reprice_burned += -delta; }
    }
  }
  if (barter(R)) {
    measureWealth(ctx, at);
    const { greedy_from } = wealthRules(R), W = S.wealth;
    if (W.mean > 0) for (const [o, w] of [...W.by].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (w < greedy_from * W.mean) continue;
      ctx.ratings.bump(o, 'greedy', Math.floor(Math.log2(w / W.mean)), `holds vouchers worth ${glText(w)} gL, ${Math.round((w / W.mean) * 10) / 10}× the members' average (${glText(W.mean)} gL) in ${W.month}`);
    }
    distributePackages(ctx, at, monthKey(at));
  }
  const allowance = barter(R) ? 0 : R.allowance?.monthly_per_person || 0;
  if (allowance > 0) {
    for (const p of [...S.persons.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (!p.start_paid || p.left || isRich(ctx, p.id)) continue;          // essay 3.2: the rich get no SS coupons
      if (pay(ctx, POOL(p.region), p.id, allowance, at, `allow:${month}:${p.id}`)) S.totals.allowance_paid += allowance;
    }
  }
  // §6 "greedy Param": holding raw materials (gold …) worth more than the threshold marks the holder each month.
  const limit = R.ratings?.greedy_raw_material_value || 0;
  if (limit > 0) {
    const raw = new Map();
    for (const h of S.holdings.values()) {
      if (!h.def.raw_material || !h.minted || h.revoked) continue;
      const v = S.market.get(h.def.id)?.value || 0;
      for (const [o, u] of h.owners) if (ID_RE.test(o)) raw.set(o, (raw.get(o) || 0) + v * u);
    }
    for (const [o, v] of [...raw].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (v > limit) ctx.ratings.bump(o, 'greedy', 1, `raw materials worth ${v} > ${limit} (${month})`);
  }
  S.clock.next_month = nextMonth(at);
}

// ---- the monthly package (user 2026-12-08: "Each person have some Governance distributed list of
// good<->service<->infrastructure participance per month. Once you spend some time in the infrastructure participance
// you burn the infrastructure participance vouchers (so they are like obligation, that comes with the standard
// package of goods and services you receive per month).")
//   The list: rules.package.monthly (the default) or a passed proposal {kind: 'monthly_package', items, region}.
//   items: [{ def: 'goods/good_bread_loaf', units: 8 }, { def: 'infrastructure/infra_road_work_hour', units: 4, obligation: true }]
//   Goods and services come out of the common pool (pool:<region>, then pool:global) — only vouchers that exist, so
//   only goods that exist; what the pool lacks is recorded as short. Obligations are new, non-transferable vouchers
//   owed to the commons; redeem {holding, units, station} (someone at the site confirms with station_ack) burns them
//   and raises the infrastructure rating. Those left at the next month close expire: promise −0.5 per hour.
const normItem = (x) => ({ def: x.def, units: x.units, ...(x.obligation ? { obligation: true } : {}) });
function packageProblem(ctx, items) {
  if (!Array.isArray(items) || !items.length || items.length > 30) return 'monthly_package: items 1..30';
  for (const x of items) {
    const def = x && ctx.catalog.resolve(x.def);
    if (!def) return `monthly_package: unknown def ${JSON.stringify(x?.def)}`;
    if (!Number.isInteger(x.units) || x.units < 1 || x.units > 1000) return 'monthly_package: units 1..1000';
    if (x.obligation && def.gsp === 'good') return 'monthly_package: an obligation is a service or effort, not a Good';
  }
  return '';
}
/**
 * The pool's priorities from everyone's sets: per item, how many set it, their average priority (the marker P1 … P5),
 * score Σ(6 − priority) (a P1 counts 5, a P5 counts 1), units a month wanted, what the pool holds, the shortfall. Ranked by
 * score, then the average. me: my own priority on each.
 */
// what a pool item is (user 2026-12-12: "Provisioned Goods, Provisioned Services, Provisioned Industry (machines that any
// person may use …)" and the obligations): industry = machines and their hours, obligation = infrastructure participation
export const kindOf = (d) => (!d ? null : d.repo === 'industry' ? 'industry' : d.repo === 'infrastructure' ? 'obligation' : d.gsp === 'service' ? 'service' : d.gsp === 'good' ? 'good' : d.gsp);
const PRIORITY_FACTOR = [2, 1.5, 1, 0.75, 0.5];
/** P1 … P5 of an item from everyone's priorities in every pool, or null. */
function priorityOf(S, def) {
  let sum = 0, n = 0;
  for (const pm of S.pool_wishes?.values() || []) for (const x of pm.get(def)?.values() || []) { sum += x.priority; n++; }
  for (const x of S.def_ratings?.get(def)?.values() || []) { sum += 6 - x.value; n++; }   // the priority symbols: 5 = P1
  return n ? Math.min(5, Math.max(1, Math.round(sum / n))) : null;
}
/** An obligation's priority raises or lowers its gL reference (user 2026-12-12: "a priority value for each obligation as
 *  well to rise/lower its gL reference significantly"): ref × package.priority_factor[P − 1]. */
export function obligationFactor(S, def) {
  const p = priorityOf(S, def), f = S.rules.package?.priority_factor || PRIORITY_FACTOR;
  return p ? { marker: `P${p}`, factor: f[p - 1] ?? 1 } : { marker: null, factor: 1 };
}
function obligationValue(ctx, d) {
  const m = marketOf(ctx, d), { marker, factor } = obligationFactor(ctx.S, d.id);
  m.value = Math.max(1, Math.round(d.ref_value * factor));
  m.priority = marker ? { marker, factor } : null;
}
// A priority rating (user 2026-12-13: "rework it as a rating to all any of the Groups and Directions and specific GSP into
// the Industry and Infrastructure list (just the rating star should be priority symbol, but no other dropdowns and
// confirmations)"): 1 … 5 priority symbols on a group, a direction, a generic GSP of a direction, a definition or a GSP;
// 5 symbols = P1 (first), 0 takes mine back. A definition's rating counts in its pool priority (and an obligation's gL).
export const PRIORITY_TARGET = /^(group|direction|gen|def|gsp):(goods|services|projects|infrastructure|industry)\/[A-Za-z0-9_\-./&' ]{1,200}$/;
function applyPriority(ctx, e) {
  const { S, catalog } = ctx, b = e.body, me = e.author;
  if (!member(ctx, me)) return 'priority: a member';
  const t = typeof b.target === 'string' ? b.target : '';
  if (!PRIORITY_TARGET.test(t) || t.includes('//') || t.endsWith('/')) return 'priority: a target group:|direction:|gen:|def:|gsp:<repo>/…';
  if (!Number.isInteger(b.value) || b.value < 0 || b.value > 5) return 'priority: 0 … 5 priority symbols';
  const kind = t.slice(0, t.indexOf(':')), rest = t.slice(kind.length + 1), [repo, ...tail] = rest.split('/'), id = tail.join('/');
  let def = null;
  if (kind === 'def') { def = catalog.resolve({ repo, id }) || S.new_defs?.get(rest) || null; if (!def) return 'priority: unknown definition'; }
  if (kind === 'gsp' && !S.gsps?.get(id)) return 'priority: no such GSP';
  const m = (S.priorities || (S.priorities = new Map())).get(t) || S.priorities.set(t, new Map()).get(t);
  if (b.value) m.set(me, { value: b.value, at: e.at }); else m.delete(me);
  if (def) {
    const dm = (S.def_ratings || (S.def_ratings = new Map())).get(def.id) || S.def_ratings.set(def.id, new Map()).get(def.id);
    if (b.value) dm.set(me, { value: b.value }); else dm.delete(me);
    if (kindOf(def) === 'obligation') obligationValue(ctx, def);
  }
  return '';
}
/** A target's priority from everyone's symbols: { marker P1 … P5, avg symbols, people, mine } (marker null: nobody yet). */
export function priorityView(S, target, me = null) {
  const m = S.priorities?.get(target), xs = m ? [...m.values()] : [];
  const avg = xs.length ? xs.reduce((a, x) => a + x.value, 0) / xs.length : 0;
  // a passed capacity_increase (a shortage call) makes it P1 until the call ends
  const call = S.capacity_calls?.get(target), shortage = !!call && (!S.as_of || call.until > S.as_of);
  return { marker: shortage ? 'P1' : xs.length ? `P${6 - Math.min(5, Math.max(1, Math.round(avg)))}` : null, avg: Math.round(avg * 100) / 100, people: xs.length, mine: (me && m?.get(me)?.value) || 0, ...(shortage ? { shortage: true, until: call.until } : {}) };
}
/** The common pool's provisioned items by kind: goods, services, industry (machines anyone may use, their hours), obligations. */
export function poolStock(S, catalog, pool, me = null) {
  const prio = new Map(poolPriorities(S, catalog, pool, me).map(x => [x.def, x]));
  const by = new Map();
  for (const h of S.holdings.values()) {
    const n = !h.revoked && !h.obligation ? h.owners.get(pool) || 0 : 0;
    if (n <= 0) continue;
    const x = by.get(h.def.id) || by.set(h.def.id, { def: h.def.id, repo: h.def.repo, name: h.def.name, unit: h.def.unit, kind: kindOf(h.def), units: 0, holdings: 0 }).get(h.def.id);
    x.units += n; x.holdings++;
  }
  const out = { pool, good: [], service: [], industry: [], obligation: [] };
  for (const x of by.values()) {
    const p = prio.get(x.def), value = S.market.get(x.def)?.value ?? catalog.resolve({ repo: x.repo, id: x.def })?.ref_value ?? null;
    (out[x.kind] || (out[x.kind] = [])).push({ ...x, value, ...(p ? { marker: p.marker, rank: p.rank, wanted: p.units, short: p.short } : {}), ...(x.kind === 'obligation' ? { factor: obligationFactor(S, x.def).factor } : {}) });
  }
  for (const k of Object.keys(out)) if (Array.isArray(out[k])) out[k].sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.units - a.units || (a.def < b.def ? -1 : 1));
  return out;
}
export function poolPriorities(S, catalog, pool, me = null) {
  const held = new Map();
  for (const h of S.holdings.values()) { const n = !h.revoked && h.owners.get(pool); if (n > 0) held.set(h.def.id, (held.get(h.def.id) || 0) + n); }
  const out = [];
  for (const [def, people] of S.pool_wishes?.get(pool) || []) {
    const xs = [...people.values()], n = xs.length, d = catalog.list().find(c => c.id === def);
    if (!n) continue;
    const avg = xs.reduce((a, x) => a + x.priority, 0) / n, units = xs.reduce((a, x) => a + x.units, 0), have = held.get(def) || 0;
    out.push({ def, repo: d?.repo || null, name: d?.name || def, gsp: d?.gsp || null, kind: kindOf(d), unit: d?.unit || null, people: n, avg: Math.round(avg * 100) / 100, marker: `P${Math.round(avg)}`,
      score: xs.reduce((a, x) => a + 6 - x.priority, 0), units, in_pool: have, short: Math.max(0, units - have), value: S.market.get(def)?.value ?? d?.ref_value ?? null,
      ...(kindOf(d) === 'obligation' ? { factor: obligationFactor(S, def).factor, ref_value: d.ref_value } : {}),
      ...(me && people.get(me) ? { mine: people.get(me) } : {}) });
  }
  return out.sort((a, b) => b.score - a.score || a.avg - b.avg || (a.def < b.def ? -1 : 1)).map((x, i) => ({ rank: i + 1, ...x }));
}
export function packageOf(S, region) {
  const p = S.packages?.get(region) || S.packages?.get('global');
  if (p) return p;
  const items = S.rules.package?.monthly || [];
  return items.length ? { items, from: null, proposal: null } : null;
}
function distributePackages(ctx, at, month) {
  const { S, catalog, ratings } = ctx;
  for (const h of S.holdings.values()) {
    if (!h.obligation || h.revoked || ms(h.due_by) > at) continue;
    for (const [who, n] of [...h.owners]) {
      if (!n) continue;
      moveUnits(h, who, null, n);
      ratings.bump(who, 'promise', -0.5 * n, `${h.title}: ${n} unfulfilled (${h.month})`);
      S.notices.push({ to: who, kind: 'obligation_missed', holding: h.id, units: n, at: iso(at) });
      S.totals.obligations_missed = (S.totals.obligations_missed || 0) + n;
    }
    h.closed = iso(at);
  }
  const log = S.package_log || (S.package_log = []);
  // the poorest first (discussions 2.5 / 3.6: "бедния играе с по добри параметри"): when the pool runs short, the
  // members with the least wealth at this month close got theirs before it ran out
  const W = S.wealth?.by;
  const poorFirst = (a, b) => ((W?.get(a.id) ?? 0) - (W?.get(b.id) ?? 0)) || (a.id < b.id ? -1 : 1);
  for (const p of [...S.persons.values()].sort(poorFirst)) {
    if (!p.start_paid || p.left) continue;
    const pk = packageOf(S, p.region);
    if (!pk) continue;
    const got = [], short = [], reduced = [], share = wealthShare(S, p.id);
    for (const it of pk.items) {
      const def = catalog.resolve(it.def);
      if (!def) continue;
      if (it.obligation) {
        const id = `pkg-${month}-${def.id}-${p.id}`;
        if (S.holdings.has(id)) continue;
        S.holdings.set(id, { id, def, gsp: def.gsp, kind: def.kind, author: POOL(p.region), at: iso(at), region: p.region, owners: new Map([[p.id, it.units]]), units: it.units,
          attests: new Set(), minted: iso(at), title: String(def.name).slice(0, 120), lifespan: 'short', loc: null,
          obligation: true, obligated: p.id, month, due_by: iso(nextMonth(at)) });
        marketOf(ctx, def);
        got.push({ holding: id, def: def.id, units: it.units, obligation: true });
        continue;
      }
      let need = Math.round(it.units * share);
      if (need < it.units) reduced.push({ def: def.id, units: it.units - need });
      for (const pool of [POOL(p.region), POOL('global')]) {
        for (const h of [...S.holdings.values()].filter(h => h.def.id === def.id && !h.revoked && !h.obligation && (h.gsp !== 'good' || h.minted)).sort((x, y) => (x.id < y.id ? -1 : 1))) {
          if (need <= 0) break;
          const n = Math.min(need, unitsOf(h, pool));
          if (n <= 0) continue;
          takeFromPool(ctx, h, pool, p.id, n, at, `pkg-${month}-${p.id.slice(0, 16)}`);
          got.push({ holding: h.id, def: def.id, units: n, from: pool });
          need -= n;
        }
      }
      if (need > 0) short.push({ def: def.id, units: need });
    }
    const value = got.reduce((a, g) => a + (g.obligation ? 0 : marketOf(ctx, S.holdings.get(g.holding).def).value * g.units), 0);
    S.totals.package_given = (S.totals.package_given || 0) + value;
    log.push({ person: p.id, month, region: p.region, got, short, value, proposal: pk.proposal, at: iso(at), ...(share < 1 ? { share: Math.round(share * 1000) / 1000, reduced } : {}) });
    if (got.length || short.length) S.notices.push({ to: p.id, kind: 'monthly_package', month, got: got.length, short: short.length, at: iso(at) });
  }
}

// ---- events -------------------------------------------------------------------------------------------------
/** A new holding of def from event e (gsp_register, produce) — or the reason it cannot be. */
function newHolding(ctx, e, b) {
  const { R, catalog } = ctx;
  const at = ms(e.at), me = e.author;
  // a new Good / Service (New GSP): its definition comes with the event that first makes or registers it
  let def = b.define !== undefined ? null : catalog.resolve(b.def), defined = null;
  if (b.define !== undefined) {
    const why = defineProblem(b.define, b, { catalog, S: ctx.S, by: me });
    if (why) return why;
    def = ctx.S.new_defs?.get(`${b.def.repo}/${b.def.id}`) || null;
    if (!def) { def = normaliseDef(b.define, b.def.repo, hashOf(b.define)); defined = def; def.defined = { by: me, at: e.at, event: e._hash }; }
  }
  if (!def) return `unknown GSP def ${JSON.stringify(b.def)}`;
  if (!Number.isInteger(b.units) || b.units < 1 || b.units > (def.max_units || 1e6)) return 'bad units';
  // a GSP's own Good / Service, or a project made as a GSP (user 2026-12-12: "once the GSP is started only the involved
  // people will see it until finished"): made by its people once it is started
  const gid = b.gsp !== undefined ? b.gsp : def.defined?.gsp;
  let g = null;
  if (gid !== undefined && gid !== null) {
    g = ctx.S.gsps?.get(gid);
    if (!g) return 'no such GSP';
    if (g.phase !== 'started' && g.phase !== 'finished') return `the GSP ${g.title} is in ${g.phase}: it is made once it is started`;
    if (g.phase === 'started' && !isIn(g, me)) return `only the people of the GSP ${g.title} make it until it is finished`;
    if (g.kind === 'project' ? def.gsp !== 'promise' : def.id !== g.def_id) return 'this is not what the GSP makes';
  }
  const h = {
    id: e._hash, def, gsp: def.gsp, kind: def.kind, author: me, at: e.at, region: regionOf(ctx, e),
    owners: new Map([[me, b.units]]), units: b.units, attests: new Set(), minted: false, title: String(b.title || def.name).slice(0, 120),
    lifespan: def.lifespan || 'short', loc: e.loc || null,
  };
  if (def.gsp === 'promise') {
    h.deliver_by = b.deliver_by && !Number.isNaN(ms(b.deliver_by)) ? new Date(ms(b.deliver_by)).toISOString() : iso(at + (def.deliver_days || R.promises.default_deliver_days) * DAY);
    if (ms(h.deliver_by) <= at) return 'deliver_by must be in the future';
    h.delivers = b.delivers || def.delivers || null;
    h.paid = new Map();
  }
  if (g) { h.gsp_of = g.id; g.holdings.push(h.id); g.made += b.units; }
  if (defined) {   // kept for every later event; the machines it needs: the global pool sponsors them
    (ctx.S.new_defs || (ctx.S.new_defs = new Map())).set(`${def.repo}/${def.id}`, def);
    for (const m of def.raw.infrastructure || []) (ctx.S.infra_requests || (ctx.S.infra_requests = [])).push({ def: def.id, for: def.name, name: m.name, text: m.text || '', by: me, at: e.at, sponsor: 'pool:global', event: e._hash });
  }
  return h;
}

// ---- production and provenance (user 2026-12-08: "each good and service, project participation and effort that are
// part of producing a new good, project or something compound like a supply chain [puts] a trace in Radicle, so I can
// open the tree with its timing whenever I click on some product. Everything needs to be traceable. The tomato from
// the garden's location and owner and then its travel from one place to another to the Station")
//   produce {def, units, inputs: [{holding, units}], title?}: a new holding (like gsp_register, attested the same way)
//   made of vouchers I hold — goods, service hours, project / industry effort, infrastructure participation. The inputs
//   are burned into it: h.made_from on the product, used_in on each input. Every step is a signed event on its author's
//   HashGraph branch in Radicle; provenanceTree() walks the inputs recursively with each one's timeline and places.
function applyProduce(ctx, e) {
  const { S, R } = ctx;
  const b = e.body, me = e.author, at = ms(e.at);
  if (!owner(ctx, me)) return 'author is not a member';
  if (!Array.isArray(b.inputs) || !b.inputs.length || b.inputs.length > 30) return 'produce: inputs 1..30';
  const ins = [];
  for (const x of b.inputs) {
    const ih = S.holdings.get(x?.holding);
    if (!ih || ih.revoked) return 'produce: no such input holding';
    if (!Number.isInteger(x.units) || x.units < 1) return 'produce: bad input units';
    if (ih.obligation) return 'produce: an obligation is done, not used up as an input';
    if (ih.gsp === 'good' && !ih.minted) return 'produce: an input Good must be attested first';
    if (ih.gsp === 'promise' && (ih.fulfilled || ih.defaulted)) return 'produce: that promise is closed';
    const prev = ins.find(y => y.h === ih);
    if (prev) prev.units += x.units; else ins.push({ h: ih, units: x.units });
  }
  for (const x of ins) if (unitsOf(x.h, me) - reserved(S, x.h.id, me) < x.units) return `produce: not enough free units of ${x.h.title}`;
  const h = newHolding(ctx, e, b);
  if (typeof h === 'string') return `produce: ${h}`;
  h.made_from = ins.map(x => ({ holding: x.h.id, def: x.h.def.id, gsp: x.h.gsp, name: x.h.title, units: x.units, value: marketOf(ctx, x.h.def).value * x.units, issuer: x.h.author }));
  // the catalog's recipe (def.inputs per unit, labour_hours per unit) next to what went in — shown, not enforced
  const rec = Array.isArray(h.def.raw?.inputs) ? h.def.raw.inputs : [];
  if (rec.length || h.def.raw?.labour_hours) {
    h.recipe = rec.map(r => { const id = r.def?.id || r.def; const need = Math.ceil((Number(r.units) || 0) * h.units - 1e-9); const got = ins.filter(x => x.h.def.id === id).reduce((a, x) => a + x.units, 0); return { def: id, need, got, ok: got >= need }; });
    if (h.def.raw?.labour_hours) { const need = Math.ceil(h.def.raw.labour_hours * h.units - 1e-9), got = ins.filter(x => x.h.gsp === 'service').reduce((a, x) => a + x.units, 0); h.recipe.push({ def: 'labour_hours', need, got, ok: got >= need }); }
  }
  for (const x of ins) {
    moveUnits(x.h, me, null, x.units);
    clampStock(S, x.h);
    (x.h.used_in || (x.h.used_in = [])).push({ holding: h.id, def: h.def.id, name: h.title, units: x.units, by: me, at: e.at, loc: e.loc || null });
  }
  S.holdings.set(h.id, h);
  marketOf(ctx, h.def);
  if (h.gsp === 'good' && (R.goods.attest_required <= 0 || founding(ctx, me))) { if (R.goods.attest_required > 0) h.founding = true; mintGood(ctx, h, at); }
  S.totals.produced = (S.totals.produced || 0) + h.made_from.reduce((a, x) => a + x.value, 0);
  return '';
}

const toRad = (d) => (d * Math.PI) / 180;
const kmBetween = (a, b) => { const dl = toRad(b.lat - a.lat), dn = toRad(b.lon - a.lon); const x = Math.sin(dl / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dn / 2) ** 2; return 6371 * 2 * Math.asin(Math.sqrt(x)); };
/** Where the steps went: total km between consecutive located steps, and the route (lat/lon/at). */
export function routeOf(steps) {
  const pts = steps.filter(s => s.loc && Number.isFinite(s.loc.lat) && Number.isFinite(s.loc.lon)).map(s => ({ lat: s.loc.lat, lon: s.loc.lon, at: s.at, what: s.what }));
  const route = pts.filter((p, i) => i === 0 || p.lat !== pts[i - 1].lat || p.lon !== pts[i - 1].lon);
  let km = 0;
  for (let i = 1; i < route.length; i++) km += kmBetween(route[i - 1], route[i]);
  return { km: Math.round(km * 10) / 10, route };
}
/**
 * The provenance tree of a holding: { holding, def, name, gsp, issuer, units, at, loc, steps, km, route, inputs: [tree…] }.
 * Inputs are the vouchers burned into it by produce; their own inputs follow, down to depth.
 */
export function provenanceTree(S, hid, { depth = 12, seen = new Set() } = {}) {
  const t = voucherTrace(S, hid);
  if (!t) return null;
  const h = S.holdings.get(hid);
  const { km, route } = routeOf(t.steps);
  const node = { holding: hid, def: h.def.id, repo: h.def.repo || null, name: h.title, gsp: h.gsp, voucher: h.def.voucher || h.def.raw?.voucher || h.gsp, issuer: h.author, units: h.units,
    outstanding: t.outstanding, at: h.at, loc: h.loc, value: S.market.get(h.def.id)?.value ?? null, produced: !!h.made_from, recipe: h.recipe || null, steps: t.steps, km, route, stocked_at: t.stocked_at, inputs: [],
    ...(h.gsp === 'promise' ? { project: true, fulfilled: h.fulfilled || null } : {}) };
  if (seen.has(hid) || depth <= 0) return { ...node, truncated: !!(h.made_from || h.delivered) };
  seen.add(hid);
  for (const m of h.made_from || []) {
    const sub = provenanceTree(S, m.holding, { depth: depth - 1, seen });
    if (sub) node.inputs.push({ ...sub, used_units: m.units, used_value: m.value, used_at: h.at, used_loc: h.loc });
  }
  const dl = new Map();
  for (const d of h.delivered || []) { const x = dl.get(d.holding) || dl.set(d.holding, { units: 0, value: 0, at: d.at, loc: d.loc }).get(d.holding); x.units += d.units; x.value += d.value; }
  for (const [id, x] of dl) {
    const sub = provenanceTree(S, id, { depth: depth - 1, seen });
    if (sub) node.inputs.push({ ...sub, used_units: x.units, used_value: x.value, used_at: x.at, used_loc: x.loc, delivered: true });
  }
  node.total_km = Math.round((node.km + node.inputs.reduce((a, x) => a + (x.total_km || 0), 0)) * 10) / 10;
  node.parts = 1 + node.inputs.reduce((a, x) => a + (x.parts || 1), 0);
  return node;
}

/**
 * The supply chain of a provenance tree, flat, for the "how it got here" view:
 *   hops    every move between two places: { part, depth, from, to, from_at, to_at, hours, km, what, names }
 *           (kind 'into': an input's last place → where the product was made)
 *   stages  every production: { part, at, inputs_value, output_value, added, added_pct } — output at today's measure
 *   value   the build-up: raw materials + labour + what each stage added (scaled to the share used) = its value
 *   bars    one per part for the time graph: { part, holding, name, depth, parent, start, end, steps:[at…] } — an input ends
 *           where its product was made (it was used up there); the product ends at its last step
 * Pure: reads only the tree.
 */
export function supplyChain(t) {
  const hops = [], stages = [], bars = [], seenHop = new Set(), build = [];
  // only Goods travel (a service hour or a project share changing hands is not a trip), each trip once even when one
  // lot went into several parts, and only up to when the part was used
  const addHop = (n, h) => { const k = `${n.holding}|${h.kind}|${h.from_at}|${h.to_at}`; if (n.gsp !== 'good' || seenHop.has(k)) return; seenHop.add(k); hops.push(h); };
  const hrs = (a, b) => Math.round(((Date.parse(b) - Date.parse(a)) / 3600e3) * 10) / 10;
  const r2 = (x) => Math.round(x * 100) / 100;
  // f: the share of n's batch that ends up in the top product; out: n's batch value (now for the top, else when it
  // was used). The value build-up telescopes: raw materials + labour + what each stage added = the product's value.
  const walk = (n, depth, parent, end, key, f, out) => {
    const located = n.steps.filter(s => s.loc && Number.isFinite(s.loc.lat) && (!end || s.at <= end));
    for (let i = 1; i < located.length; i++) {
      const a = located[i - 1], b = located[i];
      if (a.loc.lat === b.loc.lat && a.loc.lon === b.loc.lon) continue;
      addHop(n, { part: key, holding: n.holding, name: n.name, depth, kind: 'move', from: a.loc, to: b.loc, from_at: a.at, to_at: b.at, hours: hrs(a.at, b.at), km: Math.round(kmBetween(a.loc, b.loc) * 10) / 10, what: b.what, names: { from: a.names?.by || a.names?.from || a.names?.to || null, to: b.names?.to || b.names?.station || b.names?.by || null } });
    }
    const last = n.steps.filter(s => s.at <= (end || '~')).at(-1) || n.steps.at(-1);
    bars.push({ part: key, holding: n.holding, name: n.name, gsp: n.gsp, depth, parent, start: n.at, end: end || last?.at || n.at, steps: n.steps.map(s => s.at), produced: n.produced, project: !!n.project });
    const inputs_value = r2(n.inputs.reduce((a, x) => a + (x.used_value || 0), 0));
    if (n.produced) {
      const output_value = n.value == null ? null : r2(n.value * n.units);
      const added = output_value == null ? null : r2(output_value - inputs_value);
      stages.push({ part: key, holding: n.holding, name: n.name, depth, at: n.at, loc: n.loc, units: n.units, inputs: n.inputs.length, inputs_value, output_value, added, added_pct: added == null || !inputs_value ? null : Math.round((added / inputs_value) * 1000) / 10 });
      if (out != null) build.push({ kind: 'stage', part: key, name: n.name, depth, amount: r2(f * (out - inputs_value)) });
    }
    n.inputs.forEach((x, i) => {
      const k = `${key}.${i + 1}`;
      const at = x.used_at || n.at, where = x.used_loc || n.loc;
      const xl = x.steps.filter(s => s.loc && Number.isFinite(s.loc.lat) && s.at <= at).at(-1);
      if (xl && where && Number.isFinite(where.lat) && (xl.loc.lat !== where.lat || xl.loc.lon !== where.lon))
        addHop(x, { part: k, holding: x.holding, name: x.name, depth: depth + 1, kind: 'into', from: xl.loc, to: where, from_at: xl.at, to_at: at, hours: hrs(xl.at, at), km: Math.round(kmBetween(xl.loc, where) * 10) / 10, what: x.delivered ? `delivered by ${n.name}` : `into ${n.name}`, names: { from: xl.names?.by || xl.names?.to || null, to: n.issuer_name || null } });
      const fx = x.units ? f * (x.used_units ?? x.units) / x.units : f;
      if (x.produced && x.inputs.length) walk(x, depth + 1, key, at, k, fx, x.used_value != null && x.used_units ? (x.used_value / x.used_units) * x.units : null);
      else {
        build.push({ kind: x.produced ? 'other' : x.gsp === 'service' ? 'labour' : x.gsp === 'good' ? 'raw' : 'other', part: k, name: x.name, depth: depth + 1, amount: r2(f * (x.used_value || 0)) });
        walk(x, depth + 1, key, at, k, fx, null);
      }
    });
  };
  walk(t, 0, null, null, '1', 1, t.produced && t.value != null ? t.value * t.units : null);
  hops.sort((a, b) => (a.to_at < b.to_at ? -1 : a.to_at > b.to_at ? 1 : 0));
  const times = bars.flatMap(b => [b.start, b.end]).sort();
  const sum = (k) => r2(build.filter(x => x.kind === k).reduce((a, x) => a + x.amount, 0));
  return { hops, stages, bars, start: times[0] || null, end: times.at(-1) || null,
    total_km: Math.round(hops.reduce((a, h) => a + h.km, 0) * 10) / 10, total_added: r2(stages.reduce((a, s) => a + (s.added || 0), 0)),
    value: { raw: sum('raw'), labour: sum('labour'), other: sum('other'), added: sum('stage'), total: r2(build.reduce((a, x) => a + x.amount, 0)), parts: build } };
}

function member(ctx, id) {
  const p = ctx.S.persons.get(id);
  return p && p.start_paid && !p.left ? p : null;
}
// Founding (rules goods.founding_attest, user 2026-12-09 "boost real"): a genesis member's Good counts as attested
// while there are fewer other members than goods.attest_required — at the start nobody else can attest it.
function founding(ctx, id) {
  const R = ctx.R;
  if (!R.goods.founding_attest || !R.start_pack.genesis.includes(id)) return false;
  let others = 0;
  for (const p of ctx.S.persons.values()) if (p.id !== id && p.start_paid && !p.left) others++;
  return others < R.goods.attest_required;
}
const owner = (ctx, id) => (GROUP_RE.test(id) ? (ctx.profiles.get(id) ? { id, group: true } : null) : member(ctx, id));

function payStartPack(ctx, p, at, seed) {
  if (p.start_paid) return;
  p.start_paid = iso(at);
  const amount = barter(ctx.R) ? 0 : ctx.R.start_pack.amount;   // barter: the vouches make a member, no money
  mint(ctx, p.id, amount, at, `start:${seed}`, p.region);
  p.start_amount = amount;
  ctx.S.totals.start_packs += amount;
}

function splitToGroup(ctx, group, amount, at, seed) {
  const g = ctx.profiles.get(group);
  const members = (g?.members || []).filter(m => member(ctx, m.id));
  if (!ctx.R.groups.auto_split || !members.length) return;
  // §6: the bigger the member's rating, the bigger its share of what comes into the group pool.
  const w = members.map(m => (Number(m.weight) > 0 ? Number(m.weight) : 1) * (0.5 + ctx.ratings.score(m.id) / 100));
  const sum = w.reduce((a, b) => a + b, 0);
  let left = amount;
  members.forEach((m, i) => {
    const part = i === members.length - 1 ? left : Math.floor(amount * w[i] / sum);
    left -= part;
    pay(ctx, group, m.id, part, at, `${seed}:split:${m.id}`);
  });
}

function applyEvent(ctx, e) {
  const { S, R, catalog, ratings } = ctx;
  const at = ms(e.at), b = e.body;
  const me = e.author;
  if (S.persons.get(me)?.left) return 'author has left';
  if (e.type !== 'person_join' && !GROUP_RE.test(me) && !S.persons.has(me)) return 'author has not joined';

  switch (e.type) {
    case 'person_join': {
      if (!ID_RE.test(me)) return 'only a person joins';
      if (S.persons.has(me)) return 'already joined';
      const p = { id: me, joined_at: e.at, region: regionOf(ctx, e), start_paid: null, left: null, vouchers: new Set(S.pending_vouches.get(me) || []) };
      S.persons.set(me, p);
      if (R.start_pack.genesis.includes(me) || p.vouchers.size >= R.start_pack.vouches_required) payStartPack(ctx, p, at, e._hash);
      return '';
    }
    case 'vouch': {
      if (!member(ctx, me)) return 'only a member with a start pack vouches';
      if (b.person === me || !ID_RE.test(b.person)) return 'bad person';
      const target = S.persons.get(b.person);
      const set = target ? target.vouchers : (S.pending_vouches.get(b.person) || S.pending_vouches.set(b.person, new Set()).get(b.person));
      if (set.has(me)) return 'already vouched';
      set.add(me);
      (S.vouches || (S.vouches = [])).push({ voucher: me, person: b.person, at: e.at, event: e._hash });
      if (target && !target.start_paid && target.vouchers.size >= R.start_pack.vouches_required) payStartPack(ctx, target, at, e._hash);
      return '';
    }
    case 'gateway_key': return applyGatewayKey(ctx, e);
    case 'gw_handover': return applyHandover(ctx, e);
    case 'gsp_register': {
      if (!owner(ctx, me)) return 'author is not a member';
      if (b.gateway !== undefined) return applyGwRegister(ctx, e);   // an external system's resource (Resource Gateway)
      const h = newHolding(ctx, e, b);
      if (typeof h === 'string') return h;
      S.holdings.set(h.id, h);
      marketOf(ctx, h.def);
      if (h.gsp === 'good' && (R.goods.attest_required <= 0 || founding(ctx, me))) { if (R.goods.attest_required > 0) h.founding = true; mintGood(ctx, h, at); }
      return '';
    }
    case 'produce': return applyProduce(ctx, e);
    case 'project_plan': return applyProjectPlan(ctx, e);
    case 'project_step': return applyProjectStep(ctx, e);
    case 'gsp_create': return applyGspCreate(ctx, e);
    case 'gsp_invite': case 'gsp_join': case 'gsp_phase': return applyGspPeople(ctx, e);
    case 'gsp_note': return applyGspNote(ctx, e);
    case 'priority': return applyPriority(ctx, e);
    case 'move': {
      const h = S.holdings.get(b.holding);
      if (!owner(ctx, me)) return 'author is not a member';
      if (!h || h.revoked) return 'no such holding';
      if (h.gsp !== 'good') return 'only Goods travel';
      if (!unitsOf(h, me)) return 'I do not hold it';
      if (!e.loc || !Number.isFinite(e.loc.lat) || !Number.isFinite(e.loc.lon)) return 'move: the event needs loc (where the good is now)';
      (S.moves || (S.moves = [])).push({ id: e._hash, by: me, holding: h.id, def: h.def.id, units: unitsOf(h, me), at: e.at, loc: e.loc, note: String(b.note || '').slice(0, 200) });
      return '';
    }
    case 'attest': {
      if (!member(ctx, me)) return 'only a member attests';
      const h = S.holdings.get(b.holding);
      if (!h || h.gsp !== 'good') return 'no such Good';
      if (h.author === me || (GROUP_RE.test(h.author) && (ctx.profiles.get(h.author)?.members || []).some(m => m.id === me))) return 'cannot attest your own Good';
      if (h.attests.has(me)) return 'already attested';
      h.attests.add(me);
      if (!h.minted && !h.revoked && h.attests.size >= R.goods.attest_required) mintGood(ctx, h, at);
      return '';
    }
    case 'offer': {
      if (!owner(ctx, me)) return 'author is not a member';
      const h = S.holdings.get(b.holding);
      if (!h || h.revoked) return 'no such holding';
      if (!Number.isInteger(b.units) || b.units < 1) return 'bad units';
      if (b.price !== undefined && (!Number.isInteger(b.price) || b.price < 0)) return 'bad price';
      if (!barter(ctx.R) && b.price === undefined) return 'bad price';
      if (barter(ctx.R) && b.want === undefined && b.price !== 0) return 'barter: name what you want (want), or give it away (price 0)';
      if (unitsOf(h, me) - reserved(S, h.id, me) < b.units) return 'not enough free units';
      if (h.gsp === 'promise' && (h.fulfilled || h.defaulted)) return 'promise is closed';
      if (h.obligation && !infraForInfra(R)) return 'an obligation is not transferable: do the work and have it confirmed (redeem with station)';
      if (h.obligation && b.want === undefined) return 'an obligation is never given away: barter it for other infrastructure work (want)';
      if (h.obligation && b.to !== undefined && isPool(b.to)) return 'an obligation goes person to person';
      if (gwBound(S, h) && b.to !== undefined) { const no = gwHoldProblem(S, h, b.to); if (no) return no; }
      let want = null;
      if (b.want !== undefined) {
        if (!Array.isArray(b.want) || !b.want.length || b.want.length > 8) return 'want: 1..8 items';
        want = [];
        for (const wnt of b.want) {
          const d = catalog.resolve(wnt?.def);
          if (!d || !Number.isInteger(wnt.units) || wnt.units < 1) return 'bad want item';
          if (h.gsp === 'promise' && d.gsp === 'promise') return 'no promise for a promise';
          if (infraForInfra(R) && isInfraWork(d) !== isInfraWork(h.def)) return INFRA_ONLY;
          want.push({ def: d.id, units: wnt.units });
        }
      }
      // per: `want` is asked per bundle of `per` units ("4 loaves for 1 jar of honey" = units 4, per 4, want 1 jar)
      const per = b.per === undefined ? 1 : b.per;
      if (!Number.isInteger(per) || per < 1 || b.units % per) return 'per must divide units';
      if (b.ring !== undefined && b.ring !== true) return 'ring: true or absent';
      if (b.ring) {
        if (!R.trade?.ring_auto) return 'open rings are not enabled';
        if (!want || want.length !== 1) return 'a ring offer wants exactly one item';
        if (per !== 1) return 'a ring offer has no bundles: it gives what the next one wants';
        if (b.to) return 'a ring offer is open to anyone';
        if (h.obligation) return 'ring: an obligation is not transferable: do the work and have it confirmed (redeem with station)';
        if (gwBound(S, h)) return `ring: ${h.title} goes only to people who run ${h.gw.realm} — offer it to one of them`;
        if (h.gsp === 'good' && !h.minted) return 'ring: a new Good must be attested first';
        if (unpriced(gwVal(S, h.def.id))) return `ring: ${h.title} has no gL yet — barter it with one person (an offer or a packed deal)`;
      }
      const days = Number.isFinite(b.days) && b.days > 0 ? b.days : R.offers.default_days;
      // barter: price is only the reference value in gL (default: the market value), never paid
      const price = b.price ?? marketOf(ctx, h.def).value;
      S.offers.set(e._hash, { id: e._hash, seller: me, holding: h.id, def: h.def.id, gsp: h.gsp, units: b.units, units_left: b.units, price, want, per, gift: barter(ctx.R) && !want, to: b.to || null, at: e.at, expires_at: iso(at + days * DAY), open: true, loc: e.loc || null, ...(b.ring ? { ring: true } : {}) });
      if (b.ring) closeOpenRing(ctx, e, S.offers.get(e._hash));
      return '';
    }
    case 'offer_withdraw': {
      // the seller takes an open offer back (user 2026-12-09: otherwise vouchers stay reserved until it expires)
      const o = S.offers.get(b.offer);
      if (!o) return 'no such offer';
      if (o.seller !== me) return 'only the seller can withdraw an offer';
      if (!o.open || ms(o.expires_at) < at) return 'offer is closed';
      o.open = false;
      o.withdrawn = e.at;
      return '';
    }
    case 'accept': {
      if (!owner(ctx, me)) return 'author is not a member';
      const o = S.offers.get(b.offer);
      if (!o || e.other_parent !== b.offer) return 'other_parent must be the offer';
      if (!o.open || ms(o.expires_at) < at) return 'offer is closed';
      if (o.seller === me) return 'cannot buy your own offer';
      if (o.to && o.to !== me) return 'offer is for someone else';
      if (!Number.isInteger(b.units) || b.units < 1 || b.units > o.units_left) return 'bad units';
      if (b.units % (o.per || 1)) return `take whole bundles of ${o.per}`;
      const h = S.holdings.get(o.holding);
      if (!h || h.revoked || unitsOf(h, o.seller) < b.units) return 'seller no longer holds the units';
      // Barter (Prezi "atomic swap"): the buyer hands over `want` units per unit bought, in the same event.
      const legs = [];
      if (o.want) {
        const give = Array.isArray(b.give) ? b.give : [];
        for (const wnt of o.want) {
          let need = wnt.units * b.units / (o.per || 1);
          for (const g of give) {
            const gh = S.holdings.get(g?.holding);
            if (!gh || gh.revoked || gh.def.id !== wnt.def || !Number.isInteger(g.units) || g.units < 1) continue;
            if (gh.obligation && !(infraForInfra(R) && isInfraWork(h.def))) continue;   // an obligation pays only for infrastructure work
            const take = Math.min(need, g.units, unitsOf(gh, me) - reserved(S, gh.id, me) - legs.filter(l => l.h === gh).reduce((a, l) => a + l.units, 0));
            if (take > 0) { legs.push({ h: gh, units: take }); need -= take; }
          }
          if (need > 0) return `barter: missing ${need} × ${wnt.def}`;
        }
      }
      { const no = gwHoldProblem(S, h, me) || legs.map(l => gwHoldProblem(S, l.h, o.seller)).find(Boolean); if (no) return no; }   // a realm's own resource
      const m = marketOf(ctx, h.def);
      if (barter(R)) {
        // accepting is a swap (user 2026-12-08): online, the goods of both sides are delivered later
        const dp = deliveryProblem(R, b);
        if (dp) return `accept: ${dp}`;
        const why = acceptBarter(ctx, e, o, h, m, legs, b.units);
        if (why || !b.deliver) return why;
        oweDeliveries(ctx, e, [...legs.map(l => ({ h: l.h, units: l.units, from: me, to: o.seller })), { h, units: Math.max(0, b.units - shelved(S, h)), from: o.seller, to: me }], at, b);
        return '';
      }
      const total = o.price * b.units;
      if (!pay(ctx, me, o.seller, total, at, e._hash)) return 'not enough golden Lions';
      for (const l of legs) moveUnits(l.h, me, o.seller, l.units);
      // §2 speculation: more than tolerance over the market value → the seller pays fee_share of the difference.
      let fee = 0;
      if (o.price > m.value * (1 + R.speculation.tolerance_pct / 100)) {
        fee = Math.floor(R.speculation.fee_share * (o.price - m.value) * b.units);
        pay(ctx, o.seller, POOL(regionOf(ctx, null, o.seller)), fee, at, `${e._hash}:fee`);
        S.totals.speculation_fees += fee;
      }
      if (GROUP_RE.test(o.seller)) splitToGroup(ctx, o.seller, total - fee, at, e._hash);
      moveUnits(h, o.seller, me, b.units);
      if (h.gsp === 'promise') h.paid.set(me, (h.paid.get(me) || 0) + total);
      o.units_left -= b.units;
      if (!o.units_left) o.open = false;
      m.month.units += b.units; m.month.total += total;
      S.trades.set(e._hash, { id: e._hash, offer: o.id, holding: h.id, def: h.def.id, gsp: h.gsp, seller: o.seller, buyer: me, units: b.units, price: o.price, total, fee, value: m.value, at: e.at, loc: e.loc || o.loc || null, rated: {},
        ...(legs.length ? { barter: legs.map(l => ({ holding: l.h.id, def: l.h.def.id, units: l.units, value: marketOf(ctx, l.h.def).value })) } : {}) });
      wishGot(S, me, h.def.id, b.units, e.at);
      if (o.price === 0 && h.gsp === 'service') ratings.bump(o.seller, 'social', valuePoints(R, m.value * b.units, 'service_gift'), `gave away ${h.title} ×${b.units}`);
      return '';
    }
    case 'wish': {
      const d = catalog.resolve(b.def);
      if (!d) return 'unknown GSP def';
      if (!Number.isInteger(b.units) || b.units < 0) return 'bad units';
      // a pool priority (user 2026-12-12: "a priority of the pool's services and goods that should be produced by the common
      // pool … not as a rating value but a priority marker (calculated by all people's priority sets)"): my priority 1 (first)
      // … 5 for what the pool should get made, units a month; kept apart from my own wishes. priority 0 / units 0 removes it.
      if (b.pool !== undefined) {
        if (!member(ctx, me)) return 'only a member sets the pool’s priorities';
        if (!isPool(b.pool) || b.pool.length > 60) return 'wish: pool must be pool:<region>';
        if (d.gsp !== 'good' && d.gsp !== 'service') return 'a pool priority is a Good, a Service, a machine (Industry) or an obligation';
        if (!Number.isInteger(b.priority) || b.priority < 0 || b.priority > 5) return 'wish: priority 1 (first) … 5, 0 removes it';
        const pm = (S.pool_wishes || (S.pool_wishes = new Map())).get(b.pool) || S.pool_wishes.set(b.pool, new Map()).get(b.pool);
        const dm = pm.get(d.id) || pm.set(d.id, new Map()).get(d.id);
        if (!b.priority || !b.units) { dm.delete(me); if (!dm.size) pm.delete(d.id); } else dm.set(me, { priority: b.priority, units: b.units, at: e.at });
        if (kindOf(d) === 'obligation') obligationValue(ctx, d);
        return '';
      }
      const wl = S.wishes.get(me) || S.wishes.set(me, new Map()).get(me);
      S.wishes_got.get(me)?.delete(d.id);
      if (!b.units) { wl.delete(d.id); return ''; }
      wl.set(d.id, { def: d.id, gsp: d.gsp, units: b.units, wanted: b.units, max_price: Number.isInteger(b.max_price) ? b.max_price : null, region: b.region || null, at: e.at });
      return '';
    }
    case 'give': {
      if (!owner(ctx, me)) return 'author is not a member';
      if (!owner(ctx, b.to) && !isPool(b.to)) return 'unknown recipient';
      if (b.to === me) return 'cannot give to yourself';
      const h = S.holdings.get(b.holding);
      if (!h || h.revoked) return 'no such holding';
      if (!Number.isInteger(b.units) || b.units < 1 || unitsOf(h, me) - reserved(S, h.id, me) < b.units) return 'not enough free units';
      if (h.gsp === 'good' && !h.minted) return 'a new Good is given only after it is attested';
      if (h.obligation) return 'an obligation is not transferable: do the work and have it confirmed (redeem with station)';
      { const no = gwHoldProblem(S, h, b.to); if (no) return no; }
      moveUnits(h, me, b.to, b.units);
      const value = marketOf(ctx, h.def).value * b.units;
      const kind = isPool(b.to) ? (isInfraEffort(h.def) ? 'infrastructure' : 'pool_gift') : h.gsp === 'service' ? 'service_gift' : 'gift';
      ratings.bump(me, kind === 'infrastructure' ? 'infrastructure' : isPool(b.to) ? 'common_good' : 'social', valuePoints(R, value, kind),
        `${kind === 'infrastructure' ? 'infrastructure effort' : 'gave'} ${h.title} ×${b.units} (≈ ${glText(value)} gL) ${isPool(b.to) ? `to ${b.to}` : 'away'}`);
      (S.gifts || (S.gifts = [])).push({ id: e._hash, from: me, to: b.to, holding: h.id, def: h.def.id, units: b.units, value, at: e.at, loc: e.loc || null });
      return '';
    }
    case 'ring': return applyRing(ctx, e);
    case 'ring_sign': return signRing(ctx, e);
    case 'swap': return applySwap(ctx, e);
    case 'station_ack': return ackSwap(ctx, e);
    case 'redeem': return applyRedeem(ctx, e);
    case 'pickup': return applyPickup(ctx, e);
    case 'courier': return applyCourier(ctx, e);
    case 'station_stock': return applyStock(ctx, e);
    case 'transfer': {
      if (barter(ctx.R)) return 'barter economy: Lions are only a measure — give a voucher instead (give)';
      if (!owner(ctx, me)) return 'author is not a member';
      if (!owner(ctx, b.to) && !isPool(b.to)) return 'unknown recipient';
      if (!Number.isInteger(b.amount) || b.amount < 1) return 'bad amount';
      if (!pay(ctx, me, b.to, b.amount, at, e._hash)) return 'not enough golden Lions';
      if (isPool(b.to)) ratings.bump(me, 'common_good', valuePoints(R, b.amount, 'pool_gift'), `gave ${glText(b.amount)} gL to ${b.to}`);
      (S.transfers || (S.transfers = [])).push({ id: e._hash, from: me, to: b.to, amount: b.amount, at: e.at, loc: e.loc || null, memo: String(b.memo || '').slice(0, 200) });
      return '';
    }
    case 'burn': {
      const h = S.holdings.get(b.holding);
      if (!h) return 'no such holding';
      if (!Number.isInteger(b.units) || b.units < 1 || unitsOf(h, me) - reserved(S, h.id, me) < b.units) return 'not enough free units';
      if (h.obligation) return 'an obligation is burned by doing the work (redeem with station), not thrown away';
      moveUnits(h, me, null, b.units);
      clampStock(S, h);
      // a gateway resource burned whole (its person turned it off in its system, or a holder threw it away): its ref is free
      if (h.gw && !outstanding(h)) gwRelease(S, h, me === h.author ? 'unregistered' : 'burned', e.at);
      if (h.gsp === 'good' && h.minted && barter(ctx.R)) {
        S.totals.goods_burned += marketOf(ctx, h.def).value * b.units;   // measured only
        if (h.lifespan === 'long') ratings.bump(me, 'common_good', -0.5, 'destroyed a long-lifespan Good');
      } else if (h.gsp === 'good' && h.minted) {
        const value = marketOf(ctx, h.def).value * b.units;
        if (h.lifespan === 'long') {
          // §3: destroying a long-lifespan Good is charged back to the destroyer, then the pool burns the value.
          const have = Math.min(value, balanceOf(S, me));
          pay(ctx, me, POOL(h.region), have, at, `${e._hash}:chargeback`);
          if (value > have) {
            const sellers = [...S.trades.values()].filter(t => t.holding === h.id && t.buyer === me).map(t => t.seller);
            (S.debts.get(me) || S.debts.set(me, []).get(me)).push({ amount: value - have, holding: h.id, pool: POOL(h.region), sellers: [...new Set(sellers)], at: e.at });
          }
        }
        burnFromPools(ctx, value, h.region);
        S.totals.goods_burned += value;
      }
      return '';
    }
    case 'exit': {
      if (barter(ctx.R)) return 'barter economy: there is no money to take out';
      if (!Number.isInteger(b.amount) || b.amount < 1) return 'bad amount';
      // §3: value leaving the system counts as burning a long-lifespan GSP.
      if (balanceOf(S, me) < b.amount) return 'not enough golden Lions';
      burn(ctx, me, b.amount);
      S.totals.exited += b.amount;
      return '';
    }
    case 'promise_fulfil': {
      const h = S.holdings.get(b.holding);
      if (!h || h.gsp !== 'promise') return 'no such promise';
      if (h.author !== me) return 'only the promiser fulfils';
      if (h.fulfilled || h.defaulted) return 'promise is closed';
      const holders = [...h.owners.entries()].filter(([o]) => o !== me);
      // a share can stand for several units of what is delivered (10 kg of the garden's tomatoes)
      const per = Math.max(1, Math.floor(Number(h.def.raw?.promise?.units_per_share) || 1));
      // deliver: hand over real vouchers already made (the factory's bicycles), one unit per backed unit, so the
      // project's supply chain continues into what was delivered and its inputs
      let legs = null;
      if (b.deliver !== undefined) {
        if (!Array.isArray(b.deliver) || !b.deliver.length || b.deliver.length > 30) return 'promise_fulfil: deliver 1..30 vouchers';
        const want = h.delivers ? catalog.resolve(h.delivers)?.id : null, need = new Map();
        legs = [];
        for (const x of b.deliver) {
          const dh = S.holdings.get(x?.holding);
          if (!dh || dh.gsp === 'promise' || dh.obligation || dh.revoked) return 'promise_fulfil: deliver Goods or services that exist';
          if (gwBound(S, dh)) return `promise_fulfil: ${dh.title} goes only to people who run ${dh.gw.realm}`;
          if (want && dh.def.id !== want) return `promise_fulfil: the project delivers ${want}, not ${dh.def.id}`;
          if (dh.gsp === 'good' && !dh.minted) return 'a new Good is given only after it is attested';
          if (!Number.isInteger(x.units) || x.units < 1) return 'promise_fulfil: bad units';
          need.set(dh.id, (need.get(dh.id) || 0) + x.units);
          if (unitsOf(dh, me) - reserved(S, dh.id, me) < need.get(dh.id)) return 'not enough free units';
          legs.push({ h: dh, units: x.units });
        }
        const owed = holders.reduce((a, [, u]) => a + u * per, 0), total = legs.reduce((a, l) => a + l.units, 0);
        if (total !== owed) return `promise_fulfil: deliver exactly ${owed} units, ${per} per backed unit (got ${total})`;
      }
      h.fulfilled = e.at;
      for (const [o] of holders) ratings.bump(me, 'promise', 1, `promise kept for ${o}`);
      const def = legs ? null : b.delivered_def ? catalog.resolve(b.delivered_def) : (h.delivers ? catalog.resolve(h.delivers) : null);
      if (legs) {
        h.delivered = [];
        let li = 0;
        for (const [o, units] of holders) {
          let left = units * per;
          while (left > 0) {
            const l = legs[li], k = Math.min(left, l.units);
            moveUnits(l.h, me, o, k);
            h.delivered.push({ holding: l.h.id, name: l.h.title, units: k, to: o, at: e.at, loc: e.loc || null, event: e._hash, value: marketOf(ctx, l.h.def).value * k });
            (l.h.for_promise || (l.h.for_promise = [])).includes(h.id) || l.h.for_promise.push(h.id);
            l.units -= k; left -= k; if (!l.units) li++;
          }
        }
      }
      if (def) {
        // The backers now hold what was promised; a delivered Good is attested by its holders like any new Good.
        for (const [o, units] of holders) {
          const nh = { id: `${e._hash}:${o}`, def, gsp: def.gsp, kind: def.kind, author: me, at: e.at, region: h.region, owners: new Map([[o, units * per]]), units: units * per, attests: new Set(), minted: false, title: def.name, lifespan: def.lifespan || 'short', loc: e.loc || h.loc, from_promise: h.id };
          S.holdings.set(nh.id, nh);
          marketOf(ctx, def);
        }
      }
      for (const [o] of holders) h.owners.delete(o);
      return '';
    }
    case 'rate': {
      if (b.officer === true) return applyOfficerRate(ctx, e);   // feedback on an officer's term
      const t = S.trades.get(b.trade);
      if (!t) return 'no such trade';
      const side = t.buyer === me ? 'buyer' : t.seller === me ? 'seller' : null;
      if (!side) return 'only the two sides of a trade rate it';
      if (t.rated[side]) return 'already rated';
      if (!Number.isInteger(b.stars) || b.stars < 1 || b.stars > 5) return 'stars 1..5';
      t.rated[side] = b.stars;
      ratings.trade(side === 'buyer' ? t.seller : t.buyer, b.stars, { trade: b.trade, by: me });
      return '';
    }
    case 'proposal': return applyProposal(ctx, e);
    case 'vote': {
      if (!member(ctx, me)) return 'only a member votes';
      const p = S.proposals.get(b.proposal);
      if (!p || p.status !== 'open') return 'proposal is not open';
      if (p.author === me) return 'cannot vote on your own proposal';
      if (p.kind === 'officer_recall' && p.body.person === me) return 'an officer does not vote on their own recall';
      const tg = p.kind === 'gsp_template' ? S.gsps?.get(p.body.gsp) : null;
      if (p.kind === 'gsp_template' && !(tg && isIn(tg, me))) return 'only the GSP\'s people vote on its template';
      const G = R.governance;
      if (!Number.isInteger(b.value) || b.value < G.vote_min || b.value > G.vote_max) return `vote ${G.vote_min}..${G.vote_max}`;
      if (b.value < 0 && !String(b.comment || '').trim()) return 'a minus vote needs a comment';
      if (G.one_vote && p.votes.has(me)) return 'already voted (a vote is final)';
      // the ledger's election for an empty office: a yes names who (one of the suggested, or any member of the region)
      let candidate = null;
      if (p.body?.vacancy && b.value > 0) {
        candidate = String(b.candidate || '');
        if (!member(ctx, candidate)) return 'a yes on this election names its candidate (a member)';
        if (R.pools.regional && p.region !== 'global' && regionOf(ctx, null, candidate) !== p.region) return `the candidate is a member of ${p.region}`;
      }
      p.votes.set(me, { value: b.value, power: ratings.votingPower(me), comment: String(b.comment || '').slice(0, 300), at: e.at, ...(candidate ? { candidate } : {}) });
      ratings.bump(me, 'governance', ratingConfig(R).governance.vote, `voted ${b.value > 0 ? '+' : ''}${b.value} on “${p.body?.title || p.kind.replace(/_/g, ' ')}”`, { proposal: p.id });
      if (tg) gspTemplateVote(S, p, tg, e.at);
      return '';
    }
    case 'dispute': {
      if (!member(ctx, me)) return 'only a member opens a dispute';
      ratings.bump(me, 'disputes', 0.2, 'took part in dispute resolution');
      if (!ctx.byHash.has(b.about)) return 'unknown event';
      const d = { id: e._hash, by: me, about: b.about, claim: String(b.claim), evidence: String(b.evidence || '').slice(0, 2000), region: regionOf(ctx, e), at: e.at, status: 'open' };
      if (officerRules(R)) Object.assign(d, { verdicts: [] }, drawJury(ctx, d));   // the trigger wakes a jury, no one else
      S.disputes.set(e._hash, d);
      return '';
    }
    case 'resolve': return applyResolve(ctx, e);
    case 'person_leave': {
      const p = S.persons.get(me);
      if (!p) return 'not joined';
      const bal = balanceOf(S, me);
      // Debts first: the pool is paid from what is left, then the direct sellers of the destroyed Goods (§3).
      for (const d of S.debts.get(me) || []) {
        const fromMe = Math.min(d.amount, balanceOf(S, me));
        pay(ctx, me, d.pool, fromMe, at, `${e._hash}:debt`);
        let rest = d.amount - fromMe;
        for (const s of d.sellers) {
          if (!rest) break;
          const take = Math.min(rest, balanceOf(S, s));
          pay(ctx, s, d.pool, take, at, `${e._hash}:sellerback:${s}`);
          rest -= take;
        }
        d.amount = rest;
      }
      if (barter(ctx.R)) for (const h of S.holdings.values()) { const n = unitsOf(h, me); if (n && !h.revoked && !gwBound(S, h)) moveUnits(h, me, POOL(p.region), n); }   // (a realm's own resource stays: no pool holds it)   // vouchers left behind go to the pool
      pay(ctx, me, POOL(p.region), balanceOf(S, me), at, `${e._hash}:leave`);
      p.left = e.at; p.left_with = bal;
      for (const o of S.offers.values()) if (o.seller === me) o.open = false;
      return '';
    }
    default: return `unhandled type ${e.type}`;
  }
}

function mintGood(ctx, h, at) {
  const value = marketOf(ctx, h.def).value * outstanding(h);
  h.minted = iso(at);
  ctx.S.totals.goods_minted += value;
  if (barter(ctx.R)) return;                // attested; its value is measured, not minted
  mintToPools(ctx, value, at, `good:${h.id}`, h.region);
}

function defaultPromise(ctx, h, at) {
  const { S, ratings } = ctx;
  h.defaulted = iso(at);
  for (const [holder, back] of h.paid_with || []) {         // barter: the backers get their vouchers back
    if (holder === h.author) continue;
    ratings.bump(h.author, 'promise', -1, `promise broken for ${holder}`);
    for (const l of back) { const gh = S.holdings.get(l.holding); const n = gh ? Math.min(l.units, unitsOf(gh, h.author)) : 0; if (n) moveUnits(gh, h.author, holder, n); if (n < l.units) (S.debts.get(h.author) || S.debts.set(h.author, []).get(h.author)).push({ units: l.units - n, holding: l.holding, to: holder, at: iso(at) }); }
  }
  for (const [holder, paid] of h.paid) {
    if (holder === h.author) continue;
    ratings.bump(h.author, 'promise', -1, `promise broken for ${holder}`);
    const refund = Math.min(paid, balanceOf(S, h.author));
    pay(ctx, h.author, holder, refund, at, `default:${h.id}:${holder}`);
    if (paid > refund) (S.debts.get(h.author) || S.debts.set(h.author, []).get(h.author)).push({ amount: paid - refund, holding: h.id, pool: holder, sellers: [], at: iso(at) });
  }
  S.notices.push({ to: h.author, kind: 'promise_defaulted', holding: h.id, at: iso(at) });
}

// ---- the Resource Gateway (src/gateway-request.mjs, src/valuation.mjs, src/gateway.mjs) ---------------------------
// An external system — a game, a stock sheet, any program on the person's own device — registers its resources as Goods
// of that person (user 2026-12-26: "a Resource Gateway … for external systems to connect to the cryptoAnarchy in order
// to exchange their resources and give them some value … as generic as possible"). The system signs each request with
// its own key (GW_DOMAIN); the person pairs that key once (gateway_key) and signs the events that carry the requests, so
// every peer checks both signatures and nobody signs for anyone. The vouchers are the person's, the system is their
// issuer: who redeems one is handed the resource by the system (gw_handover delivered, then received by their system).
// Its gL: the acquisition time the system gives (the anchor), else formed by trades (valuation.mjs).
const gwOf = (S, system) => { const g = S.gateways?.get(system); return g && !g.revoked ? g : null; };
// A resource its system keeps for its own users (register holders 'realm'; chaosD6 2026-12-29: "resource trade only with
// accounts that run a chaosD6 node"): it moves only to a person who paired a system of that realm — person to person
// (offer / accept, give, a ring of such people), never into a pool, a station swap or a promise.
// The policy is a rule (rules gateway: holders_realm.<realm> true binds every resource of that realm, the ones registered
// before too; a system may also ask it per resource, holders 'realm') and in force only from gateway.from (inForce).
export function gwBound(S, h) {
  const Gw = S?.rules?.gateway;
  if (!h?.gw || !Gw || !inForce(Gw, NOW ?? (S.as_of ? ms(S.as_of) : Date.now()))) return false;
  return h.gw.holders === 'realm' || Gw.holders_realm?.[h.gw.realm] === true;
}
const gwHolds = (S, realm, who) => { for (const g of S.gateways?.values() || []) if (!g.revoked && g.sponsor === who && g.realm === realm) return true; return false; };
function gwHoldProblem(S, h, to) {
  if (!gwBound(S, h) || gwHolds(S, h.gw.realm, to)) return '';
  return `${h.title}: only people who run ${h.gw.realm} (a ${h.gw.realm} system paired in their wallet) hold it`;
}
const gwVal = (S, defId) => S.gw_values?.get(defId) || null;
const gwRefKey = (realm, ref) => `${realm}|${ref}`;
function gwRelease(S, h, state, at) {
  h.gw.state = state; h.gw.ended_at = at;
  const k = gwRefKey(h.gw.realm, h.gw.ref);
  if (S.gw_refs?.get(k) === h.id) S.gw_refs.delete(k);
}

function applyGatewayKey(ctx, e) {
  const { S } = ctx, b = e.body, me = e.author;
  if (!member(ctx, me)) return 'only a member pairs a system';
  if (!ID_RE.test(String(b.system)) || b.system === me) return 'gateway_key: system is the system key’s id (z6Mk…)';
  const g = S.gateways?.get(b.system);
  if (b.revoke !== undefined) {
    if (b.revoke !== true) return 'gateway_key: revoke: true';
    if (!g || g.revoked) return 'gateway_key: this system is not paired';
    if (g.sponsor !== me) return 'gateway_key: only who paired it revokes it';
    g.revoked = e.at; g.revoked_event = e._hash;
    return '';
  }
  if (g && !g.revoked && g.sponsor !== me) return 'gateway_key: this system is paired with someone else';
  if (!REALM_RE.test(String(b.realm || ''))) return 'gateway_key: realm a-z0-9, 2..20, a letter first (the kind of system, e.g. chaosd6)';
  const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (name.length < 2) return 'gateway_key: the system’s name';
  const scopes = b.scopes === undefined ? [...GW_SCOPES] : b.scopes;
  if (!Array.isArray(scopes) || !scopes.length || scopes.some(s => !GW_SCOPES.includes(s))) return `gateway_key: scopes of ${GW_SCOPES.join(', ')}`;
  const cap = b.cap_units === undefined ? null : b.cap_units;
  if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > 100000)) return 'gateway_key: cap_units 1 … 100000 a month';
  (S.gateways || (S.gateways = new Map())).set(b.system, { system: b.system, name, realm: b.realm, sponsor: me, scopes: [...new Set(scopes)], cap_units: cap,
    at: e.at, event: e._hash, revoked: null, months: g && !g.revoked ? g.months : {} });
  return '';
}

// gsp_register { def: { repo: 'goods', id: good_gw_<realm>_<def_key> }, units, gateway: { req } }: the definition is made
// by the first registration of its def_key (normDefine's normal form, ref_value = the anchor, else 1 while no gL),
// every later one shares it. No attests: the system's signature and its person stand for it.
function applyGwRegister(ctx, e) {
  const { S, R, catalog } = ctx, b = e.body, me = e.author, at = ms(e.at), G = gwRules(R);
  if (!ID_RE.test(me)) return 'gateway: a person registers (not a group)';
  const req = b.gateway?.req, bad = registerProblem(req);
  if (bad) return `gateway: ${bad}`;
  const g = gwOf(S, req.system);
  if (!g) return 'gateway: this system is not paired (gateway_key)';
  if (g.sponsor !== me) return 'gateway: the system is paired with someone else';
  if (g.realm !== req.realm) return `gateway: the system was paired as ${g.realm}`;
  if (!g.scopes.includes('register')) return 'gateway: the system may not register (its scopes)';
  if (!verifyRecord(GW_DOMAIN, req, req.system)) return 'gateway: bad signature of the system';
  // (no clock check here: a demo runs on its own clock; only the person's node makes the event, and a ref is one voucher)
  const key = gwRefKey(req.realm, req.ref), held = S.gw_refs?.get(key);
  if (held) return `gateway: ${req.ref} is registered already (${S.holdings.get(held)?.title || held.slice(0, 12)})`;
  const month = monthKey(at), cap = g.cap_units ?? G.intake_cap_units;
  if ((g.months[month] || 0) + req.units > cap) return `gateway: ${g.name} registers at most ${cap} units a month (${g.months[month] || 0} so far in ${month})`;
  const id = gwDefId(req.realm, req.def_key);
  if (!b.def || b.def.repo !== 'goods' || b.def.id !== id || b.units !== req.units) return `gateway: def must be { repo: 'goods', id: '${id}' } and units ${req.units}`;
  let anchor = null;
  if (req.anchor !== undefined) {
    const gl = (d) => {
      const x = catalog.resolve(typeof d === 'string' ? { repo: d.split('/')[0], id: d.split('/').pop() } : d);
      return x && referenced(gwVal(S, x.id)) ? (S.market.get(x.id)?.value ?? x.ref_value) : null;
    };
    anchor = anchorValue(req.anchor, gl, G.hour_value);
    if (anchor.why) return `gateway: ${anchor.why}`;
  }
  let def = S.new_defs?.get(`goods/${id}`) || null;
  if (def && !def.raw?.gateway) return `gateway: ${id} is defined already, not by a gateway`;
  if (!def && catalog.resolve({ repo: 'goods', id })) return `gateway: ${id} is in the catalog already`;
  if (!def) {
    const { define, problems } = normDefine({ gsp: 'good', id, name: req.def_name || req.name, category: req.category || req.kind, unit: req.unit || 'piece', ref_value: anchor?.value || 1,
      lifespan: 'long', text: req.text || '', ...(anchor ? { labour_hours: anchor.hours } : {}) }, { gsp: 'good', catalog, by: me });
    if (!define) return `gateway: ${problems[0]}`;
    define.source = { collection: 'gateway', realm: req.realm, by: me };
    define.gateway = { realm: req.realm, key: req.def_key, kind: req.kind };
    def = normaliseDef(define, 'goods', hashOf(define));
    def.defined = { by: me, at: e.at, event: e._hash };
    (S.new_defs || (S.new_defs = new Map())).set(`goods/${id}`, def);
  }
  const vals = S.gw_values || (S.gw_values = new Map());
  const v = vals.get(id) || vals.set(id, newValuation(null)).get(id);
  addAnchor(v, anchor);
  if (!v.sponsors.includes(me)) v.sponsors.push(me);
  const h = newHolding(ctx, e, { def: { repo: 'goods', id }, units: req.units, title: req.name });
  if (typeof h === 'string') return `gateway: ${h}`;
  h.lifespan = 'long';
  h.gw = { system: req.system, system_name: g.name, realm: req.realm, ref: req.ref, kind: req.kind, name: String(req.name).trim().slice(0, 120), state: 'registered', at: e.at, ...(req.holders === 'realm' ? { holders: 'realm' } : {}),
    anchor: anchor ? { hours: anchor.hours, value: anchor.value, inputs: anchor.inputs, evidence: String(req.anchor.evidence || '').slice(0, 200) } : null };
  S.holdings.set(h.id, h);
  const m = marketOf(ctx, def);
  if (v.status !== 'stable') m.value = v.value;   // the anchors' median, 0 while it has no gL, a window's median
  mintGood(ctx, h, at);
  (S.gw_refs || (S.gw_refs = new Map())).set(key, h.id);
  g.months[month] = (g.months[month] || 0) + req.units;
  return '';
}

// One two-party trade, its legs { from, to, def, units, value }: a side that gives only one gateway definition whose gL
// is still forming (or anchored: the dispute check), for referenced goods only, is measured by what it got per unit.
function gwTradeObserved(ctx, e, legs) {
  const { S, R } = ctx, G = gwRules(R);
  const parties = [...new Set(legs.map(l => l.from))];
  if (parties.length !== 2) return;
  for (const p of parties) {
    const mine = legs.filter(l => l.from === p), theirs = legs.filter(l => l.from !== p);
    const d = mine[0].def, v = gwVal(S, d);
    if (!v || v.status === 'stable' || mine.some(l => l.def !== d) || !theirs.length || theirs.some(l => !referenced(gwVal(S, l.def)))) continue;
    const units = mine.reduce((a, l) => a + l.units, 0), got = theirs.reduce((a, l) => a + l.value, 0);
    const r = observe(v, { value: got / units, counterparty: theirs[0].from, at: e.at, trade: e._hash }, G);
    if (!r.window) continue;
    const m = S.market.get(d);
    if (m && v.status !== 'anchored') m.value = v.value;
    const name = S.new_defs?.get(`goods/${d}`)?.name || d, w = r.window;
    for (const s of v.sponsors) S.notices.push({ to: s, kind: w.stable ? 'gl_stable' : w.disputed ? 'gl_anchor_disputed' : 'gl_window', def: d, amount: w.median, at: e.at,
      text: `${name}: trade window ${w.n} — median ${glText(w.median)} gL${w.change_pct !== null ? ` (${w.change_pct > 0 ? '+' : ''}${w.change_pct} %)` : ''}${w.stable ? ' · stable now' : w.disputed ? ' · the trades disagree with its anchor' : v.status === 'provisional' ? ' · provisional' : ''}` });
  }
}

// redeem a gateway resource (not its registrant: they turn it off in their system): burned like any redeem, and owed —
// its system hands the resource over to the redeemer's own system (gw_handover)
function redeemGw(ctx, e, h) {
  const { S } = ctx, b = e.body;
  if (b.station !== undefined || b.provider !== undefined) return `gateway: ${h.gw.system_name} hands it over itself — redeem it without a station or provider`;
  if (e.author === h.author) return `gateway: you registered it — turn it off in ${h.gw.system_name} (it burns) to have it back there`;
  const why = runRedeem(ctx, e, null);
  if (why) return why;
  const r = S.redemptions.at(-1);
  r.how = `handed over by ${h.gw.system_name}`;
  (S.gw_handovers || (S.gw_handovers = new Map())).set(e._hash, { id: e._hash, holding: h.id, def: h.def.id, name: h.title, units: b.units, to: e.author, issuer: h.author,
    system: h.gw.system, system_name: h.gw.system_name, realm: h.gw.realm, ref: h.gw.ref, kind: h.gw.kind, status: 'owed', at: e.at, history: [{ status: 'owed', at: e.at, event: e._hash }] });
  if (!outstanding(h)) h.gw.state = 'redeemed';
  return '';
}

// gw_handover { handover, status, gateway: { req } }: delivered — the issuer's system gives the resource (req.payload,
// what the other system needs to take it in); received — the redeemer's system took it in
function applyHandover(ctx, e) {
  const { S, ratings } = ctx, b = e.body, me = e.author;
  const ho = S.gw_handovers?.get(b.handover);
  if (!ho) return 'gw_handover: no such hand-over';
  const req = b.gateway?.req, bad = requestProblem(req);
  if (bad) return `gw_handover: ${bad}`;
  const g = gwOf(S, req.system);
  if (!g || g.sponsor !== me) return 'gw_handover: the system is not paired with you';
  if (!verifyRecord(GW_DOMAIN, req, req.system)) return 'gw_handover: bad signature of the system';
  if (req.handover !== ho.id) return 'gw_handover: the request names another hand-over';
  if (g.realm !== ho.realm) return `gw_handover: a ${ho.realm} resource, not a ${g.realm} one`;
  if (b.status === 'delivered') {
    if (me !== ho.issuer || req.system !== ho.system || req.op !== 'deliver') return 'gw_handover: only the system that issued it delivers it';
    if (!g.scopes.includes('deliver')) return 'gw_handover: the system may not deliver (its scopes)';
    if (ho.status !== 'owed') return `gw_handover: it is ${ho.status}`;
    if (!req.payload || typeof req.payload !== 'object' || Array.isArray(req.payload) || canonicalJson(req.payload).length > GW_PAYLOAD_MAX) return 'gw_handover: payload, an object of ≤ 12 kB';
    ho.status = 'delivered'; ho.payload = req.payload; ho.delivered_at = e.at; ho.history.push({ status: 'delivered', at: e.at, event: e._hash });
    ratings.bump(me, 'promise', 1, `handed over ${ho.name} ×${ho.units} (${g.name})`);
    const h = S.holdings.get(ho.holding);
    if (h && !outstanding(h) && ![...S.gw_handovers.values()].some(x => x.holding === h.id && x.status === 'owed')) gwRelease(S, h, 'handed_over', e.at);
    return '';
  }
  if (b.status === 'received') {
    if (me !== ho.to || req.op !== 'received') return 'gw_handover: only the system of who redeemed it takes it in';
    if (ho.status !== 'delivered') return `gw_handover: it is ${ho.status}`;
    ho.status = 'received'; ho.received_at = e.at; ho.received_by = req.system; ho.history.push({ status: 'received', at: e.at, event: e._hash });
    return '';
  }
  return 'gw_handover: status delivered | received';
}

/** The wallet's view of a gateway voucher. */
export function gwHoldingView(S, h) {
  if (!h?.gw) return null;
  return { system: h.gw.system, system_name: h.gw.system_name, realm: h.gw.realm, ref: h.gw.ref, kind: h.gw.kind, state: h.gw.state, anchor: h.gw.anchor, issuer: h.author, holders: gwBound(S, h) ? 'realm' : null,
    valuation: valuationView(gwVal(S, h.def.id), gwRules(S.rules)) };
}
/** The ecosystems I am part of (user 2026-12-30: "only the users that are part of the same external ecosystem may trade
 *  those GSP … there should be info about the other people that are participating in the same ecosystem"): each realm of
 *  a system I paired or of a resource I hold → { realm, bound (its rule in force now), from, members: who paired a system
 *  of it, with their systems, the resources they registered and the ones they hold now }. */
export function gwEcosystems(S, me) {
  const Gw = S?.rules?.gateway, now = NOW ?? (S.as_of ? ms(S.as_of) : Date.now());
  const realms = new Set();
  for (const g of S.gateways?.values() || []) if (!g.revoked && g.sponsor === me) realms.add(g.realm);
  for (const h of S.holdings.values()) if (h.gw && !h.revoked && (h.owners.get(me) || 0) > 0) realms.add(h.gw.realm);
  return [...realms].sort().map(realm => {
    const by = new Map();
    const of = (id) => by.get(id) || by.set(id, { id, me: id === me, systems: [], since: null, registered: 0, held: 0 }).get(id);
    for (const g of S.gateways?.values() || []) {
      if (g.revoked || g.realm !== realm) continue;
      const m = of(g.sponsor);
      m.systems.push(g.name);
      if (!m.since || g.at < m.since) m.since = g.at;
    }
    of(me);
    let resources = 0, bound = 0;
    for (const h of S.holdings.values()) {
      if (h.gw?.realm !== realm || h.revoked || h.gw.state === 'burned' || h.gw.state === 'unregistered') continue;
      resources++; if (gwBound(S, h)) bound++;
      if (by.has(h.author)) by.get(h.author).registered++;
      for (const [o, u] of h.owners) if (u > 0 && by.has(o)) by.get(o).held++;
    }
    const members = [...by.values()].sort((x, y) => (y.me - x.me) || String(x.since).localeCompare(String(y.since)));
    return { realm, bound: !!Gw && inForce(Gw, now) && Gw.holders_realm?.[realm] === true, from: Gw?.from || null,
      resources, bound_resources: bound, members };
  });
}
/** What a system asks of its refs (src/gateway.mjs status): each ref's newest holding, who holds it, what is owed. */
export function gwRefStatus(S, realm, refs, me) {
  const out = {};
  for (const ref of refs) {
    const hs = [...S.holdings.values()].filter(h => h.gw?.realm === realm && h.gw.ref === ref && h.author === me);
    const h = hs.at(-1);
    if (!h) { out[ref] = { state: 'none' }; continue; }
    const holders = [...h.owners].filter(([, u]) => u > 0).map(([o, u]) => ({ id: o, units: u }));
    const hos = [...(S.gw_handovers?.values() || [])].filter(x => x.holding === h.id).map(({ payload, ...x }) => x);
    out[ref] = { state: h.gw.state, holding: h.id, def: h.def.id, units: h.units, held_by_me: h.owners.get(me) || 0, holders, handovers: hos,
      value: S.market.get(h.def.id)?.value ?? null, valuation: valuationView(gwVal(S, h.def.id), gwRules(S.rules)), anchor: h.gw.anchor };
  }
  return out;
}

// ---- barter (settlement 'barter') ------------------------------------------------------------------------------
// The value of each side is MEASURED in gL (market values), never paid. A seller who asks clearly more than the
// value they give is the barter form of §2 speculation: no fee (there is no money), the greedy Param is raised.
// Rating points bound to value (user 2026-12-08: "bind the infrastructure effort, gifts and governance activities with
// rating value"). A gift or infrastructure effort earns value / point_value points (default: one labour hour =
// start_pack.amount / 168), at most max_points_per_event, times its kind's weight; the rich gain slower (ratings.mjs).
// Governance acts earn fixed values. All in rules.ratings.
const RATING_DEFAULTS = {
  max_points_per_event: 8,
  weights: { infrastructure: 1.5, pool_gift: 1, gift: 1, service_gift: 1.2 },
  governance: { vote: 0.2, proposal_passed: 1, officer_elected: 1 },
};
export function ratingConfig(R) {
  const c = R.ratings || {};
  return {
    point_value: c.point_value || Math.round(R.start_pack.amount / 168), max_points_per_event: c.max_points_per_event ?? RATING_DEFAULTS.max_points_per_event,
    weights: { ...RATING_DEFAULTS.weights, ...(c.weights || {}) }, governance: { ...RATING_DEFAULTS.governance, ...(c.governance || {}) },
  };
}
export function valuePoints(R, value, kind) {
  const c = ratingConfig(R);
  return Math.round(Math.min(c.max_points_per_event, Math.max(0, value) / c.point_value) * (c.weights[kind] ?? 1) * 1000) / 1000;
}
export const isInfraEffort = (def) => def?.repo === 'infrastructure' || def?.raw?.voucher === 'infrastructure_participation';
// Infrastructure work is bartered only for infrastructure work (user 2026-12-09: "the infrastructure work may be bartered
// only to another infrastructure work"; rules trade.infra_for_infra). Then an owed obligation may change hands too —
// person to person, for other infrastructure hours (offer / accept): whoever holds it owes the work. Never given away,
// never into a pool, a station swap or a ring. Work = the voucher kind infrastructure_participation, not a clinic visit.
export const isInfraWork = (def) => (def?.raw?.voucher || def?.voucher) === 'infrastructure_participation';
const infraForInfra = (R) => !!R.trade?.infra_for_infra;
const INFRA_ONLY = 'infrastructure work is bartered only for other infrastructure work';
const glText = (minor) => (minor / 100).toFixed(2);

function measure(ctx, legs) { return legs.reduce((a, l) => a + marketOf(ctx, l.h.def).value * l.units, 0); }

// Fair barter between people raises the trade rating (user 2026-12-09: "Barter with other people raises your trade (if
// not greedy but fair). Barter with stations do not."): both sides get a virtual rating (rules ratings.fair_barter: its
// stars at its weight) when the two sides are within the barter tolerance and neither was greedy — once per pair per
// pair_days, so two accounts trading back and forth earn it once a month. A station swap earns nothing.
function fairBarter(ctx, a, b, e, x, y) {
  const { S, R, ratings } = ctx, fb = R.ratings?.fair_barter;
  if (!fb || !a || !b || a === b || isPool(a) || isPool(b)) return false;
  const tol = (R.trade?.barter_tolerance_pct ?? R.speculation.tolerance_pct) / 100;
  if (Math.abs(x - y) > tol * Math.max(x, y)) return false;
  const k = a < b ? `${a}|${b}` : `${b}|${a}`, pairs = S.fair_pairs || (S.fair_pairs = new Map());
  if (pairs.has(k) && ms(e.at) - pairs.get(k) < (fb.pair_days ?? 30) * DAY) return false;
  pairs.set(k, ms(e.at));
  for (const [id, other] of [[a, b], [b, a]]) ratings.fair(id, { trade: e._hash, with: other });
  S.totals.fair_barters = (S.totals.fair_barters || 0) + 1;
  return true;
}

function acceptBarter(ctx, e, o, h, m, legs, units, { station = false } = {}) {
  const { S, R, ratings } = ctx;
  const me = e.author;
  if (o.want && !legs.length) return 'barter: give what the offer wants';
  for (const l of legs) moveUnits(l.h, me, o.seller, l.units);
  moveUnits(h, o.seller, me, units);
  const take = m.value * units, give = measure(ctx, legs);
  // a gateway resource with no gL yet (src/valuation.mjs): nothing to be greedy or fair against — the trade measures it
  const noGl = unpriced(gwVal(S, h.def.id)) || legs.some(l => unpriced(gwVal(S, l.h.def.id)));
  // the side the deal favours is greedy past its tolerance; the richer it is, the smaller (wealthShare); a well-rated
  // seller's is larger (providerFactor)
  const tolS = tolerances(S, o.seller).seller, tolB = tolerances(S, me).taker;
  const pctTxt = (x) => `±${Math.round(x * 1000) / 10} %`;
  const greedy = !noGl && legs.length > 0 && give > take * (1 + tolS);
  const greedyBuyer = !noGl && legs.length > 0 && take > give * (1 + tolB);
  if (greedy) { ratings.bump(o.seller, 'greedy', 0.5, `asked ${glText(give)} gL of vouchers for ${glText(take)} gL (your tolerance ${pctTxt(tolS)})`, { trade: e._hash }); S.totals.barter_greedy = (S.totals.barter_greedy || 0) + 1; }
  if (legs.length && !noGl && !greedy && !greedyBuyer && !station) fairBarter(ctx, o.seller, me, e, give, take);
  if (greedyBuyer) { ratings.bump(me, 'greedy', 0.5, `took ${glText(take)} gL for ${glText(give)} gL of vouchers (your tolerance ${pctTxt(tolB)})`, { trade: e._hash }); S.totals.barter_greedy = (S.totals.barter_greedy || 0) + 1; }
  if (legs.length) {
    // both sides are measured by the trade: the bought voucher at what was given, each given voucher at its share
    m.month.units += units; m.month.total += give;
    for (const l of legs) { const lm = marketOf(ctx, l.h.def); lm.month.units += l.units; lm.month.total += Math.round(take * (lm.value * l.units) / Math.max(1, give)); }
    gwTradeObserved(ctx, e, [{ from: o.seller, to: me, def: h.def.id, units, value: take }, ...legs.map(l => ({ from: me, to: o.seller, def: l.h.def.id, units: l.units, value: marketOf(ctx, l.h.def).value * l.units }))]);
  } else {
    const kind = h.gsp === 'service' ? 'service_gift' : 'gift';
    ratings.bump(o.seller, 'social', valuePoints(R, take, kind), `gave away ${h.title} ×${units} (≈ ${glText(take)} gL)`);
  }
  if (h.gsp === 'promise') { h.paid_with = h.paid_with || new Map(); h.paid_with.set(me, [...(h.paid_with.get(me) || []), ...legs.map(l => ({ holding: l.h.id, units: l.units }))]); }
  o.units_left -= units;
  if (!o.units_left) o.open = false;
  S.trades.set(e._hash, { id: e._hash, offer: o.id, holding: h.id, def: h.def.id, gsp: h.gsp, seller: o.seller, buyer: me, units, price: o.price, total: 0, fee: 0, value: m.value,
    measured: { take, give }, greedy, ...(greedyBuyer ? { greedy_buyer: true } : {}), gift: !legs.length, at: e.at, loc: e.loc || o.loc || null, rated: {},
    barter: legs.map(l => ({ holding: l.h.id, def: l.h.def.id, units: l.units, value: marketOf(ctx, l.h.def).value })) });
  wishGot(S, me, h.def.id, units, e.at);
  return '';
}
// a wish I got leaves the list but is remembered, gray (user 2026-12-10: "whenever I got it it should be gray (inactive)
// just to remind me that I might regularly wish this item and then enable it from the wish list tags")
function wishGot(S, who, def, units, at) {
  const wl = S.wishes.get(who), w = wl?.get(def);
  if (!w) return;
  w.units -= units;
  if (w.units > 0) return;
  wl.delete(def);
  (S.wishes_got.get(who) || S.wishes_got.set(who, new Map()).get(who)).set(def, { def, gsp: w.gsp, units: w.wanted || units, max_price: w.max_price, at });
}

// Swap (user 2026-12-08: "whenever someone opens his QR code to scan in the public store to some station the station
// should exchange your … vouchers. In case the wishes does not match the common pool stores them and provide the
// wished one with the same value with tolerance. Everything uses tolerance."). One signed event, all or nothing:
//   body { give: [{ holding, units }], want: [{ def, units }], pool?: 'pool:<region>' (default: mine),
//          tolerance_pct? (≤ rules.trade.barter_tolerance_pct), station?: a station's id or 'any', days? (1) }
//   Without `station` (the app menus) it runs at once. With it, it waits: the give units are reserved, the phone shows
//   the event as a QR code, and it runs when that station (any member but me, for 'any') signs station_ack with the
//   swap as other parent — against the state at that moment — or it expires after `days`.
//   1. people first: open offers of each wanted voucher, oldest first, whose `want` my give vouchers cover, each one
//      balanced within tolerance (taken like an accept);
//   2. the common pool for the rest: it hands over the wanted vouchers it holds, and keeps what I gave that nobody took;
//   3. tolerance everywhere: what I get vs what I give, and the pool never pays out more than it takes in + tolerance.
// Measured in gL at the market values; a pool swap does not move market values (no price is revealed).
function applySwap(ctx, e) {
  const { S, R } = ctx;
  const b = e.body;
  for (const g of Array.isArray(b.give) ? b.give : []) { const gh = S.holdings.get(g?.holding); if (gh && unpriced(gwVal(S, gh.def.id))) return `swap: ${gh.title} has no gL yet — barter it with one person (an offer or a packed deal)`; }
  if (b.station === undefined) return runSwap(ctx, e, ms(e.at), null);
  if (typeof b.station !== 'string' || !(b.station === 'any' || /^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$/.test(b.station))) return "swap: station is a person id or 'any'";
  if (b.station === e.author) return 'swap: a station acks someone else\'s swap';
  const why = runSwap(ctx, e, ms(e.at), null, { check: true });
  if (why) return why;
  const days = b.days === undefined ? 1 : b.days;
  if (!Number.isFinite(days) || days <= 0 || days > 30) return 'swap: days 0..30';
  (S.pending_swaps || (S.pending_swaps = new Map())).set(e._hash, { id: e._hash, e, by: e.author, station: b.station, status: 'pending', at: e.at,
    expires_at: iso(ms(e.at) + days * DAY), give: b.give.map(g => ({ holding: g.holding, units: g.units })), want: b.want, loc: e.loc || null });
  return '';
}

function ackSwap(ctx, e) {
  const { S } = ctx;
  const kind = ['swap', 'redeem', 'pickup'].find(k => e.body[k] !== undefined) || 'swap';
  const ref = e.body[kind];
  const p = S.pending_swaps?.get(ref);
  if (!p || e.other_parent !== ref || kind !== (p.kind || 'swap')) return `other_parent must be the pending ${kind === 'swap' ? 'swap' : kind === 'pickup' ? 'take-home' : 'pick-up'}`;
  if (p.status !== 'pending') return `swap is ${p.status}`;
  if (e.at > p.expires_at) { p.status = 'expired'; return 'swap expired'; }
  if (e.author === p.by) return 'a station acks someone else\'s swap';
  if (!owner(ctx, e.author)) return 'station is not a member';
  if (p.station !== 'any' && p.station !== e.author) return 'this swap waits for another station';
  p.status = 'running';                       // its own reservation is released while it runs
  const why = p.kind === 'redeem' ? runRedeem(ctx, p.e, e) : p.kind === 'pickup' ? runPickup(ctx, p.e, e) : runSwap(ctx, p.e, ms(e.at), e);
  if (why) { p.status = 'pending'; p.last_error = why; return why; }
  p.status = 'done'; p.done_at = e.at; p.station_ack = e._hash; p.acked_by = e.author;
  return '';
}

// check: validate the body and the free units only (a swap waiting for a station)
function runSwap(ctx, e, at, ack, { check = false } = {}) {
  const { S, R, catalog } = ctx;
  const me = e.author, b = e.body;
  if (!barter(R)) return 'swap is a barter event (rules.trade.settlement = barter)';
  if (!owner(ctx, me)) return 'author is not a member';
  if (!Array.isArray(b.give) || !b.give.length || b.give.length > 8) return 'swap: give 1..8 items';
  if (!Array.isArray(b.want) || !b.want.length || b.want.length > 8) return 'swap: want 1..8 items';
  const pool = b.pool === undefined ? POOL(regionOf(ctx, e)) : b.pool;
  if (!isPool(pool) || pool.length > 60) return 'swap: pool must be pool:<region>';
  const maxTol = R.trade?.barter_tolerance_pct ?? R.speculation.tolerance_pct;
  const tolPct = b.tolerance_pct === undefined ? maxTol : b.tolerance_pct;
  if (!Number.isFinite(tolPct) || tolPct < 0 || tolPct > maxTol) return `swap: tolerance_pct 0..${maxTol}`;
  const tol = tolPct / 100;
  if (b.take !== undefined && typeof b.take !== 'boolean') return 'swap: take is true/false';
  if (b.take && b.station === undefined) return 'swap: take needs a station (the goods come off its shelf)';
  { const dp = deliveryProblem(R, b); if (dp) return `swap: ${dp}`; }
  const within = (x, y) => Math.abs(x - y) <= tol * Math.max(x, y);
  const val = (h, units) => marketOf(ctx, h.def).value * units;
  // planned moves (nothing changes until the whole swap fits)
  const planned = new Map();   // `${holding}|${owner}` → units already planned out of it
  const plan = (h, who, n) => planned.set(`${h.id}|${who}`, (planned.get(`${h.id}|${who}`) || 0) + n);
  const free = (h, who) => unitsOf(h, who) - (planned.get(`${h.id}|${who}`) || 0) - (isPool(who) ? 0 : reserved(S, h.id, who));
  const left = [];             // my give vouchers not handed over yet: { h, units }
  for (const g of b.give) {
    const h = S.holdings.get(g?.holding);
    if (!h || h.revoked) return 'swap: no such holding';
    if (!Number.isInteger(g.units) || g.units < 1) return 'swap: bad units';
    if (h.gsp === 'good' && !h.minted) return 'swap: a new Good must be attested first';
    if (h.gsp === 'promise' && (h.fulfilled || h.defaulted)) return 'swap: promise is closed';
    if (h.obligation) return 'swap: an obligation is not transferable: do the work and have it confirmed (redeem with station)';
    if (gwBound(S, h)) return `swap: ${h.title} goes only to people who run ${h.gw.realm} — offer it to one of them`;
    const l = left.find(x => x.h === h);
    if (l) l.units += g.units; else left.push({ h, units: g.units });
  }
  for (const l of left) if (unitsOf(l.h, me) - reserved(S, l.h.id, me) < l.units) return `swap: not enough free units of ${l.h.def.id}`;
  const G = left.reduce((a, l) => a + val(l.h, l.units), 0);
  const wants = [];
  for (const w of b.want) {
    const d = catalog.resolve(w?.def);
    if (!d || !Number.isInteger(w.units) || w.units < 1) return 'swap: bad want item';
    const x = wants.find(y => y.d.id === d.id);
    if (x) x.units += w.units; else wants.push({ d, units: w.units });
  }
  if (infraForInfra(R)) { const kinds = new Set([...left.map(l => isInfraWork(l.h.def)), ...wants.map(w => isInfraWork(w.d))]); if (kinds.size > 1) return `swap: ${INFRA_ONLY}`; }
  if (check) return '';
  // take `n` units of def `id` out of `left` (tentatively) → legs, or null
  const takeLeft = (id, n, dry) => {
    const legs = [];
    for (const l of left) { if (n <= 0) break; if (l.h.def.id !== id || l.units <= 0) continue; const k = Math.min(n, l.units); legs.push({ h: l.h, units: k, l }); n -= k; }
    if (n > 0) return null;
    if (!dry) for (const g of legs) g.l.units -= g.units;
    return legs.map(({ h, units }) => ({ h, units }));
  };
  const partners = [], fromPool = [];
  const byAge = (x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.id < y.id ? -1 : 1);
  for (const w of wants) {
    let need = w.units;
    for (const o of [...S.offers.values()].filter(o => o.open && o.want && o.def === w.d.id && o.seller !== me && (!o.to || o.to === me) && ms(o.expires_at) >= at).sort(byAge)) {
      if (need <= 0) break;
      const h = S.holdings.get(o.holding);
      if (!h || h.revoked) continue;
      const per = o.per || 1, done = partners.filter(p => p.o === o).reduce((a, p) => a + p.units, 0);
      // the offer's own reserved units are the ones it sells (user 2026-12-09: a station swap never matched an offer of everything held)
      let k = Math.floor(Math.min(need, o.units_left - done, free(h, o.seller) + o.units_left) / per);
      for (; k > 0; k--) {
        const n = k * per;
        const ok = o.want.every(x => takeLeft(x.def, x.units * k, true));
        if (!ok) continue;
        const counter = o.want.flatMap(x => takeLeft(x.def, x.units * k, true));
        if (!within(val(h, n), counter.reduce((a, l) => a + val(l.h, l.units), 0))) continue;
        const legs = o.want.flatMap(x => takeLeft(x.def, x.units * k, false));
        partners.push({ o, h, units: n, legs }); plan(h, o.seller, n); need -= n;
        break;
      }
    }
    if (need > 0 && w.d.gsp !== 'promise') {
      const here = (h) => (ack ? stockAt(S, h.id, ack.author) : 0);
      for (const h of [...S.holdings.values()].filter(h => h.def.id === w.d.id && !h.revoked && free(h, pool) > 0).sort((x, y) => here(y) - here(x) || (x.id < y.id ? -1 : 1))) {
        if (need <= 0) break;
        const n = Math.min(need, free(h, pool));
        fromPool.push({ h, units: n }); plan(h, pool, n); need -= n;
      }
    }
    if (need > 0) return `swap: nobody offers it and ${pool} holds no more ${w.d.id} (${need} missing)`;
  }
  const stored = left.filter(l => l.units > 0);
  const W = partners.reduce((a, p) => a + val(p.h, p.units), 0) + fromPool.reduce((a, p) => a + val(p.h, p.units), 0);
  const poolIn = stored.reduce((a, l) => a + val(l.h, l.units), 0), poolOut = fromPool.reduce((a, p) => a + val(p.h, p.units), 0);
  if (!within(G, W)) return `swap: you give ${G} for ${W} (gL minor units) — outside the ±${tolPct}% tolerance`;
  // a pool / station gives at most station_tolerance_pct over what it gets (user 2026-12-09: "the station will always
  // propose you near by 2-3% tolerance (you cant get a benefit of it easily)" … "ok, let it be +- 5% on the station")
  const stPct = Math.min(tolPct, R.trade?.station_tolerance_pct ?? tolPct);
  if (poolOut > poolIn * (1 + stPct / 100)) return `swap: ${pool} would give ${poolOut} for ${poolIn} — a station gives at most +${stPct}% over what it gets`;
  // apply: people (each as an accept of their offer), then the pool
  partners.forEach((p, i) => { const why = acceptBarter(ctx, { ...e, at: iso(at), _hash: `${e._hash}:${i}` }, p.o, p.h, marketOf(ctx, p.h.def), p.legs, p.units, { station: true }); if (why) S.totals.swap_partner_skipped = (S.totals.swap_partner_skipped || 0) + 1; });   // planned above: cannot fail
  for (const p of fromPool) takeFromPool(ctx, p.h, pool, me, p.units, at, e._hash);
  for (const l of stored) moveUnits(l.h, me, pool, l.units);
  // handed in here, physically — unless the goods are still at home (deliver): then they are owed, due in delivery_days
  if (ack && !b.deliver) for (const l of stored) if (l.h.gsp === 'good') addStock(S, l.h, ack.author, l.units);
  // take: the goods I got that lie on this station's shelf leave with me now (the vouchers stay mine)
  const taken = [];
  if (ack && b.take) for (const g of [...partners.map(p => ({ h: p.h, units: p.units })), ...fromPool]) {
    if (g.h.gsp !== 'good') continue;
    const n = Math.min(g.units, stockAt(S, g.h.id, ack.author));
    if (n <= 0) continue;
    addStock(S, g.h, ack.author, -n);
    taken.push({ holding: g.h.id, def: g.h.def.id, units: n });
    (S.pickups || (S.pickups = [])).push({ id: `${e._hash}:take:${g.h.id}`, by: me, holding: g.h.id, def: g.h.def.id, units: n, station: ack.author, at: ack.at, loc: ack.loc || null, with_swap: e._hash });
  }
  // deliver: online — my goods still at home are owed to the partner / this station; a partner's goods that are on no
  // shelf (I could not take them) are owed to me by that partner
  if (b.deliver) {
    const left = new Map(taken.map(t => [t.holding, t.units]));
    const fromPartner = partners.map(p => { const k = Math.min(p.units, left.get(p.h.id) || 0); left.set(p.h.id, (left.get(p.h.id) || 0) - k);
      return { h: p.h, units: Math.max(0, p.units - k - shelved(S, p.h)), from: p.o.seller, to: me }; });
    oweDeliveries(ctx, { ...e, loc: (ack || e).loc }, [...partners.flatMap(p => p.legs.map(l => ({ h: l.h, units: l.units, from: me, to: p.o.seller }))),
      ...stored.map(l => ({ h: l.h, units: l.units, from: me, to: ack ? ack.author : null, pool })), ...fromPartner], at, b, ack);
  }
  for (const p of fromPool) wishGot(S, me, p.h.def.id, p.units, at ? iso(at) : e.at);
  const leg = (h, units) => ({ holding: h.id, def: h.def.id, units, value: marketOf(ctx, h.def).value });
  (S.swaps || (S.swaps = new Map())).set(e._hash, {
    id: e._hash, by: me, pool, station: ack ? ack.author : null, station_ack: ack ? ack._hash : null, at: ack ? ack.at : e.at, loc: (ack || e).loc || null, tolerance_pct: tolPct,
    gave: [...partners.flatMap(p => p.legs.map(l => ({ ...leg(l.h, l.units), to: p.o.seller }))), ...stored.map(l => ({ ...leg(l.h, l.units), to: pool }))],
    got: [...partners.map(p => ({ ...leg(p.h, p.units), from: p.o.seller, offer: p.o.id })), ...fromPool.map(p => ({ ...leg(p.h, p.units), from: pool, stocked_at: stationsOf(S, p.h.id) }))],
    measured: { give: G, take: W }, partners: partners.length, pool_in: poolIn, pool_out: poolOut,
    ...(b.deliver ? { deliveries: [...(S.deliveries?.values() || [])].filter(d => d.swap === e._hash).map(d => d.id) } : {}), ...(taken.length ? { taken } : {}),
  });
  // Shopping barter (user 2026-12-10: "clickable only once the tolerance is 5% or less … In case you click it either way you
  // should get a penalty Greedy"): people's offers may go to the barter tolerance, but taking more than
  // +station_tolerance_pct over what I give marks me greedy (rules trade.swap_greedy)
  const sg = R.trade?.swap_greedy || 0;
  if (sg && W > G * (1 + stPct / 100)) {
    ctx.ratings.bump(me, 'greedy', sg, `took ${glText(W)} gL for ${glText(G)} gL in a Shopping barter (over +${stPct}%)`, { trade: e._hash });
    S.swaps.get(e._hash).greedy = true;
    S.totals.swap_greedy = (S.totals.swap_greedy || 0) + 1;
  }
  return '';
}

// ---- stations: physical stock, pick-up, consumption (user 2026-12-08: "once I exchange my vouchers to the vouchers of
// tomatoes and potatoes I might burn the vouchers … I eat the good … So my exchanged vouchers surely exist as real goods
// in some other station and whenever another person barters them … if they are Food and consumed physically, burned as
// well. This way the chain completes.")
//   S.stock: holding → Map(station → units physically there). Goods handed in at a station swap are stocked there;
//   station_stock {holding, units ±} records other deliveries / removals (by that station only).
//   redeem {holding, units, station?, provider?, days?} burns the voucher: the good left circulation.
//     station: a pick-up. It waits (units reserved) until that station (or 'any') acks — it hands the good out of its
//              stock, then signs station_ack {redeem}.
//     provider: a service received from its issuer (the haircutter cut my hair): the issuer's promise rating rises.
//     neither: consumed / used up at home (I ate the tomatoes).
//   Stock never exceeds the units still in circulation (clampStock after every burn).
const stockMap = (S, hid) => (S.stock || (S.stock = new Map())).get(hid) || S.stock.set(hid, new Map()).get(hid);
export const stockAt = (S, hid, station) => S.stock?.get(hid)?.get(station) || 0;
export const stationsOf = (S, hid) => [...(S.stock?.get(hid) || new Map())].filter(([, n]) => n > 0).map(([station, units]) => ({ station, units })).sort((a, b) => (a.station < b.station ? -1 : 1));
function addStock(S, h, station, n) {
  const m = stockMap(S, h.id);
  m.set(station, Math.max(0, (m.get(station) || 0) + n));
  if (!m.get(station)) m.delete(station);
  clampStock(S, h);
}
function clampStock(S, h) {
  const m = S.stock?.get(h.id);
  if (!m) return;
  let over = [...m.values()].reduce((a, b) => a + b, 0) - outstanding(h);
  for (const st of [...m.keys()].sort()) { if (over <= 0) break; const k = Math.min(over, m.get(st)); m.set(st, m.get(st) - k); over -= k; if (!m.get(st)) m.delete(st); }
}

// the same good off the station's shelf (user 2026-12-11: "this station holds only 0 of it. How is this possible since the
// pool should have it since it is not a custom product"): stock is kept per voucher, but a catalog good is the same good
// whoever's voucher it is. When the shelf holds too few of my voucher, the common pool barters me, one for one, its own
// vouchers of that good lying on that shelf, and keeps mine (its unit is wherever mine was). A project's own product
// (h.recipe) is not swapped. shelfPick → [{ h, units, pool? }], up to `units`; shelfSources → the same covering all, or null
function shelfPick(S, h, station, units) {
  const own = Math.min(units, stockAt(S, h.id, station)), out = own ? [{ h, units: own }] : [];
  let need = units - own;
  if (need <= 0 || h.gsp !== 'good' || h.obligation || h.recipe) return out;
  for (const [hid, m] of S.stock || []) {
    const H = S.holdings.get(hid);
    let left = m.get(station) || 0;
    if (!left || !H || H === h || H.revoked || !H.minted || H.obligation || H.recipe || H.gsp !== 'good' || H.def.id !== h.def.id) continue;
    for (const [o, n] of H.owners) {
      if (!isPool(o) || left <= 0 || need <= 0) continue;
      const k = Math.min(need, left, n - reserved(S, H.id, o));
      if (k > 0) { out.push({ h: H, units: k, pool: o }); need -= k; left -= k; }
    }
    if (need <= 0) break;
  }
  return out;
}
const shelfSources = (S, h, station, units) => { const out = shelfPick(S, h, station, units); return out.reduce((a, x) => a + x.units, 0) < units ? null : out; };
const shelfCount = (S, h, station) => shelfPick(S, h, station, 1e9).reduce((a, x) => a + x.units, 0);
// the pool takes my units of h and hands me its units of the same good from the shelf
function poolSwapShelf(h, me, src) { moveUnits(h, me, src.pool, src.units); moveUnits(src.h, src.pool, me, src.units); }
export const shelfCan = (S, hid, station, units) => { const h = S.holdings?.get(hid); return !!h && !!shelfSources(S, h, station, units); };

function applyStock(ctx, e) {
  const { S } = ctx;
  const b = e.body, h = S.holdings.get(b.holding);
  if (!owner(ctx, e.author)) return 'a station is a member';
  if (!h || h.revoked) return 'no such holding';
  if (h.gsp !== 'good') return 'only Goods are stocked physically';
  if (!Number.isInteger(b.units) || b.units === 0) return 'units: a non-zero integer (+ in, − out)';
  const cur = stockAt(S, h.id, e.author);
  if (cur + b.units < 0) return `the station holds only ${cur}`;
  const others = stationsOf(S, h.id).filter(x => x.station !== e.author).reduce((a, x) => a + x.units, 0);
  if (b.units > 0 && cur + b.units + others > outstanding(h)) return `more stock than vouchers in circulation (${outstanding(h)})`;
  addStock(S, h, e.author, b.units);
  (S.stock_log || (S.stock_log = [])).push({ id: e._hash, station: e.author, holding: h.id, def: h.def.id, units: b.units, at: e.at, loc: e.loc || null });
  return '';
}

function applyRedeem(ctx, e) {
  const { S } = ctx;
  const b = e.body;
  const h = S.holdings.get(b.holding);
  if (!owner(ctx, e.author)) return 'author is not a member';
  if (!h || h.revoked) return 'no such holding';
  if (!Number.isInteger(b.units) || b.units < 1 || unitsOf(h, e.author) - reserved(S, h.id, e.author) < b.units) return 'not enough free units';
  if (h.gsp === 'good' && !h.minted) return 'a new Good is redeemed only after it is attested';
  if (h.gw) return redeemGw(ctx, e, h);   // a gateway resource: its system hands it over
  if (h.obligation && (b.station === undefined || b.provider !== undefined)) return 'an obligation is burned when someone at the site confirms the work: redeem with station (an id or any)';
  if (b.station === undefined) return runRedeem(ctx, e, null);
  if (h.gsp !== 'good' && !h.obligation) return 'only Goods are picked up at a station (a service is redeemed with its provider)';
  if (typeof b.station !== 'string' || !(b.station === 'any' || ID_RE.test(b.station)) || b.station === e.author) return "redeem: station is someone else's id or 'any'";
  if (!h.obligation && b.station !== 'any' && !shelfSources(S, h, b.station, b.units)) return `that station holds only ${shelfCount(S, h, b.station)}`;
  const days = b.days === undefined ? 1 : b.days;
  if (!Number.isFinite(days) || days <= 0 || days > 30) return 'redeem: days 0..30';
  (S.pending_swaps || (S.pending_swaps = new Map())).set(e._hash, { id: e._hash, kind: 'redeem', e, by: e.author, station: b.station, status: 'pending', at: e.at,
    expires_at: iso(ms(e.at) + days * DAY), give: [{ holding: h.id, units: b.units }], holding: h.id, def: h.def.id, units: b.units, loc: e.loc || null });
  return '';
}

function runRedeem(ctx, e, ack) {
  const { S, ratings } = ctx;
  const me = e.author, b = e.body, h = S.holdings.get(b.holding);
  if (!h || h.revoked) return 'no such holding';
  if (unitsOf(h, me) - reserved(S, h.id, me) < b.units) return 'not enough free units';
  const station = ack ? ack.author : null;
  if (h.closed) return 'the month of this obligation is over';
  const srcs = station && !h.obligation ? shelfSources(S, h, station, b.units) : null;
  if (station && !h.obligation && !srcs) return `this station holds only ${shelfCount(S, h, station)} of it`;
  if (b.provider !== undefined) {
    if (b.provider !== h.author) return 'provider must be the one who issued the voucher';
    if (b.provider === me) return 'the issuer cannot redeem with themselves';
  }
  if (srcs) for (const x of srcs) { if (x.pool) poolSwapShelf(h, me, x); moveUnits(x.h, me, null, x.units); addStock(S, x.h, station, -x.units); clampStock(S, x.h); }
  else { moveUnits(h, me, null, b.units); clampStock(S, h); }
  const value = marketOf(ctx, h.def).value * b.units;
  if (h.obligation) {
    ratings.bump(me, 'infrastructure', valuePoints(ctx.R, value, 'infrastructure'), `did ${h.title} ×${b.units} (≈ ${glText(value)} gL), confirmed by ${station}`);
    S.totals.obligations_done = (S.totals.obligations_done || 0) + b.units;
  } else S.totals.redeemed = (S.totals.redeemed || 0) + value;
  if (b.provider) ratings.bump(b.provider, 'promise', 1, `delivered ${h.title} ×${b.units}`);
  (S.redemptions || (S.redemptions = [])).push({ id: e._hash, by: me, holding: h.id, def: h.def.id, gsp: h.gsp, units: b.units, value, station, station_ack: ack ? ack._hash : null,
    ...(srcs?.some(x => x.pool) ? { from_shelf: srcs.map(x => ({ holding: x.h.id, units: x.units, ...(x.pool ? { pool: x.pool } : {}) })) } : {}),
    provider: b.provider || null, issuer: h.author, how: h.obligation ? 'obligation done' : station ? 'picked up' : b.provider ? 'service received' : 'consumed', at: (ack || e).at, loc: (ack || e).loc || null });
  return '';
}

// ---- take home and keep (user 2026-12-08: "Icecream and Bicycle (I'll burn the icecream voucher - eat it) and the
// Bicycle will be my good as long as I possess it and I can re-trade it for something later")
//   pickup {holding, units, station, days?}: waits (units reserved) until that station acks {pickup}; the good leaves its
//   shelf, the voucher stays mine. redeem burns (eaten); pickup keeps (a bicycle); swap {take: true} does it at once.
// a pick-up's vouchers: { holding, units } or, a pack of them (user 2026-12-10: "Redeem my vouchers should load all my
// vouchers that are in the station … packed as transaction pack and on the QR station once scanned their status will be
// set at with its holder"), items: [{ holding, units }] — all of them at the scan, or none. The event schema wants holding +
// units on every pick-up (src/events.mjs, pinned): a pack names its first item there too
const PICKUP_MAX_ITEMS = 12;   // the signed pack still fits one QR code
const pickupItems = (b) => (Array.isArray(b.items) ? b.items : [{ holding: b.holding, units: b.units }]);
function applyPickup(ctx, e) {
  const { S } = ctx;
  const b = e.body;
  if (!owner(ctx, e.author)) return 'author is not a member';
  if (b.items !== undefined && (!Array.isArray(b.items) || !b.items.length || b.items.length > PICKUP_MAX_ITEMS)) return `pickup: items 1..${PICKUP_MAX_ITEMS}`;
  if (b.items !== undefined && (b.holding !== b.items[0]?.holding || b.units !== b.items[0]?.units)) return 'pickup: holding and units are the first item of the pack';
  if (typeof b.station !== 'string' || !(b.station === 'any' || ID_RE.test(b.station)) || b.station === e.author) return "pickup: station is someone else's id or 'any'";
  const items = pickupItems(b), seen = new Set();
  for (const it of items) {
    const h = S.holdings.get(it?.holding), pre = items.length > 1 ? `${h?.title || 'a voucher'}: ` : '';
    if (!h || h.revoked) return `${pre}no such holding`;
    if (seen.has(h.id)) return 'pickup: a voucher twice in the pack';
    seen.add(h.id);
    if (h.gsp !== 'good' || h.obligation) return `${pre}only Goods are taken from a shelf`;
    if (!h.minted) return `${pre}a new Good is taken only after it is attested`;
    if (!Number.isInteger(it.units) || it.units < 1 || unitsOf(h, e.author) < it.units) return `${pre}not enough units`;   // the voucher stays mine: offered units may go home too
    if (reissues(ctx.R) && unitsOf(h, e.author) - reserved(S, h.id, e.author) < it.units) return `${pre}not enough free units (an open offer holds them)`;
    if (b.station !== 'any' && !shelfSources(S, h, b.station, it.units)) return `${pre}that station holds only ${shelfCount(S, h, b.station)}`;
  }
  const days = b.days === undefined ? 1 : b.days;
  if (!Number.isFinite(days) || days <= 0 || days > 30) return 'pickup: days 0..30';
  const h0 = S.holdings.get(items[0].holding);
  (S.pending_swaps || (S.pending_swaps = new Map())).set(e._hash, { id: e._hash, kind: 'pickup', e, by: e.author, station: b.station, status: 'pending', at: e.at,
    expires_at: iso(ms(e.at) + days * DAY), give: [], holding: h0.id, def: h0.def.id, units: items[0].units, ...(b.items ? { items: items.map(it => ({ holding: it.holding, def: S.holdings.get(it.holding).def.id, units: it.units })) } : {}), loc: e.loc || null });
  return '';
}
// The station's voucher (user 2026-12-09: "when I buy some solar charger I should burn my voucher and get the station
// voucher and the physical solar charger. This way I am guaranteed that I have the transaction passed and it is
// traceable"; rules goods.pickup_reissue, barter only): at the pick-up my units burn and the station that handed the good
// over issues a new voucher of it to me — minted (the station saw it), made from the old one (the provenance goes on).
// Food is eaten, not kept: redeem at the station burns it (the app asks first).
const reissues = (R) => barter(R) && !!R.goods?.pickup_reissue;
function runPickup(ctx, e, ack) {
  const { S } = ctx;
  const me = e.author, items = pickupItems(e.body);
  // the whole pack fits first, then every voucher goes home
  for (const it of items) {
    const h = S.holdings.get(it.holding), pre = items.length > 1 ? `${h?.title || 'a voucher'}: ` : '';
    if (!h || h.revoked) return `${pre}no such holding`;
    if (unitsOf(h, me) < it.units) return `${pre}not enough units`;
    if (reissues(ctx.R) && unitsOf(h, me) - reserved(S, h.id, me) < it.units) return `${pre}not enough free units (an open offer holds them)`;
    if (!shelfSources(S, h, ack.author, it.units)) return `${pre}this station holds only ${shelfCount(S, h, ack.author)} of it`;
  }
  items.forEach((it, i) => {
    const h = S.holdings.get(it.holding), suffix = items.length > 1 ? `:r${i}` : ':r';
    shelfSources(S, h, ack.author, it.units).forEach((x, j) => { if (x.pool) poolSwapShelf(h, me, x); pickupOne(ctx, e, ack, x.h, x.units, j ? `${suffix}.${j}` : suffix, x.pool ? { gave: h.id, pool: x.pool } : null); });
  });
  return '';
}
function pickupOne(ctx, e, ack, h, units, suffix, pooled = null) {
  const { S } = ctx;
  const me = e.author, b = { units };
  addStock(S, h, ack.author, -b.units);
  let nh = null;
  if (reissues(ctx.R)) {
    moveUnits(h, me, null, b.units);
    clampStock(S, h);
    nh = { id: `${ack._hash}${suffix}`, def: h.def, gsp: h.gsp, kind: h.kind, author: ack.author, at: ack.at, region: h.region, owners: new Map([[me, b.units]]), units: b.units,
      attests: new Set(), minted: ack.at, title: h.title, lifespan: h.lifespan, loc: ack.loc || null, reissued: { from: h.id, station: ack.author, pickup: e._hash },
      made_from: [{ holding: h.id, def: h.def.id, gsp: h.gsp, name: h.title, units: b.units, value: marketOf(ctx, h.def).value * b.units, issuer: h.author }] };
    S.holdings.set(nh.id, nh);
    (h.used_in || (h.used_in = [])).push({ holding: nh.id, def: h.def.id, name: h.title, units: b.units, by: me, at: ack.at, loc: ack.loc || null, reissued: true });
  }
  (S.pickups || (S.pickups = [])).push({ id: e._hash, by: me, holding: h.id, def: h.def.id, units: b.units, station: ack.author, station_ack: ack._hash, at: ack.at, loc: ack.loc || null, ...(nh ? { reissued: nh.id } : {}), ...(pooled ? { pool_swap: pooled } : {}) });
}

// ---- deliveries (user 2026-12-08: "barter them online by my side in the Station: I get the goods for real … but I
// don't have by hand my goods … I have one day to send the real goods via Courier service or by myself … In the courier
// service I show the QR of the voucher that is no longer in my possession so the courier service can read it and update
// its status. In case I don't send in time … rating penalty.")
//   swap {deliver: true, delivery_days?} → S.deliveries: one per Good I gave, owed to the partner or to the acking station
//   (null: any station of the pool). courier {delivery, status}: picked_up (a courier, not the sender), delivered (the
//   receiver, or the courier who picked it up when the receiver is named). Delivered to a station → on its shelf.
//   Not handed over by due_by → late: promise −ratings.late_delivery. Still not delivered delivery_fail_days later →
//   failed: the one holding it (sender, or the courier) loses promise again; the receiver can open a dispute.
// How it travels (user 2026-12-09: "postal service, courier service and the Station"): via courier (above, the default);
// via post — the sender says posted {carrier, tracking} (on time if before due_by; the receiver confirms delivered;
// a lost parcel is the sender's); via station {station} — the sender drops it at that station, the station confirms it
// is on its shelf (delivered there), and the receiver takes it home with pickup.
const DELIVERY_OPEN = new Set(['owed', 'late', 'picked_up']);
const DELIVERY_VIA = ['courier', 'post', 'station'];
function deliveryProblem(R, b) {
  if (b.deliver !== undefined && typeof b.deliver !== 'boolean') return 'deliver is true/false';
  const max = R.trade?.delivery_max_days ?? 7;
  if (b.delivery_days !== undefined && !(Number.isFinite(b.delivery_days) && b.delivery_days > 0 && b.delivery_days <= max)) return `delivery_days 0..${max}`;
  if (b.via !== undefined && !DELIVERY_VIA.includes(b.via)) return `via is ${DELIVERY_VIA.join(' | ')}`;
  if (b.via === 'station' && !(typeof b.station === 'string' && ID_RE.test(b.station))) return 'via station: name the station (its id)';
  return '';
}
const shelved = (S, h) => stationsOf(S, h.id).reduce((a, x) => a + x.units, 0);
/** One delivery per Good leg { h, units, from, to (null: any station), pool? } of the barter event e (id e:d<i>). */
function oweDeliveries(ctx, e, legs, at, b, ack = null) {
  const { S, R } = ctx;
  const due = iso(at + (b.delivery_days ?? R.trade?.delivery_days ?? 1) * DAY);
  legs.filter(l => l.h.gsp === 'good' && l.units > 0).forEach((l, i) => {
    const id = `${e._hash}:d${i}`;
    (S.deliveries || (S.deliveries = new Map())).set(id, { id, swap: e._hash, kind: e.type, holding: l.h.id, def: l.h.def.id, name: l.h.title, units: l.units, from: l.from, to: l.to,
      via: b.via || 'courier', ...(b.via === 'station' ? { drop: b.station } : {}),
      pool: l.pool && (l.to === null || l.to === (ack && ack.author)) ? l.pool : null, at: iso(at), due_by: due, status: 'owed', courier: null,
      history: [{ status: 'owed', at: iso(at), by: l.from, event: e._hash, loc: e.loc || null }], loc: e.loc || null });
  });
}
function applyCourier(ctx, e) {
  const { S } = ctx;
  const b = e.body, d = S.deliveries?.get(b.delivery);
  const me = e.author;
  if (!owner(ctx, me)) return 'author is not a member';
  if (!d) return 'no such delivery';
  if (!DELIVERY_OPEN.has(d.status)) return `the delivery is ${d.status}`;
  const at = e.at;
  if (b.status === 'posted') {
    // via post: the sender hands it to the postal service and names the parcel; that is handing it over
    if (d.via !== 'post') return 'posted: only a delivery via post';
    if (me !== d.from) return 'posted: by the sender';
    if (d.status === 'picked_up') return 'already posted';
    const tracking = String(b.tracking || '').trim();
    if (tracking.length < 3 || tracking.length > 60) return 'posted: the tracking number (3..60 characters)';
    d.courier = `post:${String(b.carrier || 'post').trim().slice(0, 40) || 'post'}`; d.tracking = tracking;
    d.picked_at = at; d.on_time = at <= d.due_by || d.on_time === true; d.status = 'picked_up';
    d.history.push({ status: 'posted', at, by: me, carrier: d.courier.slice(5), tracking, loc: e.loc || null, event: e._hash });
    return '';
  }
  if (me === d.from) return 'the sender does not confirm their own delivery: the courier or the receiver does';
  if (d.via === 'post' && b.status !== 'delivered') return 'via post: the sender says posted, the receiver confirms delivered';
  if (d.via === 'station' && b.status === 'delivered' && me !== d.drop) return 'via station: the station confirms it is on its shelf';
  if (b.status === 'checkpoint') {
    // in transit: the courier who has it (or the sender carrying it) says where it is now
    if (me !== d.courier) return 'checkpoint: by the courier who picked it up';
    if (!e.loc || !Number.isFinite(e.loc.lat)) return 'checkpoint: the event needs loc';
  } else if (b.status === 'picked_up') {
    if (d.status === 'picked_up') return 'already picked up';
    if (me === d.to) return 'the receiver confirms delivered, not picked_up';
    d.courier = me; d.picked_at = at; d.on_time = at <= d.due_by || d.on_time === true;
    d.status = 'picked_up';
  } else if (b.status === 'delivered') {
    const ok = d.drop ? me === d.drop : d.to ? (me === d.to || me === d.courier) : true;
    if (!ok) return 'delivered is confirmed by the receiver or by the courier who picked it up';
    if (d.to === null && me === d.courier) return 'to any station: the station that receives it confirms';
    const h = S.holdings.get(d.holding);
    const station = d.drop || (d.to === null ? me : d.pool && d.to ? d.to : null);   // to a station's shelf, or into a person's hands
    if (station && h) {
      const room = outstanding(h) - stationsOf(S, h.id).reduce((a, x) => a + x.units, 0);
      if (room > 0) addStock(S, h, station, Math.min(room, d.units));
    }
    d.status = 'delivered'; d.delivered_at = at; d.delivered_to = station || d.to; d.late = d.late || (!d.on_time && at > d.due_by);
  } else return 'courier: status picked_up | checkpoint | delivered (posted: via post)';
  d.history.push({ status: b.status, at, by: me, ...(b.note ? { note: String(b.note).slice(0, 200) } : {}), loc: e.loc || null, event: e._hash });
  return '';
}
function deliveryTimer(ctx, d, at) {
  const { S, R, ratings } = ctx;
  const pen = R.ratings?.late_delivery ?? 1;
  if (d.status === 'owed' && ms(d.due_by) <= at) {
    d.status = 'late'; d.late = true;
    ratings.bump(d.from, 'promise', -pen, `late delivery: ${d.name} ×${d.units}`);
    for (const to of [d.from, d.to].filter(Boolean)) S.notices.push({ to, kind: 'delivery_late', delivery: d.id, holding: d.holding, units: d.units, at: d.due_by });
    d.history.push({ status: 'late', at: d.due_by });
    return;
  }
  const failAt = ms(d.due_by) + (R.trade?.delivery_fail_days ?? 7) * DAY;
  if (DELIVERY_OPEN.has(d.status) && failAt <= at) {
    const who = d.status === 'picked_up' && ID_RE.test(String(d.courier)) ? d.courier : d.from;   // a lost parcel is the sender's
    d.status = 'failed';
    ratings.bump(who, 'promise', -pen, `delivery failed: ${d.name} ×${d.units}`);
    for (const to of [d.from, d.to, d.courier].filter(Boolean)) S.notices.push({ to, kind: 'delivery_failed', delivery: d.id, holding: d.holding, units: d.units, at: iso(failAt), text: 'open a dispute if the goods never came' });
    d.history.push({ status: 'failed', at: iso(failAt) });
  }
}
const deliveryDue = (R, d) => (d.status === 'owed' ? ms(d.due_by) : DELIVERY_OPEN.has(d.status) ? ms(d.due_by) + (R.trade?.delivery_fail_days ?? 7) * DAY : Infinity);

// A ring is a closed barter among 2..max_legs parties (A gives B, B gives C, C gives A): anyone may post the
// matcher's suggestion, every giver signs, and the last signature swaps all the vouchers at once — or nothing.
function applyRing(ctx, e) {
  const { S, R } = ctx;
  if (!owner(ctx, e.author)) return 'author is not a member';
  const legs = e.body.legs;
  const max = R.trade?.ring_max_legs || 6, maxLegs = Math.max(max, R.trade?.pack_max_legs || 16);
  if (!Array.isArray(legs) || legs.length < 2 || legs.length > maxLegs) return `a ring has 2..${maxLegs} legs`;
  const out = [];
  for (const l of legs) {
    const h = S.holdings.get(l?.holding);
    if (!h || h.revoked || !Number.isInteger(l.units) || l.units < 1) return 'ring: bad leg';
    if (!owner(ctx, l.from) || !owner(ctx, l.to) || l.from === l.to) return 'ring: bad party';
    if (unitsOf(h, l.from) < l.units) return 'ring: a giver does not hold the units';
    if (h.gsp === 'good' && !h.minted) return 'ring: a new Good must be attested first';
    if (h.obligation) return 'ring: an obligation is not transferable: do the work and have it confirmed (redeem with station)';
    { const no = gwHoldProblem(S, h, l.to); if (no) return `ring: ${no}`; }
    out.push({ from: l.from, to: l.to, holding: h.id, def: h.def.id, units: l.units, value: marketOf(ctx, h.def).value * l.units });
  }
  // no gL yet: only between two people, who see what they swap (a packed deal) — never measured into a ring of more
  { const ps = new Set(out.map(l => l.from)), np = out.find(l => unpriced(gwVal(S, l.def)));
    if (np && ps.size > 2) return `ring: ${S.holdings.get(np.holding).title} has no gL yet — barter it with one person (an offer or a packed deal)`; }
  if (infraForInfra(R) && new Set(legs.map(l => isInfraWork(S.holdings.get(l.holding).def))).size > 1) return `ring: ${INFRA_ONLY}`;
  const givers = new Set(out.map(l => l.from)), takers = new Set(out.map(l => l.to));
  if (givers.size > max) return `a ring has at most ${max} parties`;
  if (givers.size !== takers.size || [...givers].some(g => !takers.has(g))) return 'ring: every party gives and receives';
  const parties = [...givers].sort();
  const balance = parties.map(p => ({ party: p, gives: out.filter(l => l.from === p).reduce((a, l) => a + l.value, 0), gets: out.filter(l => l.to === p).reduce((a, l) => a + l.value, 0) }));
  const days = Number.isFinite(e.body.days) && e.body.days > 0 ? Math.min(e.body.days, 30) : (R.trade?.ring_days || 3);
  // where its Goods are brought once everyone signed (user 2026-12-15: "To evade multiple couriers once signed you can bring
  // your vouchers and your physical goods in the Station"); services and project shares just move, no QR
  if (e.body.station !== undefined) { const bad = deliveryProblem(R, { via: 'station', station: e.body.station }); if (bad) return `ring: ${bad}`; }
  (S.rings || (S.rings = new Map())).set(e._hash, { id: e._hash, by: e.author, legs: out, parties, balance, signed: [], status: 'open', at: e.at, expires_at: iso(ms(e.at) + days * DAY), loc: e.loc || null, ...(e.body.station ? { station: e.body.station } : {}) });
  return '';
}

function signRing(ctx, e) {
  const { S } = ctx;
  const r = S.rings?.get(e.body.ring);
  if (!r || e.other_parent !== r.id) return 'other_parent must be the ring';
  if (r.status !== 'open') return `ring is ${r.status}`;
  if (e.at > r.expires_at) { r.status = 'expired'; return 'ring expired'; }
  if (!r.parties.includes(e.author)) return 'not a party of this ring';
  if (r.signed.includes(e.author)) return 'already signed';
  r.signed.push(e.author);
  if (r.signed.length < r.parties.length) return '';
  // everyone agreed: check again (units may have moved since), then swap all legs at once
  const need = new Map();
  for (const l of r.legs) { const k = `${l.holding}|${l.from}`; need.set(k, (need.get(k) || 0) + l.units); }
  for (const [k, n] of need) { const [hid, from] = k.split('|'); const h = S.holdings.get(hid); if (!h || h.revoked || unitsOf(h, from) - reserved(S, hid, from) < n) { r.status = 'failed'; r.failed_at = e.at; return ''; } }
  for (const l of r.legs) moveUnits(S.holdings.get(l.holding), l.from, l.to, l.units);
  for (const l of r.legs) { const m = S.market.get(l.def); if (m) { m.month.units += l.units; m.month.total += l.value; } }
  r.status = 'done'; r.done_at = e.at;
  if (r.parties.length === 2) gwTradeObserved(ctx, { ...e, _hash: r.id }, r.legs);   // a packed deal measures a gateway resource
  // its Goods via its station: each giver drops them there, the station confirms, the receiver takes them home (QR)
  if (r.station) oweDeliveries(ctx, { ...e, _hash: r.id, type: 'ring' }, r.legs.map(l => ({ h: S.holdings.get(l.holding), units: l.units, from: l.from, to: l.to })), ms(e.at), { via: 'station', station: r.station });
  { const bal = new Map(r.balance.map(x => [x.party, x])); for (const l of r.legs) { const A = bal.get(l.from), B = bal.get(l.to); fairBarter(ctx, l.from, l.to, { ...e, _hash: r.id }, A.gives + B.gives, A.gets + B.gets); } }
  for (const p of r.parties) {
    const wl = S.wishes.get(p);
    for (const l of r.legs.filter(x => x.to === p)) if (wl?.has(l.def)) { const w = wl.get(l.def); w.units -= l.units; if (w.units <= 0) wl.delete(l.def); }
  }
  return '';
}

// Open rings (user 2026-12-09: "you put what you want and what you give and the others as well, and if the ring conditions
// got covered by a new participant the ring is bartered … everyone gets what he wants on a complicated barter. The one that
// closes the ring gets the trade rating bonus because he makes it possible"). A ring offer gives one voucher and wants one
// item. Each new one looks for a cycle of open ring offers through itself — each gives what the next one wants, every party
// within the barter tolerance — and when it finds one every voucher moves at once. No signatures: each party already said
// what it gives and what it wants. Deterministic: candidates in (at, id) order, the first fair cycle wins.
const ringOffersOpen = (S, at) => [...S.offers.values()].filter(o => o.ring && o.open && ms(o.expires_at) >= at)
  .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
function ringCanGive(S, o, units, at) {
  const h = S.holdings.get(o.holding);
  return !!h && !h.revoked && (h.gsp !== 'good' || h.minted) && o.open && ms(o.expires_at) >= at && o.units_left >= units && unitsOf(h, o.seller) >= units;
}
function ringFair(S, R, path) {
  const tol = (R.trade?.barter_tolerance_pct ?? R.speculation.tolerance_pct) / 100, val = (d) => S.market.get(d)?.value || 0;
  return path.every((P, i) => {
    const next = path[(i + 1) % path.length], gives = val(P.def) * next.want[0].units, gets = val(P.want[0].def) * P.want[0].units;
    return !gives || !gets || Math.abs(gives - gets) <= tol * Math.max(gives, gets);
  });
}
function closeOpenRing(ctx, e, N) {
  const { S, R, ratings } = ctx, at = ms(e.at), max = R.trade?.ring_max_legs || 6;
  const byWant = new Map();
  for (const o of ringOffersOpen(S, at)) if (o.id !== N.id) (byWant.get(o.want[0].def) || byWant.set(o.want[0].def, []).get(o.want[0].def)).push(o);
  let found = null, steps = 0;
  const path = [N], sellers = new Set([N.seller]);
  const dfs = () => {
    const last = path.at(-1);
    if (path.length >= 2 && last.def === N.want[0].def && ringCanGive(S, last, N.want[0].units, at) && ringFair(S, R, path)) { found = [...path]; return; }
    if (path.length >= max) return;
    for (const y of byWant.get(last.def) || []) {
      if (found || ++steps > 20000) return;   // bounded: a busy market cannot stall the fold
      if (sellers.has(y.seller) || !ringCanGive(S, last, y.want[0].units, at)) continue;
      path.push(y); sellers.add(y.seller); dfs(); path.pop(); sellers.delete(y.seller);
    }
  };
  dfs();
  if (!found) return false;
  const id = `${e._hash}:ring`, n = found.length, val = (d) => S.market.get(d)?.value || 0;
  const legs = found.map((P, i) => { const Q = found[(i + 1) % n], u = Q.want[0].units, h = S.holdings.get(P.holding); return { from: P.seller, to: Q.seller, holding: h.id, def: h.def.id, gsp: h.gsp, units: u, value: val(h.def.id) * u, offer: P.id }; });
  for (const l of legs) { moveUnits(S.holdings.get(l.holding), l.from, l.to, l.units); const m = S.market.get(l.def); if (m) { m.month.units += l.units; m.month.total += l.value; } }
  for (const [i, P] of found.entries()) { P.units_left -= legs[i].units; P.open = false; P.ring_done = id; }
  const parties = found.map(P => P.seller);
  const balance = parties.map(p => ({ party: p, gives: legs.filter(l => l.from === p).reduce((a, l) => a + l.value, 0), gets: legs.filter(l => l.to === p).reduce((a, l) => a + l.value, 0) }));
  (S.rings || (S.rings = new Map())).set(id, { id, by: e.author, closer: e.author, auto: true, legs, parties: [...parties].sort(), balance, signed: [...parties].sort(), status: 'done', at: e.at, done_at: e.at, expires_at: e.at, loc: e.loc || null });
  // each leg is a trade the two sides can rate once
  legs.forEach((l, i) => S.trades.set(`${id}:${i}`, { id: `${id}:${i}`, offer: l.offer, holding: l.holding, def: l.def, gsp: l.gsp, seller: l.from, buyer: l.to, units: l.units, price: 0, total: 0, fee: 0, value: l.value, at: e.at, loc: e.loc || null, rated: {}, ring: id, barter: [] }));
  { const bal = new Map(balance.map(x => [x.party, x])); for (const l of legs) { const A = bal.get(l.from), B = bal.get(l.to); fairBarter(ctx, l.from, l.to, { ...e, _hash: id }, A.gives + B.gives, A.gets + B.gets); } }
  for (const l of legs) wishGot(S, l.to, l.def, l.units, e.at);
  ratings.closer?.(e.author, { ring: id, parties: n });
  S.totals.rings_closed = (S.totals.rings_closed || 0) + 1;
  return true;
}
/** Open ring offers as the chains they already make, and what would close each: "someone who gives <want of the first>
 *  and wants <what the last gives>". For the Station tab. */
export function openRingChains(S, { limit = 20 } = {}) {
  const at = ms(S.as_of), max = S.rules.trade?.ring_max_legs || 6, open = ringOffersOpen(S, at);
  const byWant = new Map();
  for (const o of open) (byWant.get(o.want[0].def) || byWant.set(o.want[0].def, []).get(o.want[0].def)).push(o);
  const out = [], seen = new Set();
  for (const N of [...open].reverse()) {
    if (out.length >= limit) break;
    let best = [N], steps = 0;
    const path = [N], sellers = new Set([N.seller]);
    const dfs = () => {
      if (path.length > best.length) best = [...path];
      if (path.length >= max - 1) return;
      for (const y of byWant.get(path.at(-1).def) || []) {
        if (++steps > 2000) return;
        if (sellers.has(y.seller) || !ringCanGive(S, path.at(-1), y.want[0].units, at)) continue;
        path.push(y); sellers.add(y.seller); dfs(); path.pop(); sellers.delete(y.seller);
      }
    };
    dfs();
    const key = best.map(o => o.id).join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const last = best.at(-1);
    out.push({ offers: best.map((o, i) => ({ id: o.id, seller: o.seller, holding: o.holding, def: o.def, units: best[i + 1] ? best[i + 1].want[0].units : o.units_left, want: o.want[0], expires_at: o.expires_at })),
      missing: { give: N.want[0], want: { def: last.def, max_units: last.units_left } } });
  }
  return out;
}

// ---- governance -----------------------------------------------------------------------------------------------
const PROPOSAL_KINDS = ['pool_spend', 'rule_change', 'officer_election', 'officer_recall', 'militia_mandate', 'project_funding', 'monthly_package', 'text', 'gsp_template', 'capacity_increase'];
// rule_change may edit any numeric/boolean leaf of the rules except these (identity of the money, the founders, the
// vote scale); some leaves are bounded so a vote cannot switch governance off.
const RULE_PROTECTED = ['currency', 'start_pack.genesis', 'governance.genesis_officers', 'governance.vote_min', 'governance.vote_max'];
const RULE_BOUNDS = { 'trade.delivery_days': [0.1, 30], 'trade.delivery_max_days': [1, 60], 'trade.delivery_fail_days': [1, 365], 'ratings.late_delivery': [0, 10], 'ratings.point_value': [100, 1e8], 'ratings.max_points_per_event': [0, 100], 'governance.pass_pct': [50, 95], 'governance.min_votes': [3, 1e6], 'governance.default_days': [1, 60], 'speculation.fee_share': [0, 1],
  'speculation.tolerance_pct': [0, 100], 'reprice.weight': [0, 1], 'pools.central_share_pct': [0, 100], 'expiry.yellow_days': [1, 3650], 'expiry.expire_days': [2, 3650], 'vouchers.expire_days_short': [1, 3650], 'vouchers.expire_days_long': [1, 3650], 'vouchers.expire_days_lasting': [1, 36500], 'vouchers.keep_clock_rich': [1, 100], 'wealth.halving': [0.1, 100], 'trade.provider_premium': [0, 5], 'wealth.greedy_from': [1, 100],
  'governance.voting_power.min': [0.1, 1], 'governance.voting_power.max': [1, 10], 'start_pack.vouches_required': [1, 20], 'goods.attest_required': [0, 20] };
function ruleLeaf(R, p) {
  if (typeof p !== 'string' || !/^[a-z_]+(\.[a-z0-9_]+)+$/.test(p) || RULE_PROTECTED.some(x => p === x || p.startsWith(x + '.'))) return null;
  const keys = p.split('.');
  let o = R;
  for (const k of keys.slice(0, -1)) { if (!o || typeof o !== 'object' || !Object.prototype.hasOwnProperty.call(o, k)) return null; o = o[k]; }
  const k = keys.at(-1);
  return o && typeof o === 'object' && ['number', 'boolean'].includes(typeof o[k]) ? { o, k } : null;
}
function ruleValueProblem(R, p, v) {
  const leaf = ruleLeaf(R, p);
  if (!leaf) return `rule_change: ${p} is not a changeable rule`;
  if (typeof v !== typeof leaf.o[leaf.k] || (typeof v === 'number' && !(Number.isFinite(v) && v >= 0))) return 'rule_change: value must be the same type (numbers ≥ 0)';
  const b = RULE_BOUNDS[p];
  if (b && (v < b[0] || v > b[1])) return `rule_change: ${p} must stay within ${b[0]}..${b[1]}`;
  return '';
}

// ---- a project's plan in the ledger (user 2026-12-09: "I want the people to see the whole plan in the supply chain and
// the part that is currently in progress"): its lead signs the steps and what it needs (project_plan; signed again it is
// revised — a step of the same text keeps its status and history) and marks each step todo | in_progress | done with a
// note (project_step). Every node shows the plan on the project and in its supply chain, the current step first.
const STEP_STATUS = ['todo', 'in_progress', 'done'];
function leadProject(ctx, e) {
  const h = ctx.S.holdings.get(e.body.project);
  if (!h || h.revoked || h.gsp !== 'promise') return [null, 'no such project'];
  if (h.author !== e.author) return [null, 'only the project lead signs its plan'];
  return [h, ''];
}
// ---- the GSP life (user 2026-12-12): draft → preparation (its Radicle branch, a chat, open to people who meet
// requirements) → started (only its people make it and see it) → finished; a template once enough is made and all agree
function applyGspCreate(ctx, e) {
  const { S, catalog } = ctx, b = e.body, me = e.author;
  if (!member(ctx, me)) return 'only a member creates a GSP';
  const repo = GSP_KINDS[b.kind];
  if (!repo) return `gsp_create: kind ${Object.keys(GSP_KINDS).join(' | ')}`;
  if (typeof b.gsp !== 'string' || !GSP_ID.test(b.gsp)) return 'gsp_create: gsp is an id (a-z, 0-9, _)';
  if (S.gsps?.has(b.gsp)) return `gsp_create: the GSP ${b.gsp} exists already`;
  const text = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
  const title = text(b.title, 120);
  if (!title) return 'gsp_create: a title';
  if (typeof b.group !== 'string' || !/^[A-Za-z0-9 _-]{1,40}$/.test(b.group)) return 'gsp_create: a group';
  if (b.direction !== undefined && (typeof b.direction !== 'string' || !DIRECTION_RE.test(b.direction))) return 'gsp_create: direction is "Group/Direction"';
  let def = null;
  if (b.kind === 'good' || b.kind === 'service') {   // its own new definition, reserved in the ledger from now on
    if (b.define === undefined) return 'gsp_create: a new Good / Service comes with its definition (define)';
    const why = defineProblem(b.define, { def: { repo, id: b.define?.id } }, { catalog, S, by: me });
    if (why) return `gsp_create: ${why}`;
    if (b.define.id !== b.gsp) return 'gsp_create: gsp is its definition\'s id';
    if (S.new_defs?.has(`${repo}/${b.gsp}`)) return `gsp_create: ${b.gsp} is defined already`;
    def = normaliseDef(b.define, repo, hashOf(b.define));
    def.defined = { by: me, at: e.at, event: e._hash, gsp: b.gsp };
  } else if (b.kind === 'project') {
    if (!b.gsp.startsWith('prj_')) return 'gsp_create: a project GSP id starts with prj_';
    if (catalog.resolve({ repo: 'projects', id: b.gsp })) return 'gsp_create: that is a catalog project: pick another id';
    if (b.template !== undefined && catalog.resolve(b.template)?.gsp !== 'promise') return 'gsp_create: template is a project';
  } else return 'gsp_create: a machine (industry) GSP needs its definition first';
  const g = { id: b.gsp, kind: b.kind, repo, group: b.group, direction: b.direction || null, title, text: text(b.text, 2000), by: me, at: e.at, event: e._hash, phase: 'draft', phases: [{ phase: 'draft', at: e.at }],
    people: new Map([[me, { status: 'involved', role: 'creator', at: e.at }]]), open: null, def_id: def ? def.id : null, template: b.template || null,
    holdings: [], made: 0, notes: [], saved: null };
  (S.gsps || (S.gsps = new Map())).set(g.id, g);
  if (def) {
    (S.new_defs || (S.new_defs = new Map())).set(`${repo}/${def.id}`, def);
    for (const m of def.raw.infrastructure || []) (S.infra_requests || (S.infra_requests = [])).push({ def: def.id, for: def.name, name: m.name, text: m.text || '', by: me, at: e.at, sponsor: 'pool:global', event: e._hash });
  }
  return '';
}
function applyGspPeople(ctx, e) {
  const { S, ratings } = ctx, b = e.body, me = e.author, t = e.type;
  const g = S.gsps?.get(b.gsp);
  if (!g) return `${t}: no such GSP`;
  const creator = g.by === me;
  if (t === 'gsp_invite') {
    if (!creator) return 'gsp_invite: only its creator adds people';
    if (g.phase !== 'draft' && g.phase !== 'preparation') return `gsp_invite: the GSP is ${g.phase}`;
    if (!member(ctx, b.person)) return 'gsp_invite: a member';
    if (g.people.get(b.person)?.status === 'involved') return 'gsp_invite: already in it';
    g.people.set(b.person, { status: 'pending', at: e.at, by: me });
    S.notices.push({ to: b.person, kind: 'gsp_invite', gsp: g.id, by: me, at: e.at });
    return '';
  }
  if (t === 'gsp_join') {
    if (!member(ctx, me)) return 'gsp_join: a member';
    const p = g.people.get(me);
    if (p?.status === 'involved') return 'gsp_join: already in it';
    if (b.decline === true) { if (p?.status !== 'pending') return 'gsp_join: not invited'; g.people.delete(me); return ''; }
    if (g.phase === 'started' || g.phase === 'finished') return `gsp_join: the GSP is ${g.phase}`;
    if (p?.status !== 'pending') {   // not invited: an open GSP takes whoever meets its requirements
      const why = g.phase === 'preparation' ? openProblem(S, g, me, ratings.score(me)) : 'the GSP is a draft: ask its creator to add you';
      if (why) return `gsp_join: ${why}`;
    }
    g.people.set(me, { status: 'involved', at: e.at, ...(p ? { invited_by: p.by } : { joined_open: true }) });
    S.notices.push({ to: g.by, kind: 'gsp_join', gsp: g.id, by: me, at: e.at });
    return '';
  }
  // gsp_phase: its creator moves it on; preparation again changes who may join (open)
  if (!creator) return 'gsp_phase: only its creator moves it on';
  const ph = b.phase;
  if (ph === 'preparation' && g.phase === 'preparation') { /* the requirements only */ }
  else if (NEXT_PHASE[g.phase] !== ph) return `gsp_phase: ${g.phase} → ${NEXT_PHASE[g.phase] || '(finished)'}`;
  if (b.open !== undefined) {
    if (ph !== 'preparation') return 'gsp_phase: open only in preparation';
    if (b.open === null) g.open = null;
    else {
      const o = b.open, n = (x, max) => (x === undefined ? 0 : Number.isFinite(x) && x >= 0 && x <= max ? x : NaN);
      const open = { min_rating: n(o?.min_rating, 100), group_gsps: n(o?.group_gsps, 50), min_gsps: n(o?.min_gsps, 200) };
      if (Object.values(open).some(Number.isNaN)) return 'gsp_phase: open { min_rating 0..100, group_gsps 0..50, min_gsps 0..200 }';
      g.open = { ...open, at: e.at };
    }
  }
  if (b.head !== undefined) { if (!/^[a-f0-9]{40}$/.test(String(b.head))) return 'gsp_phase: head is a commit id'; g.head = b.head; }
  if (ph !== g.phase) {
    g.phase = ph; g.phases.push({ phase: ph, at: e.at });
    for (const [id, p] of g.people) if (p.status === 'pending' && ph === 'started') g.people.delete(id);   // the invitations end when it starts
    for (const [id, p] of g.people) if (p.status === 'involved' && id !== me) S.notices.push({ to: id, kind: 'gsp_phase', gsp: g.id, phase: ph, at: e.at });
  }
  return '';
}
// a permanent chat note (user 2026-12-13: the "permanent" option): on the ledger, public; the everyday chat is off it
function applyGspNote(ctx, e) {
  const { S } = ctx, b = e.body, me = e.author;
  if (!member(ctx, me)) return 'gsp_note: a member';
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 1000) : '';
  if (!text) return 'gsp_note: a text';
  if ((b.gsp === undefined) === (b.to === undefined)) return 'gsp_note: to a GSP (gsp) or to a person (to)';
  const note = { id: e._hash, from: me, text, at: e.at, ...(b.gsp !== undefined ? { gsp: b.gsp } : { to: b.to }) };
  if (b.gsp !== undefined) {
    const g = S.gsps?.get(b.gsp);
    if (!g) return 'gsp_note: no such GSP';
    if (!g.people.has(me)) return 'gsp_note: only its people write in a GSP';
    if (g.phase === 'draft') return 'gsp_note: the chat opens in preparation';
    g.notes.push(note);
  } else {
    if (!member(ctx, b.to) || b.to === me) return 'gsp_note: to another member';
    // to an officer about something that needs attending (user 2026-12-16): marked with the office they hold
    if (b.officer !== undefined) {
      const role = String(b.officer);
      if (role === 'genesis_officer' ? !ctx.R.governance.genesis_officers.includes(b.to) : !electedOfficers(S, role, regionOf(ctx, e, b.to), e.at).includes(b.to) && !S.officers.some(o => o.person === b.to && o.role === role && o.from <= e.at && e.at <= o.until)) return `gsp_note: ${b.to.slice(0, 12)} is not a ${role.replace(/_/g, ' ')} now`;
      note.officer = role;
      if (typeof b.about === 'string' && b.about.length <= 100) note.about = b.about;
    }
    (S.notes || (S.notes = [])).push(note);
  }
  return '';
}

function applyProjectPlan(ctx, e) {
  const [h, why] = leadProject(ctx, e);
  if (why) return `project_plan: ${why}`;
  const b = e.body, text = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
  if (!Array.isArray(b.steps) || !b.steps.length || b.steps.length > 16) return 'project_plan: steps 1..16';
  const steps = b.steps.map(s => text(s, 160));
  if (steps.some(s => !s) || new Set(steps).size !== steps.length) return 'project_plan: each step a text, no two the same';
  if (b.needs !== undefined && (!Array.isArray(b.needs) || b.needs.length > 16)) return 'project_plan: needs 0..16';
  const needs = (b.needs || []).map(n => ({ what: text(n?.what, 120), kind: /^[a-z_]{1,20}$/.test(n?.kind || '') ? n.kind : 'information', ...(text(n?.why, 160) ? { why: text(n.why, 160) } : {}) }));
  if (needs.some(n => !n.what)) return 'project_plan: each need has what';
  // the project's own recipe, for a product the catalog does not have (user 2026-12-11): kept with the project, never in
  // the catalog; a revision without one keeps the last, recipe: null drops it
  let recipe = h.plan?.recipe || null;
  if (b.recipe === null) recipe = null;
  else if (b.recipe !== undefined) { const r = normRecipe(b.recipe); if (r.error) return `project_plan: ${r.error}`; recipe = r.recipe; }
  const old = h.plan?.steps || [];
  const rev = (h.plan?.rev || 0) + 1;
  h.plan = { rev, at: e.at, event: e._hash, goal: text(b.goal, 300), needs, ...(recipe ? { recipe } : {}), revs: [...(h.plan?.revs || []), { rev, at: e.at, event: e._hash, steps: steps.length }],
    steps: steps.map(t => old.find(s => s.text === t) || { text: t, status: 'todo', history: [] }) };
  return '';
}
function applyProjectStep(ctx, e) {
  const [h, why] = leadProject(ctx, e);
  if (why) return `project_step: ${why}`;
  const b = e.body, s = h.plan?.steps?.[b.step];
  if (!h.plan) return 'project_step: the project has no plan yet (project_plan)';
  if (!Number.isInteger(b.step) || !s) return `project_step: step 0..${h.plan.steps.length - 1}`;
  if (!STEP_STATUS.includes(b.status)) return `project_step: status ${STEP_STATUS.join(' | ')}`;
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
  if (b.status === s.status && !note) return `project_step: the step is ${s.status} already`;
  s.status = b.status;
  if (b.status === 'in_progress' && !s.started_at) s.started_at = e.at;
  if (b.status === 'done') s.done_at = e.at; else delete s.done_at;
  s.history.push({ status: b.status, at: e.at, event: e._hash, ...(note ? { note } : {}) });
  return '';
}
/** Finished projects as templates (user 2026-12-09: "When I complete the project it should be saved as template"): a
 *  project delivered, or with every step of its plan done, lends its plan, shares and what a share asked to the next one
 *  like it. Derived from the ledger, so every node lists the same. → [{ id: 'saved:<project>', project, base, name, … }] */
export function projectTemplates(S) {
  const out = [];
  for (const h of S.holdings.values()) {
    if (h.gsp !== 'promise' || h.revoked || !h.plan?.steps?.length) continue;
    if (h.gsp_of && !S.gsps?.get(h.gsp_of)?.saved) continue;   // a GSP's project: once its people agreed to save it
    const allDone = h.plan.steps.every(s => s.status === 'done');
    if (!allDone && !h.fulfilled) continue;
    const o = [...S.offers.values()].filter(x => x.holding === h.id && x.seller === h.author).sort((a, b) => (a.at < b.at ? -1 : 1))[0];
    const doneAt = h.plan.steps.reduce((m, s) => (s.done_at && s.done_at > m ? s.done_at : m), '') || null;
    out.push({ id: `saved:${h.id}`, project: h.id, base: { repo: h.def.repo, id: h.def.id }, name: h.title, lead: h.author, region: h.region || null,
      shares: h.units, steps: h.plan.steps.map(s => s.text), needs: h.plan.needs || [], goal: h.plan.goal || '',
      asks: (o?.want || []).map(w => ({ def: w.def, units: w.units })), per: o?.per || 1, done_at: h.fulfilled || doneAt, delivered: !!h.fulfilled });
  }
  return out.sort((a, b) => (String(a.done_at) < String(b.done_at) ? 1 : -1));
}

/** A project's plan as shown: each step with its status, the current one (in progress, else the first to do). */
export function projectPlanView(h) {
  const p = h?.plan;
  if (!p) return null;
  const steps = p.steps.map((s, i) => ({ i, text: s.text, status: s.status, started_at: s.started_at || null, done_at: s.done_at || null, note: s.history.at(-1)?.note || null, history: s.history }));
  const cur = steps.find(s => s.status === 'in_progress') || steps.find(s => s.status === 'todo') || null;
  return { rev: p.rev, at: p.at, goal: p.goal, needs: p.needs, ...(p.recipe ? { recipe: p.recipe } : {}), steps, current: cur ? cur.i : null, done: steps.filter(s => s.status === 'done').length };
}

/** Every rule a rule_change may set: [{ path, value, bounds? }] (numbers and booleans, the protected ones left out). */
export function changeableRules(R) {
  const out = [];
  const walk = (o, pre) => { for (const [k, v] of Object.entries(o || {})) { const p = pre ? `${pre}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, p);
    else if (pre && ruleLeaf(R, p)) out.push({ path: p, value: v, ...(RULE_BOUNDS[p] ? { bounds: RULE_BOUNDS[p] } : {}) }); } };
  walk(R, '');
  return out;
}
/** The checks of a proposal body that need no signer (a draft is checked before it is shown): kind, rule_change, monthly_package. */
export function proposalProblem(S, catalog, b) {
  if (!b || !PROPOSAL_KINDS.includes(b.kind)) return `proposal kind must be one of ${PROPOSAL_KINDS.join(', ')}`;
  if (b.kind === 'rule_change') return ruleValueProblem(S.rules, b.path, b.value);
  if (b.kind === 'monthly_package') return packageProblem({ S, R: S.rules, catalog }, b.items);
  return '';
}

function applyProposal(ctx, e) {
  const { S, R } = ctx;
  const b = e.body;
  if (!member(ctx, e.author)) return 'only a member proposes';
  if (!PROPOSAL_KINDS.includes(b.kind)) return `proposal kind must be one of ${PROPOSAL_KINDS.join(', ')}`;
  if ((b.kind === 'pool_spend' || b.kind === 'project_funding') && barter(R)) {
    // barter: the pool spends vouchers it was given (infrastructure participation, goods for a project …)
    const ph = ctx.S.holdings.get(b.holding);
    if (!ph || !Number.isInteger(b.units) || b.units < 1 || !(owner(ctx, b.to) || ctx.S.holdings.has(b.to))) return 'pool_spend needs holding, units and a member/group recipient';
  } else if ((b.kind === 'pool_spend' || b.kind === 'project_funding') && !(Number.isInteger(b.amount) && b.amount > 0 && (owner(ctx, b.to) || ctx.S.holdings.has(b.to)))) return 'pool_spend needs amount and a member/group recipient';
  const OR = officerRules(R);
  if (b.kind === 'officer_election' && b.new_role !== undefined) {
    // a new kind of officer (user 2026-12-18: "an option to elect a new kind of officer"): its name and mandate, and
    // the first one to hold it; passed, the kind exists from then on (in the region, or everywhere for global)
    if (!OR) return 'new kinds of officer come with the rules 1.5.0';
    const nm = String(b.new_role || '').trim();
    if (nm.length < 3 || nm.length > 40) return 'a new kind of officer needs a name (3..40 characters)';
    if (b.role !== roleSlug(nm)) return `its role is ${roleSlug(nm)}`;
    if (officerRole(S, b.role, 'global') || OFFICER_ROLES.includes(b.role) || b.role === 'genesis_officer') return `there is a ${b.role.replace(/_/g, ' ')} already`;
    const md = String(b.mandate || '').trim();
    if (md.length < 10) return 'a new kind of officer needs its mandate (what they attend to, 10..500 characters)';
    if (!ID_RE.test(b.person)) return 'officer_election needs role and person';
  } else if (b.kind === 'officer_election' && !(knownRole(S, b.role, b.region || regionOf(ctx, e)) && ID_RE.test(b.person))) return 'officer_election needs role and person';
  if (OR && b.kind === 'officer_election' && b.days !== undefined && !(Number.isInteger(b.days) && b.days >= (OR.term_min_days ?? 30) && b.days <= (OR.term_max_days ?? 365))) return `an officer's term is ${OR.term_min_days ?? 30}..${OR.term_max_days ?? 365} days`;
  if (b.kind === 'officer_recall') {
    if (!(knownRole(S, b.role, b.region || regionOf(ctx, e)) && ID_RE.test(b.person))) return 'officer_recall needs role and person';
    if (!electedOfficers(S, b.role, b.region || regionOf(ctx, e), e.at).includes(b.person)) return 'officer_recall: not an officer of that role in the region now';
  }
  if (OR?.militia_by_district_officer && b.kind === 'militia_mandate') {
    const dist = electedOfficers(S, 'district_officer', b.region || regionOf(ctx, e), e.at);
    if (dist.length && !dist.includes(e.author)) return 'a militia mandate is convened by the district officer of the region';
  }
  // A proposal about a definition (infrastructure …) obeys that definition's own governance when it is stricter.
  let def = null;
  if (b.def !== undefined) { def = ctx.catalog.resolve(b.def); if (!def) return 'unknown def'; }
  else if (b.kind === 'militia_mandate') def = ctx.catalog.list?.('infrastructure').find(d => d.raw?.governance?.proposal === 'militia_mandate') || null;
  if (b.kind === 'capacity_increase' && !def) return 'capacity_increase needs def (the item short of capacity)';
  const gov = def?.raw?.governance || {};
  const maxDays = Math.min(30, Number(gov.max_days) || 30);
  if (b.kind === 'militia_mandate' && !(Number.isFinite(b.days) && b.days > 0 && b.days <= maxDays)) return `a militia mandate is temporary: 1..${maxDays} days`;
  if (b.kind === 'rule_change') { const why = ruleValueProblem(R, b.path, b.value); if (why) return why; }
  if (b.kind === 'monthly_package') { const why = packageProblem(ctx, b.items); if (why) return why; }
  // save a GSP as a template (user 2026-12-12: "once a threshold of GSP produces goods … it can be saved as template …
  // (if the GSP creators voted as Agree)"): its people vote; it passes once every one of them agreed
  if (b.kind === 'gsp_template') {
    const g = S.gsps?.get(b.gsp);
    if (!g) return 'gsp_template: no such GSP';
    if (!isIn(g, e.author)) return 'gsp_template: only its people propose it';
    if (g.saved) return 'gsp_template: saved already';
    if ([...S.proposals.values()].some(p => p.kind === 'gsp_template' && p.body.gsp === g.id && p.status === 'open')) return 'gsp_template: a vote on it is open';
    if (!templateReady(S, g)) return g.kind === 'project' ? 'gsp_template: once the project delivered' : `gsp_template: once ${R.gsp?.template_units ?? 10} are made (${g.made} so far)`;
  }
  const days = Number.isFinite(b.vote_days) && b.vote_days > 0 ? Math.min(b.vote_days, 60) : R.governance.default_days;
  S.proposals.set(e._hash, { id: e._hash, author: e.author, kind: b.kind, body: b, region: b.region || regionOf(ctx, e), at: e.at, closes_at: iso(ms(e.at) + days * DAY), votes: new Map(), status: 'open',
    ...(def ? { def: def.id } : {}), ...(b.kind === 'capacity_increase' ? { target: `def:${def.repo}/${def.id}` } : {}), ...(gov.min_votes > R.governance.min_votes ? { min_votes: gov.min_votes } : {}) });
  return '';
}

export function tally(p, G) {
  const votes = [...p.votes.values()];
  const n = votes.length;
  const wsum = votes.reduce((a, v) => a + v.power, 0);
  const wpos = votes.filter(v => v.value > 0).reduce((a, v) => a + v.power, 0);
  const mean = n ? votes.reduce((a, v) => a + v.value, 0) / n : 0;
  const positive_pct = wsum ? (100 * wpos) / wsum : 0;
  const verdict = n < Math.max(G.min_votes, p.min_votes || 0) ? 'not_enough_votes' : mean <= G.rework_mean ? 'rework' : positive_pct > G.pass_pct ? 'passed' : 'rejected';
  return { n, mean: Math.round(mean * 100) / 100, positive_pct: Math.round(positive_pct * 10) / 10, verdict };
}

/** Every one of a GSP's people agreed (the proposer by proposing): saved as a template; a no ends the vote. */
function gspTemplateVote(S, p, g, at) {
  const people = [...g.people].filter(([, x]) => x.status === 'involved').map(([id]) => id).filter(id => id !== p.author);
  if ([...p.votes.values()].some(v => v.value <= 0)) { p.status = 'rejected'; p.tally = { verdict: 'rejected', n: p.votes.size }; return; }
  if (!people.every(id => p.votes.get(id)?.value > 0)) return;
  p.status = 'passed'; p.tally = { verdict: 'passed', n: p.votes.size };
  g.saved = { at, proposal: p.id };
  const d = g.def_id && S.new_defs?.get(`${g.repo}/${g.def_id}`);
  if (d) d.template = { at, gsp: g.id };
}
function closeProposal(ctx, p, at) {
  const { S, R } = ctx;
  if (p.kind === 'gsp_template') { if (p.status !== 'open') return; const g = S.gsps?.get(p.body.gsp); if (g) gspTemplateVote(S, p, g, iso(at)); if (p.status === 'open') { p.status = 'not_enough_votes'; p.tally = { verdict: 'not_enough_votes', n: p.votes.size }; } return; }
  p.tally = tally(p, R.governance);
  p.status = p.tally.verdict;
  if (p.status !== 'passed') return;
  const b = p.body;
  if (p.author !== 'ledger') ctx.ratings.bump(p.author, 'governance', ratingConfig(R).governance.proposal_passed, `my proposal passed: “${b.title || b.kind.replace(/_/g, ' ')}”`, { proposal: p.id });
  if (b.kind === 'pool_spend' || b.kind === 'project_funding') {
    const to = S.holdings.has(b.to) ? S.holdings.get(b.to).author : b.to;
    if (barter(R)) {
      const ph = S.holdings.get(b.holding);
      const from = [POOL(p.region), POOL('global')].find(pl => unitsOf(ph, pl) >= b.units);
      p.paid = !!from;
      if (from) { takeFromPool(ctx, ph, from, to, b.units, at, `pool:${p.id}`); ctx.ratings.bump(to, 'common_good', 2, `runs a common-pool project: “${b.title || b.kind.replace(/_/g, ' ')}”`, { proposal: p.id }); }
      return;
    }
    p.paid = pay(ctx, POOL(p.region), to, b.amount, at, `pool:${p.id}`) || pay(ctx, POOL('global'), to, b.amount, at, `pool:${p.id}:central`);
    if (p.paid) ctx.ratings.bump(to, 'common_good', 2, `runs a common-pool project: “${b.title || b.kind.replace(/_/g, ' ')}”`, { proposal: p.id });
  } else if (b.kind === 'officer_election') {
    const OR = officerRules(R);
    const person = b.vacancy ? vacancyWinner(p) : b.person;
    if (!person) { p.status = 'no_candidate'; return; }
    if (b.new_role !== undefined) (S.officer_roles || (S.officer_roles = new Map())).set(b.role, { role: b.role, name: String(b.new_role).trim(), mandate: String(b.mandate).trim().slice(0, 500), region: p.region, from: iso(at), proposal: p.id });
    if (b.vacancy) p.elected = person;
    const mandate = String(b.mandate || '').trim().slice(0, 500) || officerRole(S, b.role, p.region)?.mandate || OR?.mandates?.[b.role] || '';
    S.officers.push({ role: b.role, person, region: p.region, from: iso(at), until: iso(at + (Number(b.days) || (OR ? OR.term_days ?? 180 : 365)) * DAY), proposal: p.id, ...(mandate ? { mandate } : {}) });
    ctx.ratings.bump(person, 'governance', ratingConfig(R).governance.officer_elected, `elected ${b.role.replace(/_/g, ' ')}`, { proposal: p.id });
  } else if (b.kind === 'officer_recall') {
    // the region takes the office back: the term ends now
    for (const o of S.officers) if (o.role === b.role && o.person === b.person && (o.region === p.region || o.region === 'global') && o.from <= iso(at) && iso(at) <= o.until) { o.until = iso(at); o.recalled = p.id; }
  } else if (b.kind === 'militia_mandate' && officerRules(R) && !officerRules(R).militia_renewable && S.mandates.some(m => m.region === p.region && m.until > iso(at))) {
    p.status = 'refused'; p.why = 'a militia mandate is running in the region: it is not renewed (it ends by itself, then a new vote)';
  } else if (b.kind === 'militia_mandate') {
    // §6 / discussion 1.4: a very temporary, voted authorisation — recorded, visible to all, expires by itself.
    S.mandates.push({ region: p.region, purpose: String(b.purpose || ''), from: iso(at), until: iso(at + b.days * DAY), proposal: p.id });
  } else if (b.kind === 'capacity_increase') {
    // the shortage call: the item is P1 for call_days (its priority marker), then everyone's symbols again
    const C = capacityRules(R) || { call_days: 90 };
    (S.capacity_calls || (S.capacity_calls = new Map())).set(p.target, { from: iso(at), until: iso(at + C.call_days * DAY), proposal: p.id, def: p.def });
  } else if (b.kind === 'monthly_package') {
    // from the next month close on, every member of the region receives this package
    (S.packages || (S.packages = new Map())).set(p.region, { items: b.items.map(normItem), from: iso(at), proposal: p.id });
  } else if (b.kind === 'rule_change') {
    // Applied from this moment on, for every peer alike (re-checked: an earlier change may have moved a bound).
    const why = ruleValueProblem(R, b.path, b.value);
    const leaf = !why && ruleLeaf(R, b.path);
    (S.rule_changes || (S.rule_changes = [])).push({ path: b.path, value: b.value, old: leaf ? leaf.o[leaf.k] : null, from: iso(at), proposal: p.id, applied: !why, ...(why ? { why } : {}) });
    if (leaf) leaf.o[leaf.k] = b.value;
  }
}

// ---- capacity (user 2026-12-16: "When a depletion is under 20% a shortage increasing capacity priority is triggered as
// vote"): each provisioned item's capacity (its live units with every holder, the pools too), what was used of it in the
// last window_days (redeemed, burned into a product) and its monthly reserve = capacity / (capacity + used) %. Once a
// day, an Infrastructure or Industry item (or any item with priority symbols) whose reserve fell under reserve_below_pct
// gets a capacity_increase vote opened by the ledger itself (max_open at a time, cooldown_days after the last one on it);
// if it passes, the item is P1 for call_days (its priority marker shows the shortage). rules governance.capacity
// (1.5.0 on; without it: no watch).
const capacityRules = (R) => (R.governance?.capacity ? { reserve_below_pct: 20, window_days: 30, min_units: 5, vote_days: 14, cooldown_days: 30, call_days: 90, max_open: 5, ...R.governance.capacity } : null);
const CAP_CACHE = new WeakMap();
/** Every item's capacity at atMs (default: as of the fold): Map 'repo/id' → { repo, id, name, kind, capacity, used, reserve_pct }. */
export function capacityStats(S, atMs = null, windowDays = null) {
  const cached = atMs === null;   // the folded state (the views); inside the fold it is recomputed each day
  if (cached && CAP_CACHE.has(S)) return CAP_CACHE.get(S);
  const at = atMs ?? ms(S.as_of), W = (windowDays ?? capacityRules(S.rules)?.window_days ?? 30) * DAY, since = iso(at - W), now = iso(at);
  const out = new Map(), byHolding = new Map();
  const it = (h) => { const k = `${h.def.repo}/${h.def.id}`; return out.get(k) || out.set(k, { repo: h.def.repo, id: h.def.id, name: h.def.name || h.title, kind: kindOf({ ...h.def, gsp: h.def.gsp || h.gsp }), capacity: 0, used: 0, reserve_pct: null }).get(k); };
  for (const h of S.holdings.values()) {
    if (h.revoked || h.obligation || h.at > now) continue;   // an obligation is burned by doing the work: no reserve
    byHolding.set(h.id, h);
    const x = it(h);
    x.capacity += outstanding(h);
    for (const u of h.used_in || []) if (u.at >= since && u.at <= now) x.used += u.units;
  }
  for (const r of S.redemptions || []) { if (r.at < since || r.at > now) continue; const h = byHolding.get(r.holding); if (h) it(h).used += r.units; }
  for (const x of out.values()) x.reserve_pct = x.capacity + x.used > 0 ? Math.round((1000 * x.capacity) / (x.capacity + x.used)) / 10 : null;
  if (cached) CAP_CACHE.set(S, out);
  return out;
}
/** The items the watch looks at: Infrastructure and Industry ones, and any with priority symbols on it. */
const capacityWatched = (S, x) => x.repo === 'industry' || x.repo === 'infrastructure' || (S.priorities?.get(`def:${x.repo}/${x.id}`)?.size || 0) > 0;
/** The shortages now: the watched items under the reserve line that were used (lowest reserve first). */
export function capacityShortages(S, atMs = null) {
  const C = capacityRules(S.rules) || { reserve_below_pct: 20, min_units: 5 };
  return [...capacityStats(S, atMs, C.window_days).values()]
    .filter(x => capacityWatched(S, x) && x.used > 0 && x.capacity + x.used >= C.min_units && x.reserve_pct < C.reserve_below_pct)
    .sort((a, b) => a.reserve_pct - b.reserve_pct || b.used - a.used || (a.id < b.id ? -1 : 1));
}
/**
 * Next month's capacity by priority (user 2026-12-18: "the next month to produce this with the capacity depending on the
 * Priority and the middle arithmetic of other priorities (if all are 5 then the capacity will be the same)"):
 * plan = this month's capacity (left + used in the window) × its priority ÷ the arithmetic mean of the other prioritised
 * items' priorities on the same side (Infrastructure, or Industry with the goods, services and projects). No priority on
 * it, or none on the others: × 1. A passed shortage vote (P1) counts as 5.
 */
export function capacityPlan(S, atMs = null) {
  const caps = capacityStats(S, atMs), sideOf = (repo) => (repo === 'infrastructure' ? 'infrastructure' : 'industry');
  const prio = new Map();
  for (const k of caps.keys()) {
    const v = priorityView(S, `def:${k}`);
    if (v.shortage) prio.set(k, 5); else if (v.people) prio.set(k, v.avg);
  }
  const sum = new Map(), n = new Map();
  for (const [k, p] of prio) { const s = sideOf(k.split('/')[0]); sum.set(s, (sum.get(s) || 0) + p); n.set(s, (n.get(s) || 0) + 1); }
  const out = new Map();
  for (const [k, x] of caps) {
    const s = sideOf(x.repo), p = prio.get(k), others = (n.get(s) || 0) - (p != null ? 1 : 0);
    const mean = others > 0 ? ((sum.get(s) || 0) - (p ?? 0)) / others : null;
    const factor = p != null && mean ? Math.round((100 * p) / mean) / 100 : 1, base = x.capacity + x.used;
    out.set(k, { base, priority: p ?? null, others_mean: mean == null ? null : Math.round(mean * 100) / 100, factor, plan: Math.round(base * factor) });
  }
  return out;
}
function capacityWatch(ctx, at) {
  const { S, R } = ctx, C = capacityRules(R);
  if (!C) return;
  const all = [...S.proposals.values()].filter(p => p.kind === 'capacity_increase');
  let open = all.filter(p => p.status === 'open').length;
  if (open >= C.max_open) return;
  for (const x of capacityShortages(S, at)) {
    if (open >= C.max_open) break;
    const target = `def:${x.repo}/${x.id}`;
    if (all.some(p => p.target === target && (p.status === 'open' || ms(p.closes_at) + C.cooldown_days * DAY > at))) continue;
    const call = S.capacity_calls?.get(target);
    if (call && ms(call.until) > at) continue;
    const id = sha256Hex(`capacity_increase|${target}|${iso(at)}`), pv = priorityView(S, target);
    S.proposals.set(id, { id, author: 'ledger', kind: 'capacity_increase', region: 'global', at: iso(at), closes_at: iso(at + C.vote_days * DAY), votes: new Map(), status: 'open', def: x.id, target,
      body: { kind: 'capacity_increase', auto: true, def: { repo: x.repo, id: x.id }, name: x.name, item_kind: x.kind, capacity: x.capacity, used: x.used, reserve_pct: x.reserve_pct, window_days: C.window_days, ...(pv.marker ? { priority: pv.marker } : {}),
        title: `Shortage: ${x.name} at ${x.reserve_pct} % of its monthly reserve — raise its capacity to P1?`,
        text: `${x.capacity} left, ${x.used} used in the last ${C.window_days} days (the line is ${C.reserve_below_pct} %). If it passes, ${x.name} is P1 for ${C.call_days} days: the Infrastructure and Industry lists, the pools and the 8B's proposals put more of it first.` } });
    open++;
  }
}

// ---- officers: exception-only (user 2026-12-16: "all officers operate on an Exception-Only (Escalation) Model … Officers
// never touch routine transactions — their keys only unlock elevated permissions when an explicit trigger event (a
// dispute flag, equivocation proof …) occurs"). rules governance.officers (1.5.0 on; before it: one officer resolves,
// genesis officers everywhere, as it was):
//   a dispute (opened by a member, or by the ledger for an equivocation) gets a jury drawn from its region's elected
//   dispute officers (jury_size, by the dispute's hash: anyone can recompute it); quorum of them agreeing decides it —
//   no single key voids, revokes or refunds; genesis officers judge only where no dispute officer is elected (sunset);
//   officer terms are bounded and can be recalled; a militia mandate is not renewed while one runs, and once a district
//   officer is elected it is the one who convenes it.
const officerRules = (R) => R.governance?.officers || null;
// Feedback on officers (user 2026-12-16: "add an option to put a rating on the officer as feedback … If the rating of the
// officer drops under 50% the voting for new officer is triggered"): members rate an officer's term 1..5 stars (again =
// changed; the latest counts), the score is the stars' mean with a prior (3 stars, prior_weight), as % from 1★ = 0 to
// 5★ = 100 (3★ = 50 %). Below recall_below_pct with at least min_raters, the ledger opens an officer_recall vote by itself
// (one at a time, cooldown_days after the last one closed); if it passes the office is vacant and the region elects anew.
const feedbackRules = (R) => ({ prior_stars: 3, prior_weight: 3, min_raters: 3, recall_below_pct: 50, vote_days: 14, cooldown_days: 30, ...(officerRules(R)?.feedback || {}) });
/** The term an officer serves: an elected one (its election proposal id) or a genesis officer ('genesis:<id>'). */
export function officerTerm(S, id, atIso) {
  if (typeof id !== 'string') return null;
  if (id.startsWith('genesis:')) { const p = id.slice(8); return S.rules.governance.genesis_officers.includes(p) ? { id, person: p, role: 'genesis_officer', region: 'global', genesis: true } : null; }
  const o = S.officers.find(x => x.proposal === id);
  return o && (!atIso || (o.from <= atIso && atIso <= o.until)) ? { ...o, id } : null;
}
/** The feedback score of a term: { n, mean, pct } (pct with the prior; n = raters). */
export function officerScore(S, id) {
  const F = feedbackRules(S.rules), m = S.officer_feedback?.get(id);
  const stars = m ? [...m.values()].map(x => x.stars) : [];
  const mean = (stars.reduce((a, s) => a + s, 0) + F.prior_stars * F.prior_weight) / (stars.length + F.prior_weight);
  return { n: stars.length, mean: Math.round(mean * 100) / 100, pct: Math.round(((mean - 1) / 4) * 1000) / 10 };
}
function applyOfficerRate(ctx, e) {
  const { S, R } = ctx, b = e.body, me = e.author;
  if (!officerRules(R)) return 'no such trade';   // the rules before 1.5.0: a rate is a trade's
  if (!member(ctx, me)) return 'only a member rates an officer';
  const t = officerTerm(S, b.trade, e.at);
  if (!t) return 'no such officer in office (trade: the term — its election proposal, or genesis:<id>)';
  if (t.person === me) return 'an officer does not rate themselves';
  if (!Number.isInteger(b.stars) || b.stars < 1 || b.stars > 5) return 'stars 1..5';
  const m = (S.officer_feedback || (S.officer_feedback = new Map())).get(t.id) || S.officer_feedback.set(t.id, new Map()).get(t.id);
  m.set(me, { stars: b.stars, comment: String(b.comment || '').slice(0, 300), at: e.at });
  // under the line: the region votes on it (an elected officer; a genesis officer goes when the region elects its own)
  const F = feedbackRules(R), sc = officerScore(S, t.id);
  if (t.genesis || sc.n < F.min_raters || sc.pct >= F.recall_below_pct) return '';
  const past = [...S.proposals.values()].filter(p => p.kind === 'officer_recall' && p.body.auto && p.body.term === t.id);
  if (past.some(p => p.status === 'open') || past.some(p => ms(p.closes_at) + F.cooldown_days * DAY > ms(e.at))) return '';
  const id = sha256Hex(`officer_recall|${t.id}|${e._hash}`);
  S.proposals.set(id, { id, author: 'ledger', kind: 'officer_recall', region: t.region, at: e.at, closes_at: iso(ms(e.at) + F.vote_days * DAY), votes: new Map(), status: 'open',
    body: { kind: 'officer_recall', auto: true, term: t.id, role: t.role, person: t.person, region: t.region, score: sc, title: `feedback ${sc.pct} % (${sc.n} ratings): recall this ${t.role.replace(/_/g, ' ')} and elect a new one?` } });
  return '';
}
/** The built-in kinds of elected officer; the regions add their own (officer_election with new_role). */
const OFFICER_ROLES = ['dispute_officer', 'district_officer'];
export const roleSlug = (name) => { const s = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40); return /_officer$/.test(s) ? s : `${s}_officer`; };
/** A kind of officer the members made (its name, mandate), known in its region or everywhere (global). */
const officerRole = (S, role, region) => { const r = S.officer_roles?.get(role); return r && (r.region === 'global' || r.region === region || region === 'global') ? r : null; };
const knownRole = (S, role, region) => OFFICER_ROLES.includes(role) || !!officerRole(S, role, region);
/** Every kind of elected officer (the built-in ones, then the members'), with its mandate. */
export function officerRoles(S) {
  const M = S.rules.governance?.officers?.mandates || {};
  return [...OFFICER_ROLES.map(role => ({ role, name: role.replace(/_/g, ' '), mandate: M[role] || '', region: 'global', builtin: true })), ...(S.officer_roles?.values() || [])];
}
/** A vacancy election's winner: the candidate with the most yes (by their values), ties to the one named first. */
function vacancyWinner(p) {
  const sum = new Map(), first = new Map();
  for (const v of [...p.votes.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) if (v.value > 0 && v.candidate) { sum.set(v.candidate, (sum.get(v.candidate) || 0) + v.value); if (!first.has(v.candidate)) first.set(v.candidate, first.size); }
  return [...sum].sort((a, b) => b[1] - a[1] || first.get(a[0]) - first.get(b[0]))[0]?.[0] || null;
}
// No officer of a kind elected in a region (user 2026-12-18: "when no officer is elected start a vote"): once a day the
// ledger opens an election for it there — the region's best-rated members suggested as candidates, a yes names who —
// for a region with min_members members; after one closes without an officer, cooldown_days before the next.
const vacancyRules = (R) => { const O = officerRules(R); return O?.vacancy ? { min_members: 3, candidates: 3, vote_days: 14, cooldown_days: 30, max_open: 12, ...O.vacancy } : null; };
function officerVacancy(ctx, at) {
  const { S, R } = ctx, V = vacancyRules(R);
  if (!V) return;
  const now = iso(at), elections = [...S.proposals.values()].filter(p => p.kind === 'officer_election');
  let open = elections.filter(p => p.status === 'open' && p.body.vacancy).length;
  if (open >= V.max_open) return;
  const byRegion = new Map();
  for (const id of S.persons.keys()) if (member(ctx, id)) { const r = R.pools.regional ? regionOf(ctx, null, id) : 'global'; (byRegion.get(r) || byRegion.set(r, []).get(r)).push(id); }
  for (const region of [...byRegion.keys()].sort()) {
    const people = byRegion.get(region);
    if (people.length < V.min_members) continue;
    for (const r of officerRoles(S).filter(x => x.builtin || x.region === 'global' || x.region === region)) {
      if (open >= V.max_open) return;
      if (electedOfficers(S, r.role, region, now).length) continue;
      if (elections.some(p => p.body.role === r.role && p.region === region && (p.status === 'open' || (p.body.vacancy && ms(p.closes_at) + V.cooldown_days * DAY > at)))) continue;
      const candidates = [...people].sort((a, b) => ctx.ratings.score(b) - ctx.ratings.score(a) || (a < b ? -1 : 1)).slice(0, V.candidates);
      const id = sha256Hex(`officer_election|vacancy|${r.role}|${region}|${now}`);
      S.proposals.set(id, { id, author: 'ledger', kind: 'officer_election', region, at: now, closes_at: iso(at + V.vote_days * DAY), votes: new Map(), status: 'open',
        body: { kind: 'officer_election', auto: true, vacancy: true, role: r.role, region, candidates, ...(r.mandate ? { mandate: r.mandate } : {}),
          title: `No ${r.name} in ${region}: elect one`,
          text: `${region} has no elected ${r.name}. Vote yes for the one you want (one of the suggested — the region's best rated — or any member of ${region}); the most yes wins if the vote passes.${r.mandate ? ` The mandate: ${r.mandate}` : ''}` } });
      elections.push(S.proposals.get(id));
      open++;
    }
  }
}
/** The officers of a role in a region at a moment (elected, not recalled, in their term). */
export function electedOfficers(S, role, region, atIso) {
  return [...new Set(S.officers.filter(o => o.role === role && (o.region === region || o.region === 'global') && o.from <= atIso && atIso <= o.until).map(o => o.person))];
}
export function isOfficer(S, person, role, region, atIso) {
  const elected = electedOfficers(S, role, region, atIso);
  if (elected.includes(person)) return true;
  if (!S.rules.governance.genesis_officers.includes(person)) return false;
  return !(officerRules(S.rules)?.genesis_sunset && elected.length);   // genesis sunset: not where officers are elected
}
/** The jury of a dispute: the region's dispute officers (else, before any election, the genesis officers), never one of
 *  its parties, ordered by sha256(dispute id | officer) — deterministic, the same on every peer. */
function drawJury(ctx, d) {
  const { S, R } = ctx, OR = officerRules(R);
  const parties = new Set([d.by, ctx.byHash.get(d.about)?.author].filter(Boolean));
  const elected = electedOfficers(S, 'dispute_officer', d.region, d.at);
  const genesis = !elected.length;
  const pool = (genesis ? R.governance.genesis_officers : elected).filter(p => !parties.has(p));
  const jury = [...new Set(pool)].map(p => [sha256Hex(`${d.id}|${p}`), p]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, OR.jury_size || 3).map(x => x[1]);
  return { jury, genesis, quorum: Math.min(OR.quorum || 2, jury.length) };
}
/** An equivocation proof (two events with one seq) opens a dispute by itself, at the later of the two events. */
function openForkDisputes(ctx, t) {
  const { S } = ctx;
  if (!officerRules(ctx.R)) return;
  for (const f of S.forks) {
    const id = `fork:${f.author}:${f.seq}`;
    if (S.disputes.has(id)) continue;
    const evs = f.hashes.map(h => ctx.byHash.get(h)).filter(Boolean);
    const at = evs.map(e => e.at).sort().at(-1);
    if (!at || ms(at) > t) continue;
    const d = { id, by: 'ledger', about: f.hashes[0], claim: 'equivocation', evidence: `two events with seq ${f.seq}: ${f.hashes.join(', ')}`, region: S.persons.get(f.author)?.region || ctx.profiles.get(f.author)?.region || 'global', at, status: 'open', verdicts: [] };
    Object.assign(d, drawJury(ctx, d));
    S.disputes.set(id, d);
  }
}

function applyResolve(ctx, e) {
  const { S } = ctx;
  const b = e.body;
  const d = S.disputes.get(b.dispute);
  if (!d || d.status !== 'open') return 'dispute is not open';
  const v = b.verdict || {};
  if (!officerRules(ctx.R)) {   // the rules before 1.5.0: one officer decides
    if (!isOfficer(S, e.author, 'dispute_officer', d.region, e.at)) return 'only an elected dispute officer resolves';
    if (d.by === e.author) return 'an officer cannot judge their own dispute';
    decide(ctx, d, v, [e.author], e.at);
    return '';
  }
  // the jury: each juror once; the verdict holds when quorum of them agree on it (upheld, and the same action)
  if (!d.jury?.length) return 'this dispute has no jury: no dispute officer of its region (or genesis officer) can judge it';
  if (!d.jury.includes(e.author)) return "only a juror of this dispute resolves it (drawn from its region's dispute officers)";
  if (d.verdicts.some(x => x.officer === e.author)) return 'already gave my verdict on this dispute';
  const key = v.upheld ? `upheld|${v.action || ''}` : 'dismissed';
  d.verdicts.push({ officer: e.author, key, upheld: !!v.upheld, action: v.upheld ? v.action || null : null, ...(Number.isInteger(v.amount) ? { amount: v.amount } : {}), note: String(v.note || '').slice(0, 500), at: e.at, event: e._hash });
  const agree = d.verdicts.filter(x => x.key === key);
  if (agree.length >= d.quorum) {
    // a refund is the smallest amount the agreeing jurors named
    const amounts = agree.map(x => x.amount).filter(Number.isInteger);
    decide(ctx, d, { ...v, ...(amounts.length ? { amount: Math.min(...amounts) } : {}) }, agree.map(x => x.officer), e.at);
  } else if (d.verdicts.length >= d.jury.length) { d.status = 'hung'; d.verdict = { hung: true, at: e.at }; }   // all spoke, no quorum: nothing happens
  return '';
}

/** The verdict carried out (by one officer before 1.5.0, by the agreeing jurors after). */
function decide(ctx, d, v, officers, atIso) {
  const { S, ratings } = ctx;
  d.status = v.upheld ? 'upheld' : 'dismissed';
  d.verdict = { ...v, officer: officers[0], officers, at: atIso };
  const jury = !!officerRules(ctx.R);
  if (!v.upheld) { if (d.by !== 'ledger') ratings.bump(d.by, 'honesty', -0.5, 'dispute dismissed'); if (jury) for (const o of officers) ratings.bump(o, 'disputes', 1, 'resolved a dispute'); return; }
  const about = ctx.byHash.get(d.about);
  const accused = about?.author;
  if (accused) ratings.bump(accused, d.claim === 'violence' ? 'aggression' : 'honesty', d.claim === 'violence' ? 1 : -3, `dispute upheld: ${d.claim}`);
  for (const o of officers) ratings.bump(o, 'disputes', 1, 'resolved a dispute');
  const at = ms(atIso);

  if (v.action === 'revoke_good') {
    const h = S.holdings.get(d.about);
    if (h && h.gsp === 'good' && !h.revoked) {
      h.revoked = atIso;
      if (h.minted) { const value = marketOf(ctx, h.def).value * outstanding(h); burnFromPools(ctx, value, h.region); S.totals.goods_burned += value; }
      for (const a of h.attests) ratings.bump(a, 'honesty', -2, 'attested a fake Good');
      h.owners.clear();
    }
  } else if (v.action === 'sybil') {
    const p = S.persons.get(about?.author);
    if (p?.start_paid) {
      const got = burn(ctx, p.id, Math.min(p.start_amount || 0, balanceOf(S, p.id)));
      S.totals.start_packs -= got;
      p.left = atIso; p.sybil = true;
      for (const v2 of p.vouchers) ratings.bump(v2, 'honesty', -3, 'vouched for a fake person');
    }
  } else if (v.action === 'refund' && Number.isInteger(v.amount) && v.amount > 0 && accused) {
    pay(ctx, accused, d.by, Math.min(v.amount, balanceOf(S, accused)), at, `refund:${d.id}`);
  }
  return '';
}

// ---- views --------------------------------------------------------------------------------------------------
/** §4 math model: supply − pool debt = start packs + backed Goods value − exits. Returns the drift (0 = exact). */
export function invariant(S) {
  let supply = 0;
  for (const l of S.lots.values()) supply += l.amount;
  let debt = 0;
  for (const v of S.pool_debt.values()) debt += v;
  let backing = 0;
  for (const h of S.holdings.values()) if (h.gsp === 'good' && h.minted && !h.revoked) backing += (S.market.get(h.def.id)?.value || 0) * outstanding(h);
  // barter: no money exists, the Goods are measured but back nothing (supply 0 = 0); 'lions': §4 exactly.
  const expected = S.totals.start_packs + (barter(S.rules) ? 0 : backing) - S.totals.exited;
  return { settlement: S.rules.trade?.settlement || 'lions', measured_value: backing, supply, pool_debt: debt, backing, start_packs: S.totals.start_packs, exited: S.totals.exited, expected, drift: supply - debt - expected };
}

/** Where a voucher has been: registered, bartered, given, swapped, ringed, handed in / out at stations, burned. */
export function voucherTrace(S, hid) {
  const h = S.holdings.get(hid);
  if (!h) return null;
  const has = (legs) => (legs || []).filter(l => l.holding === hid);
  const out = [{ at: h.at, what: h.obligation ? 'obligation issued (monthly package)' : h.reissued ? 'issued by the station when taken home (the old voucher burned)' : h.made_from ? `produced from ${h.made_from.length} input${h.made_from.length > 1 ? 's' : ''}` : 'registered', by: h.author, units: h.units, loc: h.loc, event: h.obligation ? null : h.id }];
  for (const t of S.trades.values()) {
    const ev = t.id.split(':')[0];
    if (t.holding === hid) out.push({ at: t.at, what: t.gift ? 'taken as a gift' : 'bartered', from: t.seller, to: t.buyer, units: t.units, loc: t.loc, event: ev });
    for (const l of has(t.barter)) out.push({ at: t.at, what: 'bartered (paid with)', from: t.buyer, to: t.seller, units: l.units, loc: t.loc, event: ev });
  }
  for (const g of S.gifts || []) if (g.holding === hid) out.push({ at: g.at, what: 'given', from: g.from, to: g.to, units: g.units, loc: g.loc, event: g.id });
  for (const x of S.swaps?.values() || []) {
    for (const l of has(x.gave)) out.push({ at: x.at, what: x.station ? 'swapped at a station' : 'swapped', from: x.by, to: l.to || x.pool, units: l.units, station: x.station, loc: x.loc, event: x.station_ack || x.id });
    for (const l of has(x.got)) out.push({ at: x.at, what: x.station ? 'swapped at a station' : 'swapped', from: l.from, to: x.by, units: l.units, station: x.station, loc: x.loc, event: x.station_ack || x.id });
  }
  for (const r of S.rings?.values() || []) if (r.status === 'done') for (const l of has(r.legs)) out.push({ at: r.done_at, what: 'barter ring', from: l.from, to: l.to, units: l.units, loc: r.loc, event: r.id });
  for (const s of S.stock_log || []) if (s.holding === hid) out.push({ at: s.at, what: s.units > 0 ? 'stocked at a station' : 'taken out of a station', station: s.station, units: Math.abs(s.units), loc: s.loc, event: s.id });
  for (const m of S.moves || []) if (m.holding === hid) out.push({ at: m.at, what: 'moved', by: m.by, units: m.units, loc: m.loc, note: m.note || undefined, event: m.id });
  for (const u of h.used_in || []) out.push({ at: u.at, what: `made into ${u.name}`, by: u.by, units: u.units, loc: u.loc, burned: true, into: u.holding, event: u.holding });
  for (const p of S.package_log || []) for (const g of p.got) if (g.holding === hid && !g.obligation) out.push({ at: p.at, what: `monthly package ${p.month}`, from: g.from, to: p.person, units: g.units });
  for (const p of S.pickups || []) if (p.holding === hid) out.push({ at: p.at, what: 'taken home from a station (kept)', by: p.by, station: p.station, units: p.units, loc: p.loc, event: p.station_ack || p.with_swap || p.id });
  for (const d of S.deliveries?.values() || []) if (d.holding === hid) for (const x of d.history) out.push({ at: x.at, what: `delivery ${x.status.replace('_', ' ')}`, from: d.from, to: d.to || undefined, by: x.by, units: d.units, delivery: d.id, loc: x.loc || null, event: x.event || null, note: x.note });
  for (const d of h.delivered || []) out.push({ at: d.at, what: `delivered ${d.name} ×${d.units} (project fulfilled)`, from: h.author, to: d.to, units: d.units, loc: d.loc, event: d.event });
  for (const pid of h.for_promise || []) { const P = S.holdings.get(pid); for (const d of P?.delivered || []) if (d.holding === hid) out.push({ at: d.at, what: `delivered for the project ${P.title}`, from: P.author, to: d.to, units: d.units, loc: d.loc, event: d.event }); }
  // a project's plan: signed / revised, each step started, done or reopened (user 2026-12-09: "I have two points of the plan done … but I dont see it in the supply chain")
  for (const r of h.plan?.revs || []) out.push({ at: r.at, what: r.rev === 1 ? `plan signed (${r.steps} steps)` : `plan revised (revision ${r.rev}, ${r.steps} steps)`, by: h.author, event: r.event });
  for (const s of h.plan?.steps || []) for (const x of s.history) out.push({ at: x.at, what: `plan: ${x.status === 'done' ? 'done' : x.status === 'in_progress' ? 'started' : 'back to do'} — ${s.text}${x.note ? ` (${x.note})` : ''}`, by: h.author, event: x.event });
  for (const r of S.redemptions || []) if (r.holding === hid) out.push({ at: r.at, what: r.how, by: r.by, station: r.station, provider: r.provider, units: r.units, loc: r.loc, burned: true, event: r.station_ack || r.id });
  out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return { holding: hid, def: h.def.id, name: h.title, gsp: h.gsp, issuer: h.author, units: h.units, outstanding: outstanding(h), burned: h.units - outstanding(h),
    stocked_at: stationsOf(S, hid), chain_complete: outstanding(h) === 0, steps: out };
}

// What my next monthly package holds (user 2026-12-09: "I should see my monthly remuneration package from the global
// pool, when should the next one come, and what it contains"): each item at my wealth share, what the pools hold of it
// now (short = the pool lacks it today), and the obligations I still owe this month.
const defIdOf = (d) => (typeof d === 'string' ? d.split('/').pop() : d?.id);
function packageView(S, id) {
  const p = S.persons.get(id), region = p?.region || null, pk = packageOf(S, region), share = wealthShare(S, id);
  const stock = (defId) => { let n = 0; for (const h of S.holdings.values()) if (h.def.id === defId && !h.revoked && !h.obligation && (h.gsp !== 'good' || h.minted)) n += unitsOf(h, POOL(region)) + (region ? unitsOf(h, POOL('global')) : 0); return n; };
  const items = (pk?.items || []).map(it => {
    const d = defIdOf(it.def), value = S.market.get(d)?.value ?? null;
    if (it.obligation) return { def: it.def, units: it.units, obligation: true, value };
    const get = Math.round(it.units * share), has = stock(d);
    return { def: it.def, units: it.units, get, value, pool_has: has, short: Math.max(0, get - has) };
  });
  const done = new Map(); for (const r of S.redemptions || []) if (r.by === id && r.how === 'obligation done') done.set(r.holding, (done.get(r.holding) || 0) + r.units);
  const owed = [...S.holdings.values()].filter(h => h.obligation && !h.closed && !h.revoked && ((h.owners.get(id) || 0) > 0 || (h.obligated === id && done.has(h.id))))
    .map(h => ({ holding: h.id, def: h.def.id, name: h.title, units: h.owners.get(id) || 0, issued: h.units, done: done.get(h.id) || 0, due_by: h.due_by, month: h.month, ...(h.obligated !== id ? { from: h.obligated } : {}) }));
  return { current: pk, next_at: S.clock.next_month ? iso(S.clock.next_month) : null, share: Math.round(share * 1000) / 1000, region, items,
    value: items.reduce((a, x) => a + (x.obligation ? 0 : (x.value || 0) * x.get), 0), owed,
    // each month received (user 2026-12-09: "I want to see the previous and next and current month"): its obligations with what was done
    log: (S.package_log || []).filter(x => x.person === id).slice(-12).map(x => ({ ...x, got: x.got.map(g => (g.obligation ? { ...g, done: done.get(g.holding) || 0, closed: !!S.holdings.get(g.holding)?.closed } : g)) })) };
}
export function personView(S, id) {
  const p = S.persons.get(id);
  const lots = lotsOf(S, id);
  const measured = [...S.holdings.values()].filter(h => h.owners.has(id) && !h.revoked).reduce((a, h) => a + (S.market.get(h.def.id)?.value || 0) * h.owners.get(id), 0);
  const wealth = barter(S.rules) ? measured : lots.reduce((a, l) => a + l.amount, 0);
  const deliveriesOf = new Map();   // the event a delivery was owed by → its deliveries
  for (const d of S.deliveries?.values() || []) (deliveriesOf.get(d.swap) || deliveriesOf.set(d.swap, []).get(d.swap)).push(d);
  return {
    id, joined_at: p?.joined_at || null, region: p?.region || null, start_paid: p?.start_paid || null, left: p?.left || null,
    vouchers: p ? [...p.vouchers] : [], balance: lots.reduce((a, l) => a + l.amount, 0),
    lots: lots.map(l => ({ serial: l.serial, amount: l.amount, since: l.since, flagged_at: l.flagged_at, parent: l.parent })),
    holdings: [...S.holdings.values()].filter(h => h.owners.has(id)).map(h => ({ id: h.id, def: h.def.id, name: h.title, gsp: h.gsp, units: h.owners.get(id), value: S.market.get(h.def.id)?.value, minted: h.minted, deliver_by: h.deliver_by || h.due_by || null, author: h.author, stocked_at: stationsOf(S, h.id), ...(h.obligation ? { obligation: true, month: h.month } : {}), ...(h.gw ? { gw: gwHoldingView(S, h) } : {}) })),
    // gateway resources redeemed by me (handed over to my system) or owed by mine (user 2026-12-26)
    handovers: [...(S.gw_handovers?.values() || [])].filter(x => x.to === id || x.issuer === id).slice(-50).map(({ payload, ...x }) => ({ ...x, has_payload: !!payload })),
    gateways: [...(S.gateways?.values() || [])].filter(g => g.sponsor === id).map(({ months, ...g }) => ({ ...g, months: { ...months } })),
    package: packageView(S, id),
    wishes: [...(S.wishes.get(id)?.values() || [])].map(w => ({ ...w })), wishes_got: [...(S.wishes_got.get(id)?.values() || [])].map(w => ({ ...w })),
    redemptions: (S.redemptions || []).filter(r => r.by === id || r.provider === id).slice(-50),
    // every trade I took part in, with the stars each side gave (rated once, optional: user 2026-12-09)
    trades: [...[...S.trades.values()].filter(t => t.buyer === id || t.seller === id).slice(-100).map(t => {
      const side = t.buyer === id ? 'buyer' : 'seller', other = side === 'buyer' ? t.seller : t.buyer;
      // how it went: a ring's or a pack's leg, and how the goods moved — the delivery it owed (courier, post, a station),
      // else handed over in person
      const ds = [t.id, t.ring, t.ring && t.ring.split(':')[0], t.pack].filter(Boolean).flatMap(k => deliveriesOf.get(k) || []), via = [...new Set(ds.filter(d => d.def === t.def || d.holding === t.holding).map(d => d.via || 'courier'))];
      const how = [...(t.ring ? ['ring'] : t.pack ? ['pack'] : []), ...(via.length ? via : ['in_person'])];
      return { id: t.id, at: t.at, side, with: other, def: t.def, units: t.units, gift: !!t.gift || (!t.barter?.length && !t.total), barter: t.barter || [], how, rateable: true,
        my_stars: t.rated[side] || null, their_stars: t.rated[side === 'buyer' ? 'seller' : 'buyer'] || null };
    }),
    // the barters that are not an offer taken: the rings I closed with others, my shopping barters at a station (what
    // I got, what I gave; the goods owed by courier when the station's shelf did not have them) — shown, not rated
    ...[...(S.rings?.values() || [])].filter(r => r.status === 'done' && r.parties.includes(id)).map(r => {
      const got = r.legs.filter(l => l.to === id), gave = r.legs.filter(l => l.from === id), ds = deliveriesOf.get(r.id) || deliveriesOf.get(r.id.split(':')[0]) || [];
      return { id: r.id, at: r.done_at || r.at, side: 'buyer', with: got[0]?.from || gave[0]?.to || null, def: got[0]?.def || null, units: got[0]?.units || 0,
        gets: got.map(l => ({ def: l.def, units: l.units })), gift: false, barter: gave.map(l => ({ def: l.def, units: l.units, value: l.value })),
        how: ['ring', ...(ds.length ? [...new Set(ds.map(d => d.via || 'courier'))] : ['in_person'])], rateable: false, my_stars: null, their_stars: null };
    }),
    ...[...(S.pending_swaps?.values() || [])].filter(p => p.status === 'done' && !p.kind && (p.by === id || p.acked_by === id)).map(p => {
      const mine = p.by === id, ds = (deliveriesOf.get(p.id) || []).filter(d => d.from === id || d.to === id);
      const gave = (p.give || []).map(g => ({ def: S.holdings.get(g.holding)?.def.id || g.holding, units: g.units })), got = (p.want || []).map(w => ({ def: w.def?.id || w.def, units: w.units }));
      return { id: p.id, at: p.done_at || p.at, side: 'buyer', with: mine ? p.acked_by || p.station : p.by, def: (mine ? got : gave)[0]?.def || null, units: (mine ? got : gave)[0]?.units || 0,
        gets: mine ? got : gave, gift: false, barter: mine ? gave : got, how: ['at_station', ...new Set(ds.map(d => d.via || 'courier'))], rateable: false, my_stars: null, their_stars: null };
    })].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 150),
    pickups: (S.pickups || []).filter(p => p.by === id || p.station === id).slice(-50),
    deliveries: [...(S.deliveries?.values() || [])].filter(d => d.from === id || d.to === id || d.courier === id || d.drop === id).slice(-50),
    pending: [...(S.pending_swaps?.values() || [])].filter(p => p.by === id && p.status === 'pending').map(({ e, ...p }) => p),
    offers: [...S.offers.values()].filter(o => o.seller === id && o.open && (!S.as_of || o.expires_at >= S.as_of)),
    measured_value: measured,
    wealth: barter(S.rules) ? { value: measured, mean: S.wealth?.mean ?? null, month: S.wealth?.month ?? null, share: Math.round(wealthShare(S, id) * 1000) / 1000,
      tolerance_pct: Math.round(tolerances(S, id).taker * 1000) / 10, seller_tolerance_pct: Math.round(tolerances(S, id).seller * 1000) / 10 } : null,
    expiring: barter(S.rules) ? [...S.holdings.values()].filter(h => (h.owners.get(id) || 0) > 0).map(h => ({ holding: h.id, name: h.title, units: h.owners.get(id), at: expiresAt(S, h, id) })).filter(x => x.at !== null).sort((a, b) => a.at - b.at).slice(0, 500).map(x => ({ ...x, at: iso(x.at) })) : [],
    expired: (S.expired || []).filter(x => x.from === id).slice(-30),
    rings: [...(S.rings?.values() || [])].filter(r => r.parties.includes(id)).slice(-50),
    swaps: [...(S.swaps?.values() || [])].filter(s => s.by === id || s.gave.some(l => l.to === id) || s.got.some(l => l.from === id)).slice(-50),
    ratings: S.ratings.view(id), rich: p ? wealth > S.rules.expiry.rich_multiple * S.rules.start_pack.amount : false,
    debts: S.debts.get(id) || [], notices: S.notices.filter(n => n.to === id).slice(-50),
  };
}

export function poolsView(S) {
  const out = {};
  for (const l of S.lots.values()) if (isPool(l.owner)) out[l.owner] = (out[l.owner] || 0) + l.amount;
  for (const [k, v] of S.pool_debt) out[k] = (out[k] || 0) - v;
  return out;
}
