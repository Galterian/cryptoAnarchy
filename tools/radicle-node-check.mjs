#!/usr/bin/env node
// This device as an active Radicle node (src/radicle-node.mjs, user 2026-12-10 "me and my phone should be an active
// radicle node … fetching only the needed stuff"): my events reach my branch byte for byte as appendEvents writes them,
// only my piece's carriers are followed (so only their namespaces are replicated), Doors are signed and only those of
// my piece's people are dialled, the demo publishes nothing. The bridge is played by an in-process fake over real git.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { simulate } from './simulate.mjs';
import { appendEvents, branchFor } from '../src/hashgraph-store.mjs';
import { commitFiles, ensureRepo, readTree } from '../src/gitstore.mjs';
import { eventHash } from '../src/events.mjs';
import { identityFromSeed } from '../src/identity.mjs';
import { ledgerAppend, publishOwn, storageSync, storageOf, makeDoor, doorValid, makeRadicleNode, parseRadSessions } from '../src/radicle-node.mjs';
import { openNode } from '../src/node.mjs';
import { pieceOf } from '../src/hashgraph-share.mjs';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `ca-rn-${n}-`));
const git = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
const RID = 'rad:zNEavLHkv46nHkbVnAk1asJNkMcb';

// the phone's boot seeds the published repos
{
  const rids = JSON.parse(fs.readFileSync(new URL('./publish/rids.json', import.meta.url), 'utf8'));
  const gd = fs.readFileSync(new URL('../godot/scripts/EmbeddedNode.gd', import.meta.url), 'utf8');
  const seeded = gd.match(/RADICLE_RIDS := "([^"]+)"/)?.[1]?.split(',') || [];
  const SEEDED = ["cryptoAnarchy-HashGraph","cryptoAnarchy-Profiles","cryptoAnarchy-Infrastructure","cryptoAnarchy-Industry","cryptoAnarchy-Goods","cryptoAnarchy-Services","cryptoAnarchy-Projects"];
  ok(seeded.length === SEEDED.length && SEEDED.every((k, i) => seeded[i] === rids[k]), 'the phone seeds HashGraph, Profiles, the directions\' repos and the GSP repos (tools/publish/rids.json)');
  const tpl = JSON.parse(fs.readFileSync(new URL('../godot/android/plugins/ca_radicle/src/main/assets/radicle/config.template.json', import.meta.url), 'utf8'));
  ok(tpl.node.peers.type === 'static' && tpl.node.seedingPolicy.default === 'block' && tpl.node.relay === 'never', 'static peers, block by default, no relaying (the 2026-11-18 privacy leak)');
  ok(tpl.node.connect.every(c => c.startsWith('z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT@')), 'it dials the OCI seed (patient zero)');
}

const d = simulate({ persons: 20, days: 30, seed: 5, players: ['phone'] });
const byAuthor = new Map();
for (const e of d.events) (byAuthor.get(e.author) || byAuthor.set(e.author, []).get(e.author)).push(e);
for (const evs of byAuthor.values()) evs.sort((a, b) => a.seq - b.seq);

// a fake bridge over a real git repo: /read and /append like the Rust node (our namespace = the plain branches here)
function fakeBridge(dir, nid, { seedRepo = null, storage = null } = {}) {
  ensureRepo(dir, { bare: true });
  const calls = [], sent = [], follows = new Set();
  return {
    nid, calls, sent, follows, features: ['append', 'read', 'fetch', 'announce', 'follow', 'connect', 'status'],
    async call(route, body = {}) {
      calls.push(route); sent.push({ route, body });
      if (route === 'read') {
        const ref = body.ref.replace(/^refs\/heads\//, '');
        const tip = (() => { try { return git(dir, ['rev-parse', '--verify', '-q', `refs/heads/${ref}`]); } catch { return null; } })();
        const b = tip ? readTree(dir, `refs/heads/${ref}`, body.path).get(body.path) : null;
        return { ok: true, tip, content: b ? b.toString('utf8') : null };
      }
      if (route === 'append') {
        if (!body.ref.startsWith(`refs/heads/ledger/persons/${nid}`)) throw new Error(`radicle append: refusing ${body.ref}`);
        const oid = commitFiles(dir, body.ref.replace(/^refs\/heads\//, ''), body.files, { message: body.message.trimEnd(), name: body.name, email: body.email, date: new Date(body.timestamp * 1000).toISOString() });
        return { ok: true, oid, unchanged: false };
      }
      if (route === 'follow') { let n = 0; for (const x of body.follow || []) if (!follows.has(x)) { follows.add(x); n++; } return { ok: true, followed: n, unfollowed: 0 }; }
      if (route === 'fetch' && !storage) return { ok: true, updated: 0 };
      if (route === 'fetch') {   // a followed-scope fetch: only the followed namespaces come (and mine, written by my appends)
        ensureRepo(storage, { bare: true });
        for (const x of [...follows, nid]) git(storage, ['fetch', '-q', seedRepo, `+refs/heads/ledger/persons/${x}:refs/namespaces/${x}/refs/heads/ledger/persons/${x}`]);
        return { ok: true, updated: follows.size };
      }
      if (route === 'connect') return { ok: true, connected: !String(body.addr).startsWith('10.') };
      if (route === 'announce') return { ok: true, announced: body.rid };
      if (route === 'status') return { ok: true, nid, listen: ['0.0.0.0:8776'], sessions: [] };
      throw new Error(`radicle ${route}: unknown`);
    },
  };
}

// my events through the bridge = the same files and tree as appendEvents
{
  const [me, evs] = [...byAuthor].find(([, v]) => v.length > 30);
  const ref = tmp('ref'); appendEvents(ref, evs.slice(0, 20), { verify: false }); appendEvents(ref, evs.slice(20), { verify: false });
  const viaBridge = tmp('br'), b = fakeBridge(viaBridge, me);
  const r1 = await publishOwn(b, { rid: RID, me, events: [...evs.slice(0, 20), ...d.events.filter(e => e.author !== me).slice(0, 5)] });
  ok(r1.appended === 20 && r1.seq === evs[19].seq, `only my events, all of them (${r1.appended})`);
  const r2 = await publishOwn(b, { rid: RID, me, events: evs, chunk: 7 });
  ok(r2.appended === evs.length - 20 && b.calls.filter(c => c === 'append').length === 1 + Math.ceil((evs.length - 20) / 7), 'then only the new ones, a few per commit');
  const files = (dir) => new Map([...readTree(dir, `refs/heads/${branchFor(me)}`, '')].map(([p, buf]) => [p, buf.toString('utf8')]));
  const fa = files(viaBridge), fb = files(ref);
  ok(fa.size === fb.size && [...fb].every(([p, c]) => fa.get(p) === c), `byte for byte what appendEvents writes (${fb.size} files, head.json included)`);
  const r3 = await publishOwn(b, { rid: RID, me, events: evs });
  ok(r3.appended === 0, 'nothing new: nothing appended');
  const a = ledgerAppend([{ ...evs[0], _hash: 'x' }]);
  ok(!Object.values(a.files)[0].includes('_hash') && a.ref === `refs/heads/ledger/persons/${me}` && a.message.endsWith('\n'), 'local fields are not published');
}

// my piece through my node: only its carriers followed, only their namespaces in storage
{
  const seedRepo = tmp('seed');
  for (const evs of byAuthor.values()) appendEvents(seedRepo, evs, { verify: false });
  const node = openNode({ events: d.events, profiles: d.profiles, rules: d.rules, keySeed: d.key_seed, players: d.players, home: tmp('n'), as: 'phone', answers: false });
  const me = node.selfId(), p = pieceOf(node.state(), me);
  const hashes = [...p.own, ...p.linked, ...p.vouchers, ...p.partners];
  const authors = [...new Set(hashes.map(h => p.byHash.get(h)?.author).filter(Boolean))];
  const radHome = tmp('rad'), storage = storageOf(RID, radHome);
  const b = fakeBridge(tmp('own'), me, { seedRepo, storage });
  const carriers = new Map([...byAuthor.keys()].map(a => [branchFor(a), [a]]));   // each person carries their own branch
  const r = await storageSync({ bridge: b, rid: RID, me, seedAuthors: authors, only: new Set(hashes), rounds: 1, home: radHome, carriers });
  const got = new Set(r.events.map(eventHash));
  const lost = hashes.filter(h => !got.has(h)); if (lost.length) console.log('missing', lost.length, [...new Set(lost.map(h => p.byHash.get(h)?.author))]);
  ok(!lost.length, `every event of my piece came through my node (${hashes.length})`);
  ok(r.via === 'node' && r.followed === b.follows.size && !b.follows.has(me), `the carriers followed, not me (${r.followed})`);
  const ns = new Set(git(storage, ['for-each-ref', '--format=%(refname)', 'refs/namespaces/']).split('\n').filter(Boolean).map(x => x.split('/')[2]));
  ok([...ns].every(n => n === me || b.follows.has(n)) && ns.size <= authors.length && ns.size < byAuthor.size, `storage holds only the followed namespaces and mine (${ns.size} of ${byAuthor.size} people)`);
  ok(r.events.every(e => e.author === me || got.has(eventHash(e)) && hashes.includes(eventHash(e))), 'of the others, only the piece’s events are read');
}

// Doors: signed, fresh, well-formed
{
  const a = identityFromSeed(Buffer.alloc(32, 7)), x = identityFromSeed(Buffer.alloc(32, 9));
  const door = makeDoor(a, 'z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT', { addrs: ['192.168.1.20'] });
  ok(doorValid(door) && door.radicle[0] === '192.168.1.20:8776', 'my Door: signed, with my node’s address');
  ok(!doorValid({ ...door, radicle: ['10.0.0.1:8776'] }), 'a changed address fails the signature');
  ok(!doorValid({ ...door, id: x.id }), 'nobody else’s Door can be made of it');
  ok(!doorValid(makeDoor(a, door.nid, { addrs: ['192.168.1.20'], at: new Date(Date.now() - 2 * 3600_000).toISOString() })), 'a stale Door is not dialled');

  // the loop (user 2026-12-10: "they should rad seed and announce once discovered each other"): every Door's node is
  // connected, followed, fetched from and announced to — my own other device first, then my piece's people
  const b = fakeBridge(tmp('loop'), 'z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp');
  const near = identityFromSeed(Buffer.alloc(32, 11)), far = identityFromSeed(Buffer.alloc(32, 12));
  const fakeNode = { identity: a, state: () => ({ events: [] }), myProfile: () => null, piecePeople: () => [near.id] };
  const rids = { 'cryptoAnarchy-HashGraph': RID, 'cryptoAnarchy-Profiles': 'rad:z2MHRZGtvjKb63fWWWNwUa3PMbr1Z' };
  const rn = makeRadicleNode({ node: fakeNode, bridge: () => b, rids, demo: true, log: () => {} });
  const PHONE = 'z6MkrZ6R5hTVu6eMyYiFfnZsxqzkPqESpJXEgdDU7Mmga9MY', FAR = 'z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK', MINE = 'z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH';
  await rn.tick();   // finds the node
  rn.onDoor(makeDoor(far, FAR, { addrs: ['10.0.0.40', '192.168.1.40'] }));
  rn.onDoor(makeDoor(near, PHONE, { addrs: ['192.168.1.30'] }));
  rn.onDoor(makeDoor(a, MINE, { addrs: ['192.168.1.50'] }));   // my other device: same person, another node
  rn.onDoor({ ...makeDoor(far, FAR), radicle: ['6.6.6.6:8776'] });
  rn.onDoor(makeDoor(a, b.nid, { addrs: ['192.168.1.99'] }));   // my own Door, echoed back
  b.sent.length = 0;
  const t = await rn.tick();
  const conn = b.sent.filter(x => x.route === 'connect').map(x => x.body.nid);
  ok(t.ok && t.peers === 3 && [...new Set(conn)].join() === [MINE, PHONE, FAR].join(), 'every Door’s node is connected: my other device, then my piece’s people, then the others');
  ok(b.sent.filter(x => x.route === 'connect' && x.body.nid === FAR).map(x => x.body.addr).join() === '10.0.0.40:8776,192.168.1.40:8776', 'an address that does not answer: the next one of the Door');
  for (const n of [MINE, PHONE, FAR]) {
    const after = b.sent.filter(x => x.body.seed === n || x.body.nid === n || x.body.follow?.includes(n)).map(x => x.route);
    ok(after.join() === 'connect,follow,fetch,announce,fetch,announce'.replace(/^connect,connect/, 'connect') || after.join() === 'connect,connect,follow,fetch,announce,fetch,announce', `${n.slice(0, 10)}: connected, followed, each repo fetched from it and announced to it (${after.join(' ')})`);
  }
  ok(!b.sent.some(x => x.body.nid === b.nid || x.body.seed === b.nid), 'my own Door is not dialled');
  ok(!b.calls.includes('append') && !b.calls.includes('read') && rn.status().demo, 'the demo publishes nothing (demo people only on demo-<name> branches)');
  ok(rn.status().doors === 3 && rn.status().peers.every(p => p.connected && p.fetched === 2 && p.announced === 2) && rn.door()?.nid === b.nid, 'a forged Door is dropped; the peers are listed; my own Door is ready for the live tiers');
  b.sent.length = 0;
  await rn.tick();
  ok(!b.sent.some(x => x.route === 'connect' || x.route === 'fetch'), 'synced peers wait for the next round (10 min)');
  rn.onDoor(makeDoor(near, PHONE, { addrs: ['192.168.1.31'] }));
  await rn.tick();
  ok(b.sent.filter(x => x.route === 'connect').map(x => x.body.addr).join() === '192.168.1.31:8776', 'a Door that moved: synced again at once');

  // a desktop's `rad node status`
  const st = parseRadSessions('│ z6MktPgLsgsww5zavvM4UownrwhFK2AkwZLjnzDPbhngbJWC   radicle-seed.b4mad.industries:8776   ✓   ↗   36.93 minute(s) │\n│ z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT   92-5-138-121.sslip.io:8776           ✗   ↗   35.72 minute(s) │');
  ok(st.length === 2 && st[0].connected && !st[1].connected && st[1].addr === '92-5-138-121.sslip.io:8776', 'the desktop rad node’s sessions are read');
}

// the Windows app bundles rad.exe (user 2026-12-15: the MSI, tools/windows/desktop-entry.mjs): CA_RAD_BIN's rad is run
// itself, not through WSL — here a fake rad that answers `node status --only nid` and logs what it was asked
if (process.platform !== 'win32') {
  const { radCli } = await import('../src/radicle-node.mjs');
  const bin = tmp('radbin'), log = path.join(bin, 'asked.log'), NID = 'z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT';
  fs.writeFileSync(path.join(bin, 'rad'), `#!/bin/sh\necho "$*" >> '${log}'\n[ "$1 $2" = "node status" ] && echo ${NID}\nexit 0\n`, { mode: 0o755 });
  const was = process.env.CA_RAD_BIN;
  process.env.CA_RAD_BIN = bin;
  try {
    const b = await radCli();
    ok(b?.nid === NID, `CA_RAD_BIN: the bundled rad answers (${b?.nid})`);
    await b?.call('follow', { follow: ['z6MkwQ1jvUAUqtomPqNKQPdw45HKegDn6c85mnFXSG2bVRhr'] });
    ok(/^follow z6MkwQ1j/m.test(fs.readFileSync(log, 'utf8')), 'CA_RAD_BIN: follow goes to the bundled rad');
  } finally { if (was === undefined) delete process.env.CA_RAD_BIN; else process.env.CA_RAD_BIN = was; }
}

console.log(fails ? `${fails}/${checks} radicle-node checks FAILED` : `all radicle-node checks passed (${checks})`);
process.exit(fails ? 1 : 0);
