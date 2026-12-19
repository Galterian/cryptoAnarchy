// Oracles for the voucher chain (src/economy.mjs stations / redeem / monthly package, src/barter.mjs findPacks):
// goods stocked at stations, picked up and eaten (burned), services received from their issuer, the governance
// monthly package with infrastructure obligations, packed deals.   node tools/chain-check.mjs → "all chain checks passed"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectPlanView, projectTemplates, openRingChains, poolPriorities, poolStock, obligationFactor, priorityView } from '../src/economy.mjs';
import { buildDirectionDocs, loadDirections, directionBranch, genId, DIRECTION_FILE } from '../src/directions.mjs';
import { plannedTree, normRecipe } from '../src/project-tree.mjs';
import { foldLedger, foldMore, invariant, personView, voucherTrace, provenanceTree, supplyChain, expiresAt, wealthShare, tolerances } from '../src/economy.mjs';
import { identityFromSeed, verifyRecord, signRecord } from '../src/identity.mjs';
import { newPerson } from '../src/profiles.mjs';
import { radicleLinks, linkConfig, demoBranch, authorBranch, repoKind } from '../src/radicle-links.mjs';
import { demoRecords, demoGspDocs } from './publish/demo-publish.mjs';
import { normDefine, fairOf, defineGsp } from '../src/gsp-define.mjs';
import { gspBranch, gspVisible, templateReady } from '../src/gsp.mjs';
import { saveGsp, loadGsp, saveGspVia } from '../src/gsp-branch.mjs';
import { makeChat, chatProblem, createChatStore, threadOf, dmThread } from '../src/gsp-chat.mjs';
import { commitFiles } from '../src/gitstore.mjs';
import { execFileSync as git0 } from 'node:child_process';
import { findPacks, ringBody } from '../src/barter.mjs';
import { decodeSwap, swapUri, deliveryQr, verifyDelivery } from '../src/voucher-card.mjs';
import { eventHash } from '../src/events.mjs';
import { createCatalog, loadCatalog } from '../src/catalog.mjs';
import { createWorld } from './world.mjs';
import os from 'node:os';
import { openNode, demoRules } from '../src/node.mjs';
import { verifyEvent } from '../src/events.mjs';
import { validatePlan, templatePlan, planProject } from '../src/project-plan.mjs';
import { suggestions } from '../src/matcher.mjs';
import { suitedObligations } from '../src/obligations.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseRules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const catalog = createCatalog();
catalog.add('goods', { id: 'good_tomato_kg', name: 'Tomatoes (kg)', gsp: 'good', ref_value: 480, lifespan: 'short', category: 'food' });
catalog.add('goods', { id: 'good_potato_kg', name: 'Potatoes (kg)', gsp: 'good', ref_value: 240, lifespan: 'short', category: 'food' });
catalog.add('goods', { id: 'good_eggs_dozen', name: 'Eggs', gsp: 'good', ref_value: 600, lifespan: 'short' });
catalog.add('goods', { id: 'good_bread_loaf', name: 'Bread', gsp: 'good', ref_value: 250, lifespan: 'short' });
catalog.add('goods', { id: 'good_honey_jar', name: 'Honey', gsp: 'good', ref_value: 1200, lifespan: 'short' });
catalog.add('goods', { id: 'good_icecream', name: 'Ice cream', gsp: 'good', ref_value: 300, lifespan: 'short', category: 'food' });
catalog.add('goods', { id: 'good_bicycle', name: 'Bicycle', gsp: 'good', ref_value: 5000, lifespan: 'long' });
catalog.add('goods', { id: 'good_ketchup', name: 'Ketchup', gsp: 'good', ref_value: 1500, lifespan: 'short', category: 'food' });
catalog.add('goods', { id: 'good_gold_g', name: 'Gold (gram)', gsp: 'good', ref_value: 15000, lifespan: 'long', category: 'raw_material', raw_material: true });
catalog.add('goods', { id: 'good_painting', name: 'Painting (original)', gsp: 'good', ref_value: 50000, lifespan: 'long', category: 'art' });
catalog.add('goods', { id: 'good_gift_basket', name: 'Gift basket', gsp: 'good', ref_value: 4500, lifespan: 'short' });
catalog.add('services', { id: 'svc_cooking_hour', name: 'Cooking (hour)', gsp: 'service', ref_value: 1369 });
catalog.add('services', { id: 'svc_haircut', name: 'Haircut', gsp: 'service', ref_value: 2400 });
catalog.add('infrastructure', { id: 'infra_road_work_hour', name: 'Road work (hour)', gsp: 'service', ref_value: 1369, voucher: 'infrastructure_participation' });
// a bicycle from factory parts: ore → parts → wheel → bicycle, and a project that delivers bicycles
catalog.add('goods', { id: 'good_steel_kg', name: 'Steel (kg)', gsp: 'good', ref_value: 350, lifespan: 'long', raw_material: true });
catalog.add('goods', { id: 'good_rubber_kg', name: 'Rubber (kg)', gsp: 'good', ref_value: 400, lifespan: 'long', raw_material: true });
catalog.add('industry', { id: 'prod_bike_frame', name: 'Frame', gsp: 'good', ref_value: 7000, lifespan: 'long', inputs: [{ def: { repo: 'goods', id: 'good_steel_kg' }, units: 3 }], labour_hours: 4 });
catalog.add('industry', { id: 'prod_bike_tyre', name: 'Tyre', gsp: 'good', ref_value: 1100, lifespan: 'long', inputs: [{ def: { repo: 'goods', id: 'good_rubber_kg' }, units: 0.8 }], labour_hours: 0.5 });
catalog.add('industry', { id: 'prod_bike_wheel', name: 'Wheel', gsp: 'good', ref_value: 6500, lifespan: 'long', inputs: [{ def: { repo: 'industry', id: 'prod_bike_tyre' }, units: 1 }, { def: { repo: 'goods', id: 'good_steel_kg' }, units: 1 }], labour_hours: 1.5 });
catalog.add('goods', { id: 'good_bicycle_built', name: 'Bicycle', gsp: 'good', ref_value: 34000, lifespan: 'long', inputs: [{ def: { repo: 'industry', id: 'prod_bike_frame' }, units: 1 }, { def: { repo: 'industry', id: 'prod_bike_wheel' }, units: 2 }], labour_hours: 6 });
catalog.add('industry', { id: 'prod_bicycle_assembly_hour', name: 'Assembly (hour)', gsp: 'service', ref_value: 1600, voucher: 'industry_effort' });
catalog.add('projects', { id: 'prj_community_bikes', name: 'Community bicycles', gsp: 'promise', ref_value: 34000, promise: { deliver_days: 45, delivers: { repo: 'goods', id: 'good_bicycle_built' } } });
catalog.add('services', { id: 'svc_project_work_hour', name: 'Project work (hour)', gsp: 'service', ref_value: 1369, voucher: 'project_effort' });
catalog.add('projects', { id: 'prj_school_garden', name: 'School garden', gsp: 'promise', ref_value: 20000, goal: 'a vegetable garden at the school', category: 'food', promise: { deliver_days: 150, delivers: { repo: 'goods', id: 'good_tomato_kg' }, units_per_share: 10 }, funding: { target: 200000, min_backers: 5, unit_price: 20000 }, party: { max_party: 10 } });
const G = (id) => ({ repo: id.startsWith('svc') ? 'services' : id.startsWith('infra') ? 'infrastructure' : id.startsWith('prod_') ? 'industry' : id.startsWith('prj_') ? 'projects' : 'goods', id });
const GARDEN = { lat: 42.7512, lon: 23.2105, region: 'BG-22' }, ROAD = { lat: 42.7203, lon: 23.2711, region: 'BG-22' }, KITCHEN = { lat: 42.6651, lon: 23.3502, region: 'BG-22' };
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };
const POOL = 'pool:BG-22';
const NAMES = ['ana', 'boris', 'cveta', 'station'];

function setup() {
  const w = createWorld();
  const ids = NAMES.map(w.person);
  const rules = JSON.parse(JSON.stringify(baseRules));
  const d = rules.versions.at(-1).data;
  d.start_pack.genesis = ids.map(x => x.id); d.goods.attest_required = 0; d.trade.settlement = 'barter'; d.governance.min_votes = 3;
  for (const n of NAMES) w.emit(n, 'person_join', {}, { loc: SOF });
  const [a, b, c, st] = ids;
  return { w, a, b, c, st, rules, fold: () => foldLedger(w.events, { rules, catalog, asOf: w.now() }) };
}
const units = (S, h, who) => S.holdings.get(h)?.owners.get(who) || 0;
const why = (S, e) => S.rejected.find(r => r.hash === e._h)?.why || '';

// 1. the chain: Ana's tomatoes are handed in at the station; Boris swaps his haircut voucher for them there, picks
//    them up (the station hands them out of its stock) and eats them — all of Ana's tomato vouchers are burned.
{
  const { w, a, b, st, fold } = setup();
  const tom = w.emit('ana', 'gsp_register', { def: G('good_tomato_kg'), units: 5 }, { loc: SOF })._h;
  const hair = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 3 }, { loc: SOF })._h;
  const pot = w.emit('cveta', 'gsp_register', { def: G('good_potato_kg'), units: 10 }, { loc: SOF })._h;
  w.emit('cveta', 'give', { holding: pot, units: 10, to: POOL });
  // Ana hands in 5 kg tomatoes at the station and takes 10 kg potatoes
  const s1 = w.emit('ana', 'swap', { give: [{ holding: tom, units: 5 }], want: [{ def: G('good_potato_kg'), units: 10 }], station: st.id }, { loc: SOF });
  w.emit('station', 'station_ack', { swap: s1._h }, { other_parent: s1._h, loc: SOF });
  let S = fold();
  ok(units(S, tom, POOL) === 5 && units(S, pot, a.id) === 10, `the station swap ran (${why(S, s1)})`);
  ok(S.stock.get(tom)?.get(st.id) === 5, 'the tomatoes handed in are stocked at that station');
  // Boris trades his haircut there for the tomatoes; the got leg says where they are
  const s2 = w.emit('boris', 'swap', { give: [{ holding: hair, units: 1 }], want: [{ def: G('good_tomato_kg'), units: 5 }], station: st.id }, { loc: SOF });
  w.emit('station', 'station_ack', { swap: s2._h }, { other_parent: s2._h, loc: SOF });
  S = fold();
  const got = S.swaps.get(s2._h)?.got[0];
  ok(units(S, tom, b.id) === 5 && units(S, hair, POOL) === 1, `the haircut voucher bought the tomatoes at the station (${why(S, s2)})`);
  ok(got?.stocked_at?.[0]?.station === st.id && got.stocked_at[0].units === 5, 'the got leg tells where the goods are');
  ok(!S.stock.get(hair)?.size, 'a service is not stocked physically');
  // a pick-up at a station that has none is refused; at the right station it waits and reserves the units
  const wrong = w.emit('boris', 'redeem', { holding: tom, units: 5, station: a.id });
  S = fold();
  ok(/holds only 0/.test(why(S, wrong)), `a pick-up where there is no stock is refused (${why(S, wrong)})`);
  const pick = w.emit('boris', 'redeem', { holding: tom, units: 3, station: st.id }, { loc: SOF });
  const dodge = w.emit('boris', 'give', { holding: tom, units: 3, to: a.id });
  S = fold();
  ok(!why(S, pick) && S.pending_swaps.get(pick._h)?.kind === 'redeem', `the pick-up waits for the station (${why(S, pick)})`);
  ok(/not enough free units/.test(why(S, dodge)), 'units waiting for pick-up are reserved');
  const badAck = w.emit('station', 'station_ack', { swap: pick._h }, { other_parent: pick._h });
  ok(/pending swap/.test(why(fold(), badAck)), 'a pick-up is acked as {redeem}, not {swap}');
  const ack = w.emit('station', 'station_ack', { redeem: pick._h }, { other_parent: pick._h, loc: SOF });
  S = fold();
  ok(!why(S, ack) && units(S, tom, b.id) === 2 && S.stock.get(tom).get(st.id) === 2, `the station handed out 3 kg: burned, out of its stock (${why(S, ack)})`);
  const r = S.redemptions.find(x => x.id === pick._h);
  ok(r?.how === 'picked up' && r.station === st.id && r.value === 1440, `the redemption is recorded (${JSON.stringify(r && { how: r.how, value: r.value })})`);
  // the pick-up QR is a signed event the station decodes
  const ev = w.events.find(e => eventHash(e) === pick._h) || w.events.find(e => e.type === 'redeem' && e.body.station === st.id);
  ok(swapUri(ev).startsWith('cryptoanarchy:pickup:') && decodeSwap(swapUri(ev)).type === 'redeem', 'a pick-up QR is cryptoanarchy:pickup:<signed redeem>');
  // eaten at home: the rest of the vouchers burn without a station
  const eat = w.emit('boris', 'redeem', { holding: tom, units: 2 });
  S = fold();
  ok(!why(S, eat) && units(S, tom, b.id) === 0, `consumed at home: burned (${why(S, eat)})`);
  ok(!S.stock.get(tom)?.get(st.id), 'stock never exceeds the vouchers in circulation (the station stock follows the burn)');
  const t = voucherTrace(S, tom);
  ok(t.chain_complete && t.burned === 5 && t.steps[0].what === 'registered' && t.steps.at(-1).burned, `the chain completes: register → station → swap → pick-up → eaten (${t.steps.map(s => s.what).join(' → ')})`);
  ok(personView(S, b.id).redemptions.length === 2, 'my redemptions show in my person view');
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 2. a service is redeemed with its provider (the haircutter cuts my hair): burned, the haircutter's promise rises
{
  const { w, a, b, c, fold } = setup();
  const hair = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 3 })._h;
  w.emit('boris', 'give', { holding: hair, units: 1, to: c.id });
  const notIssuer = w.emit('cveta', 'redeem', { holding: hair, units: 1, provider: a.id });
  const self = w.emit('boris', 'redeem', { holding: hair, units: 1, provider: b.id });
  const atStation = w.emit('cveta', 'redeem', { holding: hair, units: 1, station: b.id });
  const cut = w.emit('cveta', 'redeem', { holding: hair, units: 1, provider: b.id });
  const S = fold();
  ok(/issued/.test(why(S, notIssuer)), `the provider must be the issuer (${why(S, notIssuer)})`);
  ok(/cannot redeem with themselves/.test(why(S, self)), 'the issuer does not redeem with themselves');
  ok(/only Goods are picked up/.test(why(S, atStation)), 'a service is not picked up at a station');
  ok(!why(S, cut) && units(S, hair, c.id) === 0 && S.holdings.get(hair).owners.get(b.id) === 2, `service received: the voucher is burned (${why(S, cut)})`);
  ok(S.ratings.raw.get(b.id).promise_kept >= 1, "the haircutter's promise rating rises");
  ok(S.redemptions.at(-1).how === 'service received', 'recorded as a service received');
}

// 3. station_stock: deliveries by the station itself, never more than exists, never below zero; only Goods
{
  const { w, st, fold } = setup();
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 4 })._h;
  const hair = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 1 })._h;
  const in3 = w.emit('station', 'station_stock', { holding: eggs, units: 3 });
  const tooMany = w.emit('station', 'station_stock', { holding: eggs, units: 2 });
  const neg = w.emit('station', 'station_stock', { holding: eggs, units: -4 });
  const svc = w.emit('station', 'station_stock', { holding: hair, units: 1 });
  let S = fold();
  ok(!why(S, in3) && S.stock.get(eggs).get(st.id) === 3, `a station records goods put in (${why(S, in3)})`);
  ok(/more stock than vouchers/.test(why(S, tooMany)), 'stock cannot exceed the vouchers in circulation');
  ok(/holds only 3/.test(why(S, neg)), 'stock cannot go below zero');
  ok(/only Goods/.test(why(S, svc)), 'only Goods are stocked');
  w.emit('ana', 'burn', { holding: eggs, units: 3 });
  S = fold();
  ok(S.stock.get(eggs).get(st.id) === 1, 'a burn elsewhere clamps the stock to what still exists');
}

// 4. the monthly package: governance votes the list; goods come out of the common pool, infrastructure participation
//    comes as obligations — not transferable, burned by doing the work (confirmed), missed hours cost promise
{
  const { w, a, b, c, st, fold } = setup();
  const bread = w.emit('cveta', 'gsp_register', { def: G('good_bread_loaf'), units: 20 })._h;
  w.emit('cveta', 'give', { holding: bread, units: 6, to: POOL });
  const bad = w.emit('ana', 'proposal', { kind: 'monthly_package', items: [{ def: G('good_bread_loaf'), units: 2, obligation: true }] });
  const prop = w.emit('ana', 'proposal', { kind: 'monthly_package', region: 'BG-22', vote_days: 2,
    items: [{ def: G('good_bread_loaf'), units: 2 }, { def: G('infra_road_work_hour'), units: 4, obligation: true }] });
  for (const n of ['boris', 'cveta', 'station']) w.emit(n, 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  w.days(28);                                    // past 2027-02-01: the month closes, the package goes out
  w.emit('ana', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  let S = fold();
  ok(/not a Good/.test(why(S, bad)), `an obligation is effort or a service, not a Good (${why(S, bad)})`);
  ok(S.proposals.get(prop._h).status === 'passed' && S.packages.get('BG-22')?.items.length === 2, 'the package passed and is set for the region');
  const oblig = (S, who) => [...S.holdings.values()].filter(h => h.obligation && h.obligated === who);
  const [oa] = oblig(S, a.id);
  ok(oa && units(S, oa.id, a.id) === 4 && oa.month === '2027-02', `Ana owes 4 road-work hours for 2027-02 (${oa?.id})`);
  ok(oblig(S, st.id).length === 1, 'every member gets the package');
  const log = S.package_log.filter(x => x.month === '2027-02');
  ok(log.length === 4 && log.filter(x => x.got.some(g => g.def === 'good_bread_loaf' && g.units === 2)).length === 3 && units(S, bread, POOL) === 0, 'bread comes out of the common pool, 2 each while it lasts');
  ok(log.filter(x => x.short.length).length === 0 && log.find(x => x.person === c.id)?.share < 1 && log.find(x => x.person === c.id).reduced[0]?.units === 2, 'cveta holds 14 loaves, far over the average: her package share is cut (wealth), so nobody is short');
  const give = w.emit('ana', 'give', { holding: oa.id, units: 1, to: b.id });
  const offer = w.emit('ana', 'offer', { holding: oa.id, units: 1, want: [{ def: G('good_eggs_dozen'), units: 1 }] });
  const burn = w.emit('ana', 'burn', { holding: oa.id, units: 1 });
  const self = w.emit('ana', 'redeem', { holding: oa.id, units: 1 });
  S = fold();
  ok(/not transferable/.test(why(S, give)) && /only for other infrastructure work/.test(why(S, offer)), `an obligation is never given away, nor bartered for anything but infrastructure work (${why(S, offer)})`);
  ok(/not thrown away/.test(why(S, burn)), 'an obligation is not simply burned');
  ok(/confirms the work/.test(why(S, self)), 'an obligation needs someone to confirm the work');
  const before = S.ratings.raw.get(a.id).infrastructure;
  const work = w.emit('ana', 'redeem', { holding: oa.id, units: 3, station: 'any' }, { loc: SOF });
  const selfAck = w.emit('ana', 'station_ack', { redeem: work._h }, { other_parent: work._h });
  const conf = w.emit('station', 'station_ack', { redeem: work._h }, { other_parent: work._h, loc: SOF });
  S = fold();
  ok(why(S, selfAck) !== '' , 'I do not confirm my own work');
  ok(!why(S, conf) && units(S, oa.id, a.id) === 1, `3 hours done and confirmed: burned (${why(S, conf)})`);
  ok(S.ratings.raw.get(a.id).infrastructure > before, 'doing the obligation raises the infrastructure rating');
  ok(S.redemptions.at(-1).how === 'obligation done', 'recorded as an obligation done');
  w.days(30);                                    // past 2027-03-01: the last hour was not done
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  S = fold();
  ok(units(S, oa.id, a.id) === 0 && S.holdings.get(oa.id).closed, 'the missed hour expires at the month close');
  ok(S.notices.some(n => n.to === a.id && n.kind === 'obligation_missed' && n.units === 1), 'a notice tells about the missed hour');
  ok(S.ratings.raw.get(b.id).promise_broken >= 2, "Boris's 4 missed hours cost promise");
  ok(oblig(S, a.id).length === 2, 'the next month brings new obligations');
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 5. packed deals: Ana gives eggs + bread, Boris gives honey + a haircut — one balanced ring with 4 legs
{
  const { w, a, b, fold } = setup();
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 })._h;
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 20 })._h;
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 6 })._h;
  const hair = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 3 })._h;
  w.emit('ana', 'wish', { def: G('good_honey_jar'), units: 2 });
  w.emit('ana', 'wish', { def: G('svc_haircut'), units: 1 });
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 4 });
  w.emit('boris', 'wish', { def: G('good_bread_loaf'), units: 8 });
  let S = fold();
  const packs = findPacks(S);
  const p = packs[0];
  ok(p && p.pack && p.parties.length === 2 && p.legs.length === 4, `a packed deal with 4 legs is found (${packs.length})`);
  ok(p && p.fair && p.balance.every(x => x.gives_kinds === 2 && x.gets_kinds === 2), `each side gives and gets a pack, balanced within tolerance (${p?.imbalance})`);
  const ring = w.emit('ana', 'ring', ringBody(p));
  w.emit('ana', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  w.emit('boris', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  S = fold();
  const leg = (h) => p.legs.find(l => l.holding === h)?.units || 0;
  ok(!why(S, ring) && S.rings.get(ring._h)?.status === 'done', `the pack is posted and signed as one ring (${why(S, ring)})`);
  ok(units(S, honey, a.id) === leg(honey) && units(S, hair, a.id) === leg(hair) && units(S, eggs, b.id) === leg(eggs) && units(S, bread, b.id) === leg(bread), 'all four legs moved at once');
  ok(findPacks(S).every(x => x.parties.length >= 2), 'packs keep at least two parties');
  // an obligation never goes into a pack
  ok(!findPacks(S).some(x => x.legs.some(l => S.holdings.get(l.holding)?.obligation)), 'obligations never go into a pack');
}

// 6. goods brought to the station (user 2026-12-08: "Icecream and Bicycle — I'll burn the icecream voucher, eat it —
//    and the Bicycle will be my good as long as I possess it and I can re-trade it later")
{
  const { w, a, b, c, st, fold } = setup();
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: SOF })._h;
  const ice = w.emit('cveta', 'gsp_register', { def: G('good_icecream'), units: 10 }, { loc: SOF })._h;
  const bike = w.emit('cveta', 'gsp_register', { def: G('good_bicycle'), units: 2 }, { loc: SOF })._h;
  const hair = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 5 }, { loc: SOF })._h;
  w.emit('cveta', 'give', { holding: ice, units: 10, to: POOL });
  w.emit('cveta', 'give', { holding: bike, units: 2, to: POOL });
  w.emit('station', 'station_stock', { holding: ice, units: 10 });
  w.emit('station', 'station_stock', { holding: bike, units: 2 });
  // Ana brings 6 jars of honey, takes 4 ice creams and a bicycle with her at once (take)
  const sw = w.emit('ana', 'swap', { give: [{ holding: honey, units: 5 }], want: [{ def: G('good_icecream'), units: 4 }, { def: G('good_bicycle'), units: 1 }], station: st.id, take: true }, { loc: SOF });
  const noTake = w.emit('ana', 'swap', { give: [{ holding: honey, units: 1 }], want: [{ def: G('good_icecream'), units: 4 }], take: true });
  w.emit('station', 'station_ack', { swap: sw._h }, { other_parent: sw._h, loc: SOF });
  let S = fold();
  ok(/take needs a station/.test(why(S, noTake)), 'take needs a station');
  ok(units(S, ice, a.id) === 4 && units(S, bike, a.id) === 1 && S.stock.get(honey).get(st.id) === 5, `honey on the shelf, ice cream and bicycle are Ana's (${why(S, sw)})`);
  ok(S.stock.get(ice).get(st.id) === 6 && S.stock.get(bike).get(st.id) === 1 && S.swaps.get(sw._h).taken.length === 2, 'take: they left the shelf with her');
  const eat = w.emit('ana', 'redeem', { holding: ice, units: 4 });
  S = fold();
  ok(!why(S, eat) && units(S, ice, a.id) === 0, 'the ice cream is eaten: burned');
  ok(units(S, bike, a.id) === 1 && voucherTrace(S, bike).steps.some(x => /taken home/.test(x.what)), 'the bicycle stays my voucher, taken home');
  // Boris swaps a haircut for the other bicycle, leaves it on the shelf, then takes it home with a pickup
  const sw2 = w.emit('boris', 'swap', { give: [{ holding: hair, units: 2 }], want: [{ def: G('good_bicycle'), units: 1 }], station: st.id });
  w.emit('station', 'station_ack', { swap: sw2._h }, { other_parent: sw2._h });
  const notThere = w.emit('boris', 'pickup', { holding: bike, units: 1, station: c.id });
  const pu = w.emit('boris', 'pickup', { holding: bike, units: 1, station: st.id });
  const asRedeem = w.emit('station', 'station_ack', { redeem: pu._h }, { other_parent: pu._h });
  const pack = w.emit('station', 'station_ack', { pickup: pu._h }, { other_parent: pu._h });
  S = fold();
  ok(/holds only 0/.test(why(S, notThere)), 'a pickup where it is not is refused');
  ok(why(S, asRedeem) !== '' && !why(S, pack), `a take-home is acked as {pickup} (${why(S, pack)})`);
  // the station's voucher (rules goods.pickup_reissue): Boris's units burn, the station issues him its own, made from the old one
  const bike2 = `${pack._h}:r`, nb = S.holdings.get(bike2);
  ok(units(S, bike, b.id) === 0 && units(S, bike2, b.id) === 1 && nb?.author === st.id && nb.minted && nb.made_from[0].holding === bike && !S.stock.get(bike).get(st.id), 'the bicycle left the shelf; Boris’s voucher burned and the station issued him its own');
  ok(S.pickups.find(p => p.id === pu._h)?.reissued === bike2 && provenanceTree(S, bike2).inputs[0]?.holding === bike && voucherTrace(S, bike2).steps[0].what.includes('issued by the station'), 'traceable: the new voucher’s tree goes back to the old one');
  // … and re-trades it later: he hands it in at the station for honey
  const sw3 = w.emit('boris', 'swap', { give: [{ holding: bike2, units: 1 }], want: [{ def: G('good_honey_jar'), units: 4 }], station: st.id });
  w.emit('station', 'station_ack', { swap: sw3._h }, { other_parent: sw3._h });
  S = fold();
  ok(units(S, bike2, b.id) === 0 && S.stock.get(bike2).get(st.id) === 1 && units(S, honey, b.id) === 4, `re-traded later: the bicycle is on the shelf again (${why(S, sw3)})`);
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 6b. the same good off the shelf (user 2026-12-11: "this station holds only 0 of it. How is this possible since the pool
//     should have it since it is not a custom product"): the pool's eggs on the shelf serve my eggs voucher, one for one
{
  const { w, b, st, fold } = setup();
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 20 }, { loc: SOF })._h;
  w.emit('ana', 'give', { holding: eggs, units: 12, to: POOL });
  w.emit('station', 'station_stock', { holding: eggs, units: 12 });
  const mine = w.emit('boris', 'gsp_register', { def: G('good_eggs_dozen'), units: 4 }, { loc: SOF })._h;
  const tooMany = w.emit('boris', 'pickup', { holding: mine, units: 4, station: st.id });
  const pu = w.emit('boris', 'pickup', { holding: mine, units: 2, station: st.id });
  const ack = w.emit('station', 'station_ack', { pickup: pu._h }, { other_parent: pu._h });
  const rd = w.emit('boris', 'redeem', { holding: mine, units: 1, station: 'any' });
  w.emit('station', 'station_ack', { redeem: rd._h }, { other_parent: rd._h });
  const S = fold();
  ok(!why(S, tooMany) && S.pending_swaps.get(tooMany._h)?.status === 'pending', `a pickup of 4 waits: the shelf has 3 of them by its scan (${why(S, tooMany)})`);
  ok(!why(S, ack) && units(S, mine, POOL) === 3 && units(S, mine, b.id) === 1, `my eggs voucher went to the pool, 2 + 1 (${why(S, ack)})`);
  ok(S.stock.get(eggs).get(st.id) === 9 && units(S, eggs, POOL) === 9, 'the pool’s eggs left the shelf: 12 → 9');
  ok(S.pickups.find(p => p.id === pu._h)?.pool_swap?.gave === mine && S.redemptions.find(r => r.id === rd._h)?.from_shelf?.[0]?.holding === eggs, 'traceable: which voucher went to the pool, which came off the shelf');
  const late = w.emit('station', 'station_ack', { pickup: tooMany._h }, { other_parent: tooMany._h });
  ok(/holds only 0|not enough units/.test(why(fold(), late)), `then too few: refused (${why(fold(), late)})`);
  ok(invariant(fold()).drift === 0, 'invariant drift 0');
}

// 7. bartered online at the station, goods still at home (user 2026-12-08: "I have one day to send the real goods via
//    Courier service or by myself … the courier service can read [the QR] and update its status … if I don't send in
//    time … rating penalty")
{
  const { w, a, b, c, st, fold } = setup();
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: SOF })._h;
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 20 }, { loc: SOF })._h;
  w.emit('ana', 'give', { holding: eggs, units: 12, to: POOL });
  w.emit('station', 'station_stock', { holding: eggs, units: 12 });
  const swap = (n) => { const x = w.emit('boris', 'swap', { give: [{ holding: honey, units: n }], want: [{ def: G('good_eggs_dozen'), units: 2 * n }], station: st.id, deliver: true, take: true }, { loc: SOF });
    w.emit('station', 'station_ack', { swap: x._h }, { other_parent: x._h, loc: SOF }); return x; };
  const s1 = swap(2);
  let S = fold();
  const d1 = S.deliveries.get(`${s1._h}:d0`);
  ok(units(S, eggs, b.id) === 4 && S.stock.get(eggs).get(st.id) === 8, `Boris got the eggs for real (${why(S, s1)})`);
  ok(d1 && d1.status === 'owed' && d1.to === st.id && d1.units === 2 && !S.stock.get(honey)?.get(st.id), 'his honey is owed to the station, not on its shelf yet');
  ok(Date.parse(d1.due_by) - Date.parse(S.swaps.get(s1._h).at) === 86400000, 'one day of retention (trade.delivery_days)');
  const q = deliveryQr(S, d1.id, { identity: b });
  ok(q.uri.startsWith('cryptoanarchy:delivery:') && verifyDelivery(q.uri, S).ok, `the delivery QR verifies (QR v${q.qr.version})`);
  ok(!verifyDelivery(q.uri.replace('"units":2', '"units":1'), S).ok, 'a tampered delivery QR does not');
  const self = w.emit('boris', 'courier', { delivery: d1.id, status: 'delivered' });
  const pick = w.emit('cveta', 'courier', { delivery: d1.id, status: 'picked_up' }, { loc: SOF });
  const drop = w.emit('cveta', 'courier', { delivery: d1.id, status: 'delivered' }, { loc: SOF });
  S = fold();
  ok(/does not confirm their own/.test(why(S, self)), 'the sender does not confirm their own delivery');
  ok(!why(S, pick) && !why(S, drop) && S.deliveries.get(d1.id).status === 'delivered' && !S.deliveries.get(d1.id).late, `the courier picked it up and delivered it in time (${why(S, drop)})`);
  ok(S.stock.get(honey).get(st.id) === 2, 'delivered to the station: on its shelf now');
  const broken = (S) => S.ratings.raw.get(b.id)?.promise_broken || 0;
  const broken0 = broken(S);
  // late: nothing handed over within a day; Boris brings it himself two days later, the station confirms
  const s2 = swap(1);
  w.days(2);
  w.emit('ana', 'wish', { def: G('good_bread_loaf'), units: 1 });
  S = fold();
  const d2 = S.deliveries.get(`${s2._h}:d0`);
  ok(d2.status === 'late' && broken(S) === broken0 + 1, 'not sent in time: late, promise penalty');
  ok(S.notices.some(n => n.to === b.id && n.kind === 'delivery_late') && S.notices.some(n => n.to === st.id && n.kind === 'delivery_late'), 'sender and receiver get a notice');
  const own = w.emit('station', 'courier', { delivery: d2.id, status: 'delivered' });
  S = fold();
  ok(!why(S, own) && S.deliveries.get(d2.id).status === 'delivered' && S.deliveries.get(d2.id).late, 'brought by hand late: the station confirms; it stays marked late');
  // failed: never delivered
  const s3 = swap(1);
  w.days(9);
  w.emit('ana', 'wish', { def: G('good_bread_loaf'), units: 2 });
  S = fold();
  ok(S.deliveries.get(`${s3._h}:d0`).status === 'failed' && broken(S) === broken0 + 3, 'never delivered: failed after delivery_fail_days, penalised again');
  ok(S.notices.some(n => n.kind === 'delivery_failed' && /dispute/.test(n.text)), 'the failure points to a dispute');
  // to a person: Ana's offer takes Boris's honey; the swap runs from the app (no station); Ana confirms
  const off = w.emit('ana', 'offer', { holding: eggs, units: 4, per: 2, want: [{ def: G('good_honey_jar'), units: 1 }] });
  const s4 = w.emit('boris', 'swap', { give: [{ holding: honey, units: 2 }], want: [{ def: G('good_eggs_dozen'), units: 4 }], deliver: true });
  S = fold();
  const d4 = S.deliveries.get(`${s4._h}:d0`);
  ok(!why(S, off) && d4 && d4.to === a.id, `online, no station: owed to the person (${why(S, s4)})`);
  const recv = w.emit('ana', 'courier', { delivery: d4.id, status: 'delivered' });
  S = fold();
  ok(!why(S, recv) && S.deliveries.get(d4.id).status === 'delivered' && !S.stock.get(honey)?.get(a.id), 'the receiver confirms; a person has no shelf');
  ok(personView(S, b.id).deliveries.length === 4 && voucherTrace(S, honey).steps.some(x => x.what === 'delivery picked up'), 'deliveries show in my view and in the voucher trace');
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 8. accepting is a swap (user 2026-12-08): online, both sides deliver; the one who holds the goods when it fails pays
//    (the sender, or the courier who picked them up); handing over to the courier in time is on time; no bonus
{
  const { w, a, b, c, fold } = setup();
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: SOF })._h;
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 20 }, { loc: SOF })._h;
  const off = w.emit('ana', 'offer', { holding: bread, units: 8, per: 4, want: [{ def: G('good_honey_jar'), units: 1 }] });
  const acc = w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey, units: 1 }], deliver: true }, { other_parent: off._h, loc: SOF });
  const bad = w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey, units: 1 }], deliver: 'yes' }, { other_parent: off._h });
  let S = fold();
  const ds = [...S.deliveries.values()].filter(d => d.swap === acc._h);
  const toAna = ds.find(d => d.from === b.id), toBoris = ds.find(d => d.from === a.id);
  ok(!why(S, acc) && ds.length === 2 && toAna?.to === a.id && toAna.units === 1 && toBoris?.to === b.id && toBoris.units === 4, `accept with deliver: honey owed to Ana, bread owed to Boris (${why(S, acc)})`);
  ok(/deliver is true\/false/.test(why(S, bad)), 'deliver is a boolean');
  ok(units(S, bread, b.id) === 4 && units(S, honey, a.id) === 1, 'the vouchers changed hands at once');
  // Boris hands the honey to a courier in time; the courier is slow. Ana never sends the bread.
  const pick = w.emit('cveta', 'courier', { delivery: toAna.id, status: 'picked_up' });
  w.days(2);
  w.emit('cveta', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  S = fold();
  const pb = (S, x) => S.ratings.raw.get(x.id)?.promise_broken || 0;
  ok(!why(S, pick) && S.deliveries.get(toAna.id).status === 'picked_up' && pb(S, b) === 0, 'handed to the courier in time: on time for the sender');
  ok(S.deliveries.get(toBoris.id).status === 'late' && pb(S, a) === 1, 'Ana did not send the bread: late, her penalty');
  w.days(8);
  w.emit('cveta', 'wish', { def: G('good_eggs_dozen'), units: 2 });
  S = fold();
  ok(S.deliveries.get(toAna.id).status === 'failed' && pb(S, c) === 1 && pb(S, b) === 0, 'failed while the courier held it: the courier pays, not the sender');
  ok(S.deliveries.get(toBoris.id).status === 'failed' && pb(S, a) === 2, 'failed while the sender held it: the sender pays again');
  ok(!(S.ratings.raw.get(b.id)?.log || []).some(l => l.param === 'promise' && l.delta > 0), 'no bonus for delivering on time');
  // a swap that takes a person's offer online: the partner's goods that are on no shelf are owed to me too
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 })._h;
  w.emit('ana', 'offer', { holding: eggs, units: 4, per: 2, want: [{ def: G('good_honey_jar'), units: 1 }] });
  const sw = w.emit('boris', 'swap', { give: [{ holding: honey, units: 2 }], want: [{ def: G('good_eggs_dozen'), units: 4 }], deliver: true });
  S = fold();
  const sd = [...S.deliveries.values()].filter(d => d.swap === sw._h);
  ok(!why(S, sw) && sd.some(d => d.from === b.id && d.to === a.id && d.units === 2) && sd.some(d => d.from === a.id && d.to === b.id && d.units === 4), `swap online: both ways (${why(S, sw)})`);
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 9. provenance (user 2026-12-08: "each good and service, project participation and effort that are part of producing a
//    new good … a trace in Radicle … open the tree with its timing … the tomato from the garden's location and owner and
//    then its travel from one place to another to the Station")
{
  const { w, a, b, c, st, rules, fold } = setup();
  const tom = w.emit('ana', 'gsp_register', { def: G('good_tomato_kg'), units: 10 }, { loc: GARDEN })._h;          // the garden
  const noLoc = w.emit('ana', 'move', { holding: tom });
  const mv = w.emit('ana', 'move', { holding: tom, note: 'on the cart to the market' }, { loc: ROAD });
  const s1 = w.emit('ana', 'swap', { give: [{ holding: tom, units: 10 }], want: [{ def: G('good_potato_kg'), units: 20 }], station: st.id }, { loc: SOF });
  const pot = w.emit('station', 'gsp_register', { def: G('good_potato_kg'), units: 20 }, { loc: SOF })._h;
  w.emit('station', 'give', { holding: pot, units: 20, to: POOL });
  w.emit('station', 'station_ack', { swap: s1._h }, { other_parent: s1._h, loc: SOF });
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: KITCHEN })._h;
  // Boris trades his honey online (still at home) for the tomatoes, takes them with him; a courier brings the honey
  const s2 = w.emit('boris', 'swap', { give: [{ holding: honey, units: 4 }], want: [{ def: G('good_tomato_kg'), units: 10 }], station: st.id, take: true, deliver: true }, { loc: SOF });
  w.emit('station', 'station_ack', { swap: s2._h }, { other_parent: s2._h, loc: SOF });
  let S = fold();
  const d = [...S.deliveries.values()].find(x => x.swap === s2._h);
  w.emit('cveta', 'courier', { delivery: d.id, status: 'picked_up' }, { loc: KITCHEN });
  const cpBad = w.emit('ana', 'courier', { delivery: d.id, status: 'checkpoint' }, { loc: ROAD });
  const cp = w.emit('cveta', 'courier', { delivery: d.id, status: 'checkpoint', note: 'on the ring road' }, { loc: ROAD });
  w.emit('station', 'courier', { delivery: d.id, status: 'delivered' }, { loc: SOF });
  // Cveta's cooking hour goes to Boris; he makes ketchup in his kitchen, then a gift basket of ketchup + honey
  const cook = w.emit('cveta', 'gsp_register', { def: G('svc_cooking_hour'), units: 3 }, { loc: KITCHEN })._h;
  w.emit('cveta', 'give', { holding: cook, units: 2, to: b.id });
  const tooMuch = w.emit('boris', 'produce', { def: G('good_ketchup'), units: 2, inputs: [{ holding: tom, units: 11 }] }, { loc: KITCHEN });
  const notMine = w.emit('boris', 'produce', { def: G('good_ketchup'), units: 2, inputs: [{ holding: pot, units: 1 }] }, { loc: KITCHEN });
  const ket = w.emit('boris', 'produce', { def: G('good_ketchup'), units: 3, inputs: [{ holding: tom, units: 6 }, { holding: cook, units: 2 }], title: 'Garden ketchup' }, { loc: KITCHEN });
  const bas = w.emit('boris', 'produce', { def: G('good_gift_basket'), units: 1, inputs: [{ holding: ket._h, units: 2 }, { holding: honey, units: 1 }] }, { loc: KITCHEN });
  S = fold();
  ok(/needs loc/.test(why(S, noLoc)) && !why(S, mv), `a move records where the good is now (${why(S, noLoc)})`);
  ok(/courier who picked it up/.test(why(S, cpBad)) && !why(S, cp), 'a checkpoint comes from the courier who has it');
  ok(/not enough free units/.test(why(S, tooMuch)) && /not enough free units/.test(why(S, notMine)), 'only what I hold goes into a product');
  ok(!why(S, ket) && !why(S, bas), `ketchup and basket produced (${why(S, ket)} ${why(S, bas)})`);
  ok(units(S, tom, b.id) === 4 && units(S, cook, b.id) === 0 && units(S, ket._h, b.id) === 1 && units(S, bas._h, b.id) === 1, 'the inputs are burned into the product');
  const K = S.holdings.get(ket._h);
  ok(K.made_from.length === 2 && K.made_from.find(m => m.holding === tom).units === 6 && S.holdings.get(tom).used_in[0].holding === ket._h, 'the product knows its inputs, the inputs know their product');
  const T = provenanceTree(S, bas._h);
  const kn = T.inputs.find(x => x.holding === ket._h), tn = kn?.inputs.find(x => x.holding === tom), cn = kn?.inputs.find(x => x.holding === cook), hn = T.inputs.find(x => x.holding === honey);
  ok(T.parts === 5 && kn && tn && cn && hn, `the tree: basket ← ketchup (← tomatoes, cooking) + honey (${T.parts} parts)`);
  ok(tn.issuer === a.id && tn.loc.lat === GARDEN.lat && tn.steps[0].what === 'registered', "the tomato's owner and the garden it came from");
  const names = tn.steps.map(x => x.what);
  ok(['moved', 'swapped at a station', 'taken home from a station (kept)', 'made into Garden ketchup'].every(x => names.includes(x)), `its travel to the station and into the ketchup (${names.join(' → ')})`);
  ok(tn.km > 5 && tn.route[0].lat === GARDEN.lat && tn.route.some(p => p.lat === ROAD.lat) && tn.route.some(p => p.lat === SOF.lat), `the route garden → road → station … (${tn.km} km)`);
  ok(tn.steps.every((x, i) => i === 0 || tn.steps[i - 1].at <= x.at), 'the timeline is in time order');
  ok(hn.steps.some(x => x.what === 'delivery checkpoint' && x.loc?.lat === ROAD.lat && x.note === 'on the ring road'), "the honey's courier checkpoint is on its timeline");
  const hashes = new Set(w.events.map(e => e._h));
  const all = []; const walk = (n) => { all.push(...n.steps); n.inputs.forEach(walk); }; walk(T);
  ok(all.length > 15 && all.every(x => x.event && hashes.has(x.event)), `every step points to its signed HashGraph event (${all.length} steps)`);
  ok(T.total_km >= tn.km + hn.km, `the whole supply chain travelled ${T.total_km} km`);
  ok(cn.voucher === 'service' && cn.steps.some(x => x.what === 'given') && cn.steps.at(-1).what === 'made into Garden ketchup', 'a service hour is traced into the product too');
  ok(invariant(S).drift === 0, 'invariant drift 0');

  // ---- 10. supply chain: hops, value added per production, time graph bars
  const C = supplyChain(T);
  ok(C.bars.length === T.parts && C.bars[0].part === '1' && C.bars.filter(x => x.parent === '1').length === T.inputs.length, `one bar per part, inputs under their product (${C.bars.length})`);
  const kb = C.bars.find(x => x.name === 'Garden ketchup'), tb = C.bars.find(x => x.name === S.holdings.get(tom).title);
  ok(tb.end === kb.start && tb.start < tb.end && kb.end === T.at, 'an input ends where its product was made; the product starts there');
  ok(C.stages.length === 2 && C.stages.every(x => x.inputs_value > 0 && x.output_value > 0 && Math.abs(x.added - (x.output_value - x.inputs_value)) < 0.01), `value added per stage (${C.stages.map(x => `${x.name} ${x.added_pct} %`).join(', ')})`);
  const ks = C.stages.find(x => x.name === 'Garden ketchup');
  ok(Math.abs(ks.inputs_value - K.made_from.reduce((a2, m) => a2 + m.value, 0)) < 0.01 && Math.abs(ks.output_value - S.market.get('good_ketchup').value * 3) < 0.01, 'inputs at their value when used, output at the measure × units');
  ok(C.hops.some(h => h.kind === 'move' && h.from.lat === GARDEN.lat && h.to.lat === ROAD.lat) && C.hops.some(h => h.name === tb.name && h.to.lat === KITCHEN.lat) && !C.hops.some(h => h.kind === 'into'), 'hops: garden → road … → the kitchen (no extra into-hop: their last place is the kitchen)');
  ok(C.hops.every((h, i) => h.km >= 0 && h.hours >= 0 && (i === 0 || C.hops[i - 1].to_at <= h.to_at)), 'hops in time order, with distance and duration');
  ok(Math.abs(C.total_added - C.stages.reduce((a2, x) => a2 + x.added, 0)) < 0.01 && C.start <= C.end, 'chain totals');
  ok(JSON.stringify(supplyChain(provenanceTree(fold(), bas._h))) === JSON.stringify(C), 'the supply chain is deterministic');

  // ---- 11. demo people on Radicle: stable keys, demo-<name> branches in the 7 data repos, single-branch links
  const seedA = Buffer.alloc(32, 7), i1 = identityFromSeed(seedA), i2 = identityFromSeed(Buffer.alloc(32, 7)), i3 = identityFromSeed(Buffer.alloc(32, 8));
  ok(i1.id === i2.id && i1.id !== i3.id && /^z6Mk/.test(i1.id), 'identityFromSeed: the same seed, the same person');
  ok(verifyRecord('ca-test/1', signRecord('ca-test/1', { x: 1, signer: i1.id }, i1.privateKeyPem), i1.id), 'a seeded key signs verifiably');
  ok(demoBranch('Ana') === 'demo-ana' && demoBranch('ana 2') === 'demo-ana-2', 'demo branch names');
  ok(authorBranch(a.id, { demo: true, handle: 'ana' }) === 'demo-ana' && authorBranch(a.id) === `ledger/persons/${a.id}`, "the demo reads a person's demo-<name> branch, a real node their ledger branch");
  const L = radicleLinks({ rid: 'rad:zABC', branch: 'demo-ana', path: 'events/2027-01/00000001-abcd.json', nid: 'z6MkNID' }, { explorer: 'https://x.example', node: 'localhost:8080', nid: 'z6MkDEF' });
  ok(L.explorer === 'https://x.example/nodes/localhost:8080/rad:zABC/remotes/z6MkNID/tree/demo-ana/events/2027-01/00000001-abcd.json' && L.branch_url === 'https://x.example/nodes/localhost:8080/rad:zABC/remotes/z6MkNID/tree/demo-ana', `explorer links on the person's branch in its namespace (${L.explorer})`);
  ok(L.clone === 'git clone --single-branch --depth 1 --branch demo-ana http://localhost:8080/zABC.git/z6MkNID', 'the clone fetches only that branch, depth 1, from the namespace');
  // user 2026-12-11: a localhost:8080 link "Could not connect" for anyone else — by default the links name the public seed
  const D0 = radicleLinks({ rid: 'rad:zABC', branch: 'demo-ana', nid: 'z6MkNID' }, linkConfig({}));
  ok(D0.explorer.startsWith('https://dimensions-4e9ae.web.app/nodes/92-5-138-121.sslip.io/rad:zABC/') && D0.clone.endsWith('https://92-5-138-121.sslip.io/zABC.git/z6MkNID'), `by default the links open on the public seed (${D0.explorer})`);
  ok(radicleLinks({ rid: 'rad:zABC', branch: 'b' }, { explorer: 'e', node: 'n', nid: 'z6MkDEF' }).nid === 'z6MkDEF' && radicleLinks({ rid: null, branch: 'b' }) === null, 'the publishing node by default; no repo, no link');
  ok(repoKind(S.holdings.get(cook)) === 'services' && repoKind(S.holdings.get(tom)) === 'goods', 'a voucher goes to the repo of its kind');
  {   // the explorer reads tree/demo-filip2/… as branch demo-filip: links name the branch's commit (loose or packed ref)
    const g = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-refs-')), sha1 = 'a'.repeat(40), sha2 = 'b'.repeat(40);
    fs.mkdirSync(path.join(g, '.git', 'refs', 'heads'), { recursive: true });
    fs.writeFileSync(path.join(g, '.git', 'refs', 'heads', 'demo-filip2'), sha2 + '\n');
    fs.writeFileSync(path.join(g, '.git', 'packed-refs'), `# pack-refs\n${sha1} refs/heads/demo-filip\n`);
    const cfg = { explorer: 'https://x.example', node: 'localhost:8080', nid: 'z6MkDEF' };
    const L2 = radicleLinks({ rid: 'rad:zABC', branch: 'demo-filip2', path: 'events/2027-03/00000043-16e7.json', dir: g }, cfg);
    const L1 = radicleLinks({ rid: 'rad:zABC', branch: 'demo-filip', dir: g }, cfg);
    ok(L2.explorer === `https://x.example/nodes/localhost:8080/rad:zABC/remotes/z6MkDEF/tree/${sha2}/events/2027-03/00000043-16e7.json` && L2.rev === sha2 && L1.branch_url.endsWith(`/tree/${sha1}`) && /--branch demo-filip2 /.test(L2.clone),
      `demo-filip2 links open its own commit, not demo-filip's (${L2.explorer.split('/tree/')[1].slice(0, 12)}…); the clone keeps the name`);
    fs.rmSync(g, { recursive: true, force: true });
  }
  const profiles = [...w.people].map(([name, id]) => newPerson(id, { handle: name, display_name: name, region: 'BG-22', at: w.events[0].at }));
  const recs = demoRecords({ events: w.events, profiles, rules }, catalog);
  const repos = [...recs.keys()], branches = [...recs.values()].flatMap(m => [...m.keys()]);
  ok(repos.length === 7 && !repos.includes('cryptoAnarchy') && repos.includes('cryptoAnarchy-HashGraph') && repos.includes('cryptoAnarchy-Profiles'), `7 data repos, never the core (${repos.join(' ')})`);
  ok(branches.length && branches.every(x => /^demo-[a-z0-9-]+$/.test(x)), 'only demo-<name> branches: never ledger/… or persons/…');
  const hg = recs.get('cryptoAnarchy-HashGraph').get('demo-ana'), mineN = w.events.filter(e => e.author === a.id).length;
  ok(hg && Object.keys(hg.files).filter(p => p.startsWith('events/')).length === mineN && JSON.parse(hg.files['head.json']).count === mineN, `ana's branch holds exactly her ${mineN} signed events`);
  ok(Object.entries(hg.files).filter(([p]) => p.startsWith('events/')).every(([, j]) => JSON.parse(j).author === a.id), 'and nobody else\'s');
  const gv = recs.get('cryptoAnarchy-Goods').get('demo-boris'), bj = gv && JSON.parse(gv.files[`vouchers/${bas._h}.json`] || 'null');
  ok(bj && bj.issuer === b.id && bj.provenance.parts === T.parts && bj.made_from.length === 2, "boris's Goods branch carries the basket with its provenance tree");
  ok(!recs.get('cryptoAnarchy-Goods').get('demo-ana')?.files[`vouchers/${bas._h}.json`] && recs.get('cryptoAnarchy-Services').get('demo-cveta')?.files[`vouchers/${cook}.json`] !== undefined === (S.holdings.get(cook).author === c.id), 'each voucher on its issuer\'s branch only');
  ok(JSON.stringify([...recs.get('cryptoAnarchy-Profiles').get('demo-ana').files['profile.json']]) === JSON.stringify([...JSON.stringify(profiles.find(p => p.id === a.id), null, 1) + '\n']), 'the signed profile, as it is');
  ok(JSON.stringify([...demoRecords({ events: w.events, profiles, rules }, catalog)].map(([r, m]) => [r, [...m]])) === JSON.stringify([...recs].map(([r, m]) => [r, [...m]])), 'publishing is deterministic: re-publishing changes nothing');
}

// 12. a bicycle from factory parts, and a project that delivers bicycles: the tree goes from the project down to the ore
{
  const { w, a, b, c, fold } = setup();
  const MINE = { lat: 42.4258, lon: 25.6345, region: 'BG-24' }, FACTORY = { lat: 42.159, lon: 24.773, region: 'BG-16' }, SHOP = { lat: 42.7017, lon: 23.31, region: 'BG-22' };
  const steel = w.emit('cveta', 'gsp_register', { def: G('good_steel_kg'), units: 20 }, { loc: MINE })._h;
  const rubber = w.emit('cveta', 'gsp_register', { def: G('good_rubber_kg'), units: 4 }, { loc: MINE })._h;
  w.emit('cveta', 'give', { holding: steel, units: 20, to: b.id }, { loc: MINE });
  w.emit('cveta', 'give', { holding: rubber, units: 4, to: b.id }, { loc: MINE });
  w.emit('boris', 'move', { holding: steel, note: 'truck' }, { loc: FACTORY });
  w.emit('boris', 'move', { holding: rubber, note: 'truck' }, { loc: FACTORY });
  const hrs = w.emit('boris', 'gsp_register', { def: G('prod_bicycle_assembly_hour'), units: 40 }, { loc: FACTORY })._h;
  w.days(1);
  const frame = w.emit('boris', 'produce', { def: G('prod_bike_frame'), units: 2, inputs: [{ holding: steel, units: 6 }, { holding: hrs, units: 8 }] }, { loc: FACTORY })._h;
  const tyre = w.emit('boris', 'produce', { def: G('prod_bike_tyre'), units: 4, inputs: [{ holding: rubber, units: 4 }, { holding: hrs, units: 2 }] }, { loc: FACTORY })._h;
  w.days(1);
  const wheel = w.emit('boris', 'produce', { def: G('prod_bike_wheel'), units: 4, inputs: [{ holding: tyre, units: 4 }, { holding: steel, units: 4 }, { holding: hrs, units: 6 }] }, { loc: FACTORY })._h;
  w.days(1);
  const bike = w.emit('boris', 'produce', { def: G('good_bicycle_built'), units: 2, inputs: [{ holding: frame, units: 2 }, { holding: wheel, units: 4 }, { holding: hrs, units: 12 }] }, { loc: FACTORY })._h;
  // the project: Ana and the station back one bicycle each, paying with potatoes; Boris runs it
  const pot = w.emit('ana', 'gsp_register', { def: G('good_potato_kg'), units: 400 }, { loc: SOF })._h;
  const prj = w.emit('boris', 'gsp_register', { def: G('prj_community_bikes'), units: 5, title: 'Community bicycles for Sofia' }, { loc: FACTORY })._h;
  const o = w.emit('boris', 'offer', { holding: prj, units: 2, want: [{ def: G('good_potato_kg'), units: 140 }], days: 20 }, { loc: FACTORY });
  w.emit('ana', 'accept', { offer: o._h, units: 1, give: [{ holding: pot, units: 140 }] }, { other_parent: o._h, loc: SOF });
  w.emit('ana', 'give', { holding: pot, units: 140, to: c.id }, { loc: SOF });
  w.emit('cveta', 'accept', { offer: o._h, units: 1, give: [{ holding: pot, units: 140 }] }, { other_parent: o._h, loc: SOF });
  w.days(2);
  const badDef = w.emit('boris', 'promise_fulfil', { holding: prj, deliver: [{ holding: frame, units: 2 }] }, { loc: FACTORY });
  const badN = w.emit('boris', 'promise_fulfil', { holding: prj, deliver: [{ holding: bike, units: 1 }] }, { loc: FACTORY });
  const tooMany = w.emit('boris', 'promise_fulfil', { holding: prj, deliver: [{ holding: bike, units: 2 }, { holding: bike, units: 1 }] }, { loc: FACTORY });
  const ful = w.emit('boris', 'promise_fulfil', { holding: prj, deliver: [{ holding: bike, units: 2 }] }, { loc: SHOP });
  let S = fold();
  ok([frame, tyre, wheel, bike].every(h => S.holdings.get(h)?.made_from), 'parts, a wheel from parts, a bicycle from parts: all produced');
  ok(/delivers good_bicycle_built/.test(why(S, badDef)), `a project delivers what it promised (${why(S, badDef)})`);
  ok(/exactly 2 units/.test(why(S, badN)) && /not enough free units|exactly/.test(why(S, tooMany)), `one delivered unit per backed unit (${why(S, badN)} / ${why(S, tooMany)})`);
  ok(!why(S, ful), `delivered (${why(S, ful)})`);
  ok(units(S, bike, a.id) === 1 && units(S, bike, c.id) === 1 && units(S, bike, b.id) === 0 && S.holdings.get(prj).fulfilled, 'each backer now holds a real bicycle from the factory');
  ok(![...S.holdings.keys()].some(k => k.startsWith(`${ful._h}:`)), 'no voucher out of thin air: the delivered ones are the made ones');
  const T = provenanceTree(S, bike);
  const names = (n) => [n.name, ...n.inputs.flatMap(names)];
  ok(T.parts === 11 && ['Frame', 'Wheel', 'Tyre', 'Steel (kg)', 'Rubber (kg)', 'Assembly (hour)'].every(x => names(T).includes(x)), `the bicycle's tree: frame, wheels ← tyres ← rubber, steel, hours (${T.parts} parts)`);
  const wn = T.inputs.find(x => x.name === 'Wheel'), tn = wn.inputs.find(x => x.name === 'Tyre'), rn = tn.inputs.find(x => x.name === 'Rubber (kg)');
  ok(rn.loc.lat === MINE.lat && rn.steps.some(x => x.what === 'moved' && x.loc.lat === FACTORY.lat), 'the rubber: from the mine, by truck to the factory');
  ok(T.steps.some(x => /delivered for the project Community bicycles/.test(x.what) && x.to === a.id), "the bicycle's own timeline shows the project's delivery");
  const P = provenanceTree(S, prj);
  ok(P.project && P.inputs.length === 1 && P.inputs[0].holding === bike && P.inputs[0].delivered && P.inputs[0].used_units === 2 && P.parts === 1 + T.parts, `the project's tree continues into what it delivered (${P.parts} parts)`);
  ok(P.steps.some(x => /delivered Bicycle ×1 \(project fulfilled\)/.test(x.what)), 'and its timeline lists the deliveries');
  const C = supplyChain(P);
  ok(C.hops.every(h => S.holdings.get(h.holding)?.gsp === 'good'), 'only Goods travel: no hops for hours or project shares');
  ok(new Set(C.hops.map(h => `${h.holding}|${h.kind}|${h.from_at}|${h.to_at}`)).size === C.hops.length && C.hops.filter(h => h.holding === steel && h.kind === 'move').length === 1, 'one steel lot in two parts travels once');
  ok(C.hops.some(h => h.holding === bike && h.to.lat === SHOP.lat && /delivered for the project/.test(h.what)), 'the last hop: the bicycles to where the project delivered them');
  ok(C.stages.length === 4 && C.bars.length === P.parts, `4 production stages, one bar per part (${C.stages.length}, ${C.bars.length})`);
  const bb = C.bars.find(x => x.part === '1.1');
  ok(bb.end === S.holdings.get(prj).fulfilled && C.bars.find(x => x.name === 'Wheel').end === S.holdings.get(bike).at, 'a delivered input ends at the delivery, a made-into one where its product was made');
  const VB = supplyChain(T).value, VP = C.value;
  ok(Math.abs(VB.total - T.value * T.units) < 0.05 && VB.raw > 0 && VB.labour > 0 && VB.parts.filter(x => x.kind === 'stage').length === 4, `the value build-up adds up to the bicycles' value: raw ${VB.raw} + labour ${VB.labour} + added ${VB.added} = ${VB.total}`);
  ok(Math.abs(VP.total - P.inputs.reduce((a2, x) => a2 + x.used_value, 0)) < 0.05 && VP.raw < VB.raw + 0.01, `and the project's to what it delivered (${VP.total})`);
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 13. the demo sandbox: play as a demo person (their seeded key) or as this node; nothing is written
{
  const w = createWorld({ keySeed: 'sandbox-test' });
  const rules = JSON.parse(JSON.stringify(baseRules)), d = rules.versions.at(-1).data;
  const ana = w.person('ana'), bo = w.person('boris');
  d.start_pack.genesis = [ana.id, bo.id]; d.goods.attest_required = 0; d.trade.settlement = 'barter';
  w.emit('ana', 'person_join', {}, { loc: SOF }); w.emit('boris', 'person_join', {}, { loc: SOF });
  const profiles = [['ana', ana], ['boris', bo]].map(([h, id]) => newPerson(id, { handle: h, region: 'BG-22', home: { lat: SOF.lat, lon: SOF.lon }, at: w.events[0].at }));
  const fixed = w.events.map(e => ({ ...e })), home = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-sandbox-'));
  const node = openNode({ home, root: path.join(here, '..', '..'), events: fixed, profiles, rules, keySeed: 'sandbox-test' });
  const me = node.identity.id;
  node.actAs(ana.id);
  const r1 = node.act('gsp_register', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 3 });
  ok(r1.applied && r1.sandbox && r1.event.author === ana.id && verifyEvent((({ _hash, ...e }) => e)(r1.event)) === '' && r1.event.seq === 2, `played as ana: her next event, signed with her demo key (${r1.why})`);
  node.actAs(null);
  const r2 = node.act('person_join', {});
  node.actAs(bo.id);
  const r3 = node.act('vouch', { person: me });
  node.actAs(ana.id);
  const r4 = node.act('vouch', { person: me });
  const S = node.state().S;
  ok(r2.event.author === me && r3.applied && r4.applied && S.persons.get(me)?.start_paid, 'this node joins the sandbox and two demo members vouch it in');
  ok(fixed.length === 2 && node.state().events.length === 6 && !fs.existsSync(path.join(home, 'inbox')), 'the demo file is untouched: sandbox acts stay in memory');
  let threw = ''; try { node.actAs('z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'); } catch (e) { threw = e.message; }
  ok(/no key/.test(threw), 'no playing as someone the demo has no key for');
  // the demo people answer: the nearest member holding what an offer wants takes it, signed with their demo key
  node.actAs(null);
  const eggs = node.act('gsp_register', { def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 4 });
  const o1 = node.act('offer', { holding: eggs.event._hash, units: 1, want: [{ def: { repo: 'goods', id: 'good_bread_loaf' }, units: 2 }] });
  let T = node.state().S;
  ok(o1.applied && o1.answered?.by === ana.id && (T.holdings.get(r1.event._hash).owners.get(me) || 0) === 2 && (T.holdings.get(eggs.event._hash).owners.get(ana.id) || 0) === 1 && !T.offers.get(o1.event._hash).open,
    `my offer: ana holds bread, takes my eggs and hands over 2 loaves (${JSON.stringify(o1.answered)})`);
  const o2 = node.act('offer', { holding: eggs.event._hash, units: 3, want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 1 }] });
  const o3 = node.act('offer', { holding: eggs.event._hash, units: 1, want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 1 }] });
  ok(o2.applied && !o2.answered && /free units/.test(o3.why), 'nobody holds honey: the offer stays open and its eggs are reserved');
  node.actAs(ana.id);
  const wBad = node.act('offer_withdraw', { offer: o2.event._hash });
  node.actAs(null);
  const wOk = node.act('offer_withdraw', { offer: o2.event._hash }), wAgain = node.act('offer_withdraw', { offer: o2.event._hash });
  const g = node.act('give', { holding: eggs.event._hash, units: 3, to: bo.id });
  ok(/only the seller/.test(wBad.why) && wOk.applied && /closed/.test(wAgain.why) && g.applied, `withdrawn by its seller only, once; the eggs are free again (${wBad.why} / ${wAgain.why} / ${g.why})`);
  const e2 = node.act('gsp_register', { def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 1 });
  const o4 = node.act('offer', { holding: e2.event._hash, units: 1, want: [{ def: { repo: 'goods', id: 'good_bread_loaf' }, units: 3 }] });
  ok(o4.applied && !o4.answered && o4.unanswered === 'unfair' && node.state().S.offers.get(o4.event._hash).open, `3 loaves (750) for eggs (600): over the tolerance, ana says no (${o4.unanswered})`);
  fs.rmSync(home, { recursive: true, force: true });
}

// 14. every rating change has its reason: which proposal was voted on (and when), whose proposal passed
{
  const { w, a, b, c, fold } = setup();
  const pr = w.emit('ana', 'proposal', { kind: 'text', title: 'A Saturday market day', text: 'Every Saturday.', vote_days: 2 }, { loc: SOF });
  w.emit('boris', 'vote', { proposal: pr._h, value: 4 }, { loc: SOF, other_parent: pr._h });
  w.emit('cveta', 'vote', { proposal: pr._h, value: -2, comment: 'too often' }, { loc: SOF, other_parent: pr._h });
  w.emit('station', 'vote', { proposal: pr._h, value: 5 }, { loc: SOF, other_parent: pr._h });
  w.days(3);
  w.emit('boris', 'gsp_register', { def: G('good_bread_loaf'), units: 1 }, { loc: SOF });
  const S = fold();
  const lb = S.ratings.view(b.id).log.filter(x => x.param === 'governance'), la = S.ratings.view(a.id).log.filter(x => x.param === 'governance');
  ok(lb.length === 1 && lb[0].proposal === pr._h && /voted \+4 on “A Saturday market day”/.test(lb[0].reason) && lb[0].at && lb[0].event, `a vote: its proposal, its value, when (${JSON.stringify(lb[0])})`);
  ok(/voted -2/.test(S.ratings.view(c.id).log.find(x => x.param === 'governance')?.reason || ''), 'a minus vote is a reason too');
  ok(S.proposals.get(pr._h).status === 'passed' && (la.length === 1 && la[0].proposal === pr._h && /my proposal passed: “A Saturday market day”/.test(la[0].reason) && la[0].at && !la[0].event), `a passed proposal: stamped with when it closed (${S.proposals.get(pr._h).status}, ${JSON.stringify(la)})`);
  ok(Math.abs(S.ratings.view(b.id).points.governance - lb.reduce((x, y) => x + y.delta, 0)) < 1e-9, 'the points are the sum of the reasons');
}

// 15. vouchers expire unless bartered: into the common pool, the previous holder delivers what the pool hands out
{
  const { w, a, b, c, fold } = setup();
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 3 }, { loc: SOF })._h;
  const eggs = w.emit('boris', 'gsp_register', { def: G('good_eggs_dozen'), units: 2 }, { loc: SOF })._h;
  const off = w.emit('ana', 'offer', { holding: honey, units: 1, want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  w.days(20);
  w.emit('boris', 'accept', { offer: off._h, units: 1, give: [{ holding: eggs, units: 2 }] }, { other_parent: off._h });
  const off2 = w.emit('ana', 'offer', { holding: honey, units: 2, want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  let S = fold();
  const ex = expiresAt(S, S.holdings.get(honey), a.id), exB = expiresAt(S, S.holdings.get(honey), b.id);
  ok(ex && exB && exB - ex >= 19 * 86400000, `bartered units start a new clock: ana's honey expires ${new Date(ex).toISOString().slice(0, 10)}, boris's ${new Date(exB).toISOString().slice(0, 10)}`);
  w.days(11);
  w.emit('cveta', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  S = fold();
  ok(units(S, honey, a.id) === 0 && units(S, honey, POOL) === 2 && units(S, honey, b.id) === 1, 'after 30 days ana\'s 2 unbartered jars are in the common pool; boris\'s bartered one is still his');
  ok(!S.offers.get(off2._h).open && S.offers.get(off2._h).closed === 'voucher expired', 'her open offer on them closed');
  ok(S.notices.some(n => n.to === a.id && n.kind === 'voucher_expired' && n.units === 2) && units(S, eggs, a.id) === 2, 'she is told; the eggs she got by barter on day 20 are still hers');
  const cb = w.emit('cveta', 'gsp_register', { def: G('good_bread_loaf'), units: 5 }, { loc: SOF })._h;
  const sw = w.emit('cveta', 'swap', { give: [{ holding: cb, units: 5 }], want: [{ def: G('good_honey_jar'), units: 1 }], pool: POOL }, { loc: SOF });
  S = fold();
  const d = [...(S.deliveries?.values() || [])].find(x => x.kind === 'pool_expired');
  ok(!why(S, sw) && units(S, honey, c.id) === 1 && d?.from === a.id && d.to === c.id && d.units === 1 && d.status === 'owed', `the pool swaps a jar to cveta: ana, its previous holder, owes the delivery (${why(S, sw)})`);
  const ok2 = w.emit('cveta', 'courier', { delivery: d.id, status: 'delivered' }, { loc: SOF });
  S = fold();
  ok(!why(S, ok2) && S.deliveries.get(d.id).status === 'delivered', 'cveta confirms it came');
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 16. wealth: the richer get exponentially less of the package, a smaller barter tolerance, and greedy for hoarding
{
  const { w, a, b, c, st, fold } = setup();
  w.emit('cveta', 'gsp_register', { def: G('good_bicycle'), units: 4 });                                  // 20000
  const bread = w.emit('boris', 'gsp_register', { def: G('good_bread_loaf'), units: 20 })._h;
  w.emit('boris', 'give', { holding: bread, units: 12, to: POOL });                                       // boris keeps 2000
  w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 2 });                                // 1200
  const prop = w.emit('ana', 'proposal', { kind: 'monthly_package', region: 'BG-22', vote_days: 2, items: [{ def: G('good_bread_loaf'), units: 2 }] });
  for (const n of ['boris', 'cveta', 'station']) w.emit(n, 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  w.days(28);
  let S = fold();
  const L = (id) => S.package_log.find(x => x.person === id && x.month === '2027-02');
  ok(S.wealth?.mean > 0 && L(a.id)?.got[0]?.units === 2 && !L(a.id).share, `ana, under the average (${S.wealth?.mean}), gets the whole package`);
  ok(L(c.id)?.share < 0.25 && L(c.id).reduced[0]?.units === 2 && !L(c.id).got.length && Math.abs(wealthShare(S, c.id) - L(c.id).share) < 0.001, `cveta, 3.4× the average, gets ${L(c.id)?.share} of it: no bread`);
  ok(S.ratings.view(c.id).log.some(x => x.param === 'greedy' && /the members' average/.test(x.reason)) && !S.ratings.view(a.id).log.some(x => x.param === 'greedy'), 'holding over twice the average raises greedy; ana not');
  // the same deal, 9.6 % in the taker's favour: within ana's ±15 %, over cveta's (±15 % × her share)
  const k = w.emit('boris', 'gsp_register', { def: G('good_ketchup'), units: 2 })._h;
  const o1 = w.emit('boris', 'offer', { holding: k, units: 1, want: [{ def: G('svc_cooking_hour'), units: 1 }] });
  const o2 = w.emit('boris', 'offer', { holding: k, units: 1, want: [{ def: G('svc_cooking_hour'), units: 1 }] });
  const ca = w.emit('ana', 'gsp_register', { def: G('svc_cooking_hour'), units: 1 })._h, cc = w.emit('cveta', 'gsp_register', { def: G('svc_cooking_hour'), units: 1 })._h;
  const t1 = w.emit('ana', 'accept', { offer: o1._h, units: 1, give: [{ holding: ca, units: 1 }] }, { other_parent: o1._h });
  const t2 = w.emit('cveta', 'accept', { offer: o2._h, units: 1, give: [{ holding: cc, units: 1 }] }, { other_parent: o2._h });
  S = fold();
  ok(!why(S, t1) && !why(S, t2) && !S.trades.get(t1._h).greedy_buyer && S.trades.get(t2._h).greedy_buyer, 'ana takes it fairly; cveta, rich, is marked greedy for the same deal');
  ok(S.ratings.view(c.id).log.some(x => x.param === 'greedy' && /took 15\.00 gL for 13\.69 gL/.test(x.reason) && x.trade === t2._h), 'with the reason and the trade');
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 17. the discussions (discussions-tree.md): gold and art practically never expire (2.5), the rich keep the giver's
// clock (4.2), a short pool serves the poorest first (2.5 / 3.6)
{
  const { w, a, fold } = setup();
  const gold = w.emit('ana', 'gsp_register', { def: G('good_gold_g'), units: 2 }, { loc: SOF })._h;
  const art = w.emit('ana', 'gsp_register', { def: G('good_painting'), units: 1 }, { loc: SOF })._h;
  const S = fold();
  const years = (h, o) => (expiresAt(S, S.holdings.get(h), o) - Date.parse(S.holdings.get(h).at)) / (365 * 86400000);
  ok(years(gold, a.id) > 99 && years(art, a.id) > 99, `gold and a painting last ~100 years (${years(gold, a.id).toFixed(1)}, ${years(art, a.id).toFixed(1)})`);
}
{
  const { w, a, b, c, fold } = setup();
  const bikes = w.emit('cveta', 'gsp_register', { def: G('good_bicycle'), units: 4 }, { loc: SOF })._h;
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 2 }, { loc: SOF })._h;
  const bread = w.emit('boris', 'gsp_register', { def: G('good_bread_loaf'), units: 20 }, { loc: SOF })._h;
  w.emit('boris', 'give', { holding: bread, units: 2, to: POOL });                                        // the pool: 2 loaves
  const prop = w.emit('ana', 'proposal', { kind: 'monthly_package', region: 'BG-22', vote_days: 2, items: [{ def: G('good_bread_loaf'), units: 2 }] });
  for (const n of ['boris', 'cveta', 'station']) w.emit(n, 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  let S = fold();
  const years = (h, o) => (expiresAt(S, S.holdings.get(h), o) - Date.parse(S.holdings.get(h).at)) / (365 * 86400000);
  ok(Math.abs(years(bikes, c.id) - 1) < 0.01 && years(eggs, a.id) < 0.1, `a bicycle a year, eggs 30 days (${years(bikes, c.id).toFixed(2)}, ${(years(eggs, a.id) * 365).toFixed(0)} d)`);
  w.days(28);
  w.emit('ana', 'give', { holding: eggs, units: 1, to: c.id });                                           // to the rich
  w.emit('ana', 'give', { holding: eggs, units: 1, to: b.id });
  S = fold();
  const W = S.wealth, day = 86400000, reg = Date.parse(S.holdings.get(eggs).at);
  ok(W.by.get(c.id) >= 2 * W.mean && W.by.get(b.id) < 2 * W.mean, `cveta is over twice the average (${W.by.get(c.id)} vs ${W.mean}), boris not`);
  ok(expiresAt(S, S.holdings.get(eggs), c.id) === reg + 30 * day && expiresAt(S, S.holdings.get(eggs), b.id) > reg + 57 * day, 'eggs given to cveta keep ana\'s clock (2 days left); boris\'s start again');
  const log = S.package_log.filter(x => x.month === '2027-02'), order = log.map(x => W.by.get(x.person) ?? 0);
  ok(order.every((v, i) => !i || order[i - 1] <= v), `the package went out poorest first (${order.join(' ≤ ')})`);
  ok(log[0].got.reduce((x, g) => x + g.units, 0) === 2 && log.slice(1).every(x => !x.got.length), 'only 2 loaves in the pool: the poorest member got them');
  ok(invariant(S).drift === 0, 'invariant drift 0');
}

// 18. a proven provider may ask more (S-09 Proposal B, essay 3.3): the seller's tolerance grows with the trade rating
{
  const { w, a, b, fold } = setup();
  w.emit('boris', 'gsp_register', { def: G('good_bread_loaf'), units: 1 }, { loc: SOF });
  const S = fold();
  const t0 = tolerances(S, b.id);
  for (let i = 0; i < 5; i++) S.ratings.trade(b.id, 5);                 // five 5-star trades: (5×3 + 5×5) / 10 = 4 stars → 75
  const t1 = tolerances(S, b.id), ta = tolerances(S, a.id);
  ok(Math.abs(t0.seller - 0.15) < 1e-9 && Math.abs(t1.seller - 0.225) < 1e-9 && Math.abs(t1.taker - 0.15) < 1e-9 && Math.abs(ta.seller - 0.15) < 1e-9,
    `boris, rated 4★ after five 5★ trades, may ask ±${(t1.seller * 100).toFixed(1)} % as a seller; as a taker, and ana, ±15 %`);
  for (let i = 0; i < 3; i++) S.ratings.trade(a.id, 1);
  ok(Math.abs(tolerances(S, a.id).seller - 0.15) < 1e-9, 'a bad rating never shrinks it under the base tolerance (the greedy mark and the score do that)');
}

// 19. founding goods (rules 1.2.0 goods.founding_attest): the genesis member's Goods count as attested while fewer
// other members than attest_required exist; after that, and for everyone else, the attests are needed
for (const on of [true, false]) {
  const w = createWorld();
  const [a, b, c] = NAMES.map(w.person);
  const rules = JSON.parse(JSON.stringify(baseRules)), d = rules.versions.at(-1).data;
  d.start_pack.genesis = [a.id]; d.start_pack.vouches_required = 1; d.goods.attest_required = 2; d.goods.founding_attest = on; d.trade.settlement = 'barter';
  const fold = () => foldLedger(w.events, { rules, catalog, asOf: w.now() });
  w.emit('ana', 'person_join', {}, { loc: SOF });
  const g1 = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 3 }, { loc: SOF })._h;
  w.emit('boris', 'person_join', {}, { loc: SOF }); w.emit('ana', 'vouch', { person: b.id });
  const g2 = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 2 }, { loc: SOF })._h;
  const gb = w.emit('boris', 'gsp_register', { def: G('good_tomato_kg'), units: 4 }, { loc: SOF })._h;
  w.emit('cveta', 'person_join', {}, { loc: SOF }); w.emit('ana', 'vouch', { person: c.id });
  const g3 = w.emit('ana', 'gsp_register', { def: G('good_potato_kg'), units: 5 }, { loc: SOF })._h;
  const S = fold(), m = (h) => !!S.holdings.get(h)?.minted;
  if (on) {
    ok(m(g1) && m(g2) && S.holdings.get(g1).founding, 'founding: ana\'s goods count as attested while she has fewer than 2 fellow members');
    ok(!m(gb), 'founding is only for the genesis member: boris\'s good still waits for 2 attests');
    ok(!m(g3), 'with 2 fellow members the founding ends: ana\'s next good needs attests again');
    ok(invariant(S).drift === 0, 'founding: invariant drift 0');
  } else ok(!m(g1) && !m(g2) && !m(g3), 'founding_attest off (rules 1.1.0): nothing is attested without attests');
}

// 20. one vote each (rules 1.3.0 governance.one_vote): a vote is final — no changing it, no rating points twice
for (const on of [true, false]) {
  const { w, b, rules, fold } = setup();
  rules.versions.at(-1).data.governance.one_vote = on;
  const pr = w.emit('ana', 'proposal', { kind: 'text', title: 'A Saturday market day', text: 'Every Saturday.', vote_days: 2 }, { loc: SOF });
  w.emit('boris', 'vote', { proposal: pr._h, value: 4 }, { other_parent: pr._h });
  const S1 = fold(), gov1 = S1.ratings.view(b.id).governance;
  const again = w.emit('boris', 'vote', { proposal: pr._h, value: -2, comment: 'changed my mind' }, { other_parent: pr._h });
  const S = fold(), v = S.proposals.get(pr._h).votes.get(b.id);
  if (on) ok(why(S, again) === 'already voted (a vote is final)' && v.value === 4 && S.ratings.view(b.id).governance === gov1, `one vote: boris's second vote is refused, his +4 stands, no rating for voting again (${why(S, again)})`);
  else ok(!why(S, again) && v.value === -2, 'one_vote off (rules ≤ 1.2.0): the second vote replaces the first');
}

// 21. a new project, planned (user 2026-12-09 "start a new project", "use 8B to help me with the plan"): the 8B's plan is
// checked against the catalog and made fair; no 8B → the template's plan. Its two events start a real project.
{
  ok(!validatePlan({ template: 'prj_moon_base' }, { catalog }).plan, 'a plan for a template that does not exist is dropped');
  const { plan, problems } = validatePlan({ template: 'prj_school_garden', title: 'Garden at school 12', shares: 30, days: 3,
    asks: [{ def: 'svc_project_work_hour', units: 20 }, { def: 'good_unicorn', units: 1 }, { def: 'good_tomato_kg', units: 2.5 }] }, { catalog });
  ok(plan.shares === 10 && plan.days === 30, `shares clamped to the template's party (${plan.shares}), days to 30 (${plan.days})`);
  ok(plan.asks.length === 1 && plan.asks[0].def.id === 'svc_project_work_hour', `unknown and half units dropped (${problems.join('; ')})`);
  ok(plan.asks[0].units === 15 && plan.fair, `20 work hours (≈ 273.80 gL) for a 200 gL share scaled to ${plan.asks[0].units} h (≈ ${plan.ask_value / 100} gL)`);
  // what the 8B needs in addition (user 2026-12-09: "Make the 8B report what he needs in addition. To do as much as he can")
  ok(plan.needs.some(n => n.kind === 'catalog' && /good_unicorn/.test(n.what)), 'an ask that is not in the catalog is kept as a need');
  const nq = validatePlan({ template: 'prj_school_garden', asks: [], needs: [{ what: 'a rotavator', kind: 'tool', why: 'to dig the beds' }, { what: 'x', kind: 'dragon' }, 'the school director agrees'],
    questions: ['How big is the yard?', ''], assumptions: ['about 200 m² of yard'] }, { catalog }).plan;
  ok(nq.needs.length === 3 && nq.needs[0].kind === 'tool' && nq.needs[1].kind === 'information' && nq.needs[2].what === 'the school director agrees' && nq.questions.length === 1 && nq.assumptions.length === 1,
    `needs (an unknown kind → information), questions and assumptions are carried (${JSON.stringify(nq.needs)})`);
  {
    const answer = { template: 'prj_school_playground', title: 'Playground at school 12', shares: 8, asks: [{ def: 'svc_project_work_hour', units: 15 }], steps: ['Measure the yard', 'Build'], questions: ['Who owns the yard?'], needs: [{ what: 'a welder', kind: 'skill' }] };
    const fake = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] }), text: async () => '' });
    const r = await planProject({ catalog, text: 'a playground for the school', cfg: { url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, fetchImpl: fake });
    ok(r.source === '8b+template' && r.plan.template.id === 'prj_school_garden' && r.plan.steps[0] === 'Measure the yard' && r.plan.questions[0] === 'Who owns the yard?' &&
      r.plan.needs.some(n => n.kind === 'skill') && r.plan.needs.some(n => n.kind === 'catalog' && /prj_school_playground/.test(n.what)),
      `an unknown template: the 8B's steps, questions and needs are kept on the nearest template, the missing template a need (${r.source} ${r.plan?.template?.id})`);
  }
  const tp = validatePlan(templatePlan({ catalog, text: 'a garden for the school kids' }), { catalog }).plan;
  ok(tp.template.id === 'prj_school_garden' && tp.asks[0].units === 15, 'no 8B: the template that matches the idea, work hours worth a share');
  const { w, fold } = setup();
  const reg = w.emit('ana', plan.events[0].type, plan.events[0].body, { loc: SOF });
  const off = w.emit('ana', plan.events[1].type, { ...plan.events[1].body, holding: reg._h }, { loc: SOF });
  const S = fold(), o = S.offers.get(off._h);
  ok(!why(S, reg) && o?.open && o.units_left === 10 && o.want[0].def === 'svc_project_work_hour' && o.want[0].units === 15, `the plan's two events start the project: 10 shares, each for 15 work hours (${why(S, reg) || why(S, off)})`);
}

// 22. how it travels (user 2026-12-09: "postal service, courier service and the Station"): via post the sender says
// posted with a tracking number (on time), the receiver confirms; a lost parcel is the sender's. Via station the sender
// drops it there, the station confirms it is on its shelf, the receiver takes it home.
{
  const { w, a, b, st, fold } = setup();
  const pb = (S, x) => S.ratings.raw.get(x.id)?.promise_broken || 0;
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: SOF })._h;
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 20 }, { loc: SOF })._h;
  const off = w.emit('ana', 'offer', { holding: bread, units: 12, per: 4, want: [{ def: G('good_honey_jar'), units: 1 }] });
  const badVia = w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey, units: 1 }], deliver: true, via: 'pigeon' }, { other_parent: off._h });
  const noSt = w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey, units: 1 }], deliver: true, via: 'station' }, { other_parent: off._h });
  const post = w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey, units: 1 }], deliver: true, via: 'post', delivery_days: 5 }, { other_parent: off._h, loc: SOF });
  let S = fold();
  ok(/via is courier \| post \| station/.test(why(S, badVia)) && /name the station/.test(why(S, noSt)), `via is courier, post or station; via station names it (${why(S, noSt)})`);
  const ds = [...S.deliveries.values()].filter(d => d.swap === post._h), bread2b = ds.find(d => d.from === a.id), honey2a = ds.find(d => d.from === b.id);
  ok(!why(S, post) && ds.every(d => d.via === 'post'), `accept via post: both deliveries go by post (${why(S, post)})`);
  const noTrack = w.emit('ana', 'courier', { delivery: bread2b.id, status: 'posted', carrier: 'Bulgarian Posts' });
  const posted = w.emit('ana', 'courier', { delivery: bread2b.id, status: 'posted', carrier: 'Bulgarian Posts', tracking: 'RR123456789BG' });
  const byCourier = w.emit('cveta', 'courier', { delivery: honey2a.id, status: 'picked_up' });
  const boris2 = w.emit('boris', 'courier', { delivery: honey2a.id, status: 'posted', carrier: 'Econt', tracking: 'EC-998877' });
  w.days(3);
  const got = w.emit('boris', 'courier', { delivery: bread2b.id, status: 'delivered' });
  S = fold();
  const d1 = S.deliveries.get(bread2b.id);
  ok(/tracking number/.test(why(S, noTrack)) && !why(S, posted) && d1.tracking === 'RR123456789BG' && d1.courier === 'post:Bulgarian Posts', `posted needs a tracking number; Ana posted the bread (${why(S, noTrack)})`);
  ok(/via post: the sender says posted/.test(why(S, byCourier)), 'via post no courier picks it up');
  ok(!why(S, got) && d1.status === 'delivered' && !d1.late && pb(S, a) === 0, 'Boris confirms the parcel came: delivered, on time for Ana');
  w.days(12);
  w.emit('cveta', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  S = fold();
  ok(S.deliveries.get(honey2a.id).status === 'failed' && pb(S, b) === 1, `Boris's parcel never came: failed, the sender's penalty (${S.deliveries.get(honey2a.id).status}, ${why(S, boris2)})`);
  // via station: Boris drops the honey at the station, it confirms, Ana takes it home
  const off2 = w.emit('boris', 'offer', { holding: honey, units: 2, want: [{ def: G('good_bread_loaf'), units: 3 }] });
  const viaSt = w.emit('ana', 'accept', { offer: off2._h, units: 1, give: [{ holding: bread, units: 3 }], deliver: true, via: 'station', station: st.id }, { other_parent: off2._h, loc: SOF });
  S = fold();
  const h2a = [...S.deliveries.values()].find(d => d.swap === viaSt._h && d.from === b.id);
  ok(!why(S, viaSt) && h2a?.drop === st.id, `accept via the station: Boris's honey is owed to the station (${why(S, viaSt)})`);
  const anaSays = w.emit('ana', 'courier', { delivery: h2a.id, status: 'delivered' });
  const shelf = w.emit('station', 'courier', { delivery: h2a.id, status: 'delivered' });
  const pick = w.emit('ana', 'pickup', { holding: honey, units: 1, station: st.id });
  w.emit('station', 'station_ack', { pickup: pick._h }, { other_parent: pick._h, loc: SOF });
  S = fold();
  ok(/the station confirms/.test(why(S, anaSays)) && !why(S, shelf) && S.deliveries.get(h2a.id).delivered_to === st.id, `only the station confirms it is on its shelf (${why(S, anaSays)})`);
  ok((S.pickups || []).some(p => p.by === a.id && p.holding === honey && p.station === st.id), 'Ana takes the honey home from the station');
  ok(invariant(S).drift === 0, 'delivery via: invariant drift 0');
}

// 23. an expired offer no longer holds its units (user 2026-12-09: "take" was refused for aluminium an offer of April held)
{
  const { w, b, fold } = setup();
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 4 }, { loc: SOF })._h;
  w.emit('ana', 'offer', { holding: bread, units: 4, want: [{ def: G('good_honey_jar'), units: 1 }], days: 2 });
  const early = w.emit('ana', 'give', { holding: bread, units: 4, to: b.id });
  w.days(3);
  const later = w.emit('ana', 'give', { holding: bread, units: 4, to: b.id });
  const S = fold();
  ok(why(S, early) === 'not enough free units' && !why(S, later) && units(S, bread, b.id) === 4, `units in an open offer are held; once it expired they are free (${why(S, later)})`);
}

// 24. suggestions I can act on (user 2026-12-09: "I see none that is not 'I lack what it wants'"): the take shrinks to
//     the bundles my free vouchers cover (an open offer holds its units); when none fits, one of mine is proposed
{
  const { w, a, fold } = setup();
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 2 }, { loc: SOF })._h;
  w.emit('ana', 'gsp_register', { def: G('good_potato_kg'), units: 10 }, { loc: SOF });
  w.emit('ana', 'offer', { holding: bread, units: 1, want: [{ def: G('good_ketchup'), units: 1 }] });     // holds 1 of the 2 loaves
  const eggs = w.emit('boris', 'gsp_register', { def: G('good_eggs_dozen'), units: 6 }, { loc: SOF })._h;
  w.emit('boris', 'offer', { holding: eggs, units: 6, want: [{ def: G('good_bread_loaf'), units: 1 }] });
  const honey = w.emit('cveta', 'gsp_register', { def: G('good_honey_jar'), units: 2 }, { loc: SOF })._h;
  w.emit('cveta', 'offer', { holding: honey, units: 2, want: [{ def: G('good_tomato_kg'), units: 3 }] });
  w.emit('ana', 'wish', { def: G('good_eggs_dozen'), units: 6 });
  w.emit('ana', 'wish', { def: G('good_honey_jar'), units: 1 });
  const S = fold();
  const sg = suggestions(S, a.id, {});
  const e = sg.find(x => x.wish === 'good_eggs_dozen'), h = sg.find(x => x.wish === 'good_honey_jar');
  ok(e?.affordable && e.units === 1 && e.wished === 6 && e.give[0].units === 1, `eggs: one bundle for my one free loaf, not 6 I cannot give (${JSON.stringify(e && { u: e.units, a: e.affordable })})`);
  ok(h && !h.affordable && h.counter?.def === 'good_potato_kg' && h.counter.units === 5 && h.counter.value >= 1200, `honey: I lack tomatoes, so 5 kg of my potatoes are offered instead (${JSON.stringify(h?.counter)})`);
  ok(sg[0].affordable && sg.at(-1) === h, 'what I can take comes first, then the counter-offers');
}

// 25. my monthly package (user 2026-12-09: "when should the next one come, and what it contains"): the next date,
//     each item at my share with what the pool holds now, and the obligations I owe
{
  const { w, a, b, c, st, fold } = setup();
  const bread = w.emit('cveta', 'gsp_register', { def: G('good_bread_loaf'), units: 20 })._h;
  w.emit('cveta', 'give', { holding: bread, units: 6, to: POOL });
  const prop = w.emit('ana', 'proposal', { kind: 'monthly_package', region: 'BG-22', vote_days: 2,
    items: [{ def: G('good_bread_loaf'), units: 2 }, { def: G('infra_road_work_hour'), units: 4, obligation: true }] });
  for (const n of ['boris', 'cveta', 'station']) w.emit(n, 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  w.days(28);
  w.emit('ana', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  const S = fold(), pk = personView(S, a.id).package;
  const br = pk.items.find(x => !x.obligation), ow = pk.items.find(x => x.obligation);
  ok(pk.next_at?.startsWith('2027-03-01') && pk.region === 'BG-22' && pk.share === 1, `the next package comes at the next month close (${pk.next_at})`);
  ok(br.get === 2 && br.pool_has === 0 && br.short === 2 && ow.units === 4, `bread: 2 for me, the pool is empty now → short 2; 4 road-work hours owed (${JSON.stringify(br)})`);
  ok(pk.owed.length === 1 && pk.owed[0].units === 4 && pk.owed[0].due_by.startsWith('2027-03-01') && pk.value === 2 * 250, `owed now: 4 hours by 2027-03-01; the package is worth its goods (${pk.value})`);
}

// 26. obligations that suit my profile (user 2026-12-09: "propose obligations suitable for your profile: age, gender,
//     interests, strong expertise") — never by gender; a company's obligations are not a person's
{
  const oc = createCatalog();
  const ob = (id, tags) => oc.add('infrastructure', { id, name: id, gsp: 'service', ref_value: 1369, unit: 'hour', voucher: 'infrastructure_participation', tags });
  ob('infra_park_upkeep_hour', ['community_service', 'gardening', 'outdoors', 'physical']);
  ob('infra_tutoring_duty_hour', ['civic_service', 'teaching', 'math', 'children']);
  ob('infra_probono_expert_hour', ['community_service', 'expert', 'software', 'accounting']);
  ob('infra_developer_contribution_m2', ['institutional', 'group', 'construction']);
  oc.add('services', { id: 'svc_haircut', name: 'Haircut', gsp: 'service', ref_value: 2400 });
  const prof = { expertise: ['programmer'], interests: ['teaching', 'gardening'], birth_year: 1950 };
  const r = suitedObligations({ profile: prof, catalog: oc, year: 2027 });
  ok(r[0].def.id === 'infra_probono_expert_hour' && r[0].why.some(x => /expertise: .*software/.test(x)), `a programmer: pro-bono expert hours first (${r.map(x => x.def.id).join(', ')})`);
  ok(r.at(-1).def.id === 'infra_park_upkeep_hour' && r.at(-1).why.some(x => /65\+/.test(x)) && !r.some(x => x.def.id === 'infra_developer_contribution_m2') && r.length === 3, 'at 77 the physical park work comes last; only obligation defs, none of a company');
  const g1 = suitedObligations({ profile: { ...prof, gender: 'female' }, catalog: oc, year: 2027 }), g2 = suitedObligations({ profile: { ...prof, gender: 'male' }, catalog: oc, year: 2027 });
  ok(JSON.stringify(g1) === JSON.stringify(g2) && JSON.stringify(g1) === JSON.stringify(r), 'gender never changes the ranking');
  ok(suitedObligations({ catalog: oc, group: true }).map(x => x.def.id).join() === 'infra_developer_contribution_m2', "a company's obligations: the institutional ones");
  const me = identityFromSeed(Buffer.alloc(32, 7));
  ok(newPerson(me, { handle: 'ana', birth_year: 1985, gender: 'f', interests: ['music'], expertise: ['law'] }).birth_year === 1985, 'a profile keeps birth_year, gender, interests, expertise');
  let bad = 0;
  for (const p of [{ birth_year: 1800 }, { birth_year: 1985.5 }, { interests: 'music' }, { expertise: Array(21).fill('x') }, { gender: 'x'.repeat(33) }]) try { newPerson(me, { handle: 'ana', ...p }); } catch { bad++; }
  ok(bad === 5, `bad profile fields are refused (${bad}/5)`);
}

// 27. infrastructure work for infrastructure work only (user 2026-12-09): road-work hours are offered for hours of other
//     infrastructure work, never for goods; an owed obligation may change hands that way, person to person — whoever
//     holds it owes the work; never given, never to a pool, never in a station swap or a ring
{
  const { w, a, b, c, st, fold } = setup();
  catalog.add('infrastructure', { id: 'infra_park_upkeep_hour', name: 'Park upkeep (hour)', gsp: 'service', ref_value: 1369, voucher: 'infrastructure_participation' });
  catalog.add('infrastructure', { id: 'infra_clinic_visit', name: 'Clinic visit', gsp: 'service', ref_value: 3500 });
  const prop = w.emit('ana', 'proposal', { kind: 'monthly_package', region: 'BG-22', vote_days: 2, items: [{ def: G('infra_road_work_hour'), units: 4, obligation: true }] });
  for (const n of ['boris', 'cveta', 'station']) w.emit(n, 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  w.days(28);
  w.emit('ana', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  let S = fold();
  const owes = (who) => [...S.holdings.values()].find(h => h.obligation && h.obligated === who);
  const oa = owes(a.id), ob = owes(b.id);
  const road = w.emit('cveta', 'gsp_register', { def: G('infra_road_work_hour'), units: 3 })._h;
  const bread = w.emit('cveta', 'gsp_register', { def: G('good_bread_loaf'), units: 3 })._h;
  const forBread = w.emit('cveta', 'offer', { holding: road, units: 1, want: [{ def: G('good_bread_loaf'), units: 2 }] });
  const breadForRoad = w.emit('cveta', 'offer', { holding: bread, units: 1, want: [{ def: G('infra_road_work_hour'), units: 1 }] });
  const forVisit = w.emit('cveta', 'offer', { holding: road, units: 1, want: [{ def: G('infra_clinic_visit'), units: 1 }] });
  const giveAway = w.emit('ana', 'offer', { holding: oa.id, units: 1, price: 0 });
  // Ana would rather keep the park than the road: she offers 2 of her owed road hours for 2 park-upkeep hours; Boris owes park work
  const fair = w.emit('ana', 'offer', { holding: oa.id, units: 2, want: [{ def: G('infra_park_upkeep_hour'), units: 1 }] });
  S = fold();
  ok(why(S, forBread) === 'infrastructure work is bartered only for other infrastructure work' && why(S, breadForRoad) === why(S, forBread) && why(S, forVisit) === why(S, forBread), `road work for bread, bread for road work, road work for a clinic visit: refused (${why(S, forVisit)})`);
  ok(/never given away/.test(why(S, giveAway)) && !why(S, fair), `an obligation is never given away; offered for other infrastructure work it is fine (${why(S, fair)})`);
  const park = w.emit('boris', 'gsp_register', { def: G('infra_park_upkeep_hour'), units: 2 })._h;
  const take = w.emit('boris', 'accept', { offer: fair._h, units: 2, give: [{ holding: park, units: 2 }] }, { other_parent: fair._h });
  const toPool = w.emit('ana', 'give', { holding: oa.id, units: 1, to: POOL });
  const sw = w.emit('cveta', 'swap', { give: [{ holding: road, units: 1 }], want: [{ def: G('good_bread_loaf'), units: 1 }], station: st.id });
  S = fold();
  ok(!why(S, take) && units(S, oa.id, a.id) === 2 && units(S, oa.id, b.id) === 2 && units(S, park, a.id) === 2, `Boris took 2 of Ana's owed road hours for 2 park hours (${why(S, take)})`);
  ok(/not transferable/.test(why(S, toPool)) && why(S, sw) === 'swap: infrastructure work is bartered only for other infrastructure work', `never into a pool; a station swap of road work for bread is refused (${why(S, sw)})`);
  const vb = personView(S, b.id).package.owed, va = personView(S, a.id).package.owed;
  ok(vb.some(o => o.holding === oa.id && o.units === 2 && o.from === a.id) && va.find(o => o.holding === oa.id)?.units === 2, 'Boris now owes 2 of those hours (taken over from Ana); Ana owes the other 2');
  w.days(32);
  w.emit('ana', 'wish', { def: G('good_eggs_dozen'), units: 2 });
  S = fold();
  ok(S.notices.some(n => n.kind === 'obligation_missed' && n.to === b.id && n.holding === oa.id && n.units === 2), 'not done by the month close: the one who holds it is marked, not Ana');
  ok(invariant(S).drift === 0, 'infrastructure for infrastructure: invariant drift 0');
}

// 28. fair barter raises the trade rating; a station does not, and keeps near value (user 2026-12-09: "Barter with other
//     people raises your trade (if not greedy but fair). Barter with stations do not. But the station will always
//     propose you near by 2-3% tolerance" … "ok, let it be +- 5% on the station"; rules 1.5.0)
{
  const { w, a, b, c, st, fold } = setup();
  const bike = w.emit('ana', 'gsp_register', { def: G('good_bicycle'), units: 5 }, { loc: SOF })._h;
  const hair = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 9 }, { loc: SOF })._h;
  const fairs = (S, p) => S.ratings.view(p.id).points.fair_barters;
  const trade0 = fold().ratings.view(a.id).trade;
  const barter = (h = hair) => { const o = w.emit('ana', 'offer', { holding: bike, units: 1, want: [{ def: G('svc_haircut'), units: 2 }] }, { loc: SOF });
    return w.emit('boris', 'accept', { offer: o._h, units: 1, give: [{ holding: h, units: 2 }] }, { other_parent: o._h, loc: SOF }); };
  const t1 = barter();
  let S = fold();
  ok(!why(S, t1) && fairs(S, a) === 1 && fairs(S, b) === 1 && S.ratings.view(a.id).trade > trade0, `a fair barter (a bicycle for 2 haircuts, 5000 for 4800) raises both trade ratings (${trade0} → ${S.ratings.view(a.id).trade})`);
  ok(S.ratings.view(b.id).log.some(l => l.param === 'trade' && l.fair && l.with === a.id), 'the rating log says why: a fair barter with Ana');
  barter();
  S = fold();
  ok(fairs(S, a) === 1 && fairs(S, b) === 1, 'the same pair again within 30 days: no more credit (two accounts cannot farm it)');
  w.days(31);
  const hair2 = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 5 }, { loc: SOF })._h;   // (the old ones went to the pool, unmoved)
  barter(hair2);
  ok(fairs(fold(), a) === 2, 'a month later the pair earns it again');
  // greedy: 1 ice cream (300) for a haircut (2400): no credit to either side
  const ice = w.emit('cveta', 'gsp_register', { def: G('good_icecream'), units: 10 }, { loc: SOF })._h;
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 3 }, { loc: SOF })._h;   // 2 wait in the refused swap
  const og = w.emit('cveta', 'offer', { holding: ice, units: 1, want: [{ def: G('svc_haircut'), units: 1 }] }, { loc: SOF });
  w.emit('boris', 'accept', { offer: og._h, units: 1, give: [{ holding: hair2, units: 1 }] }, { other_parent: og._h, loc: SOF });
  S = fold();
  ok(!fairs(S, c) && fairs(S, b) === 2 && [...S.trades.values()].some(t => t.offer === og._h && t.greedy), 'a greedy barter earns no trade credit');
  // a station swap: no credit; the pool gives at most +5 % over what it gets
  w.emit('cveta', 'give', { holding: ice, units: 9, to: POOL });
  const over = w.emit('ana', 'swap', { give: [{ holding: honey, units: 2 }], want: [{ def: G('good_icecream'), units: 9 }], station: st.id }, { loc: SOF });
  w.emit('station', 'station_ack', { swap: over._h }, { other_parent: over._h, loc: SOF });
  const near = w.emit('ana', 'swap', { give: [{ holding: honey, units: 1 }], want: [{ def: G('good_icecream'), units: 4 }], station: st.id }, { loc: SOF });
  const ack = w.emit('station', 'station_ack', { swap: near._h }, { other_parent: near._h, loc: SOF });
  S = fold();
  ok(S.pending_swaps.get(over._h)?.status === 'pending' && /at most \+10%/.test(S.rejected.find(r => r.type === 'station_ack' && r.at > S.pending_swaps.get(over._h).at)?.why || ''), 'a station gives at most +10 %: 2700 for 2400 (12.5 %, inside the barter ±15 %) is refused at the station');
  ok(!why(S, ack) && units(S, ice, a.id) === 4 && fairs(S, a) === 2 && fairs(S, st) === 0, `1200 for 1200 at the station: done, and no trade credit for anyone (${why(S, ack)})`);
  ok(invariant(S).drift === 0, 'fair barter: invariant drift 0');
}

// 29. a project's plan in the ledger, and the step in progress (user 2026-12-09: "I want the people to see the whole plan
//     in the supply chain and the part that is currently in progress")
{
  const { w, fold } = setup();
  const prj = w.emit('ana', 'gsp_register', { def: G('prj_community_bikes'), units: 10, title: 'Community Skateboards' }, { loc: SOF })._h;
  const steps = ['Design the prototype', 'Source the materials', 'Build the decks', 'Test them', 'Hand them out'];
  const pl = w.emit('ana', 'project_plan', { project: prj, steps, needs: [{ what: 'a workshop', kind: 'place', why: 'to build in' }], goal: 'skateboards for the kids' });
  const notLead = w.emit('boris', 'project_plan', { project: prj, steps: ['mine now'] });
  const twice = w.emit('ana', 'project_plan', { project: prj, steps: ['a', 'a'] });
  let S = fold(), v = projectPlanView(S.holdings.get(prj));
  ok(!why(S, pl) && v.steps.length === 5 && v.current === 0 && v.done === 0 && v.needs[0].kind === 'place' && v.goal === 'skateboards for the kids', `the lead signs the plan: 5 steps, the first is next (${why(S, pl)})`);
  ok(/only the project lead/.test(why(S, notLead)) && /no two the same/.test(why(S, twice)), 'only the lead plans; no two steps the same');
  const s0 = w.emit('ana', 'project_step', { project: prj, step: 0, status: 'done', note: 'drawn with the kids' });
  const s1 = w.emit('ana', 'project_step', { project: prj, step: 1, status: 'in_progress' });
  const bad = w.emit('ana', 'project_step', { project: prj, step: 9, status: 'done' });
  const byB = w.emit('boris', 'project_step', { project: prj, step: 2, status: 'done' });
  S = fold(); v = projectPlanView(S.holdings.get(prj));
  ok(!why(S, s0) && !why(S, s1) && v.done === 1 && v.current === 1 && v.steps[1].status === 'in_progress' && v.steps[0].note === 'drawn with the kids' && v.steps[1].started_at, `step 1 done with a note, step 2 in progress — it is the current one (${v.current})`);
  ok(/step 0..4/.test(why(S, bad)) && /only the project lead/.test(why(S, byB)), 'a step that does not exist, or by someone else: refused');
  const rev = w.emit('ana', 'project_plan', { project: prj, steps: ['Design the prototype', 'Source the materials', 'Find a workshop', 'Build the decks', 'Test them', 'Hand them out'] });
  S = fold(); v = projectPlanView(S.holdings.get(prj));
  const tr = voucherTrace(S, prj).steps.map(x => x.what);
  ok(tr.includes('plan signed (5 steps)') && tr.includes('plan revised (revision 2, 6 steps)') && tr.some(x => x === 'plan: done — Design the prototype (drawn with the kids)') && tr.some(x => x === 'plan: started — Source the materials'),
    `the plan and each step are in the project's supply chain timeline (${tr.filter(x => x.startsWith('plan')).join(' | ')})`);
  ok(!why(S, rev) && v.rev === 2 && v.steps.length === 6 && v.steps[0].status === 'done' && v.steps[1].status === 'in_progress' && v.steps[2].status === 'todo' && v.steps[0].history.length === 1, 'a revised plan keeps each step’s status and history');
  // a finished project becomes a template (user 2026-12-09: "When I complete the project it should be saved as template")
  const offP = w.emit('ana', 'offer', { holding: prj, units: 10, want: [{ def: G('svc_project_work_hour'), units: 15 }] }, { loc: SOF });
  S = fold();
  ok(!why(S, offP) && !projectTemplates(S).some(x => x.project === prj), 'a project still in progress is not a template yet');
  for (let i = 1; i < 6; i++) w.emit('ana', 'project_step', { project: prj, step: i, status: 'done' });
  S = fold();
  const tp = projectTemplates(S).find(x => x.project === prj);
  ok(tp && tp.id === `saved:${prj}` && tp.name === 'Community Skateboards' && tp.base.id === 'prj_community_bikes' && tp.steps.length === 6 && tp.needs.length === 0 && tp.asks[0].def === 'svc_project_work_hour' && tp.asks[0].units === 15 && tp.shares === 10 && tp.done_at,
    `every step done: it is a template — its plan, needs, shares and what a share asked (${JSON.stringify(tp && { steps: tp.steps.length, asks: tp.asks })})`);
  // backers: the funding's minimum .. its target in shares (not the working party): community bikes 10..20
  const vp = validatePlan({ template: 'prj_community_bikes', shares: 10, asks: [{ def: 'svc_project_work_hour', units: 30 }] }, { catalog });
  ok(vp.plan.shares === 10 && !vp.problems.some(p => /shares/.test(p)), `10 backers for community bikes stay 10 (${vp.problems})`);
  ok(invariant(S).drift === 0, 'project plan: invariant drift 0');
}

// 30. open rings (user 2026-12-09: "you put what you want and what you give and the others as well, and if the ring
//     conditions got covered by a new participant the ring is bartered … The one that closes the ring gets the trade
//     rating bonus because he makes it possible"; rules 1.5.0 trade.ring_auto, ratings.ring_closer)
{
  const { w, a, b, c, fold } = setup();
  const bike = w.emit('ana', 'gsp_register', { def: G('good_bicycle'), units: 2 }, { loc: SOF })._h;
  const hair = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 4 }, { loc: SOF })._h;
  const honey = w.emit('cveta', 'gsp_register', { def: G('good_honey_jar'), units: 6 }, { loc: SOF })._h;
  const trade0 = fold().ratings.view(c.id).trade;
  const oa = w.emit('ana', 'offer', { holding: bike, units: 1, want: [{ def: G('svc_haircut'), units: 2 }], ring: true }, { loc: SOF });
  const ob = w.emit('boris', 'offer', { holding: hair, units: 2, want: [{ def: G('good_honey_jar'), units: 4 }], ring: true }, { loc: SOF });
  let S = fold();
  ok(!why(S, oa) && !why(S, ob) && S.offers.get(oa._h).open && S.offers.get(ob._h).open, `two ring offers wait (${why(S, oa)} ${why(S, ob)})`);
  const ch = openRingChains(S);
  ok(ch.some(x => x.offers.length === 2 && x.missing.give.def === 'good_honey_jar' && x.missing.want.def === 'good_bicycle'), `the open chain says what closes it: someone who gives honey and wants a bicycle (${JSON.stringify(ch.map(x => x.missing))})`);
  const oc = w.emit('cveta', 'offer', { holding: honey, units: 4, want: [{ def: G('good_bicycle'), units: 1 }], ring: true }, { loc: SOF });
  S = fold();
  const r = [...S.rings.values()].find(x => x.auto);
  ok(!why(S, oc) && r && r.status === 'done' && r.closer === c.id && r.legs.length === 3, `Cveta's offer closes the ring: 3 legs at once (${why(S, oc)})`);
  ok(units(S, bike, c.id) === 1 && units(S, hair, a.id) === 2 && units(S, honey, b.id) === 4, 'everyone gets what they wanted: Cveta the bicycle, Ana 2 haircuts, Boris 4 honey jars');
  ok([oa, ob, oc].every(o => !S.offers.get(o._h).open), 'the three ring offers are closed');
  ok(S.ratings.view(c.id).points.rings_closed === 1 && S.ratings.view(c.id).trade > trade0 && !S.ratings.view(a.id).points.rings_closed, `the closer's trade rating rises (${trade0} → ${S.ratings.view(c.id).trade}); the others get the fair-barter credit only`);
  ok([...S.trades.values()].filter(t => t.ring === r.id).length === 3, 'each leg is a trade its two sides can rate once');
  // unfair: a bicycle (5000) for one ice cream (300) does not close, even when the cycle exists
  const ice = w.emit('cveta', 'gsp_register', { def: G('good_icecream'), units: 3 }, { loc: SOF })._h;
  const ua = w.emit('ana', 'offer', { holding: bike, units: 1, want: [{ def: G('good_icecream'), units: 1 }], ring: true }, { loc: SOF });
  const uc = w.emit('cveta', 'offer', { holding: ice, units: 1, want: [{ def: G('good_bicycle'), units: 1 }], ring: true }, { loc: SOF });
  S = fold();
  ok(!why(S, ua) && !why(S, uc) && S.offers.get(uc._h).open && units(S, bike, a.id) === 1, 'outside the barter tolerance a ring does not close: both wait');
  // a ring offer wants one item, no bundles
  const two = w.emit('boris', 'offer', { holding: hair, units: 1, want: [{ def: G('good_icecream'), units: 1 }, { def: G('good_honey_jar'), units: 1 }], ring: true }, { loc: SOF });
  ok(/exactly one/.test(why(fold(), two)), 'a ring offer wants exactly one item');
  ok(invariant(fold()).drift === 0, 'open rings: invariant drift 0');
}

// 31. the supply chain a project stands for, from the catalog (user 2026-12-09: "plan the tree structure expected that is
//     actually a community bike supply chain stands for … the same tree structure … with the shiftings")
{
  const p = plannedTree(loadCatalog(path.resolve(here, '..', '..')), G('prj_community_bikes'), { shares: 10, start: '2027-05-01T00:00:00Z' });   // the real catalog
  const by = (n) => p.bars.find(x => x.name.startsWith(n));
  ok(p && p.product.id === 'prod_city_bicycle' && p.product.units === 10 && by('Wheel').units === 20 && by('Wheel').depth === 2, `10 bicycles need 20 wheels, one level under the bicycle (${p && by('Wheel')?.units})`);
  ok(p.raw.some(r => /steel/i.test(r.name)) && p.raw.every(r => r.units > 0), `the raw materials to bring: ${p.raw.map(r => `${r.name} ×${r.units}`).join(', ')}`);
  ok(p.bars.every((x, i) => !x.parent || p.bars.slice(0, i).some(y => y.part === x.parent)) && p.bars.filter(x => x.parent && x.parent !== 'project').every(x => x.end <= p.bars.find(y => y.part === x.parent).start), 'a parent comes before its parts, and each part is ready when the part it goes into starts');
  ok(p.days <= p.promised_days && p.hours > 100 && p.workers === 4, `${p.hours} h for a party of 4: ${p.days} d, within the 45 d it promises`);
}

// 31b. people side by side (user 2026-12-11: "no parallel work from different people, the schedule is flat") and a product
//      no template makes (a skateboard planned on the bicycle chain): the project's own recipe, kept with the project
{
  const cat = loadCatalog(path.resolve(here, '..', '..'));
  const p = plannedTree(cat, G('prj_community_bikes'), { shares: 10, start: '2027-05-01T00:00:00Z' });
  const by = (n) => p.bars.find(x => x.name.startsWith(n));
  const overlap = (a, b) => a.start < b.end && b.start < a.end;
  ok(by('Bicycle frame').who.every(w => /frame builder/.test(w)) && by('City bicycle').who.join() === 'assembler' && p.people.find(x => x.role === 'organiser').hours === 0 && by('Steel tube').who[0] === 'organiser',
    `the frame builders make the frames, the assembler the bicycle, the organiser brings the materials (${by('Bicycle frame').who})`);
  const busy = p.bars.filter(b => b.produced && b.who?.length);
  ok(busy.some((a, i) => busy.slice(i + 1).some(b => overlap(a, b) && !a.who.some(w => b.who.includes(w)))), 'two parts are made at the same time by different people');
  ok(p.people.every(x => { const mine = busy.filter(b => b.who.includes(x.name)).sort((a, b) => (a.start < b.start ? -1 : 1)); return mine.every((b, i) => !i || mine[i - 1].end <= b.start); }), 'one person makes one part at a time');
  const raw = { product: { name: 'Skateboard', labour_hours: 1, role: 'assembler', inputs: [{ use: 'p1', units: 1 }, { use: 'p2', units: 2 }, { use: 'p3', units: 4 }, { use: 'Bearing', units: 8 }] },
    roles: [{ role: 'deck maker', count: 2 }, { role: 'metal worker', count: 1 }, { role: 'assembler', count: 1 }],
    parts: [{ id: 'p1', name: 'Deck (7-ply maple)', labour_hours: 3, role: 'deck maker', inputs: [{ use: 'Maple veneer (sheet)', units: 7 }] },
      { id: 'p2', name: 'Truck', labour_hours: 1.5, role: 'metal worker', inputs: [{ use: 'good_aluminium_kg', units: 0.4 }] },
      { id: 'p3', name: 'Wheel (urethane)', labour_hours: 0.25, role: 'assembler', inputs: [{ use: 'Polyurethane (kg)', units: 0.1 }] }] };
  const answer = { template: 'prj_community_bikes', fits: false, title: 'My skateboard brand', shares: 10, asks: [{ def: 'svc_project_work_hour', units: 30 }], steps: ['Design the deck', 'Build ten'], recipe: raw };
  const fake = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] }), text: async () => '' });
  const r = await planProject({ catalog: cat, text: 'I want to make a brand of mine: skateboards, partially a free board', cfg: { url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, fetchImpl: fake });
  const rc = r.plan?.recipe;
  ok(rc && rc.product.name === 'Skateboard' && rc.parts[1].inputs[0].def?.id === 'good_aluminium_kg' && rc.product.inputs[0].part === 'p1' && rc.product.inputs[3].raw === 'Bearing' && r.plan.fits === false && r.plan.delivers.proposed,
    `the 8B's recipe: parts, catalog items and raw materials told apart (${JSON.stringify(rc?.product.inputs)})`);
  ok(['Maple veneer (sheet)', 'Polyurethane (kg)', 'Bearing'].every(m => r.plan.needs.some(n => n.what === m && n.kind === 'material')), 'a raw material the catalog lacks is a need');
  const k = plannedTree(cat, G('prj_community_bikes'), { shares: 10, start: '2027-05-01T00:00:00Z', recipe: rc });
  const kb = (n) => k.bars.find(x => x.name.startsWith(n));
  ok(k.proposed && k.product.name === 'Skateboard' && k.product.units === 10 && kb('Deck').units === 10 && kb('Wheel').units === 40 && !k.bars.some(b => /Bicycle/.test(b.name)) && kb('Deck').who.every(w => /deck maker/.test(w)) && overlap(kb('Deck'), kb('Truck')),
    `the skateboard's own chain, not the bicycle's: decks and trucks made side by side (${k.days} d, ${k.raw.map(x => `${x.name} ×${x.units}`).join(', ')})`);
  {
    // user 2026-12-11: the 8B planned a longboard as "Community bicycles", saying it fits, with no recipe — the node checks the
    // fit itself and asks the 8B once more, for the recipe only
    const asked = [];
    const plan1 = { template: 'prj_community_bikes', fits: true, title: 'Longboard Collective', shares: 10, asks: [{ def: 'svc_project_work_hour', units: 30 }], steps: ['Design the longboard'] };
    const fake2 = async (url, { body }) => { const q = JSON.parse(body); const recipeOnly = /project_recipe/.test(body); asked.push(recipeOnly ? 'recipe' : 'plan');
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(recipeOnly ? { recipe: raw } : plan1) } }] }), text: async () => '' }; };
    const r2 = await planProject({ catalog: cat, text: 'I want to make brand of mine Longboard that is partially a free board and have all mountains wheels', cfg: { url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, fetchImpl: fake2 });
    ok(asked.join() === 'plan,recipe' && r2.plan.recipe?.product.name === 'Skateboard' && r2.plan.fits === false && r2.problems.some(p => /does not make it/.test(p)),
      `a template that does not make it: the node asks the 8B for the recipe (${asked.join()}, ${r2.plan.recipe?.product.name})`);
    const bikes = await planProject({ catalog: cat, text: 'bicycles for the neighbourhood', cfg: { url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(plan1) } }] }), text: async () => '' }) });
    ok(!bikes.plan.recipe && bikes.plan.fits === true, 'bicycles on the bicycle template: it fits, no recipe asked');
  }
  {
    // user 2026-12-11: the 8B named its own parts by name ("deck", "trucks", "wheels") and gave no work hours — they became
    // raw materials, 0 h of work, nothing side by side, and "paint" became the catalog's Painting (original)
    const lb = { product: { name: 'Longboard', inputs: [{ use: 'frame', units: 1 }, { use: 'deck', units: 1 }, { use: 'trucks', units: 2 }, { use: 'wheels', units: 8 }, { use: 'bearing', units: 16 }, { use: 'paint', units: 1 }] },
      roles: [{ role: 'longboard assembler', count: 1 }, { role: 'metalworker', count: 2 }, { role: 'woodworker', count: 1 }, { role: 'wheel maker', count: 1 }, { role: 'mechanic', count: 1 }],
      parts: [{ id: 'p1', name: 'frame', role: 'metalworker', inputs: [{ use: 'steel tube', units: 2 }] }, { id: 'p2', name: 'deck', role: 'woodworker', inputs: [{ use: 'plywood', units: 1 }] },
        { id: 'p3', name: 'truck', role: 'metalworker', inputs: [{ use: 'aluminum alloy', units: 0.5 }] }, { id: 'p4', name: 'wheel', role: 'wheel maker', inputs: [{ use: 'Natural rubber', units: 0.3 }] },
        { id: 'p5', name: 'bearing', role: 'mechanic', inputs: [{ use: 'steel tube', units: 0.05 }] }, { id: 'p6', name: 'axle', role: 'mechanic', inputs: [{ use: 'steel tube', units: 0.2 }] }] };
    const lv = validatePlan({ template: 'prj_community_bikes', fits: false, shares: 10, steps: ['Design the longboard', 'Source materials', 'Distribute to the backers'], recipe: lb }, { catalog: cat });
    const li = lv.plan.recipe.product.inputs;
    ok(li.filter(x => x.part).length === 6 && li.some(x => x.raw === 'paint') && lv.plan.recipe.parts[0].inputs[0].def?.id === 'good_steel_kg' && lv.plan.recipe.parts.every(p => p.labour_hours > 0),
      `parts named by name are the parts; "steel tube" is the catalog's, "paint" is not a Painting; hours assumed (${JSON.stringify(li)})`);
    const lt = plannedTree(cat, G('prj_community_bikes'), { shares: 10, recipe: lv.plan.recipe });
    const lbar = (n) => lt.bars.find(x => x.name === n);
    ok(lt.hours > 0 && lt.people.filter(x => x.hours > 0).length >= 5 && overlap(lbar('deck'), lbar('wheel')) && overlap(lbar('frame'), lbar('deck')) && lt.days <= 14, `the longboard's parts are made side by side (${lt.days} d, ${lt.hours} h)`);
    const st = lv.plan.steps;
    ok(st[0] === 'Design the longboard' && st.at(-1) === 'Distribute to the backers' && st.some(x => /^Day 1–2 · Bring the raw materials: Steel tube/.test(x)) && st.some(x => /^Day 1–2 · Find or make what the catalog lacks: .*plywood/.test(x)) && st.some(x => /^Day \d+–\d+ · Make deck ×10 — woodworker$/.test(x)) && st.some(x => /^Day \d+(–\d+)? · Assemble Longboard ×10/.test(x)) && st.every(x => !x.endsWith("…")),
      `the steps bring and make every part, who and when (${st.length} steps)${process.env.DBG ? st.join(" | ") : ""}`);
    // user 2026-12-11: "leave a few days as space for delivering the different parts from different regions"
    const asm = lbar('Longboard'), deck = lbar('deck');
    ok(deck.deliver_days === 2 && Date.parse(asm.start) >= Date.parse(deck.arrive) && st.some(x => /^Day \d+–\d+ · Deliver .*deck ×10.* to longboard assembler$/.test(x)) && st.findIndex(x => /Deliver .*deck/.test(x)) < st.findIndex(x => /Assemble Longboard/.test(x)),
      `a part from another workshop travels 2 days before it is assembled, as a step (${deck.arrive?.slice(0, 10)} → ${asm.start.slice(0, 10)})`);
    const own = normRecipe({ ...lv.plan.recipe, parts: lv.plan.recipe.parts.map(p => (p.name === 'deck' ? { ...p, deliver_days: 5 } : p.name === 'wheel' ? { ...p, deliver_days: 0 } : p)) }).recipe;
    const lo = plannedTree(cat, G('prj_community_bikes'), { shares: 10, recipe: own }), lob = (n) => lo.bars.find(x => x.name === n);
    ok(lob('deck').deliver_days === 5 && !lob('wheel').deliver_days && lo.days > lt.days && /deliver_days 0..60/.test(normRecipe({ ...own, parts: own.parts.map((p, i) => (i ? p : { ...p, deliver_days: 99 })) }).error),
      `the recipe's own delivery days: 5 for the deck, none for the wheels (${lt.days} → ${lo.days} d); more than 60 is refused`);
    // user 2026-12-11: "a buffer between bring for frame (Steel tube, Day 1–2) and frame ×10 (Day 3)": the materials travel to
    // the workshop too; a recipe input's own deliver_days wins
    const steel = lt.bars.find(x => x.parent === lbar('frame').part && !x.produced);
    ok(steel.deliver_days === 2 && Date.parse(lbar('frame').start) >= Date.parse(steel.arrive) && st.findIndex(x => /· Deliver the materials to the workshops: .*Steel tube/.test(x)) < st.findIndex(x => /Make frame/.test(x)) && st.findIndex(x => /Deliver the materials/.test(x)) > st.findIndex(x => /Bring the raw materials/.test(x)),
      `the steel is delivered to the metalworkers before the frames are made (${steel.arrive?.slice(0, 10)} → ${lbar('frame').start.slice(0, 10)})`);
    const near = normRecipe({ ...lv.plan.recipe, parts: lv.plan.recipe.parts.map(p => (p.name === 'frame' ? { ...p, inputs: p.inputs.map(x => ({ ...x, deliver_days: 0 })) } : p)) }).recipe;
    const ln = plannedTree(cat, G('prj_community_bikes'), { shares: 10, recipe: near });
    ok(!ln.bars.find(x => x.parent === ln.bars.find(b => b.name === 'frame').part && !x.produced).deliver_days && lt.bars.filter(b => b.produced && b.depth > 1).every(b => b.new_part),
      'the steel at the workshop already (deliver_days 0): no buffer; the recipe\'s own parts are new parts');
    // user 2026-12-11: "the orange boxes have to be resizable as well": a raw material's own days to find it
    const slow = normRecipe({ ...lv.plan.recipe, parts: lv.plan.recipe.parts.map(p => (p.name === 'deck' ? { ...p, inputs: p.inputs.map(x => ({ ...x, source_days: 6 })) } : p)) }).recipe;
    const ls = plannedTree(cat, G('prj_community_bikes'), { shares: 10, recipe: slow }), ply = ls.bars.find(x => x.parent === ls.bars.find(b => b.name === 'deck').part && !x.produced);
    ok(ply.days === 6 && Date.parse(ls.bars.find(b => b.name === 'deck').start) - Date.parse(lbar('deck').start) === 4 * 864e5 && /source_days 0..60/.test(normRecipe({ ...slow, parts: slow.parts.map(p => ({ ...p, inputs: p.inputs.map(x => ({ ...x, source_days: 61 })) })) }).error),
      `the plywood takes 6 days to find, not 2: the deck starts 4 days later (${ply.days} d); more than 60 is refused`);
    // "in case a one-step product is not available": a catalog part nobody has is made, a new part; one someone has is brought
    const none = plannedTree(cat, G('prj_community_bikes'), { shares: 10, available: new Set() });
    const sub = none.bars.find(b => b.produced && b.depth > 1);
    const have = plannedTree(cat, G('prj_community_bikes'), { shares: 10, available: new Set([sub.def]) });
    const hb = have.bars.find(b => b.def === sub.def);
    ok(sub.new_part && hb.ready && !hb.produced && !have.bars.some(b => b.parent === hb.part) && have.bars.length < none.bars.length && !plannedTree(cat, G('prj_community_bikes'), { shares: 10 }).bars.some(b => b.new_part || b.ready),
      `${sub.name}: nobody has one → made from its materials, a new part; someone has → brought ready (${none.bars.length} → ${have.bars.length} bars)`);
    // user 2026-12-11: "make a draft plan, so I may put additional remarks to 8B to update the plan"
    const seen = [];
    const revised = { template: 'prj_community_bikes', title: 'Longboard Collective — natural', shares: 10, asks: [{ def: 'svc_project_work_hour', units: 30 }], steps: ['Design the longboard', 'Distribute to the backers'] };
    const fake3 = async (url, { body }) => { seen.push(JSON.parse(body).messages.map(m => m.content).join('\n')); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(revised) } }] }), text: async () => '' }; };
    const rv = await planProject({ catalog: cat, text: 'a longboard brand', cfg: { url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, fetchImpl: fake3, draft: { ...lv.plan, title: 'Longboard Collective' }, remarks: 'no paint, the boards stay natural' });
    ok(seen.length === 1 && /no paint, the boards stay natural/.test(seen[0]) && /"title":"Longboard Collective"/.test(seen[0]) && /"use":"p2"/.test(seen[0]) && !/"Day \d/.test(seen[0]),
      'a revision sends the 8B the draft (its recipe in its own words, no "Day" steps) and the remarks');
    ok(rv.plan?.title === 'Longboard Collective — natural' && rv.plan.recipe?.product.name === 'Longboard' && rv.plan.steps.some(x => /^Day \d+.* · Assemble Longboard/.test(x)) && rv.plan.fits === false,
      `the 8B's revision without a word on the recipe keeps the draft's recipe and its schedule (${rv.plan?.steps.length} steps)`);
    const gone = await planProject({ catalog: cat, text: 'a longboard brand', cfg: { url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, fetchImpl: async () => { throw new Error('offline'); }, draft: lv.plan, remarks: 'x' });
    ok(!gone.plan && /the draft is as it was/.test(gone.problems.join()), 'the 8B away while revising: no template plan over the draft');
  }
  const tp = templatePlan({ catalog: cat, text: 'I want to make a brand of mine: skateboards, partially a free board' });
  ok(tp.fits === false && tp.needs.some(n => /no template makes it/.test(n.what)), 'no 8B and no template matches: it says so');
  // on the ledger: the recipe goes with the project's plan, checked by the fold
  const { w, fold } = setup();
  const prj = w.emit('ana', 'gsp_register', { def: G('prj_community_bikes'), units: 10, title: 'My skateboard brand' }, { loc: SOF })._h;
  const pl = w.emit('ana', 'project_plan', { project: prj, steps: ['Design the deck', 'Build ten'], recipe: rc });
  const loop = w.emit('ana', 'project_plan', { project: prj, steps: ['again'], recipe: { product: { name: 'x', inputs: [{ part: 'a', units: 1 }] }, parts: [{ id: 'a', name: 'A', inputs: [{ part: 'a', units: 1 }] }] } });
  const rev = w.emit('ana', 'project_plan', { project: prj, steps: ['Design the deck', 'Build ten', 'Ride'] });
  const S = fold(), v = projectPlanView(S.holdings.get(prj));
  ok(!why(S, pl) && /made of itself/.test(why(S, loop)) && !why(S, rev) && v.recipe?.product.name === 'Skateboard' && v.recipe.parts.length === 3 && v.steps.length === 3,
    `the fold keeps the recipe with the project, refuses a recipe that loops, and a revision keeps it (${why(S, loop)})`);
  ok(invariant(fold()).drift === 0, 'a recipe: invariant drift 0');
}

// 32. Redeem my vouchers as one pack (user 2026-12-10: "load all my vouchers that are in the station … packed as transaction
//     pack and on the QR station once scanned their status will be set at with its holder"): all or none, at the scan only
{
  const { w, a, c, st, fold } = setup();
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: SOF })._h;
  const ice = w.emit('cveta', 'gsp_register', { def: G('good_icecream'), units: 10 }, { loc: SOF })._h;
  const bike = w.emit('cveta', 'gsp_register', { def: G('good_bicycle'), units: 2 }, { loc: SOF })._h;
  w.emit('cveta', 'give', { holding: ice, units: 10, to: POOL });
  w.emit('cveta', 'give', { holding: bike, units: 2, to: POOL });
  w.emit('station', 'station_stock', { holding: ice, units: 10 });
  w.emit('station', 'station_stock', { holding: bike, units: 2 });
  const sw = w.emit('ana', 'swap', { give: [{ holding: honey, units: 5 }], want: [{ def: G('good_icecream'), units: 2 }, { def: G('good_bicycle'), units: 1 }], station: st.id }, { loc: SOF });
  w.emit('station', 'station_ack', { swap: sw._h }, { other_parent: sw._h });
  let S = fold();
  ok(units(S, ice, a.id) === 2 && units(S, bike, a.id) === 1 && S.stock.get(ice).get(st.id) === 10 && S.stock.get(bike).get(st.id) === 2, `Ana's ice cream and bicycle wait on the shelf (${why(S, sw)})`);
  const P = (items, station = st.id) => ({ holding: items[0].holding, units: items[0].units, items, station });
  const twice = w.emit('ana', 'pickup', P([{ holding: ice, units: 1 }, { holding: ice, units: 1 }]));
  const tooMany = w.emit('ana', 'pickup', P(Array.from({ length: 13 }, () => ({ holding: ice, units: 1 }))));
  const over = w.emit('ana', 'pickup', P([{ holding: ice, units: 2 }, { holding: bike, units: 2 }]));
  const both = w.emit('ana', 'pickup', { holding: ice, units: 1, items: [{ holding: bike, units: 1 }], station: st.id });   // the first item differs
  const pk = w.emit('ana', 'pickup', P([{ holding: ice, units: 2 }, { holding: bike, units: 1 }]));
  S = fold();
  ok(/twice/.test(why(S, twice)) && /items 1..12/.test(why(S, tooMany)) && /not enough units/.test(why(S, over)) && /first item/.test(why(S, both)), `a pack: no voucher twice, at most 12, every item has its units, items or holding (${why(S, twice)} · ${why(S, over)})`);
  const p = S.pending_swaps.get(pk._h);
  ok(!why(S, pk) && p?.status === 'pending' && p.items.length === 2 && units(S, ice, a.id) === 2 && !S.pickups?.some(x => x.id === pk._h), `signing the pack moves nothing: it waits for the station's scan (${why(S, pk)})`);
  w.emit('station', 'station_ack', { pickup: pk._h }, { other_parent: pk._h });
  S = fold();
  const ice2 = S.holdings.get(`${[...S.pickups].find(x => x.id === pk._h)?.station_ack}:r0`), bike2 = S.holdings.get(`${[...S.pickups].find(x => x.id === pk._h)?.station_ack}:r1`);
  ok(S.pickups.filter(x => x.id === pk._h).length === 2 && units(S, ice, a.id) === 0 && units(S, bike, a.id) === 0 && ice2?.owners.get(a.id) === 2 && bike2?.owners.get(a.id) === 1 && ice2.author === st.id, 'scanned: both go home at once, each reissued by the station (:r0, :r1)');
  ok(S.stock.get(ice).get(st.id) === 8 && S.stock.get(bike).get(st.id) === 1 && provenanceTree(S, bike2.id).inputs[0]?.holding === bike, 'the shelf gives them up; each new voucher traces back to the old one');
  // all or none: the station's shelf lost one of the pack's goods before the scan → the whole pack waits
  const pk2 = w.emit('ana', 'pickup', P([{ holding: ice2.id, units: 1 }, { holding: honey, units: 1 }], 'any'));
  w.emit('station', 'station_stock', { holding: ice, units: -8 });   // the ice cream left the shelf (eaten, sold out): no same good either
  const ack2 = w.emit('station', 'station_ack', { pickup: pk2._h }, { other_parent: pk2._h });
  S = fold();
  ok(why(S, ack2) !== '' && ice2.id && units(S, ice2.id, a.id) === 2 && !S.pickups.some(x => x.id === pk2._h), `all or none: one voucher not on this shelf, nothing moves (${why(S, ack2)})`);
  ok(invariant(S).drift === 0, 'pick-up packs: invariant drift 0');
}

// 33. Shopping barter (user 2026-12-10: "clickable only once the tolerance is 5% or less … In case you click it either
//     way you should get a penalty Greedy"): a swap taking more than +station_tolerance_pct over what I give marks me greedy
{
  const { w, a, b, fold } = setup();
  const bread = w.emit('ana', 'gsp_register', { def: G('good_potato_kg'), units: 20 }, { loc: SOF })._h;
  w.emit('boris', 'gsp_register', { def: G('svc_cooking_hour'), units: 3 }, { loc: SOF });
  const cook = fold().holdings && [...fold().holdings.values()].find(h => h.def.id === 'svc_cooking_hour').id;
  w.emit('boris', 'offer', { holding: cook, units: 2, want: [{ def: G('good_potato_kg'), units: 5 }] }, { loc: SOF });
  const g0 = fold().ratings.view(a.id).greedy || 0;
  // 5 kg of potatoes (1200) for an hour of cooking (1369): +14.1 % — inside the people's ±15 %, over the shop's +10 %
  const sw = w.emit('ana', 'swap', { give: [{ holding: bread, units: 5 }], want: [{ def: G('svc_cooking_hour'), units: 1 }] }, { loc: SOF });
  let S = fold();
  ok(!why(S, sw) && S.swaps.get(sw._h)?.greedy && (S.ratings.view(a.id).greedy || 0) > g0 && S.totals.swap_greedy === 1, `taking +14.1 % in a Shopping barter marks me greedy (${why(S, sw)}; greedy ${g0} → ${S.ratings.view(a.id).greedy})`);
  // within +5 %: not greedy
  w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 4 }, { loc: SOF });
  w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 2 }, { loc: SOF });
  S = fold();
  const eggs = [...S.holdings.values()].find(h => h.def.id === 'good_eggs_dozen').id, honey = [...S.holdings.values()].find(h => h.def.id === 'good_honey_jar').id;
  w.emit('boris', 'offer', { holding: honey, units: 1, want: [{ def: G('good_eggs_dozen'), units: 2 }] }, { loc: SOF });
  const fair = w.emit('ana', 'swap', { give: [{ holding: eggs, units: 2 }], want: [{ def: G('good_honey_jar'), units: 1 }] }, { loc: SOF });
  S = fold();
  ok(!why(S, fair) && S.swaps.get(fair._h) && !S.swaps.get(fair._h).greedy && S.totals.swap_greedy === 1, `even (1200 for 1200): no greedy mark (${why(S, fair)})`);
  ok(invariant(S).drift === 0, 'shopping barter: invariant drift 0');
}

// 34. the wish list as tags (user 2026-12-10: "whenever I got it it should be gray (inactive) just to remind me … and then
//     enable it from the wish list tags"): a wish I got is remembered; wishing it again turns it on; 0 forgets it
{
  const { w, b: B, fold } = setup(), b = B.id;
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 4 }, { loc: SOF })._h;
  w.emit('ana', 'give', { holding: eggs, units: 4, to: POOL });
  const bread = w.emit('boris', 'gsp_register', { def: G('good_bread_loaf'), units: 20 }, { loc: SOF })._h;
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 2 });
  w.emit('boris', 'wish', { def: G('good_honey_jar'), units: 1 });
  w.emit('boris', 'swap', { give: [{ holding: bread, units: 5 }], want: [{ def: G('good_eggs_dozen'), units: 2 }] }, { loc: SOF });
  let S = fold();
  let v = personView(S, b);
  ok(!v.wishes.some(x => x.def === 'good_eggs_dozen') && v.wishes.some(x => x.def === 'good_honey_jar') && v.wishes_got.find(x => x.def === 'good_eggs_dozen')?.units === 2, `got the eggs: their wish turns gray (${JSON.stringify(v.wishes_got)})`);
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 2 });
  S = fold(); v = personView(S, b);
  ok(v.wishes.some(x => x.def === 'good_eggs_dozen' && x.units === 2) && !v.wishes_got.length, 'clicked: wished again, no longer gray');
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 0 });
  S = fold(); v = personView(S, b);
  ok(!v.wishes.some(x => x.def === 'good_eggs_dozen') && !v.wishes_got.length && invariant(S).drift === 0, '× forgets it');
}

// 34. New GSP (user 2026-12-12: "New Goods … the Group of the new Goods. A title and detailed description … the required
//     infrastructure … fully sponsored by the global pool … call 8B to define the gL reference … weight, height, expiration";
//     "the similar section … for services"): a definition the catalog lacks travels with the event that first makes it
{
  const { w, a, b, fold } = setup();
  const tom = w.emit('ana', 'gsp_register', { def: G('good_tomato_kg'), units: 10 }, { loc: SOF })._h;
  const cook = w.emit('ana', 'gsp_register', { def: G('svc_cooking_hour'), units: 4 }, { loc: SOF })._h;
  const { define: sauce, problems } = normDefine({ gsp: 'good', name: 'Smoked tomato sauce', category: 'Food', text: 'Tomatoes smoked over beech, cooked down and bottled.', unit: 'bottle', ref_value: 1900, labour_hours: 0.5,
    weight_kg: 0.35, size_cm: { height: 18, width: 6, depth: 6 }, expiry_days: 180, inputs: [{ def: G('good_tomato_kg'), units: 2.5 }, { def: G('good_nope'), units: 1 }], infrastructure: [{ name: 'cold smoker', text: 'a smoking chamber' }] }, { catalog, by: a.id });
  ok(sauce.id === 'good_smoked_tomato_sauce' && sauce.category === 'food' && sauce.expiry_days === 180 && sauce.size_cm.height === 18 && sauce.inputs.length === 1 && /good_nope/.test(problems.join()), `the normal form: an id from the title, the group, how long it is good, size; unknown inputs dropped (${problems})`);
  ok(sauce.infrastructure_sponsor === 'pool:global' && fairOf(sauce, catalog).cost === Math.round(2.5 * 480 + 0.5 * 1369) && fairOf(sauce, catalog).verdict === 'fair', `the machine stays out of the fair line: inputs + work only (${JSON.stringify(fairOf(sauce, catalog))})`);
  ok(JSON.stringify(normDefine(sauce, { catalog }).define) === JSON.stringify(sauce), 'the normal form is stable (the ledger refolds it to compare)');
  const def = { repo: 'goods', id: sauce.id };
  const wrongId = w.emit('ana', 'produce', { def: { repo: 'goods', id: 'good_other' }, units: 2, inputs: [{ holding: tom, units: 5 }], define: sauce });
  const edited = w.emit('ana', 'produce', { def, units: 2, inputs: [{ holding: tom, units: 5 }], define: { ...sauce, name: '  Smoked  tomato sauce ' } });
  const greedy = normDefine({ ...sauce, ref_value: 900000 }, { catalog }).define;
  const dear = w.emit('ana', 'produce', { def, units: 2, inputs: [{ holding: tom, units: 5 }], define: greedy });
  const made = w.emit('ana', 'produce', { def, units: 2, inputs: [{ holding: tom, units: 5 }, { holding: cook, units: 1 }], define: sauce });
  const more = w.emit('ana', 'gsp_register', { def, units: 3 });                       // named like a catalog def from now on
  const rival = w.emit('boris', 'gsp_register', { def, units: 1, define: { ...sauce, text: 'mine' } });
  const inCat = w.emit('boris', 'gsp_register', { def: G('good_tomato_kg'), units: 1, define: normDefine({ gsp: 'good', id: 'good_tomato_kg', name: 'Tomatoes', ref_value: 480 }).define });
  const { define: lesson } = normDefine({ gsp: 'service', name: 'Bread baking lesson', category: 'education', text: 'Two hours in the bakery: sourdough from scratch.', unit: 'lesson', ref_value: 3000, labour_hours: 2, duration_minutes: 120, where: 'provider_site', expiry_days: 90 }, { catalog });
  const svc = w.emit('boris', 'gsp_register', { def: { repo: 'services', id: lesson.id }, units: 4, define: lesson });
  w.emit('ana', 'wish', { def: { repo: 'services', id: lesson.id }, units: 1 });
  const S = fold();
  ok(/def must be/.test(why(S, wrongId)) && /normal form/.test(why(S, edited)) && /fair line/.test(why(S, dear)), `a define names its own id, in the normal form, within the fair line (${why(S, wrongId)} · ${why(S, edited)} · ${why(S, dear)})`);
  const h = S.holdings.get(made._h);
  ok(!why(S, made) && h?.def.name === 'Smoked tomato sauce' && h.def.defined?.by === a.id && h.def.raw.weight_kg === 0.35 && h.made_from.length === 2 && S.new_defs.get('goods/good_smoked_tomato_sauce') === h.def, `made: the new Good is kept in the ledger (${why(S, made)})`);
  ok(!why(S, more) && S.holdings.get(more._h)?.def === h.def, `then named like a catalog def (${why(S, more)})`);
  ok(/defined already/.test(why(S, rival)) && /in the catalog already/.test(why(S, inCat)), `another definition under that id is refused; a catalog id is not redefined (${why(S, rival)} · ${why(S, inCat)})`);
  ok(S.infra_requests?.length === 1 && S.infra_requests[0].name === 'cold smoker' && S.infra_requests[0].sponsor === 'pool:global', 'its machine: a request the global pool sponsors');
  ok(!why(S, svc) && S.holdings.get(svc._h)?.gsp === 'service' && S.holdings.get(svc._h).def.raw.duration_minutes === 120 && S.wishes.get(a.id)?.size === 1, `New Service: registered with its definition, wished for by its id (${why(S, svc)})`);
  ok(invariant(S).drift === 0, 'new GSP: invariant drift 0');
  // without the 8B: by rule, the group's nearest item; a free id when the title is taken
  const r = await defineGsp({ S, catalog, gsp: 'good', group: 'food', name: 'Smoked tomato sauce', text: 'x' });
  ok(r.source === 'rule' && r.define.id === 'good_smoked_tomato_sauce_2' && r.define.ref_value > 0 && /8B/.test(r.why), `by rule without the 8B, a free id (${r.define?.id} ${r.why})`);
}

// 35. The pool's priorities (user 2026-12-12: "a priority of the pool's services and goods that should be produced by the common
//     pool … not as a rating value but a priority marker (calculated by all people's priority sets)"); New GSP from a template
{
  const { w, a, b, c, fold } = setup();
  const P = 'pool:BG-22';
  w.emit('ana', 'wish', { def: G('good_eggs_dozen'), units: 10, pool: P, priority: 1 });
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 5, pool: P, priority: 2 });
  w.emit('cveta', 'wish', { def: G('good_eggs_dozen'), units: 5, pool: P, priority: 1 });
  w.emit('ana', 'wish', { def: G('good_honey_jar'), units: 2, pool: P, priority: 3 });
  w.emit('boris', 'wish', { def: G('svc_cooking_hour'), units: 8, pool: P, priority: 5 });
  w.emit('cveta', 'wish', { def: G('good_bread_loaf'), units: 30, pool: P, priority: 2 });
  w.emit('cveta', 'wish', { def: G('good_bread_loaf'), units: 0, pool: P, priority: 0 });       // changed her mind
  const bad = w.emit('ana', 'wish', { def: G('good_honey_jar'), units: 1, pool: P, priority: 9 });
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 12 }, { loc: SOF })._h;
  w.emit('ana', 'give', { holding: eggs, units: 6, to: P });
  const S = fold(), pr = poolPriorities(S, catalog, P, b.id);
  const e = pr.find(x => x.def === 'good_eggs_dozen');
  ok(/priority 1/.test(why(S, bad)) && pr.length === 3 && !pr.some(x => x.def === 'good_bread_loaf'), `everyone's sets: 3 items (bread taken back), a priority is 1 … 5 (${why(S, bad)})`);
  ok(pr[0] === e && e.people === 3 && e.marker === 'P1' && e.avg === 1.33 && e.score === 14 && e.units === 20 && e.in_pool === 6 && e.short === 14 && e.mine?.priority === 2, `the marker from all: eggs P1 by 3 people, 20 a month, 6 in the pool, 14 short (${JSON.stringify(e)})`);
  ok(pr.map(x => x.def).join() === 'good_eggs_dozen,good_honey_jar,svc_cooking_hour' && pr[2].marker === 'P5', 'ranked by the sum of everyone’s priorities');
  ok(!S.wishes.get(a.id)?.size && !S.wishes.get(c.id)?.size, 'a pool priority is not my own wish');
  // New GSP from a template: its numbers, as they are without the 8B
  const t = await defineGsp({ S, catalog, gsp: 'good', group: 'food', name: 'Ketchup with chili', text: 'hot', template: G('good_ketchup') });
  ok(t.source === 'template' && t.define.ref_value === 1500 && t.define.id === 'good_ketchup_with_chili' && /template Ketchup/.test(t.why), `based on a template: its numbers, a new id (${t.error || t.why})`);
  const t2 = await defineGsp({ S, catalog, gsp: 'service', group: 'food', name: 'x y', template: G('good_ketchup') });
  ok(/no such service template/.test(t2.error || ''), 'a Good is no template for a Service');
}

// 36. The pool's provisioned Goods, Services and Industry (machines anyone may use) and obligations, with priorities for
//     each; an obligation's priority raises or lowers its gL reference (user 2026-12-12: "Add a priority value for each
//     obligation as well to rise/lower its gL reference significantly"; rules 1.5.0 package.priority_factor)
{
  catalog.add('industry', { id: 'fac_sewing_machine', name: 'Industrial sewing machine', gsp: 'good', ref_value: 90000, lifespan: 'long', industry: 'ind_community_workshop' });
  catalog.add('industry', { id: 'prod_sewing_machine_hour', name: 'Sewing machine (hour of use)', gsp: 'service', ref_value: 300, voucher: 'industry_effort', industry: 'ind_community_workshop' });
  const { w, fold } = setup();
  const P = 'pool:BG-22', road = G('infra_road_work_hour'), sew = G('prod_sewing_machine_hour');
  const val = (S) => S.market.get('infra_road_work_hour')?.value;
  w.emit('ana', 'wish', { def: road, units: 10, pool: P, priority: 1 });
  w.emit('boris', 'wish', { def: road, units: 10, pool: P, priority: 1 });
  w.emit('cveta', 'wish', { def: road, units: 4, pool: 'pool:global', priority: 2 });   // every pool's priorities count
  let S = fold();
  ok(obligationFactor(S, 'infra_road_work_hour').marker === 'P1' && val(S) === 2738, `a P1 obligation counts double: 13.69 → ${val(S) / 100} gL`);
  for (const n of ['ana', 'boris']) w.emit(n, 'wish', { def: road, units: 10, pool: P, priority: 5 });
  w.emit('cveta', 'wish', { def: road, units: 4, pool: 'pool:global', priority: 5 });
  S = fold();
  ok(val(S) === 685 && obligationFactor(S, 'infra_road_work_hour').factor === 0.5, `P5: half (${val(S) / 100} gL)`);
  for (const n of ['ana', 'boris']) w.emit(n, 'wish', { def: road, units: 0, pool: P, priority: 0 });
  w.emit('cveta', 'wish', { def: road, units: 0, pool: 'pool:global', priority: 0 });
  S = fold();
  ok(val(S) === 1369 && !obligationFactor(S, 'infra_road_work_hour').marker, 'no priorities left: its reference again');
  // provisioned in the pool, by kind
  w.emit('ana', 'wish', { def: sew, units: 20, pool: P, priority: 2 });
  w.emit('boris', 'wish', { def: road, units: 6, pool: P, priority: 3 });
  const hours = w.emit('ana', 'gsp_register', { def: sew, units: 12 }, { loc: SOF })._h;
  w.emit('ana', 'give', { holding: hours, units: 12, to: P });
  const work = w.emit('boris', 'gsp_register', { def: road, units: 5 }, { loc: SOF })._h;
  w.emit('boris', 'give', { holding: work, units: 5, to: P });
  const eggs = w.emit('cveta', 'gsp_register', { def: G('good_eggs_dozen'), units: 4 }, { loc: SOF })._h;
  w.emit('cveta', 'give', { holding: eggs, units: 4, to: P });
  S = fold();
  const st = poolStock(S, catalog, P), pr = poolPriorities(S, catalog, P);
  const m = st.industry.find(x => x.def === 'prod_sewing_machine_hour'), o = st.obligation.find(x => x.def === 'infra_road_work_hour');
  ok(m?.units === 12 && m.marker === 'P2' && m.short === 8 && st.good[0]?.def === 'good_eggs_dozen' && !st.service.length, `provisioned: machine hours under Industry with their priority (${JSON.stringify(m)})`);
  ok(o?.units === 5 && o.marker === 'P3' && o.factor === 1 && pr.find(x => x.def === 'infra_road_work_hour')?.kind === 'obligation' && pr.find(x => x.def === 'prod_sewing_machine_hour')?.kind === 'industry', 'obligations in the pool with their factor; priorities tell the kind');
  ok(invariant(S).drift === 0, 'provisioned pool: invariant drift 0');
}

// 37. A GSP's life (user 2026-12-12: "the creator should be able to add other people as pending. Then push the GSP in the
//     preparation phase … a chat option … open the GSP to people that meet the requirements … once the GSP is started
//     only the involved people will see it until finished. Once a threshold … it can be saved as template … (if the GSP
//     creators voted as Agree)")
{
  const { w, a, b, c, st, fold } = setup();
  const { define: soap } = normDefine({ gsp: 'good', name: 'Lavender soap', category: 'household', text: 'Cold-process soap with lavender oil.', unit: 'bar', ref_value: 600, labour_hours: 0.3 }, { catalog, by: a.id });
  const def = { repo: 'goods', id: soap.id }, gsp = soap.id;
  const noDef = w.emit('boris', 'gsp_create', { gsp: 'good_x_soap', kind: 'good', title: 'X soap', group: 'household' });
  const made = w.emit('ana', 'gsp_create', { gsp, kind: 'good', title: 'Lavender soap', group: 'household', text: 'We make soap together.', define: soap });
  const again = w.emit('boris', 'gsp_create', { gsp, kind: 'good', title: 'Mine', group: 'household', define: soap });
  const early = w.emit('ana', 'gsp_register', { def, units: 2 });
  w.emit('ana', 'gsp_invite', { gsp, person: b.id });
  w.emit('ana', 'gsp_invite', { gsp, person: c.id });
  const notMine = w.emit('cveta', 'gsp_invite', { gsp, person: st.id });
  const draftNote = w.emit('ana', 'gsp_note', { gsp, text: 'hello' });
  const notCreator = w.emit('boris', 'gsp_phase', { gsp, phase: 'preparation' });
  w.emit('ana', 'gsp_phase', { gsp, phase: 'preparation', open: { group_gsps: 1 } });
  w.emit('boris', 'gsp_join', { gsp });
  w.emit('cveta', 'gsp_join', { gsp, decline: true });
  const stNo = w.emit(NAMES[3], 'gsp_join', { gsp });
  let S = fold(), g = S.gsps.get(gsp);
  ok(/comes with its definition/.test(why(S, noDef)) && !why(S, made) && /exists already/.test(why(S, again)) && S.new_defs.get(`goods/${gsp}`)?.defined?.gsp === gsp, `created as a draft: its definition reserved in the ledger (${why(S, noDef)} · ${why(S, made)})`);
  ok(/in draft: it is made once it is started/.test(why(S, early)) && /only its creator adds/.test(why(S, notMine)) && /opens in preparation/.test(why(S, draftNote)) && /only its creator moves/.test(why(S, notCreator)), `not made before it starts; only its creator invites and moves it on (${why(S, early)})`);
  ok(g.phase === 'preparation' && g.people.get(b.id)?.status === 'involved' && !g.people.has(c.id) && /GSP\(s\) of the group household/.test(why(S, stNo)), `preparation: boris accepted, cveta declined, the open GSP wants a household GSP behind ${NAMES[3]} (${why(S, stNo)})`);
  ok(gspBranch(g).name === 'cryptoAnarchy-Goods/Household/good_lavender_soap', `its branch: ${gspBranch(g).name}`);
  w.emit('ana', 'gsp_phase', { gsp, phase: 'preparation', open: { min_rating: 0 } });   // the requirements eased
  w.emit(NAMES[3], 'gsp_join', { gsp });
  w.emit('boris', 'gsp_note', { gsp, text: 'I bring the lavender' });
  w.emit('boris', 'gsp_note', { to: c.id, text: 'want to join us?' });
  const outsider = w.emit('cveta', 'gsp_note', { gsp, text: 'me too' });
  w.emit('ana', 'gsp_phase', { gsp, phase: 'started' });
  const stranger = w.emit('cveta', 'gsp_register', { def, units: 1 });
  w.emit('boris', 'gsp_register', { def, units: 6 });
  const tooSoon = w.emit('boris', 'proposal', { kind: 'gsp_template', gsp, title: 'save the soap' });
  w.emit('ana', 'gsp_register', { def, units: 4 });
  S = fold(); g = S.gsps.get(gsp);
  ok(g.people.get(st.id)?.status === 'involved' && g.notes.length === 1 && S.notes?.length === 1 && /only its people write/.test(why(S, outsider)), 'the open GSP took the 4th; the chat note is on the ledger, a direct one too; outsiders do not write in it');
  ok(/only the people of the GSP/.test(why(S, stranger)) && g.made === 10 && g.holdings.length === 2 && /once 10 are made \(6 so far\)/.test(why(S, tooSoon)) && templateReady(S, g), `started: only its people make it (${g.made} made); a template once 10 are made`);
  ok(gspVisible(g, b.id) && !gspVisible(g, c.id), 'started: only its people see it');
  const tp = w.emit('boris', 'proposal', { kind: 'gsp_template', gsp, title: 'save the soap' });
  const outVote = w.emit('cveta', 'vote', { proposal: tp._h, value: 3 });
  w.emit('ana', 'vote', { proposal: tp._h, value: 4 });
  S = fold();
  ok(S.proposals.get(tp._h)?.status === 'open' && /only the GSP's people vote/.test(why(S, outVote)), 'the template vote: its people only; it waits for every one of them');
  w.emit(NAMES[3], 'vote', { proposal: tp._h, value: 2 });
  w.emit('ana', 'gsp_phase', { gsp, phase: 'finished' });
  const after = w.emit('cveta', 'gsp_register', { def, units: 1 });
  S = fold(); g = S.gsps.get(gsp);
  ok(S.proposals.get(tp._h)?.status === 'passed' && g.saved && S.new_defs.get(`goods/${gsp}`)?.template && g.phase === 'finished' && !why(S, after) && gspVisible(g, c.id), `all agreed: saved as a template; finished: everyone sees and makes it (${why(S, after)})`);
  const pj = w.emit('cveta', 'gsp_create', { gsp: 'prj_bench_repair', kind: 'project', title: 'Bench repair', group: 'Landscaping', template: G('prj_school_garden') });
  S = fold();
  ok(!why(S, pj) && gspBranch(S.gsps.get('prj_bench_repair')).name === 'cryptoAnarchy-Projects/Landscaping/prj_bench_repair' && invariant(S).drift === 0, `a project GSP: its branch ${gspBranch(S.gsps.get('prj_bench_repair') || { kind: 'project', group: '', id: '' }).name}; drift 0`);
}

// 38. The GSP's branch: saved only over the newest head, else a conflict (no merge); the chat: signed, kept once
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-gspb-')), br = 'cryptoAnarchy-Goods/Household/good_lavender_soap';
  const doc = { id: 'good_lavender_soap', title: 'Lavender soap', description: 'v1', supply_chain: [{ what: 'lavender oil', units: 0.1 }], prerequisites: [] };
  const r1 = saveGsp(dir, br, doc, { by: 'ana', at: '2026-12-13T10:00:00Z' });
  const r2 = saveGsp(dir, br, { ...doc, description: 'v2' }, { base: r1.head, by: 'boris', at: '2026-12-13T10:05:00Z' });
  const stale = saveGsp(dir, br, { ...doc, description: 'mine from v1' }, { base: r1.head, by: 'cveta', at: '2026-12-13T10:06:00Z' });
  ok(r1.head && r2.head && r2.doc.rev === 2 && stale.conflict && stale.theirs.description === 'v2' && stale.mine.description === 'mine from v1' && loadGsp(dir, br).doc.description === 'v2', `pushed over an older head: a conflict, theirs and my edits back, nothing written (rev ${r2.doc?.rev})`);
  // someone else's newer push in their Radicle namespace
  const other = commitFiles(dir, 'tmp-other', { 'gsp.json': JSON.stringify({ ...doc, description: 'theirs', rev: 3 }) }, { date: '2026-12-13T11:00:00Z' });
  git0('git', ['update-ref', `refs/namespaces/z6MkOther/refs/heads/${br}`, other], { cwd: dir });
  git0('git', ['update-ref', '-d', 'refs/heads/tmp-other'], { cwd: dir });
  const mine = saveGsp(dir, br, { ...doc, description: 'mine from v2' }, { base: r2.head, by: 'ana', at: '2026-12-13T11:10:00Z' });
  const redo = saveGsp(dir, br, { ...doc, description: 'theirs + mine again' }, { base: mine.head, by: 'ana', at: '2026-12-13T11:12:00Z' });
  ok(mine.conflict && mine.head === other && mine.theirs.description === 'theirs' && !redo.conflict && redo.doc.rev === 4 && loadGsp(dir, br).doc.description === 'theirs + mine again', 'a newer head in another namespace wins; added again over it: rev 4');
  const A = identityFromSeed(Buffer.alloc(32, 7)), B = identityFromSeed(Buffer.alloc(32, 8));
  const m1 = makeChat(A, { gsp: 'good_lavender_soap', text: 'the oil arrived', at: '2026-12-13T12:00:00Z' });
  const m2 = makeChat(B, { to: A.id, text: 'hi', at: '2026-12-13T12:01:00Z' });
  const chatDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-chat-')), store = createChatStore(chatDir);
  ok(store.add(m1) && !store.add(m1) && store.add(m2) && !store.add({ ...m2, text: 'forged' }) && chatProblem({ ...m2, text: 'forged' }) === 'bad signature', 'chat: signed, kept once; a changed message is refused');
  ok(threadOf(m1) === 'gsp:good_lavender_soap' && threadOf(m2) === dmThread(B.id, A.id) && store.list(dmThread(A.id, B.id)).length === 1 && store.since('2026-12-13T12:00:30Z').length === 1, 'threads: a GSP and a pair of people; what came since');
  store.markSeen(A.id, threadOf(m1), m1.at);
  const reopened = createChatStore(chatDir);
  ok(reopened.seenAt(A.id, threadOf(m1)) === m1.at && reopened.all().length === 2 && !reopened.add(m2), 'kept on the node: the messages and what I have read survive a restart');
}

// 39. The priority symbols (user 2026-12-13: "rework it as a rating to all any of the Groups and Directions and specific
//     GSP into the Industry and Infrastructure list (just the rating star should be priority symbol …)"): 1..5 on a group,
//     a direction, a generic GSP, a definition or a GSP; 5 = P1; 0 takes mine back; a definition's count in its priority
{
  const { w, fold } = setup();
  const t = 'direction:industry/Agro-Food/Crops', gen = 'gen:infrastructure/Construction/Civil-Works/filling_potholes';
  w.emit('ana', 'priority', { target: t, value: 5 });
  w.emit('boris', 'priority', { target: t, value: 4 });
  w.emit('cveta', 'priority', { target: t, value: 2 });
  w.emit('cveta', 'priority', { target: t, value: 4 });   // changed: the last counts
  w.emit('ana', 'priority', { target: gen, value: 3 });
  const bad = w.emit('ana', 'priority', { target: 'roads', value: 2 }), big = w.emit('ana', 'priority', { target: t, value: 6 });
  const unk = w.emit('ana', 'priority', { target: 'def:goods/good_nope', value: 2 }), noGsp = w.emit('ana', 'priority', { target: 'gsp:goods/good_nope', value: 2 });
  let S = fold(), v = priorityView(S, t);
  ok(v.marker === 'P2' && v.people === 3 && Math.abs(v.avg - 13 / 3) < 0.01 && priorityView(S, gen).marker === 'P3', `3 people on a direction: avg ${v.avg} ▲ → ${v.marker}; a generic GSP P3`);
  ok(/priority: a target/.test(why(S, bad)) && /0 … 5/.test(why(S, big)) && /unknown definition/.test(why(S, unk)) && /no such GSP/.test(why(S, noGsp)), `checked: ${why(S, bad)} · ${why(S, unk)}`);
  // a definition: its symbols count in its priority, an obligation's in its gL (5 ▲ = P1 = ×2)
  const val = (S) => S.market.get('infra_road_work_hour')?.value;
  for (const n of ['ana', 'boris']) w.emit(n, 'priority', { target: 'def:infrastructure/infra_road_work_hour', value: 5 });
  S = fold();
  ok(obligationFactor(S, 'infra_road_work_hour').marker === 'P1' && val(S) === 2738, `an obligation rated 5 ▲ by two: P1, ×2 → ${val(S) / 100} gL`);
  for (const n of ['ana', 'boris']) w.emit(n, 'priority', { target: 'def:infrastructure/infra_road_work_hour', value: 0 });
  w.emit('cveta', 'priority', { target: t, value: 0 });
  S = fold();
  ok(val(S) === 1369 && priorityView(S, t).people === 2 && !priorityView(S, 'group:industry/Agro-Food').marker && invariant(S).drift === 0, 'taken back: its reference again; the direction keeps 2; drift 0');
}

// 40. The directions: one branch per direction (cryptoAnarchy-<Repo>/<Group>/<Direction>), its generic GSPs and the known
//     GSPs placed there; read as the newest head across the namespaces — of the checkout and of this device's Radicle storage
//     (the phone's own node, user 2026-12-13: "the phone app should have a radicle git node … like the chaosD6 one")
{
  const infra = { state_infrastructure: [{ group: 'Construction', direction: 'Civil Works', built_infrastructure: ['Bridges'], required_citizen_effort: { support: ['Filling potholes'], expansion: ['Paving new roads'] } }] };
  const industry = { provisioned_industry: [{ group: 'Agro-Food', direction: 'Crops', provisioned_industry: ['Tractors'], citizen_outputs: { goods: ['Grains'], services: ['Harvesting'], projects: ['Windbreak planting'] } }] };
  const place = (d) => (d.repo === 'infrastructure' ? 'Construction/Civil Works' : d.id === 'good_eggs_dozen' ? 'Agro-Food/Crops' : null);
  const { docs, unplaced } = buildDirectionDocs({ infra, industry, catalog, place, categories: { 'goods/food': 'Agro-Food/Crops' } });
  const cw = docs.get('infrastructure')[0], cr = docs.get('industry')[0];
  ok(cw.branch === 'cryptoAnarchy-Infrastructure/Construction/Civil-Works' && cw.generic[0].id === 'gen:infrastructure/Construction/Civil-Works/filling_potholes' && cw.generic.map(x => x.kind).join() === 'support,expansion'
    && cr.machines[0].id === genId('industry', 'Agro-Food', 'Crops', 'Tractors') && cr.generic.length === 3 && cr.gsps.some(x => x.id === 'good_eggs_dozen') && cr.categories[0] === 'goods/food' && unplaced.length > 0,
    `a direction's branch ${cw.branch}: built, support, expansion; ${cr.branch}: machines, goods, services, projects, the known GSPs (${unplaced.length} not placed in this test)`);
  let threw = '';
  try { buildDirectionDocs({ infra, industry, catalog, place, categories: { 'goods/food': 'Agro-Food/Nowhere' } }); } catch (e) { threw = e.message; }
  ok(/no direction/.test(threw), `a category needs a direction: ${threw}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-dirs-')), dir = path.join(root, 'cryptoAnarchy-Industry');
  fs.mkdirSync(dir); git0('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  commitFiles(dir, cr.branch, { [DIRECTION_FILE]: JSON.stringify(cr) }, { date: '2026-12-13T10:00:00Z' });
  commitFiles(dir, 'cryptoAnarchy-Industry/Agro-Food/good_x', { 'gsp.json': '{}' }, { date: '2026-12-13T10:00:00Z' });   // a GSP's branch: not a direction
  commitFiles(dir, `demo-${cr.branch}`, { [DIRECTION_FILE]: JSON.stringify({ ...cr, direction: 'demo' }) }, { date: '2026-12-13T12:00:00Z' });
  const L = loadDirections(root, 'industry');
  ok(L.source === 'branches' && L.docs.length === 1 && L.docs[0].direction === 'Crops', `read from its branch (a GSP's branch and demo-… are not directions): ${L.docs.length}`);
  const theirs = commitFiles(dir, 'tmp', { [DIRECTION_FILE]: JSON.stringify({ ...cr, gsps: [...cr.gsps, { repo: 'goods', id: 'good_x', name: 'X' }] }) }, { date: '2026-12-13T11:00:00Z' });
  git0('git', ['update-ref', `refs/namespaces/z6MkOther/refs/heads/${cr.branch}`, theirs], { cwd: dir });
  git0('git', ['update-ref', '-d', 'refs/heads/tmp'], { cwd: dir });
  // (a root is cached for a while: a fresh copy sees the newer head at once)
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-dirs2-'));
  fs.cpSync(dir, path.join(root2, 'cryptoAnarchy-Industry'), { recursive: true });
  const L2 = loadDirections(root2, 'industry');
  ok(L2.docs[0].gsps.length === cr.gsps.length + 1 && L2.docs[0].from.startsWith('refs/namespaces/'), `a newer head in another namespace wins: ${L2.docs[0].from}`);
  // the phone: no checkout, its node's storage (a bare repo, every followed namespace)
  const root3 = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-dirs3-')), store = path.join(root3, 'storage');
  fs.mkdirSync(store); git0('git', ['init', '-q', '--bare'], { cwd: store });
  const seeded = commitFiles(store, 'tmp', { [DIRECTION_FILE]: JSON.stringify(cw) }, { date: '2026-12-13T09:00:00Z' });
  git0('git', ['update-ref', `refs/namespaces/z6MkDesk/refs/heads/${cw.branch}`, seeded], { cwd: store });
  git0('git', ['update-ref', '-d', 'refs/heads/tmp'], { cwd: store });
  const L3 = loadDirections(root3, 'infrastructure', { storage: store }), L4 = loadDirections(root3, 'industry');
  ok(L3.source === 'branches' && L3.docs[0].branch === directionBranch('infrastructure', 'Construction', 'Civil Works') && L3.docs[0].from.startsWith('refs/namespaces/z6MkDesk/') && L4.source === 'none', `the phone reads them from its Radicle node's storage (${L3.docs[0]?.from}); nothing: none`);
  // a GSP's document written through the node (POST /append into my namespace), over the newest head, else a conflict
  const br = 'cryptoAnarchy-Goods/Agro-Food/Preservation/good_quince_jam', calls = [];
  const bridge = { nid: 'z6MkPhone', call: async (route, body) => {
    calls.push(route);
    if (route === 'fetch') return { ok: true };
    if (route === 'append') { const ref = `refs/namespaces/z6MkPhone/${body.ref}`; return { ok: true, oid: (() => { const c = commitFiles(store, 'tmp2', body.files, { date: new Date(body.timestamp * 1000).toISOString() }); git0('git', ['update-ref', ref, c], { cwd: store }); git0('git', ['update-ref', '-d', 'refs/heads/tmp2'], { cwd: store }); return c; })() }; }
    throw new Error(route);
  } };
  const gdoc = { id: 'good_quince_jam', title: 'Quince jam', description: 'v1' };
  const v1 = await saveGspVia(bridge, { rid: 'rad:zX', storage: () => store, branch: br, doc: gdoc, by: 'ana', at: '2026-12-13T10:00:00Z', seed: 'z6MkSeed' }).catch(e => ({ error: e.message }));
  const stale = await saveGspVia(bridge, { rid: 'rad:zX', storage: () => store, branch: br, doc: { ...gdoc, description: 'old' }, base: null, by: 'ana', at: '2026-12-13T10:05:00Z', seed: 'z6MkSeed' });
  const v2 = await saveGspVia(bridge, { rid: 'rad:zX', storage: () => store, branch: br, doc: { ...gdoc, description: 'v2' }, base: v1.head, by: 'ana', at: '2026-12-13T10:06:00Z', seed: 'z6MkSeed' });
  ok(v1.head && v1.doc.rev === 1 && stale.conflict && stale.theirs.description === 'v1' && v2.doc.rev === 2 && loadGsp(store, br).doc.description === 'v2' && calls.filter(c => c === 'fetch').length === 3, `the phone saves a GSP through its node: fetched first, appended (rev ${v2.doc?.rev}), a stale base is a conflict`);
}

// 41. A GSP under its direction (user 2026-12-13: "the real branch path /<group>/<direction>/demo-<GSP>. When browsing and
//     managing them the demo- prefix will never be visible")
{
  const { w, fold, rules } = setup();
  const { define: jam } = normDefine({ gsp: 'good', name: 'Quince jam', category: 'food', text: 'Quince jam, low sugar.', unit: 'jar', ref_value: 700, labour_hours: 0.4 }, { catalog, by: 'x' });
  const bad = w.emit('ana', 'gsp_create', { gsp: jam.id, kind: 'good', title: 'Quince jam', group: 'food', direction: 'no direction', define: jam });
  const okc = w.emit('ana', 'gsp_create', { gsp: jam.id, kind: 'good', title: 'Quince jam', group: 'food', direction: 'Agro-Food/Preservation', define: jam });
  const S = fold(), g = S.gsps.get(jam.id), br = gspBranch(g, 'demo-');
  ok(/direction is/.test(why(S, bad)) && !why(S, okc) && g.direction === 'Agro-Food/Preservation' && br.name === `cryptoAnarchy-Goods/Agro-Food/Preservation/demo-${jam.id}` && br.shown === `cryptoAnarchy-Goods/Agro-Food/Preservation/${jam.id}` && gspBranch({ kind: 'service', group: 'x', id: 'svc_y', direction: 'Energy-Utilities/Power Grid' }).name === 'cryptoAnarchy-Services/Energy-Utilities/Power-Grid/svc_y',
    `its branch under its direction: ${br.name} (shown ${br.shown})`);
  // the demo's: its first preparation document, published on its demo- branch (tools/publish/demo-publish.mjs)
  const profiles = [...w.people].map(([name, id]) => newPerson(id, { handle: name, display_name: name, region: 'BG-22', at: w.events[0].at }));
  const none = demoGspDocs({ events: w.events, profiles, rules }, catalog);
  w.emit('ana', 'gsp_invite', { gsp: jam.id, person: w.person('boris').id });
  w.emit('ana', 'gsp_phase', { gsp: jam.id, phase: 'preparation' });
  const docs = demoGspDocs({ events: w.events, profiles, rules }, catalog), d0 = docs[0];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-demogsp-'));
  const saved = d0 && saveGsp(dir, d0.branch, d0.doc, { by: d0.by, at: d0.at }), back = d0 && loadGsp(dir, d0.branch);
  ok(!none.length && docs.length === 1 && d0.repo === 'cryptoAnarchy-Goods' && d0.branch === br.name && d0.by === 'ana' && d0.doc.participants.length === 2 && back?.doc?.rev === 1 && back.doc.title === 'Quince jam' && !!saved.head,
    `a demo GSP in preparation: its first document on ${d0?.branch} (rev ${back?.doc?.rev}); none while a draft`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// 42. A sandbox of an older demo (user 2026-12-13: "the priority set is reseted once i click somewhere else": the demo was
//     regenerated, the sandbox still continued the old one's chains — every new act waited behind the gap, unseen)
{
  const { w, rules } = setup();
  const profiles = [...w.people].map(([name, id]) => newPerson(id, { handle: name, display_name: name, region: 'BG-22', at: w.events[0].at }));
  w.emit('ana', 'priority', { target: 'group:industry/Agro-Food', value: 4 });
  const next = w.events.pop(), old = { ...next, seq: next.seq + 30, self_parent: 'f'.repeat(64) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-sbstale-')), file = path.join(dir, 'sandbox-events.json');
  fs.writeFileSync(file, JSON.stringify({ events: [old, next], profiles: [], published: [] }));
  const warn = console.warn; let said = ''; console.warn = (m) => { said += m; };
  let node;
  try { node = openNode({ home: dir, events: w.events, profiles, rules, sandboxFile: file }); } finally { console.warn = warn; }
  const hs = new Set(node.state().events.map(e => e._hash || eventHash(e)));
  ok(hs.has(eventHash(next)) && !hs.has(eventHash(old)) && /do not follow the demo/.test(said) && fs.readdirSync(dir).some(n => n.startsWith('sandbox-events.json.stale-')),
    'a sandbox of an older demo: what continues the demo is kept, the rest left out (a copy kept)');
  fs.rmSync(dir, { recursive: true, force: true });
}

// 43. Folding on (user 2026-12-13: each click on the demo took 2 s, the whole demo folded again): foldMore gives the
//     same state as the full fold; what it cannot continue (an older event, a broken chain, one seen) it leaves to the full fold
{
  const { w, rules } = setup();
  const n0 = w.events.length;
  w.emit('ana', 'priority', { target: 'group:industry/Agro-Food', value: 4 });
  w.emit('boris', 'wish', { def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 2 });
  w.emit('ana', 'priority', { target: 'nowhere', value: 2 });   // rejected: the same in both
  w.emit('cveta', 'priority', { target: 'group:industry/Agro-Food', value: 0 });
  const all = w.events, at = all.at(-1).at, fold = (evs, asOf) => foldLedger(evs, { rules, catalog, asOf });
  const S1 = fold(all.slice(0, n0), all[n0 - 1].at);
  let more = true;
  for (const e of all.slice(n0)) more = more && !!foldMore(S1, [e], { asOf: e.at });
  const full = fold(all, at);
  const canon = (x) => x instanceof Map ? ['M', [...x].map(([k, v]) => [canon(k), canon(v)])] : x instanceof Set ? ['S', [...x].map(canon)] : Array.isArray(x) ? x.map(canon)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).filter(k => k !== 'ratings').sort().map(k => [k, canon(x[k])])) : typeof x === 'function' ? undefined : x;
  const S2 = fold(all.slice(0, n0), all[n0 - 1].at);
  const older = { ...all[n0], at: '2020-01-01T00:00:00.000Z' };
  ok(more && JSON.stringify(canon(S1)) === JSON.stringify(canon(full)) && invariant(S1).drift === 0 && S1.rejected.length === full.rejected.length
    && foldMore(S2, [all[n0 + 1], all[n0]], { asOf: at }) === null && foldMore(S2, [older], { asOf: at }) === null && foldMore(full, [all.at(-1)], { asOf: at }) === null,
    `folding on = the full fold (${all.length - n0} events, ${S1.rejected.length} rejected); out of order, older or seen: null`);
}

// 44. How each trade went (user 2026-12-14: "In wallet -> my vouchers -> Trade add the type of trade (in person, courier, ...)")
{
  const { w, a, b, fold } = setup();
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: SOF })._h;
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 20 }, { loc: SOF })._h;
  const off = w.emit('ana', 'offer', { holding: bread, units: 8, per: 4, want: [{ def: G('good_honey_jar'), units: 1 }] });
  const sent = w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey, units: 1 }], deliver: true }, { other_parent: off._h, loc: SOF });
  const hand = w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey, units: 1 }] }, { other_parent: off._h, loc: SOF });
  const S = fold(), T = new Map(personView(S, b.id).trades.map(t => [t.id, t]));
  ok(!why(S, sent) && !why(S, hand) && T.get(sent._h)?.how.join() === 'courier' && T.get(hand._h)?.how.join() === 'in_person' && T.get(hand._h).rateable,
    `each trade says how it went: ${T.get(sent._h)?.how} · ${T.get(hand._h)?.how}`);
}

// 45. The first start (user 2026-12-14: "he will be asked to fill his name … and to allow the location service to get his
//     region. If there is a match … the first name taken from BG-22 should be renamed to his. Skip Ana and Philip [the
//     stations] … Otherwise a new user should be generated with his monthly package as vouchers + some other vouchers
//     until he gets ~ 5,000.00 gL"; "generate the vouchers, trades, activities and all other relevant events to be a fully
//     participant demo-user"): the stations and the people humans play are skipped; the claim outlives a restart; where
//     nobody matches, a new member with a history of its own (joined, vouched, the package, own vouchers, wishes, gifts),
//     all of it signed and valid
{
  const w = createWorld({ keySeed: 't45' }), NM = ['station', 'ana', 'boris', 'cveta', 'dimitar'];
  const ids = NM.map(w.person), id = Object.fromEntries(NM.map((n, i) => [n, ids[i].id]));
  const rules = JSON.parse(JSON.stringify(baseRules)), R45 = rules.versions.at(-1).data;
  R45.start_pack.genesis = ids.map(x => x.id); R45.goods.attest_required = 0; R45.trade.settlement = 'barter';
  for (const n of NM) w.emit(n, 'person_join', {}, { loc: SOF });
  const stock = w.emit('station', 'gsp_register', { def: G('good_bread_loaf'), units: 5 }, { loc: SOF })._h;
  w.emit('station', 'station_stock', { holding: stock, units: 5 }, { loc: SOF });
  for (const [n, d, u] of [['boris', 'good_honey_jar', 20], ['cveta', 'good_bread_loaf', 40], ['dimitar', 'svc_haircut', 12], ['cveta', 'good_tomato_kg', 30]]) w.emit(n, 'gsp_register', { def: G(d), units: u }, { loc: SOF });
  const profiles = NM.map((n, i) => newPerson(ids[i], { handle: n, display_name: n[0].toUpperCase() + n.slice(1), region: 'BG-22', home: { lat: SOF.lat + i * 0.001, lon: SOF.lon }, at: w.events[0].at }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-onb45-'));
  const open = (home, players = [id.ana]) => { fs.mkdirSync(home, { recursive: true }); return openNode({ home, events: w.events, profiles, rules, keySeed: 't45', players, sandboxFile: path.join(dir, 'sb.json') }); };
  const n1 = open(path.join(dir, 'a'));
  const need = n1.needsOnboard(), steps = [], r1 = await n1.onboard({ name: 'Maria Test', lat: SOF.lat + 0.01, lon: SOF.lon + 0.01 }, { step: (t) => steps.push(t) });
  let again = '';
  try { await n1.onboard({ name: 'x' }); } catch (e) { again = e.status; }
  const back = open(path.join(dir, 'a'));   // a restart (the sandbox not saved yet): the claim file has it
  ok(need && r1.mode === 'claimed' && r1.id === id.boris && r1.was === 'Boris' && r1.region === 'BG-22' && again === 409 && !n1.needsOnboard()
    && back.selfId() === id.boris && back.state().profiles.get(id.boris)?.display_name === 'Maria Test',
    `the first member of my region, not a station nor a played person, becomes me (${r1.handle}, was ${r1.was}) — and stays after a restart`);
  const n2 = open(path.join(dir, 'c'));
  const r2 = await n2.onboard({ name: 'Carlos Ruiz', region: 'ES-M' }), S2 = n2.state().S;
  const mine = n2.state().events.filter(e => e.author === r2.id || (e.type === 'vouch' && e.body.person === r2.id) || (e.type === 'give' && e.body.to === r2.id));
  const got = personView(S2, r2.id);
  ok(r2.mode === 'new' && !!S2.persons.get(r2.id)?.start_paid && r2.vouched >= 2 && r2.vouchers > 0 && got.holdings.length > 0 && r2.value > 0 && r2.value <= 500_000 * 1.05
    && mine.every(e => !S2.rejected.some(x => x.hash === e._hash)) && invariant(S2).drift === 0 && n2.selfId() === r2.id && !mine.some(e => e.author === id.ana)
    && n2.state().profiles.get(r2.id)?.display_name === 'Carlos Ruiz' && r2.counts.registered >= 1 && r2.counts.wishes >= 1 && steps.at(-1) === 'done'
    && mine.some(e => e.type === 'gsp_register' && e.author === r2.id) && mine.some(e => e.type === 'wish'),
    `nobody in the region: a new member (${r2.handle}), vouched by ${r2.vouched}, ${r2.vouchers} vouchers ≈ ${Math.round(r2.value / 100)} gL, ${JSON.stringify(r2.counts)}, all valid, none from the played person`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// 46. Who I become (user 2026-12-19: "an option to reuse some of the demo users to take his place and to be able to get
//     the generated vouchers for ~5,000.00 gL and recorded events of activity of trades, rings and packed deals"): the
//     demo members free to take over are listed (not a station, not a played one), I pick one (take: @handle) or a new
//     member even where one is free (take: 'new'); on the demo itself a new member and a taken-over one without any get
//     a barter ring and a packed deal, all signed and valid
{
  const w = createWorld({ keySeed: 't46' }), NM = ['station', 'ana', 'boris', 'cveta', 'dimitar'];
  const ids = NM.map(w.person), id = Object.fromEntries(NM.map((n, i) => [n, ids[i].id]));
  const rules = JSON.parse(JSON.stringify(baseRules)), R46 = rules.versions.at(-1).data;
  R46.start_pack.genesis = ids.map(x => x.id); R46.goods.attest_required = 0; R46.trade.settlement = 'barter';
  for (const n of NM) w.emit(n, 'person_join', {}, { loc: SOF });
  const stock = w.emit('station', 'gsp_register', { def: G('good_bread_loaf'), units: 5 }, { loc: SOF })._h;
  w.emit('station', 'station_stock', { holding: stock, units: 5 }, { loc: SOF });
  for (const [n, d, u] of [['boris', 'good_honey_jar', 20], ['cveta', 'good_bread_loaf', 40], ['dimitar', 'svc_haircut', 12]]) w.emit(n, 'gsp_register', { def: G(d), units: u }, { loc: SOF });
  const profiles = NM.map((n, i) => newPerson(ids[i], { handle: n, display_name: n[0].toUpperCase() + n.slice(1), region: 'BG-22', home: { lat: SOF.lat + i * 0.001, lon: SOF.lon }, at: w.events[0].at }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-onb46-'));
  const open = (home, sb) => { fs.mkdirSync(home, { recursive: true }); return openNode({ home, events: w.events, profiles, rules, keySeed: 't46', players: [id.ana], sandboxFile: path.join(dir, sb) }); };
  const n1 = open(path.join(dir, 'a'), 'a.json'), list = n1.people();
  ok(list.map(p => p.handle).sort().join() === 'boris,cveta,dimitar' && list.every(p => p.value >= 0 && 'trades' in p && 'rings' in p && 'packs' in p),
    `the ones free to take over: not the station, not the played one (${list.map(p => p.handle).join(', ')}), each with its vouchers, trades, rings, packed deals`);
  const r1 = await n1.onboard({ name: 'Picker', take: '@dimitar' });
  ok(r1.mode === 'claimed' && r1.id === id.dimitar && n1.selfId() === id.dimitar, `I pick @dimitar (not the first free one, boris): ${r1.mode} ${r1.handle}`);
  const n2 = open(path.join(dir, 'b'), 'b.json');
  let why = '';
  try { await n2.onboard({ name: 'X', take: '@station' }); } catch (e) { why = e.message; }
  ok(/not a demo member free to take over/.test(why), `a station is not taken over (${why})`);
  const r2 = await n2.onboard({ name: 'Fresh One', region: 'BG-22', take: 'new' });
  ok(r2.mode === 'new' && r2.id !== id.boris && invariant(n2.state().S).drift === 0, `take: 'new' — a new member though boris is free (${r2.handle})`);
  // on the demo everybody plays (not in the repo: tools/demo-fetch.sh): a ring and a packed deal, like the others have
  const demoFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'demo', 'demo-events.json');
  if (fs.existsSync(demoFile)) {
    const d = JSON.parse(fs.readFileSync(demoFile, 'utf8'));
    const dopen = (home, sb) => { fs.mkdirSync(home, { recursive: true }); return openNode({ home, events: d.events, profiles: d.profiles, rules: demoRules(d.rules, () => baseRules), keySeed: d.key_seed, players: d.players || (d.me ? [d.me] : []), sandboxFile: path.join(dir, sb) }); };
    const n3 = dopen(path.join(dir, 'c'), 'c.json'), r3 = await n3.onboard({ name: 'Demo Newcomer', region: 'BG-22', take: 'new' }), S3 = n3.state().S;
    const mine3 = n3.state().events.filter(e => e.author === r3.id);
    const rings3 = [...S3.rings.values()].filter(r => r.status === 'done' && r.parties.includes(r3.id));
    ok(r3.counts.rings >= 1 && r3.counts.packs >= 1 && rings3.length >= 2 && r3.counts.trades >= 1 && Math.abs(r3.value - 500_000) <= 500_000 * 0.05
      && mine3.every(e => !S3.rejected.some(x => x.hash === e._hash)) && invariant(S3).drift === 0,
      `the demo: a new member with trades, a barter ring and a packed deal, ≈ ${Math.round(r3.value / 100)} gL (${JSON.stringify(r3.counts)})`);
    const n4 = dopen(path.join(dir, 'd'), 'd.json');
    const bare = n4.people().find(p => !p.rings && !p.packs && p.value < 300_000);
    if (bare) {
      const r4 = await n4.onboard({ name: 'Demo Taker', take: bare.id }), S4 = n4.state().S;
      ok(r4.mode === 'claimed' && r4.rings >= 1 && r4.packs >= 1 && r4.value >= 500_000 * 0.9 && invariant(S4).drift === 0,
        `the demo: @${bare.handle} had no ring, no packed deal, ${Math.round(bare.value / 100)} gL — taken over: topped up to ≈ ${Math.round(r4.value / 100)} gL, ${r4.rings} ring, ${r4.packs} packed deal`);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

if (fails) { console.log(`${fails}/${checks} chain checks FAILED`); process.exit(1); }
console.log(`all chain checks passed (${checks})`);
