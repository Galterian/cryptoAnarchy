// Oracles for the 8B barter assistant (src/assistant.mjs) with a stand-in 8B (no network): the answer's proposals are
// validated against the ledger, bad ones dropped with a reason; an unreachable 8B falls back to the matcher; the
// device signature uses cryptoAnarchy's own domain (cryptoanarchy-oci/1, X-CA-Device).   node tools/assistant-check.mjs → "all assistant checks passed"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { foldLedger } from '../src/economy.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { propose, context } from '../src/assistant.mjs';
import { deviceSigner, authHeaders, llmConfig, askJson } from '../src/llm.mjs';
import { draftOffer } from '../src/offer-draft.mjs';
import { defineGsp } from '../src/gsp-define.mjs';
import { draftSwap } from '../src/swap-draft.mjs';
import { draftProposal, marketFacts } from '../src/proposal-draft.mjs';
import { loadOrCreateIdentity, rawPublicKeyFromId } from '../src/identity.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };

const catalog = createCatalog();
catalog.add('goods', { id: 'good_honey_jar', name: 'Honey jar', gsp: 'good', ref_value: 1200 });
catalog.add('goods', { id: 'good_bread_loaf', name: 'Bread loaf', gsp: 'good', ref_value: 300 });
catalog.add('goods', { id: 'good_eggs', name: 'Eggs', gsp: 'good', ref_value: 400 });
catalog.add('services', { id: 'svc_bicycle_repair', name: 'Bicycle repair', gsp: 'service', ref_value: 2400 });
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };
const w = createWorld();
const [a, b] = ['ana', 'boris'].map(w.person);
const R = JSON.parse(JSON.stringify(rules)); R.versions.at(-1).data.start_pack.genesis = [a.id, b.id]; R.versions.at(-1).data.goods.attest_required = 0;
w.emit('ana', 'person_join', {}, { loc: SOF });
w.emit('boris', 'person_join', {}, { loc: SOF });
w.emit('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 20 }, { loc: SOF });
const fix = w.emit('boris', 'gsp_register', { def: { repo: 'services', id: 'svc_bicycle_repair' }, units: 3 }, { loc: SOF });
w.emit('boris', 'offer', { holding: fix._h, units: 2, want: [{ def: { repo: 'goods', id: 'good_bread_loaf' }, units: 8 }] }, { loc: SOF });
w.emit('boris', 'wish', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 8 }, { loc: SOF });
w.emit('ana', 'wish', { def: { repo: 'services', id: 'svc_bicycle_repair' }, units: 1 }, { loc: SOF });
const S = foldLedger(w.events, { rules: R, catalog, asOf: w.now() });
const events = w.events.map(e => ({ ...e, _hash: e._h }));

const ctx = context({ S, person: a.id, catalog, events, text: 'my bicycle is broken, I bake bread' });
ok(/v1: good_bread_loaf ×20/.test(ctx.prompt) && /o1: .* offers svc_bicycle_repair/.test(ctx.prompt), 'context lists my vouchers and the nearby offer');
ok(/wishes good_bread_loaf/.test(ctx.prompt), 'context lists who wishes for what I have');

// a stand-in 8B: one good accept, one hallucinated offer id, one unknown def, one fair counter-offer, one lopsided
const answer = { proposals: [
  { kind: 'accept', offer: 'o1', units: 1, why: 'Boris repairs bicycles for 8 loaves' },
  { kind: 'accept', offer: 'o9', why: 'made up' },
  { kind: 'wish', def: 'svc_teleport', why: 'made up' },
  { kind: 'offer', holding: 'v1', units: 4, want: [{ def: 'good_honey_jar', units: 1 }], why: '4 loaves for a jar of honey' },
  { kind: 'offer', holding: 'v1', units: 1, want: [{ def: 'svc_bicycle_repair', units: 2 }], why: 'greedy' },
] };
let seen = null;
const fake = async (url, { headers, body }) => { seen = { url, headers, body: JSON.parse(body) }; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] }), text: async () => '' }; };
const r = await propose({ S, person: a.id, catalog, events, text: 'my bicycle is broken', cfg: { url: 'http://127.0.0.1:8096', model: 'qwen3-8b', timeoutMs: 5000 }, fetchImpl: fake });
ok(r.source === '8b', `answered by the 8B (${r.source} ${r.error || ''})`);
ok(seen?.body?.response_format?.json_schema && seen.body.model === 'qwen3-8b' && /\/no_think$/.test(seen.body.messages[1].content), 'OpenAI-compatible request with a JSON schema, /no_think');
const acc = r.proposals.find(p => p.kind === 'accept');
ok(acc && acc.event.body.give?.[0]?.units === 8 && acc.event.other_parent === acc.event.body.offer && acc.fair, `accept turned into a signed-ready event with give (${JSON.stringify(acc?.event)})`);
ok(r.dropped.some(d => /no such open offer o9/.test(d.why)) && r.dropped.some(d => /unknown catalog id svc_teleport/.test(d.why)), 'hallucinations dropped with reasons');
const offers = r.proposals.filter(p => p.kind === 'offer');
ok(offers.length === 2 && offers[0].fair && !offers[1].fair, `fair and lopsided offers measured in gL (${JSON.stringify(offers.map(o => [o.gives, o.gets, o.fair]))} ${JSON.stringify(r.dropped)})`);

// 8B unreachable → the deterministic matcher answers
const down = async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); };
const m = await propose({ S, person: a.id, catalog, events, cfg: { url: 'http://127.0.0.1:1', timeoutMs: 1000 }, fetchImpl: down });
ok(m.source === 'matcher' && /8B: ECONNREFUSED/.test(m.error) && m.proposals.some(p => p.kind === 'accept'), `fallback to the matcher (${m.error})`);
const none = await propose({ S, person: a.id, catalog, events, cfg: null });
ok(none.source === 'matcher' && none.proposals.length >= 1, 'no 8B configured → matcher');

// device signature: verifiable with the person key, cryptoAnarchy's domain only (never chaosD6's)
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-llm-'));
const id = loadOrCreateIdentity(home);
const signer = deviceSigner(home);
const url = 'https://ca.92-5-138-121.sslip.io/llm-big/v1/chat/completions';
const h = authHeaders({ signer }, 'POST', url, '{"x":1}');
const d = JSON.parse(Buffer.from(h['x-ca-device'], 'base64').toString('utf8'));
const msg = Buffer.from(`cryptoanarchy-oci/1\n${d.id}\nPOST\n/llm-big/v1/chat/completions\n${crypto.createHash('sha256').update('{"x":1}').digest('hex')}\n${d.ts}\n${d.nonce}`);
const pub = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), rawPublicKeyFromId(d.id)]), format: 'der', type: 'spki' });
ok(d.id === id.id && crypto.verify(null, msg, pub, Buffer.from(d.sig, 'base64')), 'device signature verifies (cryptoanarchy-oci/1)');
const chaosMsg = Buffer.from(`chaosd6-oci/1${msg.toString('utf8').slice('cryptoanarchy-oci/1'.length)}`);
ok(!crypto.verify(null, chaosMsg, pub, Buffer.from(d.sig, 'base64')), 'the same signature does not verify under the chaosD6 domain');
ok(!h['x-chaos-device'], 'no chaosD6 header is sent');
ok(!authHeaders({ signer }, 'POST', 'http://127.0.0.1:8096/v1/chat/completions', '')['x-ca-device'], 'no signature to a local plain-http 8B');
const cfg = llmConfig(home, {});
ok(cfg.url === 'http://127.0.0.1:8096' && cfg.fallback?.url === 'https://ca.92-5-138-121.sslip.io/llm-big', `desktop: local 8B first, OCI gate as fallback (${cfg.url} → ${cfg.fallback?.url})`);
ok(llmConfig(home, { CA_MOBILE: '1' }).url === 'https://ca.92-5-138-121.sslip.io/llm-big', 'phone: the OCI gate');
// the 1.7B (user 2026-12-09: "Use 1.7B for helping me generate my offer"): local :8095 first, the OCI gate's /llm next
const sm = llmConfig(home, {}, { tier: 'small' });
ok(sm.url === 'http://127.0.0.1:8095' && sm.fallback?.url === 'https://ca.92-5-138-121.sslip.io/llm' && sm.model === 'qwen3-1.7b' && sm.signer?.id === id.id, `1.7B: local first, OCI /llm as fallback (${sm.url} → ${sm.fallback?.url})`);
ok(llmConfig(home, { CA_MOBILE: '1' }, { tier: 'small' }).url === 'https://ca.92-5-138-121.sslip.io/llm', 'phone: the 1.7B through the OCI gate');
{
  // it picks (c1 good, c9 made up); the node makes the units fair: 20 loaves × 3 gL vs a 24 gL repair → bundles of 8
  const bread = [...S.holdings.values()].find(h => h.def.id === 'good_bread_loaf').id;
  let asked = null;
  const small = async (url, { body }) => { asked = JSON.parse(body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ pick: ['c1', 'c9'], why: 'you wish for a bicycle repair' }) } }] }), text: async () => '' }; };
  const r = await draftOffer({ S, person: a.id, catalog, holding: bread, text: 'my bike', cfg: { url: 'http://127.0.0.1:8095', model: 'qwen3-1.7b', tier: 'small', timeoutMs: 5000 }, fetchImpl: small });
  ok(r.source === '1.7b' && r.problems.some(p => /c9/.test(p)) && /c1: svc_bicycle_repair/.test(asked.messages[1].content) && asked.model === 'qwen3-1.7b', `the 1.7B picked from the candidates; a made-up pick dropped (${r.problems})`);
  ok(r.draft.per === 8 && r.draft.units === 16 && r.draft.want[0].def.id === 'svc_bicycle_repair' && r.draft.want[0].units === 1 && r.fair && r.pct === 0, `fair by computation: 8 loaves per repair, 16 offered (${JSON.stringify(r.draft)})`);
  const down = async () => { throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }); };
  const m = await draftOffer({ S, person: a.id, catalog, holding: bread, cfg: { url: 'http://127.0.0.1:1', tier: 'small', timeoutMs: 1000 }, fetchImpl: down });
  ok(m.source === 'matcher' && /1.7B: ECONNREFUSED/.test(m.llm_error) && m.draft.want[0].def.id === 'svc_bicycle_repair' && m.fair, `no 1.7B: my wish by rule, still fair (${m.llm_error})`);
  ok((await draftOffer({ S, person: b.id, catalog, holding: bread })).error === 'no free units of it (open offers hold them)', 'only my own free units are drafted');
  // user 2026-12-10: "we must be under 10% tolerance … I do expect the feedback while it is progressing … If it is
  // under 10% if it has no better offer to suggest just to say it is ok"
  const seen = [];
  const s2 = await draftOffer({ S, person: a.id, catalog, holding: bread, cfg: { url: 'http://127.0.0.1:8095', model: 'qwen3-1.7b', tier: 'small', timeoutMs: 5000 }, fetchImpl: small, onText: (t) => seen.push(JSON.parse(t)) });
  ok(s2.tolerance_pct <= 10 && Math.abs(s2.pct) <= s2.tolerance_pct && s2.fair, `the helper stays within ±${s2.tolerance_pct} % (${s2.pct} %)`);
  ok(seen.length >= 4 && seen.at(-1).steps.length >= 4 && seen.some(p => /1\.7B/.test(p.steps.at(-1) || '')), `the steps are streamed as they happen (${seen.at(-1)?.steps.join(' | ')})`);
  const okAs = await draftOffer({ S, person: a.id, catalog, holding: bread, current: { per: 8, want: [{ def: { id: 'svc_bicycle_repair' }, units: 1 }] } });
  ok(okAs.ok_as_is && okAs.fair && /OK as it is/.test(okAs.why), `within ±10 % and nothing better: OK as it is (${okAs.why})`);
  const off = await draftOffer({ S, person: a.id, catalog, holding: bread, current: { per: 2, want: [{ def: { id: 'svc_bicycle_repair' }, units: 1 }] } });
  ok(!off.ok_as_is && off.fair, `outside ±10 % (2 loaves for a repair): a fair draft instead (${off.pct} %)`);
  // no voucher, only what I want (user 2026-12-15: "work without setting up my voucher … the 1.7B to be able to extract
  // the proper match from my vouchers"): the 1.7B picks which of mine (the expendable one first), the bundle is computed
  const want = [{ def: { repo: 'services', id: 'svc_bicycle_repair' }, units: 1 }];
  let askedGive = null;
  const pickC1 = async (url, { body }) => { askedGive = JSON.parse(body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ pick: ['c1', 'c9'], why: 'bread is expendable' }) } }] }), text: async () => '' }; };
  const gv = await draftOffer({ S, person: a.id, catalog, holding: '', current: { per: 1, want }, expendable: [bread], cfg: { url: 'http://127.0.0.1:8095', model: 'qwen3-1.7b', tier: 'small', timeoutMs: 5000 }, fetchImpl: pickC1 });
  ok(gv.source === '1.7b' && gv.picked_voucher && gv.draft.holding === bread && /c1: good_bread_loaf .*marked expendable/.test(askedGive?.messages?.[1]?.content || '') && gv.problems.some(p => /c9/.test(p)),
    `no voucher: the 1.7B picked my expendable bread for what I want (${JSON.stringify(gv.draft)} ${gv.problems})`);
  ok(gv.draft.per === 8 && gv.draft.units === 8 && gv.draft.want[0].units === 1 && gv.fair, `one fair bundle of it: 8 loaves for the repair (${gv.pct} %)`);
  const gr = await draftOffer({ S, person: a.id, catalog, holding: '', current: { per: 1, want }, expendable: [bread] });
  ok(gr.source === 'matcher' && gr.draft.holding === bread && gr.fair, `no 1.7B: the expendable voucher by rule, still fair (${gr.why})`);
  // none of my vouchers meets 8 kg cheese (192 gL): the nearest amount that one does, 12 taxi rides for 6 kg — never a flat for 48 kg
  const { fairBundle } = await import('../src/offer-draft.mjs');
  const taxi = fairBundle({ unit: 1200, free: 12, wants: [{ value: 2400, units: 8 }] }), flat = fairBundle({ unit: 115000, free: 1, wants: [{ value: 2400, units: 8 }] });
  ok(taxi.per === 12 && taxi.units[0] === 6 && taxi.off === 0 && taxi.far < flat.far, `fewer of what I want when my voucher cannot cover it (taxi ${JSON.stringify(taxi)}, flat ×${flat.units[0]})`);
  ok(/choose my voucher/.test((await draftOffer({ S, person: a.id, catalog, holding: '' })).error || ''), 'no voucher and nothing wanted: it asks for one or the other');
}
{
  // one dear item for one cheap unit (the lithium case: +66 %): searched, never the halves split
  const { fairUnits } = await import('../src/offer-draft.mjs');
  const f = fairUnits({ unit: 2600, units: 23, picks: [{ id: 'seeds', value: 300 }, { id: 'fork', value: 3080 }] });
  ok(f.off <= 0.10, `seeds + a fork for lithium: within ±10 % (${Math.round(f.off * 1000) / 10} %, per ${f.per}, ${f.want.map(w => w.units).join('+')})`);
}
// the station proposes my swap via the 1.7B (user 2026-12-09: "the station will always propose you near by 2-3%" …
// "via 1.7B" … "ok, let it be +- 5% on the station"): it picks what the pool holds; the numbers keep it within ±5 %
{
  const w2 = createWorld();
  const [x, y] = ['ana', 'boris'].map(w2.person);
  const R2 = JSON.parse(JSON.stringify(rules)); Object.assign(R2.versions.at(-1).data.start_pack, { genesis: [x.id, y.id] }); R2.versions.at(-1).data.goods.attest_required = 0;
  w2.emit('ana', 'person_join', {}, { loc: SOF }); w2.emit('boris', 'person_join', {}, { loc: SOF });
  const bread = w2.emit('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 9 }, { loc: SOF })._h;
  const honey = w2.emit('boris', 'gsp_register', { def: { repo: 'goods', id: 'good_honey_jar' }, units: 10 }, { loc: SOF })._h;
  w2.emit('boris', 'give', { holding: honey, units: 10, to: 'pool:BG-22' }, { loc: SOF });
  const fold2 = () => foldLedger(w2.events, { rules: R2, catalog, asOf: w2.now() });
  const S2 = fold2();
  let asked = null;
  const small = async (url, { body }) => { asked = JSON.parse(body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ pick: ['c1'], why: 'honey for your bread' }) } }] }), text: async () => '' }; };
  const r = await draftSwap({ S: S2, person: x.id, catalog, give: [{ holding: bread, units: 9 }], text: 'something sweet', cfg: { url: 'http://127.0.0.1:8095', model: 'qwen3-1.7b', tier: 'small', timeoutMs: 5000 }, fetchImpl: small });
  ok(r.source === '1.7b' && /c1: good_honey_jar/.test(asked?.messages[1].content || '') && /public barter station/.test(asked?.messages[0].content || ''), `the station's 1.7B picks from what the pool holds (${r.error || r.why})`);
  ok(r.draft?.give[0].units === 8 && r.draft.want[0].def.id === 'good_honey_jar' && r.draft.want[0].units === 2 && r.pct === 0 && r.tolerance_pct === 10 && r.problems.some(p => /9 → 8/.test(p)),
    `9 loaves (2700) do not fit 2 jars (2400, −11 %): it proposes 8 for 2, even (${JSON.stringify(r.draft)} ${r.problems})`);
  // user 2026-12-11: this way came back without its lines — the check window failed to draw it and Sign & append lost its click
  ok(r.lines?.give?.[0]?.units === 8 && r.lines.want?.[0]?.name && r.lines.want[0].units === 2 && r.give_value === r.lines.give.reduce((a, x) => a + x.value, 0),
    `what the station proposes for what I bring carries its lines, like every other way (${JSON.stringify(r.lines)})`);
  const sw = w2.emit('ana', 'swap', r.draft, { loc: SOF });
  ok(!fold2().rejected.some(e => e.hash === sw._h), 'the proposal is a valid swap');
  const m = await draftSwap({ S: S2, person: x.id, catalog, give: [{ holding: bread, units: 4 }] });
  ok(m.source === 'station' && m.draft.want[0].units === 1 && m.pct === 0 && m.get_value <= m.give_value * 1.05, `no 1.7B: the station's rule, within ±5 % (${m.pct} %)`);
  // Shopping barter, both ways (user 2026-12-10): only what I want → which of MY vouchers to give, the expendable ones first
  const eggs = w2.emit('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_eggs' }, units: 6 }, { loc: SOF })._h;
  const bread2 = w2.emit('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 9 }, { loc: SOF })._h;
  const S3 = fold2();
  const byRule = await draftSwap({ S: S3, person: x.id, catalog, want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 2 }], expendable: [eggs] });
  ok(!byRule.error && byRule.draft.give[0].holding === eggs && byRule.draft.want[0].def.id === 'good_honey_jar' && byRule.fair && Math.abs(byRule.pct) <= 5 && /expendable/.test(byRule.why),
    `only I want: the station proposes my expendable eggs, within ±5 % (${byRule.error || JSON.stringify(byRule.draft.give)} ${byRule.pct} %)`);
  let asked2 = null;
  const pick2 = async (url, { body }) => { asked2 = JSON.parse(body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ pick: ['c1'], why: 'your eggs for honey' }) } }] }), text: async () => '' }; };
  const viaLlm = await draftSwap({ S: S3, person: x.id, catalog, want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 2 }], expendable: [bread2], cfg: { url: 'http://127.0.0.1:8095', model: 'qwen3-1.7b', tier: 'small', timeoutMs: 5000 }, fetchImpl: pick2 });
  ok(viaLlm.source === '1.7b' && /OWN vouchers/.test(asked2?.messages[0].content || '') && /c1: good_bread_loaf .*marked expendable/.test(asked2?.messages[1].content || '') && viaLlm.draft.give[0].holding === bread2 && viaLlm.fair,
    `the 1.7B picks from my own vouchers, the expendable first (${viaLlm.error || viaLlm.why} ${viaLlm.pct} %)`);
  const sw2 = w2.emit('ana', 'swap', viaLlm.draft, { loc: SOF });
  ok(!fold2().rejected.some(e => e.hash === sw2._h), 'the reverse proposal is a valid swap');
  // the check before signing: measured only, not signed outside ±5 %; both sides named → the units are fitted
  const bad = await draftSwap({ S: S3, person: x.id, catalog, give: [{ holding: bread2, units: 9 }], want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 2 }], measure: true });
  ok(bad.source === 'measure' && !bad.fair && bad.pct === -11.1 && bad.lines.give[0].units === 9 && bad.lines.want[0].name, `measured: 9 loaves for 2 jars is ${bad.pct} %, not signable`);
  const fitted = await draftSwap({ S: S3, person: x.id, catalog, give: [{ holding: bread2, units: 9 }], want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 2 }] });
  ok(fitted.source === 'fit' && fitted.fair && fitted.draft.want[0].def.id === 'good_honey_jar' && fitted.draft.give[0].holding === bread2, `both named: the units fitted (${JSON.stringify(fitted.draft.give)} → ${JSON.stringify(fitted.draft.want)}, ${fitted.pct} %)`);
  // small steps toward the tolerance (user 2026-12-10: "add something small from any of the sides, increase the number")
  const st1 = await draftSwap({ S: S3, person: x.id, catalog, give: [{ holding: bread2, units: 9 }], want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 2 }], step: true });
  ok(st1.source === 'step' && st1.fair && /1 less Bread loaf in what I give/.test(st1.why) && st1.draft.give[0].units === 8, `−11.1 %: one loaf less makes it even (${st1.why}, ${st1.pct} %)`);
  const st2 = await draftSwap({ S: S3, person: x.id, catalog, give: [{ holding: bread2, units: 3 }], want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 1 }], step: true });
  ok(st2.fair && /1 more Bread loaf/.test(st2.why) && st2.draft.give[0].units === 4, `+33 %: one loaf more (${st2.why}, ${st2.pct} %)`);
  const st3 = await draftSwap({ S: S3, person: x.id, catalog, give: [{ holding: bread2, units: 3 }], want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 1 }], expendable: [eggs], step: true });
  ok(st3.fair && /Eggs .*Expendable list/.test(st3.why) && st3.draft.give.some(g => g.holding === eggs), `I want more than I give: the Expendable list first (${st3.why}, ${st3.pct} %)`);
}
// a governance proposal from the 8B's analysis of the market and people's needs (user 2026-12-09): the facts are the
// node's, the proposal is checked by the fold's proposal rules; what does not pass stays a text proposal
{
  const f = marketFacts(S, a.id);
  ok(f.members === 2 && f.scarce.some(x => x.id === 'svc_bicycle_repair' && x.wishers === 1) && f.scarce.some(x => x.id === 'good_bread_loaf'), `the facts: what is wished more than offered (${f.scarce.map(x => x.id)})`);
  let asked = null;
  const big = (answer) => async (url, { body }) => { asked = JSON.parse(body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] }), text: async () => '' }; };
  const cfg8 = { url: 'http://127.0.0.1:8096', model: 'qwen3-8b', timeoutMs: 5000 };
  const r1 = await draftProposal({ S, person: a.id, catalog, text: 'barters are too strict', cfg: cfg8, fetchImpl: big({ analysis: ['bread is wished, repairs are scarce'], kind: 'rule_change', title: 'Wider barter tolerance', text: 'Let barters be ±20 %.', path: 'trade.barter_tolerance_pct', value: 20, risks: ['more greed'], questions: ['How strict is too strict?'] }) });
  ok(r1.source === '8b' && r1.draft.kind === 'rule_change' && r1.draft.path === 'trade.barter_tolerance_pct' && r1.draft.value === 20 && r1.analysis.length === 1 && r1.risks.length === 1 && r1.questions.length === 1 && !r1.problems.length,
    `the 8B's rule change passes the fold's checks (${r1.problems})`);
  ok(/Changeable rules/.test(asked.messages[1].content) && /barters are too strict/.test(asked.messages[1].content) && /Wanted more than offered/.test(asked.messages[1].content), 'the 8B reads the facts, the rules it may change and my text');
  const r2 = await draftProposal({ S, person: a.id, catalog, cfg: cfg8, fetchImpl: big({ analysis: [], kind: 'rule_change', title: 'Vote off', text: 'Lower the pass line.', path: 'governance.vote_max', value: 2 }) });
  ok(r2.draft.kind === 'text' && /governance.vote_max = 2/.test(r2.draft.text) && r2.problems.some(p => /not a changeable rule/.test(p)), `a protected rule: kept as a text proposal, the problem said (${r2.problems})`);
  const r3 = await draftProposal({ S, person: a.id, catalog, cfg: cfg8, fetchImpl: big({ analysis: [], kind: 'monthly_package', title: 'Bread for all', text: 'Each member gets bread.', items: [{ def: 'good_bread_loaf', units: 4 }, { def: 'good_caviar', units: 1 }] }) });
  ok(r3.draft.kind === 'monthly_package' && r3.draft.items.length === 1 && r3.draft.items[0].def.id === 'good_bread_loaf' && r3.problems.some(p => /good_caviar/.test(p)), `a package item not in the catalog is dropped (${r3.problems})`);
  const down = async () => { throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }); };
  const r4 = await draftProposal({ S, person: a.id, catalog, cfg: { url: 'http://127.0.0.1:1', timeoutMs: 1000 }, fetchImpl: down });
  ok(r4.source === 'facts' && r4.draft.kind === 'text' && r4.draft.title && r4.analysis.length >= 1 && /ECONNREFUSED/.test(r4.llm_error), `no 8B: the facts and a text proposal from the strongest finding (${r4.draft.title})`);
}
// the 8B's findings so far (user 2026-12-09: "can you show the 8B findings so far, or they needs to be served at the
// end?"): the answer streams (SSE), each piece is reported, the end is parsed as before; the page repairs cut-off JSON
{
  const pieces = ['{"analysis":["eggs are ', 'missing"],"title":"More ', 'eggs","kind":"text","text":"Ask the farms."}'];
  const sse = pieces.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
  // a chunk boundary inside a line, and inside a 2-byte character
  const bytes = Buffer.from(sse.join('') + 'data: [DONE]\n\n', 'utf8');
  const chunks = [bytes.subarray(0, 37), bytes.subarray(37, 120), bytes.subarray(120)];
  let asked = null; const seen = [];
  const streaming = async (url, { body }) => { asked = JSON.parse(body); return { ok: true, status: 200, chunks: async function* () { for (const c of chunks) yield c; } }; };
  const r = await askJson({ url: 'http://127.0.0.1:8096', model: 'qwen3-8b', timeoutMs: 5000 }, { system: 's', user: 'u', onText: (t) => seen.push(t), fetchImpl: streaming });
  ok(asked.stream === true && seen.length === 3 && seen[0] === pieces[0] && r.json?.title === 'More eggs' && r.json.analysis[0] === 'eggs are missing', `streamed: ${seen.length} pieces reported as they came, the whole answer parsed (${r.error || r.json?.title})`);
  const plainAns = async () => ({ ok: true, status: 200, chunks: async function* () { yield Buffer.from(JSON.stringify({ choices: [{ message: { content: '{"x":1}' } }] })); } });
  ok((await askJson({ url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, { system: 's', user: 'u', onText: () => {}, fetchImpl: plainAns })).json?.x === 1, 'a server that ignores stream: its plain answer still parses');
  // user 2026-12-11: "8B: http 503 Loading model" fell back to the template at once — a model loading is waited for
  {
    let n = 0, slept = 0;
    const loading = async () => (++n <= 2 ? { ok: false, status: 503, text: async () => '{"error":{"message":"Loading model","type":"unavailable_error","code":503}}' } : { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"x":2}' } }] }), text: async () => '' });
    const w = await askJson({ url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, { system: 's', user: 'u', fetchImpl: loading, sleep: async (ms) => { slept += ms; } });
    ok(w.json?.x === 2 && n === 3 && slept === 30_000 && w.waited_for_load === 2, `the model loading: waited 2 × 15 s, then answered (${n} asks)`);
    const never = await askJson({ url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, { system: 's', user: 'u', fetchImpl: async () => ({ ok: false, status: 503, text: async () => 'Loading model' }), sleep: async () => {}, loadWaitMs: 0 });
    ok(/still loading its model/.test(never.error), `still loading after the wait: a clear error (${never.error})`);
    const other = await askJson({ url: 'http://127.0.0.1:8096', timeoutMs: 5000 }, { system: 's', user: 'u', fetchImpl: async () => ({ ok: false, status: 503, text: async () => 'busy' }), sleep: async () => { throw new Error('must not wait'); } });
    ok(/^http 503 busy/.test(other.error), 'another 503 is not waited for');
  }
  const src = fs.readFileSync(path.join(here, '..', 'web', 'app.js'), 'utf8');
  const fn = src.slice(src.indexOf('function partialJson('), src.indexOf('\n}\n', src.indexOf('function partialJson(')) + 2);
  const partialJson = new Function(`${fn}; return partialJson;`)();
  const p1 = partialJson('{"analysis":["eggs are missing","bread is fi'), p2 = partialJson('{"title":"Eggs","steps":["a","b"],"nee'), p3 = partialJson('noise {"a":{"b":[1,2');
  ok(p1?.analysis?.length === 2 && p1.analysis[1] === 'bread is fi' && p2?.title === 'Eggs' && p2.steps.length === 2 && p3?.a?.b?.length === 2 && partialJson('nothing') === null,
    `the page reads JSON cut off mid-way (${JSON.stringify([p1, p2, p3])})`);
}
fs.rmSync(home, { recursive: true, force: true });

// New GSP (user 2026-12-12: "call 8B to define you the gL reference and its other parameters like weight, height, expiration"):
// the 8B's numbers, put in the normal form, its inputs from the catalog only, kept within the fair line; the machines are not counted
{
  const cat = createCatalog();
  cat.add('goods', { id: 'good_tomato_kg', name: 'Tomatoes (kg)', gsp: 'good', ref_value: 480, lifespan: 'short', category: 'food', unit: 'kg' });
  cat.add('goods', { id: 'good_ketchup', name: 'Ketchup', gsp: 'good', ref_value: 1500, lifespan: 'short', category: 'food', unit: 'bottle', expiry_days: 365 });
  let asked = null;
  const big = async (url, { body }) => { asked = JSON.parse(body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ unit: 'jar', ref_value_gl: 300, labour_hours: 0.5, weight_kg: 0.4, size_cm: { height: 12 }, lifespan: 'short', expiry_days: 120, inputs: [{ use: 'good_tomato_kg', units: 2 }, { use: 'beech smoke', units: 1 }], why: 'like ketchup, smoked' }) } }] }), text: async () => '' }; };
  const r = await defineGsp({ S: { new_defs: new Map() }, catalog: cat, gsp: 'good', group: 'food', name: 'Smoked tomato sauce', text: 'smoked, bottled', infrastructure: [{ name: 'cold smoker' }], cfg: { url: 'http://127.0.0.1:8096', model: 'qwen3-8b', timeoutMs: 5000 }, fetchImpl: big });
  const sys = asked?.messages?.[0]?.content || '', usr = asked?.messages?.at(-1)?.content || '';
  ok(r.source === '8b' && r.define.unit === 'jar' && r.define.weight_kg === 0.4 && r.define.size_cm.height === 12 && r.define.expiry_days === 120 && r.define.inputs.length === 1, `the 8B defines the new Good: unit, weight, size, good for 120 days, catalog inputs only (${r.error || JSON.stringify(r.define?.inputs)})`);
  ok(r.define.ref_value === r.fair.cost && /outside the fair line/.test(r.problems.join()) && r.fair.verdict === 'fair', `300 gL is far over its inputs + work: set to them (${r.define.ref_value} · ${r.problems})`);
  ok(/sponsored by the global pool/.test(sys) && /cold smoker/.test(usr) && /Ketchup/.test(usr) && r.define.infrastructure_sponsor === 'pool:global', 'the 8B is told the machines are sponsored, and sees the similar catalog items');
}

console.log(fails ? `${fails}/${checks} assistant checks FAILED` : `all assistant checks passed (${checks})`);
process.exit(fails ? 1 : 0);
