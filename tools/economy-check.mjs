// Oracles for src/economy.mjs — one block per rule of paper-golden-standard.md.
// `node tools/economy-check.mjs` → "all economy checks passed".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, balanceOf, invariant, personView, poolsView } from '../src/economy.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { generateIdentity } from '../src/identity.mjs';
import { makeEvent } from '../src/events.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseRules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log(`FAIL ${msg}`); } };
const eq = (a, b, msg) => ok(a === b, `${msg}: got ${a}, want ${b}`);

const START = 230000;
function rulesWith(genesis, patch = {}) {
  const r = JSON.parse(JSON.stringify(baseRules));
  const d = r.versions.at(-1).data;
  d.trade.settlement = 'lions';                        // these oracles test the paper money layer
  d.start_pack.genesis = genesis;
  d.governance.genesis_officers = patch.officers || [];
  for (const [k, v] of Object.entries(patch.data || {})) Object.assign(d[k], v);
  return r;
}
const catalog = createCatalog();
catalog.add('goods', { id: 'good_tomatoes_kg', name: 'Tomatoes (kg)', gsp: 'good', ref_value: 400, lifespan: 'short', unit: 'kg' });
catalog.add('goods', { id: 'good_bicycle', name: 'Bicycle', gsp: 'good', ref_value: 60000, lifespan: 'long' });
catalog.add('goods', { id: 'good_gold_g', name: 'Gold (gram)', gsp: 'good', ref_value: 15000, lifespan: 'long', raw_material: true });
catalog.add('services', { id: 'svc_haircut', name: 'Haircut', gsp: 'service', ref_value: 2000 });
catalog.add('projects', { id: 'prj_solar_roof', name: 'Solar roof (promise)', gsp: 'promise', ref_value: 500000, promise: { deliver_days: 60 } });
const G = (id) => ({ repo: id.startsWith('svc') ? 'services' : id.startsWith('prj') ? 'projects' : 'goods', id });
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };

// ---------------------------------------------------------------------------------------------------------------
// §1 start pack: genesis members get it at once; everyone else after vouches_required vouches.
{
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesWith([a.id, b.id]);
  w.emit('ana', 'person_join', {}, { loc: SOF });
  w.emit('boris', 'person_join', {}, { loc: SOF });
  w.emit('cveta', 'person_join', {}, { loc: SOF });
  let S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(balanceOf(S, a.id), START, 'genesis start pack');
  eq(balanceOf(S, c.id), 0, 'no start pack before vouches');
  w.emit('ana', 'vouch', { person: c.id });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(balanceOf(S, c.id), 0, 'one vouch is not enough');
  w.emit('boris', 'vouch', { person: c.id });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(balanceOf(S, c.id), START, 'two vouches pay the start pack');
  eq(invariant(S).drift, 0, 'invariant after start packs');
  w.emit('cveta', 'vouch', { person: c.id });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  ok(S.rejected.some(r => r.why === 'bad person'), 'self vouch rejected');
}

// §2 new Good: minted into the pool only after attests; trade at value pays no fee, speculation pays 50 %.
{
  const w = createWorld();
  const ids = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesWith(ids.map(i => i.id));
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {}, { loc: SOF });
  const reg = w.emit('ana', 'gsp_register', { def: G('good_tomatoes_kg'), units: 100 }, { loc: SOF });
  let S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(poolsView(S)['pool:BG-22'] || 0, 0, 'no mint before attests');
  w.emit('boris', 'attest', { holding: reg._h });
  w.emit('ana', 'attest', { holding: reg._h });                   // own Good: rejected
  w.emit('cveta', 'attest', { holding: reg._h });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  ok(S.rejected.some(r => r.why === 'cannot attest your own Good'), 'own attest rejected');
  const pools = poolsView(S);
  eq((pools['pool:BG-22'] || 0) + (pools['pool:global'] || 0), 100 * 400, 'pool minted the Good value');
  eq(pools['pool:global'], 4000, 'central pool share 10 %');
  eq(invariant(S).drift, 0, 'invariant after mint');

  const fair = w.emit('ana', 'offer', { holding: reg._h, units: 10, price: 420 });
  w.emit('boris', 'accept', { offer: fair._h, units: 10 }, { other_parent: fair._h, loc: SOF });
  const spec = w.emit('ana', 'offer', { holding: reg._h, units: 10, price: 600 });
  const acc = w.emit('cveta', 'accept', { offer: spec._h, units: 10 }, { other_parent: spec._h, loc: SOF });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  const t1 = S.trades.get(w.events.find(e => e.type === 'accept')._h), t2 = S.trades.get(acc._h);
  eq(t1.fee, 0, 'within tolerance: no fee');
  eq(t2.fee, Math.floor(0.5 * (600 - 400) * 10), 'speculation fee = 50 % of the difference');
  eq(balanceOf(S, ids[0].id), START + 4200 + 6000 - 1000, 'seller balance after fee');
  eq(invariant(S).drift, 0, 'invariant after trades');

  // Monthly repricing: value moves 50 % towards the average traded price, and the pool mints the difference.
  w.days(40);
  w.emit('boris', 'transfer', { to: ids[2].id, amount: 1 });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  const m = S.market.get('good_tomatoes_kg');
  const avg = (420 * 10 + 600 * 10) / 20;
  eq(m.value, Math.round(400 + 0.5 * (avg - 400)), 'reprice towards the month average');
  ok(S.totals.reprice_minted === (m.value - 400) * 100, `reprice mint ${S.totals.reprice_minted}`);
  eq(invariant(S).drift, 0, 'invariant after reprice');

  // Consume (short lifespan): the pool burns the value.
  const before = invariant(S).supply;
  w.emit('boris', 'burn', { holding: reg._h, units: 10 });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(before - invariant(S).supply, 10 * m.value, 'short burn: pool burns the value');
  eq(invariant(S).drift, 0, 'invariant after short burn');
}

// §2 expiry: yellow flag at 30 days, into the pool at 60; history (parent serial) kept; rich receiver keeps the clock.
{
  const w = createWorld();
  const [a, b, rich] = ['ana', 'boris', 'rich'].map(w.person);
  const rules = rulesWith([a.id, b.id, rich.id]);
  for (const n of ['ana', 'boris', 'rich']) w.emit(n, 'person_join', {}, { loc: SOF });
  w.days(31);
  w.emit('boris', 'transfer', { to: a.id, amount: 100 });
  let S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  ok(S.notices.some(n => n.to === a.id && n.kind === 'yellow_flag'), 'yellow flag after 30 days');
  w.days(27);
  w.emit('boris', 'transfer', { to: a.id, amount: 100 });   // day 58: boris's own pack is still valid
  w.days(3);
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(balanceOf(S, a.id), 200, 'idle start pack expired, fresh transfers stay');
  ok(S.notices.some(n => n.to === a.id && n.kind === 'expired'), 'expired notice');
  const expiredLot = [...S.lots.values()].find(l => l.expired_from === a.id);
  ok(expiredLot && expiredLot.owner === 'pool:BG-22' && expiredLot.parent, 'expired lot in the pool with its parent serial');
  ok(S.ratings.view(a.id).greedy >= 1, 'greedy param after expiry');
  eq(invariant(S).drift, 0, 'invariant after expiry');

  // Rich receiver: does not restart the expiry clock of what it receives.
  const w2 = createWorld();
  const [x, y] = ['x', 'y'].map(w2.person);
  const r2 = rulesWith([x.id, y.id], { data: { expiry: { rich_multiple: 0.5 } } });   // everyone holding > half a pack is "rich"
  w2.emit('x', 'person_join', {}); w2.emit('y', 'person_join', {});
  w2.days(20);
  w2.emit('x', 'transfer', { to: y.id, amount: 1000 });
  w2.days(41);
  w2.emit('x', 'transfer', { to: y.id, amount: 1 });
  const S2 = foldLedger(w2.events, { rules: r2, catalog, asOf: w2.now() });
  ok(!personView(S2, y.id).lots.some(l => l.amount === 1000), 'lot sent to a rich user kept its old clock and expired');
}

// §3 long-lifespan burn is charged back; an unpaid charge-back falls on the direct seller when the user leaves.
{
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesWith([a.id, b.id, c.id], { data: { goods: { attest_required: 0 } } });
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {}, { loc: SOF });
  const bike = w.emit('ana', 'gsp_register', { def: G('good_bicycle'), units: 5 }, { loc: SOF });
  const off = w.emit('ana', 'offer', { holding: bike._h, units: 4, price: 60000 });
  w.emit('boris', 'accept', { offer: off._h, units: 3 }, { other_parent: off._h });
  w.emit('boris', 'transfer', { to: c.id, amount: START - 180000 - 10000 });   // boris keeps 10000
  w.emit('boris', 'burn', { holding: bike._h, units: 1 });
  let S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(balanceOf(S, b.id), 0, 'destroyer paid what it had');
  eq((S.debts.get(b.id) || [])[0]?.amount, 50000, 'rest is a charge-back debt');
  eq(invariant(S).drift, 0, 'invariant after long burn');
  const anaBefore = balanceOf(S, a.id);
  w.emit('boris', 'person_leave', {});
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(anaBefore - balanceOf(S, a.id), 50000, 'direct seller charged back on leave');
  w.emit('boris', 'transfer', { to: a.id, amount: 1 });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  ok(S.rejected.some(r => r.why === 'author has left'), 'no events after leaving');
  // exit = long burn
  w.emit('cveta', 'exit', { amount: 5000 });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(S.totals.exited, 5000, 'exit counted');
  eq(invariant(S).drift, 0, 'invariant after exit');
}

// Promises (Kickstarter): backers pay the promiser; a broken promise refunds and costs Promissing rating.
{
  const w = createWorld();
  const [a, b] = ['ana', 'boris'].map(w.person);
  const rules = rulesWith([a.id, b.id]);
  w.emit('ana', 'person_join', {}); w.emit('boris', 'person_join', {});
  const pr = w.emit('ana', 'gsp_register', { def: G('prj_solar_roof'), units: 2 });
  const off = w.emit('ana', 'offer', { holding: pr._h, units: 2, price: 50000 });
  w.emit('boris', 'accept', { offer: off._h, units: 1 }, { other_parent: off._h });
  w.emit('ana', 'transfer', { to: b.id, amount: START + 50000 });      // ana spends everything, backers' money too
  w.days(61);
  w.emit('boris', 'transfer', { to: a.id, amount: 20000 });
  const S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  const h = S.holdings.get(pr._h);
  ok(h.defaulted, 'promise defaulted at its deadline');
  ok(S.ratings.view(a.id).promise < 50, 'promise rating dropped');
  eq((S.debts.get(a.id) || [])[0]?.amount, 50000, 'unrefundable part is a debt to the backer');

  const w2 = createWorld();
  const [x, y] = ['x', 'y'].map(w2.person);
  const r2 = rulesWith([x.id, y.id]);
  w2.emit('x', 'person_join', {}); w2.emit('y', 'person_join', {});
  const p2 = w2.emit('x', 'gsp_register', { def: G('prj_solar_roof'), units: 1 });
  const o2 = w2.emit('x', 'offer', { holding: p2._h, units: 1, price: 1000 });
  w2.emit('y', 'accept', { offer: o2._h, units: 1 }, { other_parent: o2._h });
  w2.emit('x', 'promise_fulfil', { holding: p2._h, delivered_def: G('good_bicycle') });
  w2.days(70);
  w2.emit('y', 'transfer', { to: x.id, amount: 1 });
  const S2 = foldLedger(w2.events, { rules: r2, catalog, asOf: w2.now() });
  ok(S2.holdings.get(p2._h).fulfilled && !S2.holdings.get(p2._h).defaulted, 'fulfilled promise does not default');
  ok(personView(S2, y.id).holdings.some(h2 => h2.def === 'good_bicycle'), 'backer now holds the delivered Good');
  ok(S2.ratings.view(x.id).promise > 50, 'promise rating rose');
}

// Equivocation: two different events with one seq → both and everything after dropped, honesty hit.
{
  const w = createWorld();
  const [a, b] = ['ana', 'boris'].map(w.person);
  const rules = rulesWith([a.id, b.id]);
  w.emit('ana', 'person_join', {}); w.emit('boris', 'person_join', {});
  const prev = w.heads.get(a.id);
  w.emit('ana', 'transfer', { to: b.id, amount: 1000 });
  const twin = makeEvent({ type: 'transfer', body: { to: b.id, amount: 1000 }, signerIdentity: a, prev, at: w.tick() });
  const S = foldLedger([...w.events, twin, twin], { rules, catalog, asOf: w.now() });
  eq(S.forks.length, 1, 'fork detected');
  eq(balanceOf(S, b.id), START, 'neither forked transfer applied');
  ok(S.ratings.view(a.id).honesty < 0, 'honesty penalty');
}

// Forgery and tampering are rejected by every reader.
{
  const w = createWorld();
  const [a, b] = ['ana', 'boris'].map(w.person);
  const rules = rulesWith([a.id, b.id]);
  w.emit('ana', 'person_join', {}); w.emit('boris', 'person_join', {});
  const t = w.emit('ana', 'transfer', { to: b.id, amount: 100 });
  const tampered = { ...t, body: { ...t.body, amount: 100000 } };
  const evil = generateIdentity();
  const forged = makeEvent({ type: 'transfer', body: { to: evil.id, amount: 5 }, author: a.id, signerIdentity: evil, prev: t, at: w.tick() });
  const S = foldLedger([...w.events.slice(0, -1), tampered, forged], { rules, catalog, asOf: w.now() });
  ok(S.rejected.some(r => r.why === 'bad signature'), 'tampered body rejected');
  ok(S.rejected.some(r => r.why === 'signer is not a device of the author'), 'foreign signer rejected');
}

// Governance: weighted votes, minus needs a comment, pool spend pays only when passed; officers resolve disputes.
{
  const w = createWorld();
  const names = Array.from({ length: 12 }, (_, i) => `p${i}`);
  const ids = names.map(w.person);
  const rules = rulesWith(ids.map(i => i.id), { data: { goods: { attest_required: 0 } }, officers: [ids[11].id] });
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const road = w.emit('p1', 'gsp_register', { def: G('good_gold_g'), units: 10 }, { loc: SOF });   // pool gets 150000
  const prop = w.emit('p0', 'proposal', { kind: 'pool_spend', amount: 100000, to: ids[0].id, region: 'BG-22', purpose: 'road repair' });
  for (let i = 1; i <= 10; i++) w.emit(names[i], 'vote', { proposal: prop._h, value: i <= 8 ? 4 : -2, ...(i > 8 ? { comment: 'too expensive' } : {}) }, { other_parent: prop._h });
  w.emit('p11', 'vote', { proposal: prop._h, value: -1 }, { other_parent: prop._h });     // no comment: rejected
  w.days(15);
  w.emit('p2', 'transfer', { to: ids[3].id, amount: 1 });
  let S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  ok(S.rejected.some(r => r.why === 'a minus vote needs a comment'), 'minus vote without comment rejected');
  const P = S.proposals.get(prop._h);
  eq(P.status, 'passed', `proposal passed (${JSON.stringify(P.tally)})`);
  eq(balanceOf(S, ids[0].id), START + 100000, 'pool paid the project');
  eq(invariant(S).drift, 0, 'invariant after pool spend');

  const d = w.emit('p3', 'dispute', { about: road._h, claim: 'fake_good', evidence: 'there is no gold' });
  w.emit('p11', 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'revoke_good' } });
  S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(S.disputes.get(d._h).status, 'upheld', 'dispute upheld by officer');
  ok(S.holdings.get(road._h).revoked, 'fake Good revoked');
  ok(S.ratings.view(ids[1].id).honesty < 0, 'faker honesty hit');
  eq(invariant(S).drift, 0, 'invariant after revoke (pool burned its value, pool debt if it had spent it)');
}

// Groups (§6 syndicate): payments into a group are split by member weight × rating.
{
  const w = createWorld();
  const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
  const rules = rulesWith([a.id, b.id, c.id], { data: { goods: { attest_required: 0 } } });
  const profiles = new Map([['group:barbers', { id: 'group:barbers', members: [{ id: a.id, weight: 1 }, { id: b.id, weight: 3 }] }]]);
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'person_join', {});
  const svc = w.emit(a, 'gsp_register', { def: G('svc_haircut'), units: 10 }, { author: 'group:barbers' });
  const off = w.emit(a, 'offer', { holding: svc._h, units: 4, price: 2000 }, { author: 'group:barbers' });
  w.emit('cveta', 'accept', { offer: off._h, units: 4 }, { other_parent: off._h });
  const S = foldLedger(w.events, { rules, catalog, profiles, asOf: w.now() });
  ok(S.rejected.length === 0, `group events valid: ${JSON.stringify(S.rejected)}`);
  eq(balanceOf(S, 'group:barbers'), 0, 'group pool split out');
  eq(balanceOf(S, a.id) - START + balanceOf(S, b.id) - START, 8000, 'members got the whole payment');
  ok(balanceOf(S, b.id) > balanceOf(S, a.id), 'heavier member got more');
}

// Determinism: any order of the same events gives the same state.
{
  const w = createWorld();
  const ids = ['a', 'b', 'c', 'd'].map(w.person);
  const rules = rulesWith(ids.map(i => i.id), { data: { goods: { attest_required: 1 } } });
  for (const n of ['a', 'b', 'c', 'd']) w.emit(n, 'person_join', {});
  const g = w.emit('a', 'gsp_register', { def: G('good_tomatoes_kg'), units: 50 });
  w.emit('b', 'attest', { holding: g._h });
  const o = w.emit('a', 'offer', { holding: g._h, units: 50, price: 500 });
  for (const n of ['b', 'c', 'd']) w.emit(n, 'accept', { offer: o._h, units: 5 }, { other_parent: o._h });
  w.days(45);
  w.emit('d', 'transfer', { to: ids[0].id, amount: 7 });
  const s1 = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  const shuffled = [...w.events].sort(() => Math.random() - 0.5);
  const s2 = foldLedger(shuffled, { rules, catalog, asOf: w.now() });
  const snap = (S) => JSON.stringify([...S.lots.values()].map(l => [l.serial, l.owner, l.amount]).sort());
  eq(snap(s1), snap(s2), 'order independent');
}

// rule_change (SOLUTIONS gap 1): a passed vote edits the rules from that moment on — here it turns the allowance on.
// Protected leaves (founders, currency, vote scale) and out-of-bound values are refused at proposal time.
{
  const w = createWorld();
  const names = Array.from({ length: 12 }, (_, i) => `r${i}`);
  const ids = names.map(w.person);
  const rules = rulesWith(ids.map(i => i.id), { data: { goods: { attest_required: 0 } } });
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  w.emit('r1', 'gsp_register', { def: G('good_gold_g'), units: 20 }, { loc: SOF });                        // fills the pool
  const prop = w.emit('r0', 'proposal', { kind: 'rule_change', path: 'allowance.monthly_per_person', value: 5000, region: 'BG-22', vote_days: 3 });
  for (let i = 1; i <= 10; i++) w.emit(names[i], 'vote', { proposal: prop._h, value: 5 }, { other_parent: prop._h });
  w.emit('r0', 'proposal', { kind: 'rule_change', path: 'start_pack.genesis', value: 1 });
  w.emit('r0', 'proposal', { kind: 'rule_change', path: 'governance.pass_pct', value: 10 });
  w.emit('r0', 'proposal', { kind: 'rule_change', path: 'allowance.note', value: 'x' });
  w.days(40);
  w.emit('r2', 'transfer', { to: ids[3].id, amount: 1 });
  const S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  eq(S.proposals.get(prop._h).status, 'passed', 'rule_change passed');
  ok(S.rule_changes?.[0]?.applied && S.rules.allowance.monthly_per_person === 5000, 'rule_change applied to the fold');
  ok(S.totals.allowance_paid >= 12 * 5000, `allowance paid after the change (${S.totals.allowance_paid})`);
  ok(S.rejected.some(r => /not a changeable rule/.test(r.why)), 'protected rule refused');
  ok(S.rejected.some(r => /within 50\.\.95/.test(r.why)), 'out-of-bounds rule refused');
  ok(S.rejected.filter(r => /rule_change/.test(r.why)).length === 3, 'every bad rule_change refused');
  eq(rulesWith([]).versions.at(-1).data.allowance.monthly_per_person, 0, 'the built-in rules object is not mutated');
  eq(invariant(S).drift, 0, 'invariant after a rule change + allowance');
}

// Militia mandate obeys its Infrastructure definition (30 votes, at most 14 days), stricter than the defaults.
{
  const cat = createCatalog();
  for (const d of catalog.list()) cat.add(d.repo, d.raw);
  cat.add('infrastructure', { id: 'infra_militia_mandate', name: 'Militia mandate', gsp: 'service', ref_value: 1, governance: { proposal: 'militia_mandate', min_votes: 30, max_days: 14 } });
  const w = createWorld();
  const names = Array.from({ length: 14 }, (_, i) => `m${i}`);
  const ids = names.map(w.person);
  const rules = rulesWith(ids.map(i => i.id));
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  w.emit('m0', 'proposal', { kind: 'militia_mandate', days: 20, purpose: 'armed gang in the district' });
  const ok14 = w.emit('m0', 'proposal', { kind: 'militia_mandate', days: 7, purpose: 'armed gang in the district', vote_days: 2 });
  for (let i = 1; i <= 13; i++) w.emit(names[i], 'vote', { proposal: ok14._h, value: 6 }, { other_parent: ok14._h });
  w.days(3);
  w.emit('m1', 'transfer', { to: ids[2].id, amount: 1 });
  const S = foldLedger(w.events, { rules, catalog: cat, asOf: w.now() });
  ok(S.rejected.some(r => r.why === 'a militia mandate is temporary: 1..14 days'), 'mandate longer than the definition allows refused');
  eq(S.proposals.get(ok14._h).status, 'not_enough_votes', '13 votes < the 30 the definition needs');
  eq(S.mandates.length, 0, 'no mandate without the quorum');
}

// §6 greedy Param: holding raw materials worth more than ratings.greedy_raw_material_value marks the holder monthly.
{
  const w = createWorld();
  const [a, b] = ['ana', 'boris'].map(w.person);
  const rules = rulesWith([a.id, b.id], { data: { goods: { attest_required: 0 }, ratings: { greedy_raw_material_value: 1000000 } } });
  w.emit('ana', 'person_join', {}, { loc: SOF });
  w.emit('boris', 'person_join', {}, { loc: SOF });
  w.emit('ana', 'gsp_register', { def: G('good_gold_g'), units: 100 }, { loc: SOF });     // 100 g × 150 gL = 1 500 000 > limit
  w.emit('boris', 'gsp_register', { def: G('good_gold_g'), units: 2 }, { loc: SOF });
  w.days(35);
  w.emit('boris', 'transfer', { to: a.id, amount: 1 });
  const S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
  ok(S.ratings.view(a.id).greedy >= 1, 'large gold holder marked greedy');
  eq(S.ratings.view(b.id).greedy, 0, 'small holder not marked');
}

console.log(fails ? `${fails}/${checks} economy checks FAILED` : `all economy checks passed (${checks})`);
process.exit(fails ? 1 : 0);
