// Oracles for exception-only governance (user 2026-12-16: "all officers operate on an Exception-Only (Escalation) Model …
// their cryptographic keys only unlock elevated permissions when an explicit trigger event … occurs"), rules
// governance.officers: a dispute wakes a jury drawn from its region's dispute officers, quorum of them decides (no single
// key voids or revokes), genesis officers sunset once a region elects its own, an equivocation opens a dispute by itself,
// terms are bounded and recallable, a militia mandate is never renewed while one runs and is convened by the district
// officer. Routine barter never needs an officer. `node tools/governance-check.mjs` → "all governance checks passed".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, electedOfficers, isOfficer, officerScore, capacityStats, priorityView } from '../src/economy.mjs';
import { makeEvent } from '../src/events.mjs';
import { sha256Hex } from '../src/canonical.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseRules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const eq = (a, b, m) => ok(a === b, `${m}: got ${a}, want ${b}`);
const rulesFor = (genesis, officers = [], patch = {}) => {
  const r = JSON.parse(JSON.stringify(baseRules)), d = r.versions.at(-1).data;
  d.start_pack.genesis = genesis; d.goods.attest_required = 0;
  d.governance.genesis_officers = officers; d.governance.min_votes = 3;
  Object.assign(d.governance.officers, patch);
  return r;
};
const catalog = createCatalog();
catalog.add('goods', { id: 'good_honey_jar', name: 'Honey', gsp: 'good', ref_value: 1200, lifespan: 'short' });
catalog.add('goods', { id: 'good_eggs_dozen', name: 'Eggs', gsp: 'good', ref_value: 600, lifespan: 'short' });
catalog.add('industry', { id: 'ind_lathe_hour', name: 'Lathe hours', gsp: 'service', ref_value: 500, unit: 'hour' });
const G = (id) => ({ repo: 'goods', id });
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };
const fold = (w, rules) => foldLedger(w.events, { rules, catalog, asOf: w.now() });
// elect `who` as `role` in BG-22: a proposal, everyone else votes +6, the vote closes
function elect(w, names, by, who, role, extra = {}) {
  const p = w.emit(by, 'proposal', { kind: 'officer_election', role, person: w.person(who).id, region: 'BG-22', vote_days: 1, title: `${who} as ${role}`, ...extra }, { loc: SOF });
  for (const n of names) if (n !== by) w.emit(n, 'vote', { proposal: p._h, value: 6 }, { other_parent: p._h });
  w.days(2);
  return p;
}
const names = ['ana', 'boris', 'cveta', 'dora', 'emil', 'filip', 'gergana'];

const officers = baseRules.versions.at(-1).data.governance.officers;
ok(officers?.mode === 'exception_only' && officers.jury_size === 3 && officers.quorum === 2 && officers.genesis_sunset, 'rules 1.5.0: exception-only officers, a jury of 3, 2 decide, genesis sunset');

// Before any election: the genesis officers are the jury; one of them alone does not revoke, two do.
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id), [ids[4].id, ids[5].id, ids[6].id]);
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 3 }, { loc: SOF });
  // routine barter: no officer anywhere
  const off = w.emit('ana', 'offer', { holding: honey._h, units: 1, want: [{ def: G('good_eggs_dozen'), units: 2 }] });
  const eggs = w.emit('boris', 'gsp_register', { def: G('good_eggs_dozen'), units: 4 }, { loc: SOF });
  w.emit('boris', 'accept', { offer: off._h, units: 1, give: [{ holding: eggs._h, units: 2 }] }, { other_parent: off._h, loc: SOF });
  const d = w.emit('cveta', 'dispute', { about: honey._h, claim: 'fake_good', evidence: 'no bees' }, { loc: SOF });
  let S = fold(w, rules);
  eq(S.trades.size, 1, 'the barter ran with no officer');
  const D = S.disputes.get(d._h);
  ok(D.genesis && D.jury.length === 3 && D.jury.every(p => [ids[4].id, ids[5].id, ids[6].id].includes(p)), `no officer elected: the genesis officers are the jury (${D.jury.length})`);
  const want = [ids[4].id, ids[5].id, ids[6].id].map(p => [sha256Hex(`${d._h}|${p}`), p]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(x => x[1]);
  ok(JSON.stringify(D.jury) === JSON.stringify(want), 'the jury order is sha256(dispute | officer): every peer draws the same');
  eq(D.quorum, 2, 'two of them decide');
  const [j1, j2] = D.jury.map(id => names[ids.findIndex(i => i.id === id)]);
  w.emit('dora', 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'revoke_good' } }, { other_parent: d._h });   // not a juror
  w.emit(j1, 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'revoke_good', note: 'no hives exist' } }, { other_parent: d._h });
  w.emit(j1, 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'revoke_good' } }, { other_parent: d._h });       // twice
  S = fold(w, rules);
  ok(S.rejected.some(r => /only a juror/.test(r.why)), 'a non-juror cannot resolve');
  ok(S.rejected.some(r => /already gave my verdict/.test(r.why)), 'a juror speaks once');
  eq(S.disputes.get(d._h).status, 'open', 'one juror alone decides nothing');
  ok(!S.holdings.get(honey._h).revoked, 'no single key revokes a voucher');
  w.emit(j2, 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'revoke_good' } }, { other_parent: d._h });
  S = fold(w, rules);
  eq(S.disputes.get(d._h).status, 'upheld', 'two agreeing jurors decide');
  ok(S.holdings.get(honey._h).revoked, 'the fake honey revoked');
  ok(S.disputes.get(d._h).verdict.officers.length === 2, 'the verdict names both jurors');
}

// Genesis sunset: once BG-22 elects dispute officers, they are the jury and the genesis officers no longer judge there.
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id), [ids[0].id]);
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  for (const who of ['emil', 'filip', 'gergana']) elect(w, names, 'boris', who, 'dispute_officer');
  const eggs = w.emit('ana', 'gsp_register', { def: G('good_eggs_dozen'), units: 2 }, { loc: SOF });
  const d = w.emit('cveta', 'dispute', { about: eggs._h, claim: 'fake_good' }, { loc: SOF });
  w.emit('ana', 'resolve', { dispute: d._h, verdict: { upheld: false } }, { other_parent: d._h });
  const S = fold(w, rules);
  eq(electedOfficers(S, 'dispute_officer', 'BG-22', S.as_of).length, 3, 'three dispute officers elected in BG-22');
  const D = S.disputes.get(d._h);
  ok(!D.genesis && D.jury.length === 3 && !D.jury.includes(ids[0].id), 'the elected officers are the jury, not the genesis officer');
  ok(S.rejected.some(r => /only a juror/.test(r.why)), 'the genesis officer cannot resolve in BG-22 any more');
  ok(!isOfficer(S, ids[0].id, 'dispute_officer', 'BG-22', S.as_of) && isOfficer(S, ids[0].id, 'dispute_officer', 'BG-01', S.as_of), 'genesis sunset in BG-22, still a genesis officer where none is elected');
  const t = S.officers.find(o => o.person === ids[4].id);
  eq(Math.round((Date.parse(t.until) - Date.parse(t.from)) / 864e5), 180, 'a term is 180 days by default');
}

// A party is never on its own jury; a split jury is hung and nothing happens.
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id));
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  for (const who of ['cveta', 'dora', 'emil', 'filip']) elect(w, names, 'boris', who, 'dispute_officer');
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 2 }, { loc: SOF });
  const d = w.emit('cveta', 'dispute', { about: honey._h, claim: 'fake_good' }, { loc: SOF });
  let S = fold(w, rules);
  const D = S.disputes.get(d._h);
  ok(D.jury.length === 3 && !D.jury.includes(ids[2].id), 'the officer who opened it is not on its jury');
  const jn = D.jury.map(id => names[ids.findIndex(i => i.id === id)]);
  w.emit(jn[0], 'resolve', { dispute: d._h, verdict: { upheld: false } }, { other_parent: d._h });
  w.emit(jn[1], 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'revoke_good' } }, { other_parent: d._h });
  w.emit(jn[2], 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'refund', amount: 1 } }, { other_parent: d._h });
  S = fold(w, rules);
  eq(S.disputes.get(d._h).status, 'hung', 'three different verdicts: hung');
  ok(!S.holdings.get(honey._h).revoked, 'a hung jury changes nothing');
}

// An equivocation proof opens a dispute by itself (the trigger), with a jury.
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id), [ids[5].id, ids[6].id]);
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const prev = w.heads.get(ids[0].id);
  w.emit('ana', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  const twin = makeEvent({ type: 'wish', body: { def: G('good_eggs_dozen'), units: 2 }, signerIdentity: ids[0], prev, at: w.tick() });
  w.days(1);
  w.emit('boris', 'wish', { def: G('good_honey_jar'), units: 1 });
  const S = foldLedger([...w.events, twin], { rules, catalog, asOf: w.now() });
  const D = S.disputes.get(`fork:${ids[0].id}:${prev.seq + 1}`);
  ok(D && D.by === 'ledger' && D.claim === 'equivocation' && D.region === 'BG-22', `the fork opened a dispute by itself (${JSON.stringify(D && { by: D.by, claim: D.claim, region: D.region })})`);
  ok(D?.jury.length === 2 && D.quorum === 2, 'it has its jury (the genesis officers here)');
}

// Terms are bounded and recallable; a militia mandate is not renewed while one runs, and the district officer convenes it.
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id));
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  w.emit('boris', 'proposal', { kind: 'officer_election', role: 'dispute_officer', person: ids[4].id, region: 'BG-22', days: 10 }, { loc: SOF });
  const m1 = w.emit('ana', 'proposal', { kind: 'militia_mandate', days: 20, purpose: 'flood', region: 'BG-22', vote_days: 1 }, { loc: SOF });
  for (const n of names.slice(1)) w.emit(n, 'vote', { proposal: m1._h, value: 6 }, { other_parent: m1._h });
  w.days(2);
  const m2 = w.emit('boris', 'proposal', { kind: 'militia_mandate', days: 10, purpose: 'flood again', region: 'BG-22', vote_days: 1 }, { loc: SOF });
  for (const n of names.filter(n => n !== 'boris')) w.emit(n, 'vote', { proposal: m2._h, value: 6 }, { other_parent: m2._h });
  w.days(2);
  elect(w, names, 'boris', 'dora', 'district_officer');
  w.emit('ana', 'proposal', { kind: 'militia_mandate', days: 5, purpose: 'storm', region: 'BG-22' }, { loc: SOF });
  w.emit('dora', 'proposal', { kind: 'militia_mandate', days: 5, purpose: 'storm', region: 'BG-22' }, { loc: SOF });
  elect(w, names, 'boris', 'emil', 'dispute_officer');
  const rc = w.emit('cveta', 'proposal', { kind: 'officer_recall', role: 'dispute_officer', person: ids[4].id, region: 'BG-22', vote_days: 1 }, { loc: SOF });
  for (const n of names.filter(n => n !== 'cveta')) w.emit(n, 'vote', { proposal: rc._h, value: 6 }, { other_parent: rc._h });
  w.days(2);
  w.emit('boris', 'wish', { def: G('good_honey_jar'), units: 1 });
  const S = fold(w, rules);
  ok(S.rejected.some(r => /an officer's term is 30\.\.365 days/.test(r.why)), 'a 10-day term is refused');
  eq(S.mandates.length, 1, 'one mandate ran');
  eq(S.proposals.get(m2._h).status, 'refused', 'a second mandate while the first runs: not renewed');
  ok(S.rejected.some(r => /convened by the district officer/.test(r.why)), 'with a district officer elected, nobody else convenes the militia');
  eq(S.proposals.size >= 1 && [...S.proposals.values()].filter(p => p.kind === 'militia_mandate' && p.author === ids[3].id).length, 1, 'the district officer convenes it');
  ok(S.officers.some(o => o.person === ids[4].id && o.recalled) && !electedOfficers(S, 'dispute_officer', 'BG-22', S.as_of).includes(ids[4].id), 'a recalled officer is out of office');
}

// Every officer has a mandate; a message to an officer; feedback stars; under 50 % the ledger opens the recall vote itself
// (user 2026-12-16: "If the rating of the officer drops under 50% the voting for new officer is triggered").
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id), [ids[6].id]);
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const el = elect(w, names, 'boris', 'emil', 'dispute_officer');
  const el2 = elect(w, names, 'boris', 'filip', 'district_officer', { mandate: 'keep the Sofia stations safe at night' });
  w.emit('ana', 'gsp_note', { to: ids[4].id, officer: 'dispute_officer', text: 'the honey I got from boris is sugar water — please look' }, { loc: SOF });
  w.emit('ana', 'gsp_note', { to: ids[3].id, officer: 'dispute_officer', text: 'dora is no officer' }, { loc: SOF });
  w.emit('ana', 'rate', { trade: el._h, stars: 1, officer: true, comment: 'never answers' });
  w.emit('emil', 'rate', { trade: el._h, stars: 5, officer: true });                       // themselves
  w.emit('boris', 'rate', { trade: el._h, stars: 1, officer: true });
  let S = fold(w, rules);
  const em = S.officers.find(o => o.proposal === el._h), fi = S.officers.find(o => o.proposal === el2._h);
  ok(em.mandate === baseRules.versions.at(-1).data.governance.officers.mandates.dispute_officer, 'an officer elected without words gets the mandate of the role');
  eq(fi.mandate, 'keep the Sofia stations safe at night', 'the election names the mandate');
  ok(S.notes.some(n => n.to === ids[4].id && n.officer === 'dispute_officer'), 'a message to the officer, marked with the office');
  ok(S.rejected.some(r => /is not a dispute officer now/.test(r.why)), 'a message "to an officer" who holds no office is refused');
  ok(S.rejected.some(r => /does not rate themselves/.test(r.why)), 'an officer does not rate themselves');
  const auto = () => [...S.proposals.values()].filter(p => p.kind === 'officer_recall' && p.body.auto);
  eq(officerScore(S, el._h).n, 2, 'two ratings so far');
  eq(auto().length, 0, 'two ratings: below the 3 raters, no vote yet');
  w.emit('cveta', 'rate', { trade: el._h, stars: 2, officer: true });
  w.emit('ana', 'rate', { trade: el._h, stars: 2, officer: true });                         // changed: the latest counts
  w.emit('gergana', 'rate', { trade: `genesis:${ids[6].id}`, stars: 5, officer: true });
  for (const n of ['ana', 'boris', 'cveta']) w.emit(n, 'rate', { trade: `genesis:${ids[6].id}`, stars: 1, officer: true });
  S = fold(w, rules);
  const sc = officerScore(S, el._h);
  ok(sc.n === 3 && sc.pct < 50, `three ratings, ${sc.pct} % (1★, 2★, 2★ with the 3★ prior)`);
  eq(auto().length, 1, 'under 50 %: the ledger opened the recall vote itself');
  const rv = auto()[0];
  ok(rv.author === 'ledger' && rv.body.person === ids[4].id && rv.region === 'BG-22' && rv.status === 'open', 'the vote: by the ledger, about emil, in BG-22');
  ok(!auto().some(p => p.body.term?.startsWith('genesis:')), 'a genesis officer is not voted out (they go when the region elects its own)');
  w.emit('emil', 'vote', { proposal: rv.id, value: -6, comment: 'I was ill' }, { other_parent: rv.id });
  for (const n of ['ana', 'boris', 'cveta', 'dora', 'filip']) w.emit(n, 'vote', { proposal: rv.id, value: 6 }, { other_parent: rv.id });
  w.days(15);
  w.emit('dora', 'rate', { trade: el._h, stars: 1, officer: true });
  S = fold(w, rules);
  ok(S.rejected.some(r => /does not vote on their own recall/.test(r.why)), 'the officer does not vote on their own recall');
  eq(S.proposals.get(rv.id).status, 'passed', 'the recall passed');
  ok(!electedOfficers(S, 'dispute_officer', 'BG-22', S.as_of).includes(ids[4].id), 'emil is out of office: the region elects a new one');
  ok(S.rejected.some(r => /no such officer in office/.test(r.why)), 'a recalled term takes no more ratings');
}

// Capacity (user 2026-12-16: "When a depletion is under 20% a shortage increasing capacity priority is triggered as vote"):
// an Industry item used down to under 20 % of its monthly reserve gets a vote by the ledger; passed, it is P1.
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id), [ids[6].id]);
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const lathe = w.emit('ana', 'gsp_register', { def: { repo: 'industry', id: 'ind_lathe_hour' }, units: 10 }, { loc: SOF });
  const eggs = w.emit('boris', 'gsp_register', { def: G('good_eggs_dozen'), units: 10 }, { loc: SOF });
  const honey = w.emit('cveta', 'gsp_register', { def: G('good_honey_jar'), units: 10 }, { loc: SOF });
  w.emit('dora', 'priority', { target: 'def:goods/good_honey_jar', value: 4 });
  w.emit('ana', 'redeem', { holding: lathe._h, units: 8 }, { loc: SOF });
  w.emit('boris', 'redeem', { holding: eggs._h, units: 9 }, { loc: SOF });     // used down, but nobody's priority: not watched
  w.emit('cveta', 'redeem', { holding: honey._h, units: 7 }, { loc: SOF });    // 30 %: above the line
  w.days(2);
  w.emit('emil', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  let S = fold(w, rules);
  const cap = capacityStats(S).get('industry/ind_lathe_hour');
  ok(cap && cap.capacity === 2 && cap.used === 8 && cap.reserve_pct === 20, `the lathe: 2 left, 8 used, 20 % reserve (${JSON.stringify(cap)})`);
  eq([...S.proposals.values()].filter(p => p.kind === 'capacity_increase').length, 0, 'at 20 % exactly: no shortage yet');
  w.emit('ana', 'redeem', { holding: lathe._h, units: 1 }, { loc: SOF });
  w.emit('cveta', 'redeem', { holding: honey._h, units: 2 }, { loc: SOF });
  w.days(2);
  w.emit('emil', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  S = fold(w, rules);
  const caps = () => [...S.proposals.values()].filter(p => p.kind === 'capacity_increase');
  ok(caps().length === 2 && caps().every(p => p.author === 'ledger' && p.body.auto && p.status === 'open'), `two shortages (the lathe 10 %, the honey 10 % with a priority on it) → two votes by the ledger (${caps().map(p => p.target).join(', ')})`);
  ok(!caps().some(p => p.target === 'def:goods/good_eggs_dozen'), 'the eggs (nobody set a priority, not Industry / Infrastructure) are not watched');
  const lv = caps().find(p => p.target === 'def:industry/ind_lathe_hour');
  ok(lv && lv.body.reserve_pct === 10 && /Shortage: .* 10 %/.test(lv.body.title), `its title says the reserve (${lv?.body.title})`);
  for (const n of names) w.emit(n, 'vote', { proposal: lv.id, value: 6 }, { other_parent: lv.id });
  w.days(16);
  w.emit('emil', 'wish', { def: G('good_eggs_dozen'), units: 1 });
  S = fold(w, rules);
  eq(S.proposals.get(lv.id).status, 'passed', 'the capacity vote passed');
  const pv = priorityView(S, 'def:industry/ind_lathe_hour');
  ok(pv.marker === 'P1' && pv.shortage, `the lathe is P1 now (${JSON.stringify(pv)})`);
  eq(caps().filter(p => p.target === 'def:industry/ind_lathe_hour').length, 1, 'no second vote while the call runs');
  w.emit('filip', 'proposal', { kind: 'capacity_increase', title: 'more lathes' }, { loc: SOF });
  S = fold(w, rules);
  ok(S.rejected.some(r => /capacity_increase needs def/.test(r.why)), 'a member\'s capacity_increase names the item');
}

// The rules before 1.5.0 (no officers block): one officer resolves, as it was.
{
  const w = createWorld();
  const ids = names.map(w.person);
  const rules = rulesFor(ids.map(i => i.id), [ids[6].id]);
  delete rules.versions.at(-1).data.governance.officers;
  for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
  const honey = w.emit('ana', 'gsp_register', { def: G('good_honey_jar'), units: 2 }, { loc: SOF });
  const d = w.emit('cveta', 'dispute', { about: honey._h, claim: 'fake_good' }, { loc: SOF });
  w.emit('gergana', 'resolve', { dispute: d._h, verdict: { upheld: true, action: 'revoke_good' } }, { other_parent: d._h });
  const S = fold(w, rules);
  ok(S.disputes.get(d._h).status === 'upheld' && S.holdings.get(honey._h).revoked && !S.disputes.get(d._h).jury, 'without the officers block: one officer decides (older ledgers fold as before)');
}

console.log(fails ? `${fails}/${checks} governance checks FAILED` : `all governance checks passed (${checks})`);
process.exit(fails ? 1 : 0);
