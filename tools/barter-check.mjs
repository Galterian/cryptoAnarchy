// Oracles for the barter economy (rules.trade.settlement = 'barter', the default): nothing is paid in any currency,
// vouchers are swapped or given; the golden Lion only measures. `node tools/barter-check.mjs` → "all barter checks passed".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, balanceOf, invariant, personView } from '../src/economy.mjs';
import { findRings, ringBody } from '../src/barter.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseRules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const eq = (a, b, m) => ok(a === b, `${m}: got ${a}, want ${b}`);
const rulesFor = (genesis, attest = 0) => { const r = JSON.parse(JSON.stringify(baseRules)); const d = r.versions.at(-1).data; d.start_pack.genesis = genesis; d.goods.attest_required = attest; return r; };
const catalog = createCatalog();
catalog.add('goods', { id: 'good_honey_jar', name: 'Honey', gsp: 'good', ref_value: 1200, lifespan: 'short' });
catalog.add('goods', { id: 'good_eggs_dozen', name: 'Eggs', gsp: 'good', ref_value: 600, lifespan: 'short' });
catalog.add('goods', { id: 'good_bread_loaf', name: 'Bread', gsp: 'good', ref_value: 250, lifespan: 'short' });
catalog.add('goods', { id: 'good_bicycle', name: 'Bicycle', gsp: 'good', ref_value: 60000, lifespan: 'long' });
catalog.add('services', { id: 'svc_haircut', name: 'Haircut', gsp: 'service', ref_value: 2400 });
catalog.add('infrastructure', { id: 'infra_road_work_hour', name: 'Road work (hour)', gsp: 'service', ref_value: 1369 });
catalog.add('projects', { id: 'prj_solar_roof', name: 'Solar roof share', gsp: 'promise', ref_value: 2400, promise: { deliver_days: 30 } });
const G = (id) => ({ repo: id.startsWith('svc') ? 'services' : id.startsWith('infra') ? 'infrastructure' : id.startsWith('prj') ? 'projects' : 'goods', id });
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };
const fold = (w, rules) => foldLedger(w.events, { rules, catalog, asOf: w.now() });

ok(baseRules.versions.at(-1).data.trade.settlement === 'barter', 'barter is the default settlement');

// Membership without money; offers must say what they want (or give away); accept swaps vouchers; no Lions anywhere.
{
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesFor([a.id, b.id]);
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {}, { loc: SOF });
  w.emit('ana', 'vouch', { person: c.id }); w.emit('boris', 'vouch', { person: c.id });
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 5 }, { loc: SOF });
  const eggs = w.emit('boris', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 }, { loc: SOF });
  w.emit('ana', 'offer', { holding: honey._h, units: 2, price: 1200 });                                         // no want: refused
  const off = w.emit('ana', 'offer', { holding: honey._h, units: 2, want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  w.emit('boris', 'accept', { offer: off._h, units: 1, give: [{ holding: eggs._h, units: 2 }] }, { other_parent: off._h, loc: SOF });
  w.emit('boris', 'transfer', { to: a.id, amount: 100 });                                                     // no currency
  const S = fold(w, rules);
  ok(S.persons.get(c.id).start_paid && balanceOf(S, c.id) === 0, 'vouched person is a member with 0 Lions');
  ok(S.rejected.some(r => /name what you want/.test(r.why)), 'offer without want refused');
  ok(S.rejected.some(r => /Lions are only a measure/.test(r.why)), 'Lion transfer refused');
  eq(S.holdings.get(honey._h).owners.get(b.id), 1, 'boris got a honey jar');
  eq(S.holdings.get(eggs._h).owners.get(a.id), 2, 'ana got two dozen eggs');
  const t = [...S.trades.values()][0];
  ok(t && t.measured.take === 1200 && t.measured.give === 1200 && !t.greedy, `trade measured in gL, fair (${JSON.stringify(t?.measured)})`);
  eq(S.lots.size, 0, 'no money exists');
  eq(invariant(S).drift, 0, 'invariant (no money) holds');
  ok(invariant(S).measured_value > 0, 'the vouchers are measured in gL');
  ok(personView(S, a.id).measured_value === (4 * 1200 + 2 * 600), `ana's vouchers measured (${personView(S, a.id).measured_value})`);
}

// Asking far more than you give is the barter form of speculation: no fee, the greedy Param rises.
{
  const w = createWorld();
  const [a, b] = ['ana', 'boris'].map(w.person);
  const rules = rulesFor([a.id, b.id]);
  for (const n of ['ana', 'boris']) w.emit(n, 'person_join', {}, { loc: SOF });
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 1 });
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 3 });
  const off = w.emit('ana', 'offer', { holding: bread._h, units: 1, want: [{ def: G('good_honey_jar'), units: 3 }] });   // 250 for 3600
  w.emit('boris', 'accept', { offer: off._h, units: 1, give: [{ holding: honey._h, units: 3 }] }, { other_parent: off._h });
  const S = fold(w, rules);
  ok([...S.trades.values()][0]?.greedy, 'lopsided barter flagged');
  ok(S.ratings.view(a.id).greedy > 0, 'greedy Param raised for the asker');
}

// Give-away (price 0) and giving vouchers to the common pool (infrastructure participation); the pool spends them.
{
  const w = createWorld();
  const names = Array.from({ length: 12 }, (_, i) => `g${i}`);
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id));
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const cut = w.emit('g0', 'gsp_register', { def: G('svc_haircut'), units: 3 });
  const gift = w.emit('g0', 'offer', { holding: cut._h, units: 1, price: 0 });
  w.emit('g1', 'accept', { offer: gift._h, units: 1 }, { other_parent: gift._h });
  const road = w.emit('g2', 'gsp_register', { def: G('infra_road_work_hour'), units: 8 });
  w.emit('g2', 'give', { holding: road._h, units: 8, to: 'pool:BG-22' });
  const prop = w.emit('g3', 'proposal', { kind: 'pool_spend', holding: road._h, units: 8, to: ids[4].id, region: 'BG-22', vote_days: 2 });
  for (let i = 5; i < 12; i++) w.emit(names[i], 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  for (let i = 0; i < 3; i++) w.emit(names[i], 'vote', { proposal: prop._h, value: 4 }, { other_parent: prop._h });
  w.days(3);
  w.emit('g1', 'wish', { def: G('good_honey_jar'), units: 1 });
  const S = fold(w, rules);
  eq(S.holdings.get(cut._h).owners.get(ids[1].id), 1, 'service given away');
  ok(S.ratings.view(ids[0].id).social > 0, 'giving away raises social');
  ok(S.ratings.view(ids[2].id).common_good > 0, 'giving to the pool raises common_good');
  eq(S.proposals.get(prop._h).status, 'passed', 'pool_spend of vouchers passed');
  eq(S.holdings.get(road._h).owners.get(ids[4].id), 8, 'the pool handed the road-work vouchers to the project runner');
}

// A three-party ring: nobody wants what their direct partner has, the matcher closes the circle, all sign, swap.
{
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesFor([a.id, b.id, c.id]);
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {}, { loc: SOF });
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 4 });      // ana has honey, wants a haircut
  const cut = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 2 });         // boris cuts hair, wants eggs
  const eggs = w.emit('cveta', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 });   // cveta has eggs, wants honey
  w.emit('ana', 'wish', { def: G('svc_haircut'), units: 1 });
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 10 });
  w.emit('cveta', 'wish', { def: G('good_honey_jar'), units: 4 });
  let S = fold(w, rules);
  const rings = findRings(S);
  ok(rings.length >= 1 && rings[0].legs.length === 3, `matcher found the 3-ring (${rings.length})`);
  const r = rings[0];
  ok(r.fair, `ring is balanced in gL (imbalance ${r?.imbalance}: ${JSON.stringify(r?.balance)})`);
  const ring = w.emit('ana', 'ring', ringBody(r));
  w.emit('ana', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  w.emit('boris', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  S = fold(w, rules);
  eq(S.rings.get(ring._h).status, 'open', 'not executed before every giver signed');
  w.emit('cveta', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  S = fold(w, rules);
  eq(S.rings.get(ring._h).status, 'done', 'last signature executes the ring');
  eq(S.holdings.get(cut._h).owners.get(a.id), 1, 'ana got her haircut');
  ok((S.holdings.get(eggs._h).owners.get(b.id) || 0) >= 1, 'boris got eggs');
  ok((S.holdings.get(honey._h).owners.get(c.id) || 0) >= 1, 'cveta got honey');
  ok(!S.wishes.get(a.id)?.has('svc_haircut'), 'fulfilled wish removed');
  // a ring that is not closed (someone only takes) is refused
  w.emit('ana', 'ring', { legs: [{ from: a.id, to: b.id, holding: honey._h, units: 1 }, { from: b.id, to: c.id, holding: cut._h, units: 1 }] });
  S = fold(w, rules);
  ok(S.rejected.some(x => x.why === 'ring: every party gives and receives'), 'open chain refused');
}

// A ring whose giver sold the units meanwhile fails as a whole (nothing moves).
{
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesFor([a.id, b.id, c.id]);
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {});
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 1 });
  const eggs = w.emit('boris', 'gsp_register', { def: G('good_eggs_dozen'), units: 2 });
  const bread = w.emit('cveta', 'gsp_register', { def: G('good_bread_loaf'), units: 5 });
  const ring = w.emit('ana', 'ring', { legs: [{ from: a.id, to: b.id, holding: honey._h, units: 1 }, { from: b.id, to: a.id, holding: eggs._h, units: 2 }] });
  w.emit('ana', 'give', { holding: honey._h, units: 1, to: c.id });
  w.emit('ana', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  w.emit('boris', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  const S = fold(w, rules);
  eq(S.rings.get(ring._h).status, 'failed', 'ring failed atomically');
  eq(S.holdings.get(eggs._h).owners.get(b.id), 2, 'boris kept his eggs');
  eq(S.holdings.get(bread._h).owners.get(c.id), 5, 'bystander untouched');
}

// Bundles: "4 loaves for 1 jar of honey" = units 4, per 4, want 1 jar; only whole bundles can be taken.
{
  const w = createWorld();
  const [a, b] = ['ana', 'boris'].map(w.person);
  const rules = rulesFor([a.id, b.id]);
  for (const n of ['ana', 'boris']) w.emit(n, 'person_join', {});
  const bread = w.emit('ana', 'gsp_register', { def: G('good_bread_loaf'), units: 8 });
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 2 });
  w.emit('ana', 'offer', { holding: bread._h, units: 8, per: 3, want: [{ def: G('good_honey_jar'), units: 1 }] });       // 3 ∤ 8
  const off = w.emit('ana', 'offer', { holding: bread._h, units: 8, per: 4, want: [{ def: G('good_honey_jar'), units: 1 }] });
  w.emit('boris', 'accept', { offer: off._h, units: 2, give: [{ holding: honey._h, units: 1 }] }, { other_parent: off._h });   // half a bundle
  w.emit('boris', 'accept', { offer: off._h, units: 4, give: [{ holding: honey._h, units: 1 }] }, { other_parent: off._h });
  const S = fold(w, rules);
  ok(S.rejected.some(r => r.why === 'per must divide units'), 'bundle size must divide the units');
  ok(S.rejected.some(r => r.why === 'take whole bundles of 4'), 'half a bundle refused');
  eq(S.holdings.get(bread._h).owners.get(b.id), 4, 'boris got 4 loaves');
  eq(S.holdings.get(honey._h).owners.get(a.id), 1, 'for one jar of honey');
  const t = [...S.trades.values()][0];
  ok(t && t.measured.take === 1000 && t.measured.give === 1200, `bundle measured in gL (${JSON.stringify(t?.measured)})`);
}

// Promise backed with vouchers: on default the backers get their vouchers back.
{
  const w = createWorld();
  const [a, b] = ['ana', 'boris'].map(w.person);
  const rules = rulesFor([a.id, b.id]);
  for (const n of ['ana', 'boris']) w.emit(n, 'person_join', {});
  const roof = w.emit('ana', 'gsp_register', { def: G('prj_solar_roof'), units: 2 });
  const honey = w.emit('boris', 'gsp_register', { def: G('good_honey_jar'), units: 2 });
  const off = w.emit('ana', 'offer', { holding: roof._h, units: 1, want: [{ def: G('good_honey_jar'), units: 2 }] });
  w.emit('boris', 'accept', { offer: off._h, units: 1, give: [{ holding: honey._h, units: 2 }] }, { other_parent: off._h });
  w.days(31);
  w.emit('boris', 'wish', { def: G('good_bread_loaf'), units: 1 });
  const S = fold(w, rules);
  ok(S.holdings.get(roof._h).defaulted, 'promise defaulted');
  eq(S.holdings.get(honey._h).owners.get(b.id), 2, 'backer got the honey back');
  ok(S.ratings.view(a.id).promise < 50, `promise rating hit (${S.ratings.view(a.id).promise})`);
}

console.log(fails ? `${fails}/${checks} barter checks FAILED` : `all barter checks passed (${checks})`);
process.exit(fails ? 1 : 0);
