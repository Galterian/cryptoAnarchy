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
import { deviceSigner, authHeaders, llmConfig } from '../src/llm.mjs';
import { loadOrCreateIdentity, rawPublicKeyFromId } from '../src/identity.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };

const catalog = createCatalog();
catalog.add('goods', { id: 'good_honey_jar', name: 'Honey jar', gsp: 'good', ref_value: 1200 });
catalog.add('goods', { id: 'good_bread_loaf', name: 'Bread loaf', gsp: 'good', ref_value: 300 });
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
fs.rmSync(home, { recursive: true, force: true });

console.log(fails ? `${fails}/${checks} assistant checks FAILED` : `all assistant checks passed (${checks})`);
process.exit(fails ? 1 : 0);
