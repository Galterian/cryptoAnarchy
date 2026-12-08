// Oracles for src/live.mjs over an in-memory bus: instant gossip of a new event, compare-then-pull catch-up of
// events a peer missed while offline, forged events dropped. Two real nodes (own HashGraph clones, own homes).
// → "all live checks passed".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openNode } from '../src/node.mjs';
import { startLive } from '../src/live.mjs';
import { makeEvent, eventHash } from '../src/events.mjs';
import { generateIdentity } from '../src/identity.mjs';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-live-'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// The in-memory "network": every attached peer gets every message except its own (like gossipsub emitSelf:false).
function memBus() {
  const peers = new Set();
  let online = true;
  return {
    setOnline: (v) => { online = v; },
    attach(onMessage) {
      const me = { onMessage };
      peers.add(me);
      return (k, p) => { if (!online) return; const copy = JSON.parse(JSON.stringify(p)); for (const o of peers) if (o !== me) setImmediate(() => o.onMessage(k, copy)); };
    },
  };
}

function mkNode(name) {
  const dir = path.join(tmp, name);
  process.env.CA_HASHGRAPH_DIR = path.join(dir, 'hg');
  process.env.CA_PROFILES_DIR = path.join(dir, 'profiles');
  const n = openNode({ home: path.join(dir, 'home'), root });
  delete process.env.CA_HASHGRAPH_DIR; delete process.env.CA_PROFILES_DIR;
  return n;
}

const A = mkNode('a'), B = mkNode('b');
const bus = memBus();
const la = await startLive(A, { bus, tiers: false, log: () => {} });
const lb = await startLive(B, { bus, tiers: false, log: () => {} });
A.attachLive(la); B.attachLive(lb);

const r1 = A.act('person_join', {}, { loc: { lat: 42.69, lon: 23.32, region: 'BG-22' } });
await sleep(50);
ok(B.state().events.some(e => e._hash === r1.event._hash), 'B got A\'s event by gossip at once');

// B goes offline, A keeps writing, B catches up by digest compare-then-pull (no re-gossip of the old events).
bus.setOnline(false);
const later = [];
for (let i = 0; i < 5; i++) later.push(A.act('wish', { def: { repo: 'goods', id: 'good_tomatoes_kg' }, units: i + 1 }).event._hash);
await sleep(50);
ok(!later.some(h => B.state().events.some(e => e._hash === h)), 'offline: B has none of the later events');
bus.setOnline(true);
// roots are advertised every 15 s in production; trigger now and let the 3 s tick fire the pull
const { createMapSync } = await import('../src/set-sync.mjs');
ok(typeof createMapSync === 'function', 'set-sync loaded');
la.publish({ ...JSON.parse(JSON.stringify(A.state().events.find(e => e._hash === later.at(-1)))) });   // a fresh advertise rides on publish
for (let i = 0; i < 40 && !later.every(h => B.state().events.some(e => e._hash === h)); i++) await sleep(250);
ok(later.every(h => B.state().events.some(e => e._hash === h)), `B pulled every missed event (${lb.stats().sync.gained} gained)`);

// A forged event (valid shape, wrong key) is dropped by the receiver.
const mallory = generateIdentity();
const forged = makeEvent({ type: 'person_join', signerIdentity: mallory, at: new Date().toISOString() });
const bad = { ...forged, body: { evil: true } };
const before = lb.stats().rejected;
bus.attach(() => {})('ev', bad);
await sleep(50);
ok(lb.stats().rejected > before && !B.state().events.some(e => eventHash(e) === eventHash(bad)), 'forged event rejected by the live tier');

await la.stop(); await lb.stop();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails}/${checks} live checks FAILED` : `all live checks passed (${checks})`);
process.exit(fails ? 1 : 0);
