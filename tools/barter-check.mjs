// Oracles for the barter economy (rules.trade.settlement = 'barter', the default): nothing is paid in any currency,
// vouchers are swapped or given; the golden Lion only measures. `node tools/barter-check.mjs` → "all barter checks passed".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, balanceOf, invariant, personView } from '../src/economy.mjs';
import { findRings, ringBody, packWith, isRound, extendRing } from '../src/barter.mjs';
import { ringStock, draftRing } from '../src/ring-draft.mjs';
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
  ok(S.ratings.view(ids[2].id).infrastructure > 0, 'road work given to the pool raises the infrastructure rating');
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

// My own packed deal (user 2026-12-12): a swap without a station is a barter with a person — packWith finds who holds
// what I want, balances it, and both sign the 2-party ring
{
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesFor([a.id, b.id, c.id]);
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {}, { loc: SOF });
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 4 });
  const eggs = w.emit('cveta', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 });
  w.emit('boris', 'gsp_register', { def: G('good_bread_loaf'), units: 5 });
  let S = fold(w, rules);
  const p = packWith(S, { me: a.id, give: [{ holding: honey._h, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  ok(p.with === c.id && p.fair && p.legs.length === 2 && p.parties.includes(a.id), `my own packed deal: found the one who holds the eggs, balanced (${p.problems || p.imbalance})`);
  ok(packWith(S, { me: a.id, give: [{ holding: honey._h, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 2 }], with: b.id }).problems?.[0]?.startsWith('they hold too few'), 'a named person who lacks it: they hold too few');
  ok(packWith(S, { me: a.id, give: [{ holding: honey._h, units: 9 }], want: [{ def: G('good_eggs_dozen'), units: 2 }] }).problems?.[0]?.includes('I hold only 4'), 'not more than I hold');
  ok(packWith(S, { me: a.id, give: [{ holding: honey._h, units: 1 }], want: [{ def: G('good_bicycle'), units: 1 }] }).problems?.[0]?.startsWith('nobody holds'), 'nobody holds it: no deal');
  const off = packWith(S, { me: a.id, give: [{ holding: honey._h, units: 1 }], want: [{ def: G('good_eggs_dozen'), units: 5 }] });
  ok(!off.fair && off.fit?.give[0].units >= 1 && packWith(S, { me: a.id, ...off.fit }).fair, `off balance: it fits the units (${off.fit && `${off.fit.give[0].units} honey for ${off.fit.want[0].units} eggs`})`);
  const ring = w.emit('ana', 'ring', p.body);
  w.emit('ana', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  w.emit('cveta', 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  S = fold(w, rules);
  ok(S.rings.get(ring._h)?.status === 'done' && S.holdings.get(eggs._h).owners.get(a.id) === 2 && S.holdings.get(honey._h).owners.get(c.id) === 1, 'both signed: the pack moved at once, no station');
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

// Ratings bound to value: gifts and infrastructure effort earn value / point_value points (capped, weighted, damped for
// the rich); governance acts have fixed values (rules.ratings).
{
  const w = createWorld();
  const names = ['ana', 'boris', 'cveta', 'dimo', 'emil'];
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(x => x.id));
  const RT = rules.versions.at(-1).data.ratings;
  rules.versions.at(-1).data.governance.min_votes = 3;
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const roadA = w.emit('ana', 'gsp_register', { def: G('infra_road_work_hour'), units: 20 }, { loc: SOF });
  const roadB = w.emit('boris', 'gsp_register', { def: G('infra_road_work_hour'), units: 20 }, { loc: SOF });
  const honey = w.emit('cveta', 'gsp_register', { def: G('good_honey_jar'), units: 50 }, { loc: SOF });
  const bike = w.emit('dimo', 'gsp_register', { def: G('good_bicycle'), units: 2 }, { loc: SOF });
  w.emit('ana', 'give', { holding: roadA._h, units: 1, to: 'pool:BG-22' });
  w.emit('boris', 'give', { holding: roadB._h, units: 4, to: 'pool:BG-22' });
  w.emit('cveta', 'give', { holding: honey._h, units: 2, to: ids[4].id });
  w.emit('dimo', 'give', { holding: bike._h, units: 1, to: 'pool:BG-22' });          // 600 gL: capped
  const prop = w.emit('emil', 'proposal', { kind: 'officer_election', role: 'district_officer', person: ids[2].id, region: 'BG-22', vote_days: 2 });
  for (const n of ['ana', 'boris', 'cveta', 'dimo']) w.emit(n, 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  w.days(3); w.emit('emil', 'wish', { def: G('good_honey_jar'), units: 1 });
  const S = fold(w, rules);
  const raw = (i) => S.ratings.raw.get(ids[i].id);
  const logOf = (i, re) => raw(i).log.filter(l => re.test(l.reason)).reduce((a, l) => a + l.delta, 0);
  const rich = (i) => 1 / (1 + [...S.holdings.values()].reduce((a, h) => a + (h.owners.get(ids[i].id) || 0) * (S.market.get(h.def.id)?.value || 0), 0) / (rules.versions.at(-1).data.expiry.rich_multiple * rules.versions.at(-1).data.start_pack.amount));
  ok(RT.point_value === 1369 && RT.weights.infrastructure > 1, 'rules.ratings: one point per labour hour, infrastructure weighted up');
  const a1 = logOf(0, /infrastructure effort/), b4 = logOf(1, /infrastructure effort/);
  ok(a1 > 0 && Math.abs(b4 / a1 - 4 * rich(1) / rich(0)) < 0.01, `4 road-work hours earn 4× the points of one (${a1} / ${b4})`);
  ok(Math.abs(a1 - 1.5 * rich(0)) < 0.01, `one hour = 1 point × weight 1.5, damped by wealth (${a1})`);
  ok(raw(0).infrastructure > 0 && raw(0).common_good === 0, 'infrastructure effort counts as infrastructure, not common_good');
  const c = logOf(2, /^gave Honey/);
  ok(c > 0 && raw(2).social > 0, `a gift to a person raises social by its value (${c})`);
  const d = logOf(3, /^gave/);
  ok(d > 0 && d <= RT.max_points_per_event + 1e-9, `a big gift is capped at max_points_per_event (${d})`);
  ok(raw(0).governance === RT.governance.vote, `a vote earns governance ${RT.governance.vote} (${raw(0).governance})`);
  ok(S.proposals.get(prop._h).status === 'passed' && raw(4).governance === RT.governance.proposal_passed, `a passed proposal earns its author ${RT.governance.proposal_passed}`);
  ok(raw(2).governance >= RT.governance.vote + RT.governance.officer_elected - 1e-9, 'being elected officer earns governance');
  const v = S.ratings.view(ids[1].id);
  ok(v.infrastructure > 0 && v.governance > 0 && v.score >= 0 && v.score <= 100, `the rating view shows infrastructure ${v.infrastructure} and governance ${v.governance}`);
}

// a round deal of 3+ sides is a ring (user 2026-12-15: "Radka · Olga · Ivo where every one of them is bartering with 2 sides
// like a round deal it should be listed under the Rings list"; "Ivo + Radka <-> Olga + Maria + Gergana" stays a packed deal)
{
  const L = (from, to, def = 'x') => ({ from, to, def });
  ok(isRound([L('radka', 'olga', 'bread'), L('radka', 'olga', 'honey'), L('olga', 'ivo', 'eggs'), L('ivo', 'radka', 'repair')]), 'Radka → Olga → Ivo → Radka, two vouchers on a leg: a ring');
  ok(!isRound([L('ivo', 'olga'), L('ivo', 'maria'), L('radka', 'gergana'), L('olga', 'ivo'), L('maria', 'radka'), L('gergana', 'ivo')]), 'Ivo + Radka ⇄ Olga + Maria + Gergana: a packed deal');
  ok(!isRound([L('ivo', 'radka', 'a'), L('ivo', 'radka', 'b'), L('radka', 'ivo', 'c')]), 'two sides: a packed deal, never a ring');
  ok(!isRound([L('a', 'b'), L('b', 'a'), L('c', 'd'), L('d', 'c')]), 'two separate swaps: not one round');
  // the demo's: Olga → Elena2 → Sofia Station → Olga, and Elena2 → Olga back too — each still barters with its 2 neighbours
  ok(isRound([L('station', 'olga'), L('olga', 'elena'), L('elena', 'station'), L('elena', 'olga')]), 'a round with a leg back: still a ring');
  ok(isRound([L('a', 'b'), L('b', 'c'), L('c', 'd'), L('d', 'a'), L('b', 'a')]), 'four sides in a circle: a ring');
  ok(!isRound([L('a', 'b'), L('b', 'c'), L('c', 'd'), L('d', 'a'), L('a', 'c')]), 'one side barters with three: a packed deal');
}

// Extend a ring between others (user 2026-12-15): dora joins ana → cveta → boris → ana with what she wants (eggs, from
// cveta's free eggs) and what she gives (bread); all four sign; via a Station the goods are owed there, the haircut moves.
{
  const w = createWorld();
  const [a, b, c, d, e] = ['ana', 'boris', 'cveta', 'dora', 'eva'].map(w.person);
  const rules = rulesFor([a.id, b.id, c.id, d.id, e.id]);
  for (const n of ['ana', 'boris', 'cveta', 'dora', 'eva']) w.emit(n, 'person_join', {}, { loc: SOF });
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 4 });
  const cut = w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 2 });
  const eggs = w.emit('cveta', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 });
  const bread = w.emit('dora', 'gsp_register', { def: G('good_bread_loaf'), units: 8 });
  w.emit('ana', 'wish', { def: G('svc_haircut'), units: 1 });
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 10 });
  w.emit('cveta', 'wish', { def: G('good_honey_jar'), units: 4 });
  let S = fold(w, rules);
  const base = findRings(S)[0];
  ok(base && !base.parties.includes(d.id), 'a ring between others (dora is not in it)');
  const inside = extendRing(S, { legs: base.legs, me: a.id, give: [{ holding: honey._h, units: 1 }], want: [{ def: 'good_eggs_dozen', units: 1 }] });
  ok(inside.problems?.some(p => /already/.test(p)), 'a party of the ring proposes it, does not extend it');
  const none = extendRing(S, { legs: base.legs, me: d.id, give: [{ holding: bread._h, units: 2 }], want: [{ def: 'good_bicycle', units: 1 }] });
  ok(none.problems?.some(p => /nobody in the ring/.test(p)), 'what nobody in the ring holds: refused');
  const over = extendRing(S, { legs: base.legs, me: d.id, give: [{ holding: bread._h, units: 99 }], want: [{ def: 'good_eggs_dozen', units: 2 }] });
  ok(over.problems?.some(p => /hold only 8/.test(p)), 'giving more than I hold: refused');
  const x = extendRing(S, { legs: base.legs, me: d.id, give: [{ holding: bread._h, units: 5 }], want: [{ def: 'good_eggs_dozen', units: 2 }] });
  ok(!x.problems && x.fair, `dora's extension is fair (${x.imbalance}: ${JSON.stringify(x.balance)})`);
  eq(x.parties.length, 4, 'four parties now');
  ok(x.legs.some(l => l.from === c.id && l.to === d.id && l.holding === eggs._h), 'cveta gives dora eggs');
  ok(x.legs.some(l => l.from === d.id && l.to === c.id && l.holding === bread._h), 'dora gives cveta bread');
  const used = x.legs.filter(l => l.holding === eggs._h).reduce((s, l) => s + l.units, 0);
  ok(used <= 10, `cveta gives no more eggs than she holds (${used})`);
  w.emit('dora', 'ring', { ...x.body, station: 'nowhere' });
  S = fold(w, rules);
  ok(S.rejected.some(r => /^ring: via station/.test(r.why)), `a ring with a bad station is refused (${S.rejected.at(-1)?.why})`);
  const ring = w.emit('dora', 'ring', { ...x.body, station: e.id });
  for (const n of ['dora', 'ana', 'boris', 'cveta']) w.emit(n, 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
  S = fold(w, rules);
  eq(S.rings.get(ring._h)?.status, 'done', 'the extended ring is complete once all four signed');
  eq(S.holdings.get(eggs._h).owners.get(d.id), x.legs.find(l => l.holding === eggs._h && l.to === d.id).units, 'dora got her eggs');
  const dl = [...(S.deliveries?.values() || [])].filter(v => v.swap === ring._h);
  eq(dl.length, x.legs.filter(l => S.holdings.get(l.holding).gsp === 'good').length, 'one Station delivery per Good leg');
  ok(dl.every(v => v.via === 'station' && v.drop === e.id), 'the goods are brought to the Station');
  ok(!dl.some(v => v.holding === cut._h), 'the haircut (a service) moves straight, no delivery');
  eq(invariant(S).drift, 0, 'invariant holds after the extended ring');
}

// The 1.7B helps extend the ring (user 2026-12-15): what the others hold (their published Expendable lists first), 10 I
// might need, what I want and give, and the uneven check balanced — the legs always computed by extendRing.
{
  const w = createWorld();
  const [a, b, c, d] = ['ana', 'boris', 'cveta', 'dora'].map(w.person);
  const rules = rulesFor([a.id, b.id, c.id, d.id]);
  for (const n of ['ana', 'boris', 'cveta', 'dora']) w.emit(n, 'person_join', {}, { loc: SOF });
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 4 });
  w.emit('boris', 'gsp_register', { def: G('svc_haircut'), units: 2 });
  const eggs = w.emit('cveta', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 });
  const bread = w.emit('dora', 'gsp_register', { def: G('good_bread_loaf'), units: 8 });
  w.emit('dora', 'gsp_register', { def: G('good_honey_jar'), units: 2 });   // a second voucher of mine: the balance has more than one way
  w.emit('ana', 'wish', { def: G('svc_haircut'), units: 1 });
  w.emit('boris', 'wish', { def: G('good_eggs_dozen'), units: 10 });
  w.emit('cveta', 'wish', { def: G('good_honey_jar'), units: 4 });
  w.emit('dora', 'wish', { def: G('good_eggs_dozen'), units: 2 });
  const S = fold(w, rules);
  const legs = findRings(S).find(r => !r.parties.includes(d.id)).legs;
  const profiles = new Map([[c.id, { expendable: ['good_eggs_dozen'] }]]);
  const st = ringStock(S, { legs, me: d.id, profiles });
  const cv = st.parties.find(p => p.id === c.id), eggsIn = legs.filter(l => l.from === c.id).reduce((s, l) => s + l.units, 0);
  ok(cv?.expendable_listed && cv.items[0]?.def === 'good_eggs_dozen' && cv.items[0].expendable && cv.items[0].wish, `cveta's published Expendable eggs come first, my wish marked (${JSON.stringify(cv?.items[0])})`);
  eq(cv.items[0].units, 10 - eggsIn, 'only the eggs free beyond the ring');
  ok(!st.parties.some(p => p.id === d.id), 'my own stock is not listed');
  const sg = await draftRing(S, { mode: 'suggest', legs, me: d.id, profiles });
  ok(sg.suggest.length >= 1 && sg.suggest.length <= 10 && sg.suggest[0].def === 'good_eggs_dozen' && sg.source === 'rule', `no 1.7B: suggested by rule, my wish first (${sg.suggest.map(x => x.def)})`);
  const help = await draftRing(S, { mode: 'help', legs, me: d.id, profiles, expendable: [bread._h] });
  ok(help.want?.[0]?.def === 'good_eggs_dozen' && help.give?.[0]?.holding === bread._h && help.result?.fair, `help: eggs for my expendable bread, fair (${JSON.stringify([help.want, help.give, help.result?.imbalance, help.why])})`);
  const bal = await draftRing(S, { mode: 'balance', legs, me: d.id, give: [{ holding: bread._h, units: 1 }], want: [{ def: 'good_eggs_dozen', units: 2 }], profiles });
  ok(extendRing(S, { legs, me: d.id, give: [{ holding: bread._h, units: 1 }], want: [{ def: 'good_eggs_dozen', units: 2 }] }).fair === false, 'one bread for two dozen eggs is uneven');
  ok(bal.result?.fair && bal.change, `balance: brought within tolerance (${bal.change} → ${bal.result?.imbalance})`);
  ok(bal.proposals?.length >= 2 && new Set(bal.proposals.map(p => p.kind)).size >= 2, `balance proposes several kinds of change (${bal.proposals?.map(p => p.kind + ': ' + p.what).join(' | ')})`);
  eq(bal.proposals.filter(p => p.recommended).length, 1, 'one proposal is recommended');
  ok(bal.proposals.every((p, i, l) => i === 0 || l[i - 1].fair >= p.fair) && bal.proposals.every(p => p.fair === extendRing(S, { legs, me: d.id, give: p.give, want: p.want }).fair), 'the fair proposals first, each one checked by extendRing');
  // the 1.7B chooses; a choice outside the list falls back to the rule
  const answer = { pick: ['c1'], why: 'c1 is eggs for breakfast (c1)' };
  const small = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] }), text: async () => '' });
  const cfg = { url: 'http://127.0.0.1:8095', model: 'qwen3-1.7b', tier: 'small', timeoutMs: 5000 };
  const s2 = await draftRing(S, { mode: 'suggest', legs, me: d.id, profiles, cfg, fetchImpl: small });
  ok(s2.source === '1.7b' && /^Eggs is eggs for breakfast$/.test(s2.why) && s2.suggest[0].def === 'good_eggs_dozen', `the 1.7B's suggestion (${s2.source} ${s2.llm_error || ''})`);
  answer.pick = ['good_eggs_dozen'];
  const s4 = await draftRing(S, { mode: 'suggest', legs, me: d.id, profiles, cfg, fetchImpl: small });
  ok(s4.source === '1.7b' && s4.suggest[0].def === 'good_eggs_dozen', 'the 1.7B may name the item by its id');
  answer.pick = ['c99'];
  const s3 = await draftRing(S, { mode: 'suggest', legs, me: d.id, profiles, cfg, fetchImpl: small });
  ok(s3.source === 'rule' && /nothing valid/.test(s3.llm_error || '') && s3.suggest.length >= 1, 'an invented id: by rule, the 1.7B error said');
  // a packed deal extended has no circle (user 2026-12-15: "Package deal should not hvae round deals like circles"): I trade with ONE of its people
  const pk = [{ from: a.id, to: c.id, holding: honey._h, units: 1 }, { from: c.id, to: a.id, holding: eggs._h, units: 2 }];
  const both = extendRing(S, { legs: pk, me: d.id, pack: true, give: [{ holding: bread._h, units: 8 }], want: [{ def: 'good_honey_jar', units: 1 }, { def: 'good_eggs_dozen', units: 2 }] });
  ok(both.problems?.some(p => /ONE of its people/.test(p)), `what two of them hold: refused — a second partner would close a circle (${JSON.stringify(both.problems)})`);
  ok(!extendRing(S, { legs: pk, me: d.id, give: [{ holding: bread._h, units: 8 }], want: [{ def: 'good_honey_jar', units: 1 }, { def: 'good_eggs_dozen', units: 2 }] }).problems, 'as a ring the same extension is allowed');
  const one = extendRing(S, { legs: pk, me: d.id, pack: true, give: [{ holding: bread._h, units: 5 }], want: [{ def: 'good_eggs_dozen', units: 2 }] });
  ok(!one.round && one.fair, `trading with one side only keeps it a packed deal (${one.imbalance})`);
  const pb = await draftRing(S, { mode: 'balance', pack: true, legs: pk, me: d.id, give: [{ holding: bread._h, units: 1 }], want: [{ def: 'good_honey_jar', units: 1 }, { def: 'good_eggs_dozen', units: 2 }], profiles });
  const partnersOf = (legs) => new Set(legs.flatMap(l => (l.from === d.id ? [l.to] : l.to === d.id ? [l.from] : []))).size;
  ok((pb.proposals || []).length && pb.proposals.every(p => partnersOf(p.result.legs) === 1), `every proposal for a pack trades with one person only (${(pb.proposals || []).map(p => p.what).join(' | ') || pb.why})`);
  ok(pb.proposals.some(p => p.fair), 'and a fair one is found');
  ok(pb.proposals.some(p => p.kind === 'other' && !p.give.some(x => x.holding === bread._h)), 'another voucher of mine is proposed instead of the bread');
  ok(new Set(pb.proposals.map(p => JSON.stringify([p.give.map(x => x.holding).sort(), p.want.map(x => x.def).sort()]))).size === pb.proposals.length, 'no two proposals repeat the same vouchers and items');
  ok(pb.proposals.every(p => /one person holds the rest/.test(p.what)), 'it says why a want was left out');
}

console.log(fails ? `${fails}/${checks} barter checks FAILED` : `all barter checks passed (${checks})`);
process.exit(fails ? 1 : 0);
