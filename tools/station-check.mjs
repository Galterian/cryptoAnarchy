// End to end: a phone signs a swap for a station and shows it as a QR code; the station scans it, previews, acks; the
// exchange runs from the common pool. Three real nodes (own keys, git ledger branches in a temp HashGraph repo they
// share, as after a sync), each behind its own HTTP API.   node tools/station-check.mjs → "all station checks passed"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-station-'));
process.env.CA_HASHGRAPH_DIR = path.join(tmp, 'hashgraph');
process.env.CA_PROFILES_DIR = path.join(tmp, 'profiles');
process.env.CA_HASHGRAPH_RID = 'none'; process.env.CA_PROFILES_RID = 'none';
const { openNode } = await import('../src/node.mjs');
const { startServer } = await import('../src/server.mjs');
const { loadOrCreateIdentity } = await import('../src/identity.mjs');
const { qrEncode } = await import('../src/qr.mjs');

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const homes = Object.fromEntries(['ana', 'boris', 'station'].map(n => { const h = path.join(tmp, n); loadOrCreateIdentity(h); return [n, h]; }));
const ids = Object.fromEntries(Object.entries(homes).map(([n, h]) => [n, loadOrCreateIdentity(h).id]));
const rules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
Object.assign(rules.versions.at(-1).data.start_pack, { genesis: Object.values(ids) });
rules.versions.at(-1).data.goods.attest_required = 0;
const root = path.resolve(here, '..', '..');
const nodes = Object.fromEntries(Object.entries(homes).map(([n, h]) => [n, openNode({ home: h, root, rules })]));
const servers = {};
for (const [n, node] of Object.entries(nodes)) { const s = servers[n] = await startServer(node, { port: 0 }); if (!s.listening) await new Promise(r => s.once('listening', r)); }
const url = (n, p) => `http://127.0.0.1:${servers[n].address().port}/api/${p}`;
const post = async (n, p, b) => (await fetch(url(n, p), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
const get = async (n, p) => (await fetch(url(n, p))).json();
const SOF = { lat: 42.6977, lon: 23.3219, region: 'BG-22' };
const refresh = () => Object.values(nodes).forEach(n => n.invalidate());
const act = async (n, type, body, o = {}) => { const r = await post(n, 'act', { type, body, loc: SOF, ...o }); refresh(); return r; };

for (const n of ['ana', 'boris', 'station']) await act(n, 'person_join', {});
const eggs = await act('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 10 });
const honey = await act('boris', 'gsp_register', { def: { repo: 'goods', id: 'good_honey_jar' }, units: 6 });
ok(eggs.applied && honey.applied, `vouchers registered (${eggs.why} ${honey.why})`);
const val = (S, id) => S.market.get(id).value;
const S0 = nodes.boris.state().S;
const eggV = val(S0, 'good_eggs_dozen'), honeyV = val(S0, 'good_honey_jar');
const nEggs = Math.max(1, Math.round((2 * honeyV) / eggV));   // as many egg dozens as 2 honey jars are worth
await act('ana', 'give', { holding: eggs.event._hash, units: nEggs, to: 'pool:BG-22' });
const want = [{ def: { repo: 'goods', id: 'good_eggs_dozen' }, units: nEggs }], give = [{ holding: honey.event._hash, units: 2 }];

// the phone: preview, then sign the swap for the station → QR
const pv = await post('boris', 'swap/preview', { give, want, station: ids.station });
ok(pv.applied && pv.pending?.status === 'pending', `preview: it would wait for the station (${pv.why})`);
const sw = await post('boris', 'swap', { give, want, station: ids.station });
// every barter ends with a scan: no "swap now" over HTTP (user 2026-12-12)
const now1 = await post('boris', 'swap', { give, want }), now2 = await post('boris', 'act', { type: 'swap', body: { give, want, station: '' } });
const pd = await post('boris', 'pack-draft', { give, want });
ok(pd.body?.legs?.length >= 2 && pd.with && pd.legs.every(l => l.from === pd.with || l.to === pd.with), `my own packed deal over HTTP: ${pd.problems ? pd.problems.join(' · ') : `with ${pd.name}`}`);
ok(now1.applied === false && /needs a station/.test(now1.why) && now2.applied === false && /needs a station/.test(now2.why), `a swap without a station is refused (${now1.why})`);
refresh();
ok(sw.applied && sw.uri?.startsWith('cryptoanarchy:swap:') && sw.qr?.version >= 1, `swap signed, QR v${sw.qr?.version} (${sw.why})`);
const svg = await (await fetch(url('boris', `swap/${sw.hash}/qr.svg`))).text();
ok(svg.startsWith('<svg'), 'GET /api/swap/:hash/qr.svg');
ok(qrEncode(sw.uri).version === sw.qr.version, 'the QR carries the signed event');

// the station scans: verify + preview, nothing moves yet
const scan = await post('station', 'station/scan', { uri: sw.uri });
ok(scan.ok && !scan.acked && scan.preview?.swap?.got?.[0]?.from === 'pool:BG-22', `station preview: eggs from the pool (${scan.why})`);
ok((nodes.boris.state().S.holdings.get(eggs.event._hash).owners.get(ids.boris) || 0) === 0, 'nothing moved before the ack');
const other = await post('ana', 'station/scan', { uri: sw.uri });
ok(!other.ok && /another station|waits for station/.test(other.why), `another node is not that station (${other.why})`);
const forged = sw.uri.replace('"units":2', '"units":1');
ok(!(await post('station', 'station/scan', { uri: forged })).ok, 'a tampered swap does not verify');
// ack → exchange
const ack = await post('station', 'station/scan', { uri: sw.uri, ack: true });
refresh();
ok(ack.ok && ack.acked && ack.swap?.station === ids.station, `station acked, exchange done (${ack.why})`);
const S = nodes.boris.state().S;
ok((S.holdings.get(eggs.event._hash).owners.get(ids.boris) || 0) === nEggs && (S.holdings.get(honey.event._hash).owners.get('pool:BG-22') || 0) === 2, 'the phone sees eggs in, honey in the pool');
const again = await post('station', 'station/scan', { uri: sw.uri, ack: true });
ok(!again.ok, `scanning it twice does nothing (${again.why})`);
const me = await get('boris', 'me');
ok(me.wallet.swaps?.length === 1, 'the swap is in my wallet view');

// the honey handed in is on the station's shelf; Ana swaps eggs for it there, then picks it up with a pick-up QR
const hid = honey.event._hash;
ok(nodes.station.state().S.stock?.get(hid)?.get(ids.station) === 2, 'the honey handed in is stocked at the station');
const sw2 = await post('ana', 'swap', { give: [{ holding: eggs.event._hash, units: nEggs }], want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 2 }], station: ids.station });
refresh();
const ack2 = await post('station', 'station/scan', { uri: sw2.uri, ack: true });
refresh();
ok(ack2.acked && ack2.swap?.got?.[0]?.stocked_at?.[0]?.station === ids.station, `Ana got the honey; it sits at this station (${ack2.why})`);
const pick = await post('ana', 'redeem', { holding: hid, units: 2, station: ids.station });
refresh();
ok(pick.applied && pick.uri?.startsWith('cryptoanarchy:pickup:') && pick.pending?.kind === 'redeem', `pick-up signed, QR v${pick.qr?.version} (${pick.why})`);
const pscan = await post('station', 'station/scan', { uri: pick.uri });
ok(pscan.ok && pscan.kind === 'redeem' && pscan.in_stock === 2 && !pscan.acked, `the station sees the pick-up and its stock (${pscan.why})`);
const pack = await post('station', 'station/scan', { uri: pick.uri, ack: true });
refresh();
const S2 = nodes.ana.state().S;
ok(pack.acked && pack.redemption?.how === 'picked up' && !(S2.holdings.get(hid).owners.get(ids.ana)) && !S2.stock.get(hid)?.get(ids.station), `handed out: burned, off the shelf (${pack.why})`);
const tr = await get('ana', `voucher/${hid}/trace`);
ok(tr.steps?.[0]?.what === 'registered' && tr.steps.some(s => s.what === 'picked up') && tr.burned === 2, `GET /api/voucher/:h/trace (${tr.steps?.map(s => s.what).join(' → ')})`);
const bt = await get('ana', 'barter');
ok(Array.isArray(bt.packs), 'GET /api/barter carries packed deals');

// online at the station, honey still at home: Boris gets eggs now (take) and owes 1 jar, due in a day
await act('ana', 'give', { holding: eggs.event._hash, units: 2, to: 'pool:BG-22' });
await act('station', 'station_stock', { holding: eggs.event._hash, units: 2 });
const sw3 = await post('boris', 'swap', { give: [{ holding: hid, units: 1 }], want: [{ def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 2 }], station: ids.station, deliver: true, take: true });
refresh();
const ack3 = await post('station', 'station/scan', { uri: sw3.uri, ack: true });
refresh();
const did = ack3.swap?.deliveries?.[0];
ok(ack3.acked && did && ack3.swap.taken?.length === 1, `swap with deliver + take: eggs out, honey owed (${ack3.why})`);
const dq = await get('boris', `delivery/${encodeURIComponent(did)}`);
ok(dq.uri?.startsWith('cryptoanarchy:delivery:') && dq.delivery?.status === 'owed', `GET /api/delivery/:id → the QR to show the courier (v${dq.qr?.version})`);
const r403 = await fetch(url('ana', `delivery/${encodeURIComponent(did)}`)); await r403.text();
ok(r403.status === 403, 'only its sender or receiver shows a delivery QR');
const look = await post('ana', 'courier/scan', { uri: dq.uri });
ok(look.ok && look.ledger?.status === 'owed' && !look.applied, `the courier scans: valid, owed (${look.problems})`);
const picked = await post('ana', 'courier/scan', { uri: dq.uri, status: 'picked_up' });
refresh();
const dropped = await post('station', 'courier/scan', { uri: dq.uri, status: 'delivered' });
refresh();
ok(picked.applied && dropped.applied && dropped.delivery?.status === 'delivered', `courier: picked up, the station confirms delivered (${picked.why} ${dropped.why})`);
ok(nodes.station.state().S.stock.get(hid)?.get(ids.station) === 1, 'the delivered honey is on the station shelf');

// what the act forms pick from, by name: no id or hash is typed (user 2026-12-09)
{
  const eg2 = await act('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 2 });
  const off = await act('ana', 'offer', { holding: eg2.event._hash, units: 1, want: [{ def: { repo: 'goods', id: 'good_honey_jar' }, units: 1 }] });
  const C = await get('boris', `choices?as=${ids.boris}`), Ca = await get('ana', `choices?as=${ids.ana}`);
  const o = C.offers?.find(x => x.v === off.event._hash);
  ok(off.applied && o && /eggs/i.test(o.l) && /honey/i.test(o.l) && o.g === 'others', `an open offer is listed by its goods, not its hash (${o?.l})`);
  ok(Ca.my_offers?.some(x => x.v === off.event._hash) && !C.my_offers?.some(x => x.v === off.event._hash), 'my offers are mine only');
  ok(C.pools?.some(x => x.v === 'pool:global') && C.targets?.some(x => x.v === ids.ana) && !C.targets?.some(x => x.v === ids.boris), 'give / pay targets: pools, people — not myself');
  ok(C.rule_paths?.some(x => x.v === 'trade.station_tolerance_pct'), 'rule changes pick a rule by its path');
  ok(['rings', 'proposals', 'trades', 'stations', 'attest', 'deliveries', 'goods', 'pool_holdings', 'newcomers', 'fund_targets'].every(k => Array.isArray(C[k])), 'every list the forms use is there');
}
// New GSP over HTTP (user 2026-12-12): define a new Good (no 8B: by rule), edit it, check it, make it from my vouchers;
// a new Service registered; both then in GET /api/catalog
{
  const fresh = await act('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 3 });
  const d = await post('ana', 'gsp-define', { gsp: 'good', group: 'food', name: 'Egg pasta', text: 'Fresh pasta from eggs and flour, dried on racks.', infrastructure: [{ name: 'pasta extruder' }], no_llm: true });
  ok(d.source === 'rule' && d.define?.id === 'good_egg_pasta' && d.define.infrastructure?.[0]?.name === 'pasta extruder' && d.groups?.includes('food'), `POST /api/gsp-define: a new Good by rule, its machine sponsored (${d.error || d.define?.id})`);
  const c = await post('ana', 'gsp-define', { gsp: 'good', define: { ...d.define, unit: '500 g bag', ref_value: 900, weight_kg: 0.5, size_cm: { height: 25, width: 15 }, expiry_days: '60' } });
  ok(c.source === 'check' && c.define.unit === '500 g bag' && c.define.expiry_days === 60 && c.define.size_cm.width === 15 && !c.define.size_cm.depth, 'the page’s edits come back in the normal form');
  const mk = await act('ana', 'produce', { def: { repo: 'goods', id: c.define.id }, units: 4, inputs: [{ holding: fresh.event._hash, units: 2 }], define: c.define });
  const cat = await get('ana', 'catalog');
  const pasta = cat.find(x => x.id === 'good_egg_pasta');
  ok(mk.applied && pasta?.defined?.by === ids.ana && pasta.group === 'Goods · Food' && pasta.raw.weight_kg === 0.5, `made: in the catalog the page reads, with who defined it (${mk.why})`);
  const st = await get('ana', 'state');
  ok(st.infra_requests?.some(x => x.name === 'pasta extruder' && x.sponsor === 'pool:global'), 'its machine: a request for the global pool');
  const s = await post('boris', 'gsp-define', { gsp: 'service', group: 'education', name: 'Beekeeping lesson', text: 'An afternoon at the hives.', no_llm: true });
  const rg = s.define ? await act('boris', 'gsp_register', { def: { repo: 'services', id: s.define.id }, units: 3, define: s.define }) : { why: s.error };
  ok(rg.applied && (await get('boris', 'catalog')).some(x => x.id === 'svc_beekeeping_lesson' && x.gsp === 'service'), `a new Service registered (${rg.why})`);
}
for (const s of Object.values(servers)) { s.closeAllConnections?.(); s.close(); }
fs.rmSync(tmp, { recursive: true, force: true });
if (fails) { console.log(`${fails}/${checks} station checks FAILED`); process.exit(1); }
console.log(`all station checks passed (${checks})`);
