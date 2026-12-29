// Oracles for the Resource Gateway (user 2026-12-26: an external system on the same device registers its resources as
// tradeable cryptoAnarchy goods; their gL is the acquisition time it gives — the anchor — else formed by windows of 10
// trades against goods that have a gL, until two windows in a row stay within the tolerance). src/valuation.mjs (pure),
// src/gateway-request.mjs, the fold (economy.mjs), the matcher (barter.mjs) and the system client (sdk/).
// `node tools/gateway-check.mjs` → "all gateway checks passed".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, invariant, personView, gwRefStatus, gwEcosystems, rulesStamp, versionBelow, inForce, changeableRules } from '../src/economy.mjs';
import { supplyOf } from '../src/barter.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { verifyRecord } from '../src/identity.mjs';
import { DOMAIN as EVENT_DOMAIN, verifyEvent } from '../src/events.mjs';
import { GW_DOMAIN, gwDefId, registerProblem } from '../src/gateway-request.mjs';
import { anchorValue, newValuation, observe, median, gwRules } from '../src/valuation.mjs';
import { signRequest, idOfKey, canonicalJson as sdkCanonical } from '../sdk/ca-gateway-client.mjs';
import { canonicalJson } from '../src/canonical.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseRules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const eq = (a, b, m) => ok(a === b, `${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

// ---- 1. the pure valuation -----------------------------------------------------------------------------------
{
  const vals = { 'goods/good_timber_kg': 120, 'goods/good_screws': 50 };
  const a = anchorValue({ hours: 1.5, inputs: [{ def: 'goods/good_timber_kg', units: 3 }, { def: 'goods/good_screws', units: 1 }] }, (d) => vals[d] ?? null, 1369);
  eq(a.value, 2464, 'the stool: 1.5 h × 13.69 + 3 kg timber × 1.20 + screws 0.50 = 24.64 gL');
  ok(anchorValue({ hours: 1, inputs: [{ def: 'goods/good_unknown', units: 1 }] }, () => null, 1369).why?.includes('no gL'), 'an input without a gL cannot be part of an anchor');
  ok(anchorValue({ hours: 0 }, () => null).why, 'an anchor needs hours > 0');
  eq(anchorValue({ hours: 12.5 }, () => null, 1369).value, 17113, 'a character built over 12.5 h: 171.13 gL');
  eq(median([5, 1, 3]), 3, 'median of odd'); eq(median([1, 2, 3, 4]), 3, 'median of even (rounded mean of the middle two)');

  const G = { ...gwRules(baseRules.versions.at(-1).data) };
  eq(G.window_trades, 10, 'a window is 10 trades'); eq(G.stable_tolerance_pct, 10, 'stable within ±10 %'); eq(G.stable_windows, 2, 'two windows in a row');
  const v = newValuation(null);
  eq(v.status, 'discovering', 'no anchor: discovering');
  const win = (val) => { let w = null; for (let i = 0; i < 10; i++) { const r = observe(v, { value: val, counterparty: `p${i % 5}`, at: 't', trade: `x${i}` }, G); if (r.window) w = r.window; } return w; };
  for (let i = 0; i < 9; i++) observe(v, { value: 3120, counterparty: `p${i % 5}`, at: 't' }, G);
  eq(v.value, 0, '9 trades: still no gL');
  observe(v, { value: 3120, counterparty: 'p4', at: 't' }, G);
  ok(v.status === 'provisional' && v.value === 3120, `the 10th trade: the window's median is the value, provisional (${v.status} ${v.value})`);
  let w = win(2790);
  ok(w.change_pct === -10.6 && v.run === 0 && v.status === 'provisional', `window 2 at −10.6 %: still provisional, the count starts again (${w.change_pct} run ${v.run})`);
  w = win(2860);
  ok(w.change_pct === 2.5 && v.run === 1 && v.status === 'provisional', `window 3 at +2.5 %: one within tolerance (${w.change_pct} run ${v.run})`);
  w = win(2810);
  ok(w.change_pct === -1.7 && v.status === 'stable' && v.value === 2810, `window 4 at −1.7 %: two in a row — stable at 28.10 gL (${v.status} ${v.value})`);
  ok(observe(v, { value: 9999, counterparty: 'p1', at: 't' }, G).why === 'stable', 'a stable value takes no more observations');

  const c = newValuation(null);
  observe(c, { value: 100, counterparty: 'a', at: 't' }, G); observe(c, { value: 100, counterparty: 'a', at: 't' }, G);
  ok(!observe(c, { value: 100, counterparty: 'a', at: 't' }, G).counted, 'a third trade with the same counterparty in a window does not count');
  c.sponsors.push('me');
  ok(!observe(c, { value: 100, counterparty: 'me', at: 't' }, G).counted, 'a registrant of the definition does not count as the other side');
  const d = newValuation(null);
  for (let i = 0; i < 12; i++) observe(d, { value: 100, counterparty: `q${i % 2}`, at: 't' }, G);
  eq(d.status, 'discovering', 'fewer than 5 counterparties close no window');

  const an = newValuation({ value: 1000 });
  for (let i = 0; i < 10; i++) observe(an, { value: 1300, counterparty: `p${i % 5}`, at: 't' }, G);
  ok(an.status === 'anchored' && an.value === 1000 && an.disputed?.change_pct === 30, 'an anchored value only gets flagged when the trades disagree (+30 %)');
}

// ---- 2. the protocol ------------------------------------------------------------------------------------------
const w = createWorld();
const sysKey = (name) => { const id = w.person(`sys:${name}`); return { id: id.id, privateKeyPem: id.privateKeyPem }; };
const desk = sysKey('chaosd6-desktop'), phone = sysKey('chaosd6-phone');
{
  eq(idOfKey(desk.privateKeyPem), desk.id, 'the SDK derives the same did:key id');
  const x = { b: [1, { d: undefined, c: 2 }], a: 'é' };
  eq(sdkCanonical(x), canonicalJson(x), 'the SDK canonical JSON is the ledger’s');
  const req = signRequest(desk, 'chaosd6', 'register', { ref: 'chaosd6:card:u1', kind: 'card', def_key: 'effect_fireball', name: 'Fireball', units: 1 });
  ok(verifyRecord(GW_DOMAIN, req, desk.id), 'a request the SDK signs verifies under cryptoanarchy-gateway/1');
  ok(!verifyRecord(EVENT_DOMAIN, req, desk.id), 'domain separated: the same signature is not an event signature');
  eq(registerProblem(req), '', 'the register request is in its normal form');
  ok(registerProblem({ ...req, def_key: 'Bad Key' }), 'a bad def_key is refused');
  eq(gwDefId('chaosd6', 'effect_fireball'), 'good_gw_chaosd6_effect_fireball', 'the shared definition id');
  // a system key cannot act as a person: a ledger event signed by it under the gateway domain fails, and as an author it has not joined
  const fake = { ...w.emit(desk, 'offer', { holding: 'x'.repeat(64), units: 1, price: 0 }) };
  ok(verifyEvent({ ...fake, sig: req.sig }) === 'bad signature', 'a gateway signature never passes as an event signature');
  w.events.pop();
}

// ---- 3. the fold ----------------------------------------------------------------------------------------------
const rules = JSON.parse(JSON.stringify(baseRules)), R = rules.versions.at(-1).data;
const names = ['ana', 'boris', 'cveta', 'dora', 'emil', 'filip', 'gergana', 'hristo'];
const ids = names.map(w.person);
R.start_pack.genesis = ids.map(i => i.id); R.goods.attest_required = 1;
R.gateway = { ...R.gateway, holders_realm: {}, from: '2027-01-01T00:00:00.000Z' };   // per-resource holders only (the realm rule: its block)
const catalog = createCatalog();
catalog.add('goods', { id: 'good_beans_g', name: 'Beans (g)', gsp: 'good', ref_value: 1, lifespan: 'long', unit: 'g' });
catalog.add('goods', { id: 'good_eggs_dozen', name: 'Eggs', gsp: 'good', ref_value: 600, lifespan: 'short' });
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };
const fold = () => foldLedger(w.events, { rules, catalog, asOf: w.now() });
const why = (S, e) => S.rejected.find(r => r.hash === e._h)?.why || '';
for (const n of names) w.emit(n, 'person_join', {}, { loc: SOF });
const beans = {};
for (const n of names.slice(1)) { const r = w.emit(n, 'gsp_register', { def: { repo: 'goods', id: 'good_beans_g' }, units: 100000 }, { loc: SOF }); beans[n] = r._h; w.emit(names[(names.indexOf(n) % 7) + 1] === n ? 'ana' : names[(names.indexOf(n) % 7) + 1], 'attest', { holding: r._h }); }
const reg = (who, key, fields, { anchor, units = 1 } = {}) => {
  const req = signRequest(key, 'chaosd6', 'register', { kind: 'card', units, ...fields, ...(anchor ? { anchor } : {}) });
  return w.emit(who, 'gsp_register', { def: { repo: 'goods', id: gwDefId('chaosd6', req.def_key) }, units: req.units, gateway: { req } }, { loc: SOF });
};
const fire = { ref: 'chaosd6:card:pc_1:u1', def_key: 'effect_fireball', name: 'Fireball (effect card)' };
{
  const r0 = reg('ana', desk, fire);
  let S = fold();
  ok(why(S, r0).includes('not paired'), `an unpaired system registers nothing (${why(S, r0)})`);
  w.emit('ana', 'gateway_key', { system: desk.id, name: 'chaosD6 on the desktop', realm: 'chaosd6' });
  w.emit('boris', 'gateway_key', { system: phone.id, name: 'chaosD6 on my phone', realm: 'chaosd6' });
  const taken = w.emit('cveta', 'gateway_key', { system: desk.id, name: 'mine now', realm: 'chaosd6' });
  const forged = { ...signRequest(desk, 'chaosd6', 'register', { kind: 'card', units: 1, ...fire }), name: 'Forged' };
  const r1 = w.emit('ana', 'gsp_register', { def: { repo: 'goods', id: gwDefId('chaosd6', 'effect_fireball') }, units: 1, gateway: { req: forged } }, { loc: SOF });
  const r2 = reg('boris', desk, { ...fire, ref: 'chaosd6:card:pc_9:u9' });
  const r3 = reg('ana', desk, fire);
  const r4 = reg('ana', desk, fire);
  S = fold();
  ok(why(S, taken).includes('someone else'), 'a system paired with ana cannot be taken by cveta');
  ok(why(S, r1).includes('bad signature'), `a request changed after signing is refused (${why(S, r1)})`);
  ok(why(S, r2).includes('someone else'), 'a system registers only for the person who paired it');
  eq(why(S, r3), '', 'the paired system registers its resource');
  ok(why(S, r4).includes('registered already'), 'the same ref twice is refused (one voucher per resource)');
  const h = S.holdings.get(r3._h);
  ok(h.owners.get(ids[0].id) === 1 && h.minted && h.gw?.ref === fire.ref, 'a Good in the person’s wallet, ready (no attests: the system signed it)');
  const pv = personView(S, ids[0].id).holdings.find(x => x.id === r3._h);
  ok(pv.gw?.system_name === 'chaosD6 on the desktop' && pv.gw.valuation.status === 'discovering' && pv.value === 0, 'the wallet shows its system, discovering, no gL yet');
  ok(!supplyOf(S).get(ids[0].id)?.has(gwDefId('chaosd6', 'effect_fireball')), 'the matcher leaves a resource with no gL out');
  ok(expiresNever(S, h), 'a gateway resource never expires');
  // anchored: acquisition time
  const r5 = reg('ana', desk, { ref: 'chaosd6:character:pc_1', kind: 'character', def_key: 'character_pc_1', name: 'Moonblade (whole character)' }, { anchor: { hours: 12.5, evidence: 'played 12 h 30 min' } });
  S = fold();
  eq(why(S, r5), '', 'a whole character with its play time registers');
  eq(S.market.get(gwDefId('chaosd6', 'character_pc_1')).value, 17113, 'anchored: 12.5 h × 13.69 gL = 171.13 gL');
  ok(supplyOf(S).get(ids[0].id)?.has(gwDefId('chaosd6', 'character_pc_1')), 'an anchored resource is in the matcher at once');
  // turning it off: burn while held → the ref is free again
  const b1 = w.emit('ana', 'burn', { holding: r5._h, units: 1 });
  const r6 = reg('ana', desk, { ref: 'chaosd6:character:pc_1', kind: 'character', def_key: 'character_pc_1', name: 'Moonblade (whole character)' }, { anchor: { hours: 13 } });
  S = fold();
  ok(!why(S, b1) && S.holdings.get(r5._h).gw.state === 'unregistered' && !why(S, r6), 'turned off (burned) the ref is free: registered again');
  eq(S.market.get(gwDefId('chaosd6', 'character_pc_1')).value, Math.round((17113 + 17797) / 2), 'a second anchor: the median of the anchors');
  const st = gwRefStatus(S, 'chaosd6', [fire.ref, 'nope'], ids[0].id);
  ok(st[fire.ref].state === 'registered' && st[fire.ref].held_by_me === 1 && st.nope.state === 'none', 'the system’s status of its refs');
}

// discovery: 10 two-party barters a window against beans (1 minor unit a gram)
{
  const stack = reg('ana', desk, { ref: 'chaosd6:stack:fire', def_key: 'effect_fireball', name: 'Fireball (effect card)' }, { units: 60 });
  const bStack = reg('boris', phone, { ref: 'chaosd6:stack:phone', def_key: 'effect_fireball', name: 'Fireball (effect card)' }, { units: 5 });
  const D = gwDefId('chaosd6', 'effect_fireball');
  const trade = (taker, grams, giver = 'ana', holding = stack._h) => {
    const o = w.emit(giver, 'offer', { holding, units: 1, want: [{ def: { repo: 'goods', id: 'good_beans_g' }, units: grams }] });
    const a = w.emit(taker, 'accept', { offer: o._h, units: 1, give: [{ holding: beans[taker], units: grams }] }, { other_parent: o._h, loc: SOF });
    return a;
  };
  const people = ['cveta', 'dora', 'emil', 'filip', 'gergana'];
  const ring3 = w.emit('ana', 'ring', { legs: [{ from: ids[0].id, to: ids[2].id, holding: stack._h, units: 1 }, { from: ids[2].id, to: ids[3].id, holding: beans.cveta, units: 10 }, { from: ids[3].id, to: ids[0].id, holding: beans.dora, units: 10 }] });
  const sw = w.emit('ana', 'swap', { give: [{ holding: stack._h, units: 1 }], want: [{ def: { repo: 'goods', id: 'good_beans_g' }, units: 10 }] });
  const ro = w.emit('ana', 'offer', { holding: stack._h, units: 1, want: [{ def: { repo: 'goods', id: 'good_beans_g' }, units: 10 }], ring: true });
  let S = fold();
  ok(why(S, ring3).includes('no gL yet'), `a ring of 3 with a resource with no gL is refused (${why(S, ring3)})`);
  ok(why(S, sw).includes('no gL yet'), 'a swap of it is refused');
  ok(why(S, ro).includes('no gL yet') || why(S, ro).includes('not enabled'), 'an open ring offer of it is refused');
  const boris = trade('ana', 999, 'boris', bStack._h);   // a registrant of the definition as the other side
  for (let i = 0; i < 9; i++) trade(people[i % 5], 3120);
  S = fold();
  eq(S.gw_values.get(D).obs.length, 9, 'a registrant (ana buying boris’s) does not count; 9 trades so far');
  ok(!S.trades.get(boris._h)?.greedy && !S.trades.get(boris._h)?.greedy_buyer, 'no greedy flag against a resource with no gL');
  trade('gergana', 3120);   // (cveta has her 2 in this window already)
  S = fold();
  ok(S.gw_values.get(D).status === 'provisional' && S.market.get(D).value === 3120, `10 trades: provisional at 31.20 gL (${S.gw_values.get(D).status} ${S.market.get(D).value})`);
  ok(S.notices.some(n => n.to === ids[0].id && n.kind === 'gl_window'), 'its registrants get a notice of the window');
  const third = trade('cveta', 2790); trade('cveta', 2790); trade('cveta', 2790);
  S = fold();
  eq(S.gw_values.get(D).obs.length, 2, 'at most 2 per counterparty in a window: the third does not count');
  void third;
  for (let i = 0; i < 8; i++) trade(people[(i % 4) + 1], 2790);
  S = fold();
  eq(S.gw_values.get(D).windows.at(-1).change_pct, -10.6, 'window 2: −10.6 %');
  for (let i = 0; i < 10; i++) trade(people[i % 5], 2860);
  for (let i = 0; i < 10; i++) trade(people[i % 5], 2810);
  S = fold();
  ok(S.gw_values.get(D).status === 'stable' && S.market.get(D).value === 2810, `two windows in a row within ±10 %: stable at 28.10 gL (${S.gw_values.get(D).status})`);
  ok(supplyOf(S).get(ids[0].id)?.has(D), 'stable: the matcher offers it like any good');
  ok(S.notices.some(n => n.to === ids[1].id && n.kind === 'gl_stable'), 'every registrant of it is told it is stable (boris too)');
  eq(invariant(S).drift, 0, 'the invariant holds (drift 0)');
  const again = fold();
  eq(JSON.stringify([...again.gw_values]), JSON.stringify([...S.gw_values]), 'the same events fold to the same values (deterministic)');
}

// hand-over: a holder redeems it, the issuer's system delivers, the redeemer's system takes it in
{
  const one = reg('ana', desk, { ref: 'chaosd6:card:pc_1:u77', def_key: 'skill_battle_trance', name: 'Battle Trance (skill card)' }, { anchor: { hours: 0.5 } });
  const o = w.emit('ana', 'offer', { holding: one._h, units: 1, want: [{ def: { repo: 'goods', id: 'good_beans_g' }, units: 700 }] });
  w.emit('boris', 'accept', { offer: o._h, units: 1, give: [{ holding: beans.boris, units: 700 }] }, { other_parent: o._h, loc: SOF });
  const selfRedeem = reg('ana', desk, { ref: 'chaosd6:card:pc_1:u78', def_key: 'skill_battle_trance', name: 'Battle Trance (skill card)' });
  const sr = w.emit('ana', 'redeem', { holding: selfRedeem._h, units: 1 });
  const st = w.emit('boris', 'redeem', { holding: one._h, units: 1, station: 'any' });
  const rd = w.emit('boris', 'redeem', { holding: one._h, units: 1 });
  let S = fold();
  ok(why(S, sr).includes('turn it off'), 'its registrant does not redeem it: they turn it off in the system');
  ok(why(S, st).includes('without a station'), 'a gateway resource is not redeemed at a station');
  eq(why(S, rd), '', 'its new holder redeems it');
  const ho = S.gw_handovers.get(rd._h);
  ok(ho?.status === 'owed' && ho.issuer === ids[0].id && ho.to === ids[1].id && ho.system === desk.id, 'owed: the issuer’s system hands it over');
  ok(gwRefStatus(S, 'chaosd6', ['chaosd6:card:pc_1:u77'], ids[0].id)['chaosd6:card:pc_1:u77'].handovers[0].status === 'owed', 'the issuer’s system sees it owed');
  const payload = { kind: 'card', card: { kind: 'skill', id: 'battle_trance' } };
  const wrong = w.emit('boris', 'gw_handover', { handover: rd._h, status: 'delivered', gateway: { req: signRequest(phone, 'chaosd6', 'deliver', { handover: rd._h, payload }) } });
  const del = w.emit('ana', 'gw_handover', { handover: rd._h, status: 'delivered', gateway: { req: signRequest(desk, 'chaosd6', 'deliver', { handover: rd._h, payload }) } });
  const early = w.emit('cveta', 'gw_handover', { handover: rd._h, status: 'received', gateway: { req: signRequest(desk, 'chaosd6', 'received', { handover: rd._h }) } });
  const rec = w.emit('boris', 'gw_handover', { handover: rd._h, status: 'received', gateway: { req: signRequest(phone, 'chaosd6', 'received', { handover: rd._h }) } });
  S = fold();
  ok(why(S, wrong).includes('only the system that issued'), 'only the issuing system delivers it');
  eq(why(S, del), '', 'the issuer’s system delivers it (its payload)');
  ok(why(S, early), 'nobody else takes it in');
  eq(why(S, rec), '', 'the redeemer’s system takes it in');
  ok(S.gw_handovers.get(rd._h).status === 'received' && JSON.stringify(S.gw_handovers.get(rd._h).payload) === JSON.stringify(payload), 'received, with what was delivered');
  ok(!S.gw_refs.has('chaosd6|chaosd6:card:pc_1:u77') && S.holdings.get(one._h).gw.state === 'handed_over', 'handed over: its ref is free (the resource left the issuer’s system)');
  ok(personView(S, ids[1].id).handovers.some(x => x.id === rd._h && x.has_payload), 'the redeemer’s wallet lists the hand-over');
  // a revoked system registers nothing more
  w.emit('ana', 'gateway_key', { system: desk.id, revoke: true });
  const late = reg('ana', desk, { ref: 'chaosd6:card:pc_1:u99', def_key: 'skill_battle_trance', name: 'Battle Trance (skill card)' });
  S = fold();
  ok(why(S, late).includes('not paired'), 'a revoked system registers nothing more');
  eq(invariant(S).drift, 0, 'the invariant holds after hand-overs (drift 0)');
}

// a realm's own resource (register holders 'realm'; chaosD6 2026-12-29: "resource trade only with accounts that run a
// chaosD6 node"): it moves only to people who paired a system of that realm
{
  const doraSys = sysKey('chaosd6-dora');
  const bound = reg('boris', phone, { ref: 'chaosd6:card:pc_2:u1', def_key: 'skill_battle_trance', name: 'Battle Trance (skill card)', holders: 'realm' }, { anchor: { hours: 0.5 } });
  const gift = w.emit('boris', 'give', { holding: bound._h, units: 1, to: ids[2].id });
  const pool = w.emit('boris', 'give', { holding: bound._h, units: 1, to: 'pool:BG-22' });
  const named = w.emit('boris', 'offer', { holding: bound._h, units: 1, want: [{ def: { repo: 'goods', id: 'good_beans_g' }, units: 700 }], to: ids[2].id });
  const sw = w.emit('boris', 'swap', { give: [{ holding: bound._h, units: 1 }], want: [{ def: { repo: 'goods', id: 'good_beans_g' }, units: 700 }] });
  const rg = w.emit('boris', 'ring', { legs: [{ from: ids[1].id, to: ids[2].id, holding: bound._h, units: 1 }, { from: ids[2].id, to: ids[1].id, holding: beans.cveta, units: 700 }] });
  const o = w.emit('boris', 'offer', { holding: bound._h, units: 1, want: [{ def: { repo: 'goods', id: 'good_beans_g' }, units: 700 }] });
  const noNode = w.emit('cveta', 'accept', { offer: o._h, units: 1, give: [{ holding: beans.cveta, units: 700 }] }, { other_parent: o._h, loc: SOF });
  w.emit('dora', 'gateway_key', { system: doraSys.id, name: 'chaosD6 of dora', realm: 'chaosd6' });
  const yes = w.emit('dora', 'accept', { offer: o._h, units: 1, give: [{ holding: beans.dora, units: 700 }] }, { other_parent: o._h, loc: SOF });
  // between two people of the ecosystem (user 2026-12-30: "I'll still be able to trade the chaosd6 resource for a chaosd6
  // resource from another person … in that same ecosystem + for example some other GSP"): card for card + beans
  const big = reg('boris', phone, { ref: 'chaosd6:card:pc_2:u2', def_key: 'skill_iron_will', name: 'Iron Will (skill card)', holders: 'realm' }, { anchor: { hours: 1 } });
  const hers = reg('dora', doraSys, { ref: 'chaosd6:card:pd_1:u1', def_key: 'effect_fog', name: 'Fog (effect card)', holders: 'realm' }, { anchor: { hours: 0.5 } });
  const o2 = w.emit('boris', 'offer', { holding: big._h, units: 1, want: [{ def: { repo: 'goods', id: gwDefId('chaosd6', 'effect_fog') }, units: 1 }, { def: { repo: 'goods', id: 'good_beans_g' }, units: 685 }], to: ids[3].id });
  const both = w.emit('dora', 'accept', { offer: o2._h, units: 1, give: [{ holding: hers._h, units: 1 }, { holding: beans.dora, units: 685 }] }, { other_parent: o2._h, loc: SOF });
  const S = fold();
  const runs = 'only people who run chaosd6';
  ok(why(S, gift).includes(runs), `given to someone without a chaosD6 node: refused (${why(S, gift)})`);
  ok(why(S, pool).includes(runs), `into a pool: refused (${why(S, pool)})`);
  ok(why(S, named).includes(runs), `an offer named to someone without one: refused (${why(S, named)})`);
  ok(why(S, sw).includes('goes only to people who run') || why(S, sw).includes('no gL'), `a station swap of it: refused (${why(S, sw)})`);
  ok(why(S, rg).includes(runs), `a ring to someone without one: refused (${why(S, rg)})`);
  ok(why(S, noNode).includes(runs), `cveta (no chaosD6 node) cannot take it (${why(S, noNode)})`);
  eq(why(S, yes), '', 'dora paired a chaosD6 system: she takes it');
  eq(S.holdings.get(bound._h).owners.get(ids[3].id), 1, 'it is dora’s now');
  eq(why(S, hers), '', `dora registers her own chaosD6 card (${why(S, hers)})`);
  eq(why(S, both), '', `card for card + beans between two chaosD6 people: accepted (${why(S, both)})`);
  ok(S.holdings.get(big._h).owners.get(ids[3].id) === 1 && S.holdings.get(hers._h).owners.get(ids[1].id) === 1, 'each has the other’s card now');
  eq(personView(S, ids[3].id).holdings.find(x => x.id === bound._h)?.gw?.holders, 'realm', 'the wallet shows it is for chaosD6 people only');
  ok(!supplyOf(S).get(ids[3].id)?.has(gwDefId('chaosd6', 'skill_battle_trance')) || [...S.holdings.values()].some(h => h.id !== bound._h && h.owners.get(ids[3].id) && h.def.id === gwDefId('chaosd6', 'skill_battle_trance')), 'the matcher leaves it out');
  ok(registerProblem(signRequest(phone, 'chaosd6', 'register', { ref: 'chaosd6:card:x:y', kind: 'card', def_key: 'skill_x', name: 'Xx', units: 1, holders: 'anyone' })), 'holders other than realm is refused');
  eq(invariant(S).drift, 0, 'the invariant holds (drift 0)');
}

// the realm rule (rules 1.6.0 gateway.holders_realm, in force from gateway.from — every node alike): a resource of that
// realm registered WITHOUT holders is bound too
{
  const plain = reg('boris', phone, { ref: 'chaosd6:card:pc_3:u1', def_key: 'skill_battle_trance', name: 'Battle Trance (skill card)' }, { anchor: { hours: 0.5 } });
  const g1 = w.emit('boris', 'give', { holding: plain._h, units: 1, to: ids[4].id });   // emil: no chaosD6 node
  const foldWith = (gw) => { const rr = JSON.parse(JSON.stringify(rules)); rr.versions.at(-1).data.gateway = gw; return foldLedger(w.events, { rules: rr, catalog, asOf: w.now() }); };
  const t = Date.parse(w.events.at(-1).at);
  const off = foldWith({ holders_realm: {}, from: '2027-01-01T00:00:00.000Z' });
  const on = foldWith({ holders_realm: { chaosd6: true }, from: '2027-01-01T00:00:00.000Z' });
  const later = foldWith({ holders_realm: { chaosd6: true }, from: new Date(t + 60_000).toISOString() });
  const exact = foldWith({ holders_realm: { chaosd6: true }, from: w.events.at(-1).at });
  const none = foldWith(undefined);
  eq(why(off, g1), '', 'no realm rule: an unmarked chaosD6 card goes to anyone');
  ok(why(on, g1).includes('only people who run chaosd6'), `the realm rule binds a card registered without holders (${why(on, g1)})`);
  eq(why(later, g1), '', 'before the rule’s from: still free (every node folds the history the same)');
  ok(why(exact, g1).includes('only people who run chaosd6'), 'an event at the very from: the rule is in force');
  const pv = personView(on, ids[1].id).holdings.find(x => x.id === plain._h);
  eq(pv?.gw?.holders, 'realm', 'the wallet shows the realm rule on it');
  eq(why(none, g1), '', 'rules without a gateway section (an older rules file): nothing bound, as before');
  // the wallet's ecosystems (user 2026-12-30: "there should be info about the other people that are participating in the
  // same ecosystem"): who paired a system of my realm, what they registered and hold
  const eco = gwEcosystems(on, ids[1].id).find(e => e.realm === 'chaosd6');
  ok(eco?.bound === true && eco.from === '2027-01-01T00:00:00.000Z', `boris's ecosystems: chaosd6, its rule in force (${JSON.stringify(eco && { bound: eco.bound, from: eco.from })})`);
  const mem = new Map((eco?.members || []).map(m => [m.id, m]));
  ok(mem.get(ids[1].id)?.me && mem.get(ids[1].id).registered >= 2 && mem.get(ids[1].id).systems.length >= 1, 'boris is in it (me), with his system and his registrations');
  ok(mem.get(ids[3].id)?.held >= 1 && mem.get(ids[3].id).systems.includes('chaosD6 of dora'), 'dora is in it: her system, the card she holds');
  ok(!mem.has(ids[2].id) && !mem.has(ids[4].id), 'cveta and emil run no chaosD6: not in it');
  eq((eco?.members || [])[0]?.id, ids[1].id, 'me first');
  eq(gwEcosystems(off, ids[1].id).find(e => e.realm === 'chaosd6')?.bound, false, 'no realm rule: the ecosystem is shown, not bound');
  eq(gwEcosystems(on, ids[4].id).length, 0, 'emil (no system, no resource of it): no ecosystem');
  ok(changeableRules(on.rules).some(x => x.path === 'gateway.holders_realm.chaosd6' && x.value === true), 'a rule_change may set gateway.holders_realm.chaosd6');
  ok(inForce({ from: '2027-01-05T00:00:00.000Z' }, Date.parse('2027-01-05T00:00:00.000Z')) && !inForce({ from: '2027-01-05T00:00:00.000Z' }, Date.parse('2027-01-04T23:59:59.999Z')) && inForce({}, 0), 'inForce: from that moment on; no from: always');
  const st = rulesStamp(baseRules);
  ok(st && !versionBelow(st.version, '1.6.0') && st.from === baseRules.versions.at(-1).data.gateway?.from, `rulesStamp: the newest canonical version and its from (${JSON.stringify(st)})`);
  ok(versionBelow('1.5.0', '1.6.0') && !versionBelow('1.6.0', '1.6.0') && versionBelow('1.9.0', '1.10.0'), 'versionBelow');
  eq(baseRules.versions.at(-1).data.gateway?.holders_realm?.chaosd6, true, 'rules 1.6.0: chaosD6 resources only for chaosD6 people');
  eq(JSON.stringify(baseRules.versions.at(-2).data.gateway), undefined, 'rules 1.5.0 left as it was (appended, not edited)');
}

function expiresNever(S, h) { return personView(S, ids[0].id).expiring.every(x => x.holding !== h.id); }

if (fails) { console.log(`${fails} of ${checks} gateway checks FAILED`); process.exit(1); }
console.log(`all gateway checks passed (${checks})`);
