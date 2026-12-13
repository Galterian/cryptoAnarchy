// Oracles for demo peers (user 2026-12-09: "make trades between my phone and my desktop as different accounts … fully
// participant peers"): two nodes on one demo — the host (desktop: answers for the demo people) and a peer that plays
// its own demo person (the phone, --as phone). Their sandboxes sync both ways; a bad signature or a fork is refused; a
// peer never signs for the demo people; the host answers the phone's offers and acks its station swaps; the demo
// clock moves to the next month close and the package comes.   node tools/peer-check.mjs → "all peer checks passed"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { simulate } from './simulate.mjs';
import { openNode } from '../src/node.mjs';
import { startServer } from '../src/server.mjs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { makeEvent } from '../src/events.mjs';
import { identityFromSeed } from '../src/identity.mjs';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };

const d = simulate({ persons: 14, days: 46, seed: 3, players: ['phone'] });
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `ca-peer-${n}-`));
const base = { events: d.events, profiles: d.profiles, rules: d.rules, keySeed: d.key_seed, players: d.players };
const host = openNode({ ...base, home: tmp('host') });
const phone = openNode({ ...base, home: tmp('phone'), as: 'phone', answers: false });
const phoneId = d.profiles.find(p => p.handle === 'phone').id;
const sync = () => { const a = host.peerReceive(phone.peerEvents(0).events); const b = phone.peerReceive(host.peerEvents(0, { all: true }).events); return { a, b }; };

ok(phone.selfId() === phoneId && d.players.includes(phoneId) && host.selfId() === host.identity.id, 'the phone plays its own demo person; the host plays its node');
const S0 = phone.state().S;
ok(S0.persons.get(phoneId)?.start_paid && [...S0.holdings.values()].some(h => (h.owners.get(phoneId) || 0) > 0), 'the phone’s person is a member with vouchers, like everyone');

// a peer never signs for the demo people; the host may
const other = d.profiles.find(p => !d.players.includes(p.id)).id;
let refused = '';
try { phone.actAs(other); } catch (e) { refused = e.message; }
ok(/plays only its own person/.test(refused), `the phone cannot sign as a demo person (${refused})`);
host.actAs(null);

// the phone acts; the host gets it, and the host's acts reach the phone
const w1 = phone.act('wish', { def: { repo: 'goods', id: 'good_honey_jar' }, units: 2 });
const w2 = host.act('wish', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 1 });
const s1 = sync();
ok(w1.applied && s1.a.added >= 1 && host.state().S.wishes.get(phoneId)?.has('good_honey_jar'), `the phone’s wish is on the host (${s1.a.added} added)`);
ok(phone.state().S.wishes.get(host.identity.id)?.has('good_bread_loaf') || phone.state().events.some(e => e._hash === w2.event._hash), 'the host’s event is on the phone');
ok(sync().a.added === 0, 'nothing twice');

// a tampered event and a fork are refused
const tampered = { ...w1.event, body: { ...w1.event.body, units: 9 } }; delete tampered._hash;
const r1 = host.peerReceive([tampered]);
ok(r1.added === 0 && r1.refused[0]?.why === 'bad signature', 'a tampered event is refused');
// a second event at the phone's last seq, signed with the phone person's key (the host derives it): a fork
const last = host.state().events.filter(e => e.author === phoneId).sort((a, b) => a.seq - b.seq).at(-1);
const prev = host.state().events.filter(e => e.author === phoneId && e.seq === last.seq - 1)[0];
const { _hash, ...prevPlain } = prev || {};
const twin = makeEvent({ type: 'wish', body: { def: { repo: 'goods', id: 'good_eggs_dozen' }, units: 3 }, author: phoneId, signerIdentity: identityFromSeed(crypto.createHash('sha256').update(`${d.key_seed}:phone`).digest()), prev: prev ? prevPlain : null, at: last.at });
const r2 = host.peerReceive([twin]);
ok(r2.added === 0 && /fork/.test(r2.refused[0]?.why || ''), `a second event at the same seq is a fork: refused (${r2.refused[0]?.why})`);

// the phone offers what it holds; the host answers for the demo people (or says it is unfair)
const S1 = phone.state().S;
const mine = [...S1.holdings.values()].find(h => (h.owners.get(phoneId) || 0) > 0 && !h.obligation && (h.gsp !== 'good' || h.minted) && h.gsp !== 'promise');
const off = phone.act('offer', { holding: mine.id, units: 1, price: 0 });   // a gift: the nearest member takes it
ok(off.applied && !off.answered, 'the phone does not answer its own offer (the host does)');
const s2 = sync();
const took = host.state().S.offers.get(off.event._hash);
ok(s2.a.answered >= 1 && took && !took.open && phone.state().S.offers.get(off.event._hash)?.open === false, `the host’s demo person took the phone’s gift; the phone sees it (${s2.a.answered})`);

// a swap at a public station: the host acks it with the station's key
const st = host.state().events.find(e => e.type === 'station_ack' || e.type === 'station_stock');   // a station: it scanned, or it keeps a shelf
const S2 = phone.state().S;
// a demo person (on the host) offers a good for tomatoes; the phone swaps its tomatoes for it at a public station
const val = (id) => S2.market.get(id)?.value || 0;
// a pair whose 1 : k swap is within the barter tolerance (the pool's many kinds move the market values)
const fits = (g, t) => { const k = Math.max(1, Math.round(val(g.def.id) / val(t.def.id))); return k <= (t.owners.get(phoneId) || 0) && Math.abs(k * val(t.def.id) - val(g.def.id)) <= 0.05 * Math.max(k * val(t.def.id), val(g.def.id)); };
const toms = [...S2.holdings.values()].filter(h => (h.owners.get(phoneId) || 0) >= 2 && !h.obligation && h.gsp === 'good' && h.minted && val(h.def.id) > 0);
// free units only: what an open offer of theirs holds is not theirs to swap
const offered = (h, id) => [...S2.offers.values()].filter(o => o.open && o.holding === h.id && o.seller === id).reduce((a, o) => a + o.units_left, 0);
const sellers = d.profiles.map(p => p.id).filter(id => !d.players.includes(id)).flatMap(id => [...S2.holdings.values()].filter(h => (h.owners.get(id) || 0) - offered(h, id) >= 1 && h.gsp === 'good' && h.minted && !h.obligation && val(h.def.id) > 0).map(h => ({ id, h })));
let tom = null, seller = null;
for (const t of toms) { seller = sellers.find(x => x.h.def.id !== t.def.id && fits(x.h, t)); if (seller) { tom = t; break; } }
ok(!!st && !!tom && !!seller, 'the demo has a station, the phone has goods, someone has another good');
if (tom && seller && st) {
  const k = Math.max(1, Math.round(val(seller.h.def.id) / val(tom.def.id)));
  host.actAs(seller.id);
  const o = host.act('offer', { holding: seller.h.id, units: 1, to: phoneId, want: [{ def: { repo: tom.def.repo, id: tom.def.id }, units: k }] });   // to the phone: no demo person takes it first
  host.actAs(null);
  sync();
  const sw = phone.act('swap', { give: [{ holding: tom.id, units: Math.min(k, tom.owners.get(phoneId)) }], want: [{ def: { repo: seller.h.def.repo, id: seller.h.def.id }, units: 1 }], station: 'any' });
  sync();
  ok(phone.state().S.pending_swaps.get(sw.event._hash)?.status === 'pending' && !host.state().events.some(e => e.type === 'station_ack' && e.body.swap === sw.event._hash), 'signing alone moves nothing: the swap waits for the station to scan it');
  // the page's "Test: Scan Done" button: POST /api/sandbox/scan-done (user 2026-12-10: "not done: st is not defined")
  const srv = await startServer(phone, { port: 0, host: '127.0.0.1' });
  if (!srv.listening) await new Promise(r => srv.once('listening', r));
  const done = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/sandbox/scan-done`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hash: sw.event._hash }) })).json();
  srv.close();
  ok(done.by && !done.error && done.swap, `Test: Scan Done over HTTP: the station acks it (${done.error || done.why || done.name})`);
  const s3 = sync();
  const ack = host.state().events.find(e => e.type === 'station_ack' && e.body.swap === sw.event._hash);
  ok(o.applied && sw.applied && done.by && ack && phone.state().events.some(e => e._hash === ack._hash) && s3 && phone.state().S.pending_swaps.get(sw.event._hash)?.status !== 'pending', `a swap at a public station: the host acks it with the station's key; the phone sees it done (${o.why || sw.why || (ack ? 'acked' : 'no ack')})`);
}

// the demo clock: the next month close → the phone gets its monthly package
const before = (phone.state().S.package_log || []).filter(x => x.person === phoneId).length;
const adv = phone.advance({ to: 'next_month' });
sync();
const after = (phone.state().S.package_log || []).filter(x => x.person === phoneId).length;
ok(adv.applied && after === before + 1 && (host.state().S.package_log || []).filter(x => x.person === phoneId).length === after, `jump to the next month close: the package comes, on both nodes (${before} → ${after})`);

// a demo person's profile edit: signed by them, seen at once, in memory only (user 2026-12-09: "revision 1 is done but I
// see no changes")
{
  const refs = () => { try { return execFileSync('git', ['-C', phone.repos.profiles, 'for-each-ref', '--format=%(refname) %(objectname)'], { encoding: 'utf8' }); } catch { return ''; } };
  const refs0 = refs(), pid = phone.selfId(), before = phone.state().profiles.get(pid);
  const r = phone.saveMyProfile({ display_name: 'Phone Tester', interests: ['skateboards'] });
  const after = phone.state().profiles.get(pid);
  ok(r.sandbox && r.id === pid && r.rev === (before?.rev || 0) + 1 && after?.display_name === 'Phone Tester' && after.interests[0] === 'skateboards',
    `a demo profile edit shows at once (rev ${before?.rev} → ${after?.rev}, ${after?.display_name})`);
  ok(refs() === refs0, 'a demo profile edit never commits to the Profiles repo on disk');
}
// every sandbox act reaches Radicle (user 2026-12-10: "Each state change … should have a corresponding commit in
// radicle"): it is saved, published for the people it touched, then no longer unpublished; a restart loads it back
{
  const file = path.join(tmp('sbx'), 'sandbox-events.json'), calls = [];
  const publishDemo = async (demo, handles) => { calls.push({ n: demo.events.length, handles }); return { ok: true }; };
  const a = openNode({ ...base, home: tmp('pub'), as: 'phone', answers: false, sandboxFile: file, publishDemo });
  const pid = a.selfId(), d0 = a.state().S.holdings;
  const hh = [...d0.values()].find(h => (h.owners.get(pid) || 0) > 0 && !h.obligation && h.gsp === 'good' && h.minted);
  const w = a.act('wish', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 2 });
  ok(w.applied && a.isSandbox(w.event._hash), 'a new sandbox act is not on Radicle yet');
  await new Promise(r => setTimeout(r, 9000));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(calls.length >= 1 && calls[0].handles.includes('phone') && calls[0].n === base.events.length + 1, `published for the people it touched (${JSON.stringify(calls.map(c => c.handles))})`);
  ok(!a.isSandbox(w.event._hash) && saved.events.length === 1 && saved.published.length === 1, 'then it is on Radicle (its links work) and saved as published');
  const b = openNode({ ...base, home: tmp('pub2'), as: 'phone', answers: false, sandboxFile: file });
  ok(b.state().events.length === base.events.length + 1 && b.state().S.wishes.get(pid)?.get('good_bread_loaf')?.units === 2 && !b.isSandbox(w.event._hash), 'a restart loads the saved sandbox back');
  ok(!!hh, 'the phone has goods');
}
console.log(fails ? `${fails}/${checks} peer checks FAILED` : `all peer checks passed (${checks})`);
process.exit(fails ? 1 : 0);
