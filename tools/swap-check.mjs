// Oracles for the station swap (src/economy.mjs applySwap): people first, then the common pool, tolerance everywhere,
// all or nothing.   node tools/swap-check.mjs → "all swap checks passed"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, invariant, personView } from '../src/economy.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseRules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const catalog = createCatalog();
catalog.add('goods', { id: 'good_honey_jar', name: 'Honey', gsp: 'good', ref_value: 1200, lifespan: 'short' });
catalog.add('goods', { id: 'good_eggs_dozen', name: 'Eggs', gsp: 'good', ref_value: 600, lifespan: 'short' });
catalog.add('goods', { id: 'good_bread_loaf', name: 'Bread', gsp: 'good', ref_value: 250, lifespan: 'short' });
catalog.add('projects', { id: 'prj_solar_roof', name: 'Solar roof share', gsp: 'promise', ref_value: 1200, promise: { deliver_days: 30 } });
const G = (id) => ({ repo: id.startsWith('prj') ? 'projects' : 'goods', id });
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };
const POOL = 'pool:BG-22';

function setup(settlement = 'barter') {
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = JSON.parse(JSON.stringify(baseRules));
  const d = rules.versions.at(-1).data;
  d.start_pack.genesis = [a.id, b.id, c.id]; d.goods.attest_required = 0; d.trade.settlement = settlement;
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {}, { loc: SOF });
  const H = {
    eggs: w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 }, { loc: SOF })._h,
    breadA: w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 20 }, { loc: SOF })._h,
    honey: w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 6 }, { loc: SOF })._h,
    bread: w.emit('cveta', 'gsp_register', { def: G('good_bread_loaf'), units: 10 }, { loc: SOF })._h,
    roof: w.emit('ana', 'gsp_register', { def: G('prj_solar_roof'), units: 3 }, { loc: SOF })._h,
  };
  return { w, a, b, c, rules, H, fold: () => foldLedger(w.events, { rules, catalog, asOf: w.now() }) };
}
const units = (S, h, who) => S.holdings.get(h).owners.get(who) || 0;
const why = (S, e) => S.rejected.find(r => r.hash === e._h)?.why || '';
const total = (S) => [...S.holdings.values()].map(h => [...h.owners.values()].reduce((x, y) => x + y, 0)).join();

// 1. pool route: the pool holds eggs (Ana gave them); Boris swaps honey for eggs; the pool keeps the honey
{
  const { w, a, b, H, fold } = setup();
  w.emit('ana', 'give', { holding: H.eggs, units: 4, to: POOL });
  const before = total(fold());
  const sw = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 2 }], want: [{ def: G('good_eggs_dozen'), units: 4 }] }, { loc: SOF });
  const S = fold();
  ok(!why(S, sw), `pool swap applied (${why(S, sw)})`);
  ok(units(S, H.eggs, b.id) === 4 && units(S, H.eggs, POOL) === 0 && units(S, H.honey, POOL) === 2 && units(S, H.honey, b.id) === 4, 'the pool gave the eggs and stores the honey');
  const r = S.swaps.get(sw._h);
  ok(r && r.measured.give === 2400 && r.measured.take === 2400 && r.pool_in === 2400 && r.pool_out === 2400 && r.station === null && r.partners === 0, `swap record (${JSON.stringify(r?.measured)})`);
  ok(total(S) === before, 'no voucher created or destroyed');
  ok(invariant(S).drift === 0, 'invariant drift 0');
  ok(personView(S, b.id).swaps.length === 1, 'the swap shows in my person view');
}
// 2. tolerance: 1200 for 2400 → rejected, nothing moves; the pool gives at most +10 % over what it gets (rules 1.5.0
//    trade.station_tolerance_pct): 2400 for 2650 refused, 2400 for 2400 passes; I may give more, within ±15 %
{
  const { w, b, H, fold } = setup();
  w.emit('ana', 'give', { holding: H.eggs, units: 6, to: POOL });
  w.emit('ana', 'give', { holding: H.breadA, units: 4, to: POOL });
  const bad = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 4 }] });
  let S = fold();
  ok(/tolerance/.test(why(S, bad)) && units(S, H.honey, b.id) === 6 && units(S, H.eggs, POOL) === 6, `outside tolerance → rejected, nothing moves (${why(S, bad)})`);
  const near = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 2 }], want: [{ def: G('good_eggs_dozen'), units: 4 }, { def: G('good_bread_loaf'), units: 1 }] });
  S = fold();
  ok(/at most \+10%/.test(why(S, near)) && units(S, H.honey, b.id) === 6 && !units(S, H.breadA, b.id), `2400 for 2650: the pool would give ≈ 10 % more → refused (${why(S, near)})`);
  const even = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 2 }], want: [{ def: G('good_eggs_dozen'), units: 4 }] });
  S = fold();
  ok(!why(S, even) && units(S, H.eggs, b.id) === 4, `2400 for 2400 passes (${why(S, even)})`);
  const more = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 1 }, { def: G('good_bread_loaf'), units: 2 }] });
  S = fold();
  ok(!why(S, more) && units(S, H.breadA, b.id) === 2, `I give 1200 for 1100 (≈ 9 % more to the pool): passes (${why(S, more)})`);
  const strict = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 2 }], tolerance_pct: 40 });
  ok(/tolerance_pct/.test(why(fold(), strict)), 'a tolerance above the rule is refused');
}
// 3. the pool lacks the wished voucher → rejected
{
  const { w, H, fold } = setup();
  const sw = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  ok(/holds no more/.test(why(fold(), sw)), `nothing to get → rejected (${why(fold(), sw)})`);
}
// 4. people first: Cveta offers 5 loaves for 1 honey; Boris's swap takes her offer, the pool is not touched
{
  const { w, b, c, H, fold } = setup();
  w.emit('ana', 'give', { holding: H.breadA, units: 10, to: POOL });
  const off = w.emit('cveta', 'offer', { holding: H.bread, units: 5, per: 5, want: [{ def: G('good_honey_jar'), units: 1 }] });
  const sw = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_bread_loaf'), units: 5 }] });
  const S = fold();
  ok(!why(S, sw), `swap applied (${why(S, sw)})`);
  ok(units(S, H.bread, b.id) === 5 && units(S, H.honey, c.id) === 1 && units(S, H.breadA, POOL) === 10, "Cveta's offer filled; the pool untouched");
  ok(!S.offers.get(off._h).open && S.swaps.get(sw._h).partners === 1 && [...S.trades.values()].some(t => t.seller === c.id && t.buyer === b.id), 'recorded as her trade');
}
// 5. mixed: her offer covers 5 loaves, the pool the other 5; the honey nobody took goes to the pool
{
  const { w, b, c, H, fold } = setup();
  w.emit('ana', 'give', { holding: H.breadA, units: 10, to: POOL });
  w.emit('cveta', 'offer', { holding: H.bread, units: 5, per: 5, want: [{ def: G('good_honey_jar'), units: 1 }] });
  const sw = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 2 }], want: [{ def: G('good_bread_loaf'), units: 9 }] });
  const S = fold();
  ok(!why(S, sw), `mixed swap applied (${why(S, sw)})`);
  ok(units(S, H.bread, b.id) === 5 && units(S, H.breadA, b.id) === 4 && units(S, H.honey, c.id) === 1 && units(S, H.honey, POOL) === 1, 'offer + pool, leftover honey stored');
  const r = S.swaps.get(sw._h);
  ok(r.pool_in === 1200 && r.pool_out === 1000 && r.got.length === 2 && r.gave.length === 2, `pool 1200 in / 1000 out (${r.pool_in}/${r.pool_out})`);
}
// 6. an offer outside tolerance is skipped for the pool
{
  const { w, b, c, H, fold } = setup();
  w.emit('ana', 'give', { holding: H.breadA, units: 10, to: POOL });
  w.emit('cveta', 'offer', { holding: H.bread, units: 8, per: 8, want: [{ def: G('good_honey_jar'), units: 1 }] });   // 2000 for 1200: lopsided
  const sw = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 2 }], want: [{ def: G('good_bread_loaf'), units: 9 }] });
  const S = fold();
  ok(!why(S, sw) && units(S, H.bread, b.id) === 0 && units(S, H.breadA, b.id) === 9 && units(S, H.honey, c.id) === 0, `the lopsided offer is skipped, the pool fills (${why(S, sw)})`);
}
// 7. guards: reserved units, promises never come out of the pool, no swap in the lions layer
{
  const { w, H, fold } = setup();
  w.emit('ana', 'give', { holding: H.roof, units: 2, to: POOL });
  w.emit('boris', 'offer', { holding: H.honey, units: 6, want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  const res = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_bread_loaf'), units: 5 }] });
  const prom = w.emit('cveta', 'swap', { give: [{ holding: H.bread, units: 5 }], want: [{ def: G('prj_solar_roof'), units: 1 }] });
  const S = fold();
  ok(/not enough free units/.test(why(S, res)), `units on offer are reserved (${why(S, res)})`);
  ok(/holds no more/.test(why(S, prom)), `promises are not handed out by the pool (${why(S, prom)})`);
  const L = setup('lions');
  const sw = L.w.emit('boris', 'swap', { give: [{ holding: L.H.honey, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  ok(/barter event/.test(why(L.fold(), sw)), 'lions settlement: swap refused');
}

// 8. at a station: the swap waits (units reserved) until the station acks; it runs against the state of that moment
{
  const { w, a, b, c, H, fold } = setup();
  const st = w.person('station');
  w.emit('station', 'person_join', {}, { loc: SOF });   // genesis-free member? → vouched below
  w.emit('ana', 'vouch', { person: st.id }); w.emit('boris', 'vouch', { person: st.id });
  const sw = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 2 }], want: [{ def: G('good_eggs_dozen'), units: 4 }], station: st.id, days: 1 }, { loc: SOF });
  let S = fold();
  ok(!why(S, sw) && S.pending_swaps.get(sw._h).status === 'pending' && units(S, H.honey, b.id) === 6, `a station swap waits (${why(S, sw)})`);
  const dbl = w.emit('boris', 'give', { holding: H.honey, units: 5, to: a.id });
  ok(/not enough free units/.test(why(fold(), dbl)), 'its units are reserved meanwhile');
  const early = w.emit('station', 'station_ack', { swap: sw._h }, { other_parent: sw._h, loc: SOF });
  S = fold();
  ok(/holds no more/.test(why(S, early)) && S.pending_swaps.get(sw._h).status === 'pending', `the pool has no eggs yet → the ack fails, the swap keeps waiting (${why(S, early)})`);
  w.emit('ana', 'give', { holding: H.eggs, units: 4, to: POOL });
  const wrong = w.emit('cveta', 'station_ack', { swap: sw._h }, { other_parent: sw._h });
  ok(/another station/.test(why(fold(), wrong)), 'only the named station may ack');
  const ack = w.emit('station', 'station_ack', { swap: sw._h }, { other_parent: sw._h, loc: SOF });
  S = fold();
  ok(!why(S, ack) && S.pending_swaps.get(sw._h).status === 'done' && units(S, H.eggs, b.id) === 4 && units(S, H.honey, POOL) === 2, `the station's ack runs it (${why(S, ack)})`);
  ok(S.swaps.get(sw._h).station === st.id && S.swaps.get(sw._h).station_ack === ack._h, 'the record names the station');
  const again = w.emit('station', 'station_ack', { swap: sw._h }, { other_parent: sw._h });
  ok(/swap is done/.test(why(fold(), again)), 'acked once only');
  // 'any' station, expiry
  const any = w.emit('boris', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_bread_loaf'), units: 5 }], station: 'any', days: 1 });
  w.days(2);
  const late = w.emit('cveta', 'station_ack', { swap: any._h }, { other_parent: any._h });
  S = fold();
  const freed = w.emit('boris', 'give', { holding: H.honey, units: 4, to: c.id });
  S = fold();
  ok(/expired/.test(why(S, late)) && !why(S, freed) && units(S, H.honey, c.id) === 4, `an unacked swap expires; its units are free again (${why(S, late)})`);
  const self = w.emit('cveta', 'swap', { give: [{ holding: H.honey, units: 1 }], want: [{ def: G('good_bread_loaf'), units: 5 }], station: c.id });
  ok(/someone else/.test(why(fold(), self)), 'no swap at my own station');
  ok(invariant(fold()).drift === 0, 'invariant drift 0');
}

if (fails) { console.log(`${fails}/${checks} swap checks FAILED`); process.exit(1); }
console.log(`all swap checks passed (${checks})`);
