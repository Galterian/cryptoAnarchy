// This device as an active Radicle node (user 2026-12-10: "me and my phone should be an active radicle node … we cannot
// afford the phones to get the whole radicle once it becomes Gigabytes, and that is why we are fetching only the needed
// stuff"). chaosD6's architecture: radicle-node runs in the app (godot/android/radicle-node, the CaRadicle plugin) with
// the person's own key, and the cryptoAnarchy node drives it through its token-guarded loopback bridge
// (<RAD_HOME>/bridge.json):
//   * the cryptoAnarchy repos are seeded with scope `followed`: the node replicates only the namespaces it follows —
//     the OCI seed (patient zero) and the carriers of my piece's branches (POST /follow), never the whole HashGraph;
//   * my own events go onto my ledger branch in my namespace, byte for byte what hashgraph-store.mjs appendEvents
//     writes (POST /append: signed refs, announced to the connected peers);
//   * what was replicated is read from the node's storage with the bundled git (local reads, no network);
//   * Door records (signed { id, nid, radicle: [host:port] }, carried by libp2p / Nostr / Gun, src/live.mjs) only find
//     the peers; the node then dials them (POST /connect), so phones and desktops sync with each other directly.
//
//   openBridge() → { nid, call(route, body) } | null          ledgerAppend(events, head) → the files + commit of an append
//   await publishOwn(bridge, { rid, me, events })               await storageSync({ bridge, rid, … }) (pieceSync's shape)
//   await radCli() → the same call(route, body) over a desktop's stock `rad` node (follow / connect / fetch / announce / status)
//   makeRadicleNode({ node, bridge, rids, demo }) → { status, tick, start, stop, door, onDoor }
// Two nodes that find each other's Doors connect (whichever can reach the other), follow each other, fetch from each
// other and announce to each other (user 2026-12-10: "they should rad seed and announce once discovered each other").
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalJson } from './canonical.mjs';
import { eventHash } from './events.mjs';
import { catBlobs } from './gitstore.mjs';
import { eventPath, branchFor } from './hashgraph-store.mjs';
import { signRecord, verifyRecord } from './identity.mjs';
import { OCI_SEED, OCI_HTTPD } from './radicle.mjs';

const ENV = globalThis.__caEnv ?? process.env;
export const radHome = () => ENV.RAD_HOME || path.join(os.homedir(), '.radicle');
export const DOOR_DOMAIN = 'cryptoanarchy-door/1';
const DOOR_TTL_MS = 60 * 60_000, DIAL_EVERY_MS = 10 * 60_000, MAX_DIALS = 16, RADICLE_PORT = 8776;

/** the running node's bridge (bridge.json appears once the node runs), or null */
export function openBridge(file = ENV.CA_RADICLE_BRIDGE || path.join(radHome(), 'bridge.json')) {
  let b;
  try { b = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (!b?.port || !b?.token) return null;
  async function call(route, body = {}) {
    const r = await fetch(`http://127.0.0.1:${b.port}/${route}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge-token': b.token }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(route === 'fetch' || route === 'append' ? 90_000 : 20_000),
    });
    const j = await r.json().catch(() => ({ ok: false, error: `http ${r.status}` }));
    if (!j.ok) throw new Error(`radicle ${route}: ${j.error}`);
    return j;
  }
  return { file, nid: b.nid, features: b.features || [], call };
}

const bare = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('_')));
const pretty = (e) => JSON.stringify(JSON.parse(canonicalJson(e)), null, 1) + '\n';

/** One append of my events (same author, seq order) on top of my branch's head.json — the same files and commit
 *  fields as hashgraph-store.mjs appendEvents, so a branch written either way reads the same. */
export function ledgerAppend(events, head = null) {
  const evs = events.map(bare), author = evs[0].author, last = evs[evs.length - 1];
  const files = {};
  for (const e of evs) { if (e.author !== author) throw new Error('ledgerAppend: one author per call'); files[eventPath(e)] = pretty(e); }
  const next = { author, seq: last.seq, hash: eventHash(last), at: last.at, count: (head?.count || 0) + evs.length };
  files['head.json'] = JSON.stringify(next, null, 1) + '\n';
  const types = [...new Set(evs.map(e => e.type))].join(',');
  return {
    ref: `refs/heads/${branchFor(author)}`, files, head: next,
    message: `[${author.slice(0, 16)}] ${evs.length === 1 ? `#${last.seq}` : `#${evs[0].seq}..#${last.seq}`} ${types}\n`,
    name: author.slice(0, 16), email: `${author.replace(/^group:/, 'group.')}@hashgraph.cryptoanarchy`, timestamp: Math.floor(Date.parse(last.at) / 1000),
  };
}

/** my events the branch in my namespace does not have yet, appended (a few hundred per commit) → { appended, oid } */
export async function publishOwn(bridge, { rid, me, events, seed = OCI_SEED, chunk = 400 }) {
  const r = await bridge.call('read', { rid, ref: `refs/heads/${branchFor(me)}`, path: 'head.json' });
  let head = null;
  try { head = r.content ? JSON.parse(r.content) : null; } catch { /* a broken head: start the count again */ }
  const todo = events.filter(e => e.author === me && (!head || e.seq > head.seq)).sort((a, b) => a.seq - b.seq);
  let oid = r.tip, appended = 0;
  for (let i = 0; i < todo.length; i += chunk) {
    const a = ledgerAppend(todo.slice(i, i + chunk), head);
    const res = await bridge.call('append', { rid, seed, ref: a.ref, files: a.files, name: a.name, email: a.email, timestamp: a.timestamp, message: a.message });
    oid = res.oid; head = a.head; appended += todo.slice(i, i + chunk).length;
  }
  return { appended, oid, seq: head?.seq ?? null };
}

/** my profile on my persons/<me> branch (profiles.mjs saveProfile's file) → { oid, unchanged } */
export async function publishProfile(bridge, { rid, profile, seed = OCI_SEED }) {
  return bridge.call('append', {
    rid, seed, ref: `refs/heads/persons/${profile.id}`, files: { 'profile.json': JSON.stringify(profile, null, 1) + '\n' },
    message: `profile ${profile.id} rev ${profile.rev}\n`, name: String(profile.signer).slice(0, 16), email: `${profile.signer}@profiles.cryptoanarchy`,
    timestamp: Math.floor(Date.parse(profile.updated_at || new Date().toISOString()) / 1000),
  });
}

/** who carries which branch, from the seed's radicle-httpd (JSON over HTTPS: no git needed) → Map(branch → [nid]) */
export async function seedCarriers(rid, base = ENV.CA_SEED_HTTPD || OCI_HTTPD) {
  const r = await fetch(`${String(base).replace(/\/+$/, '')}/api/v1/repos/${rid.startsWith('rad:') ? rid : `rad:${rid}`}/remotes`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`seed remotes: http ${r.status}`);
  const out = new Map();
  for (const rem of await r.json()) for (const b of Object.keys(rem.heads || {})) out.set(b, [...(out.get(b) || []), rem.id]);
  return out;
}

export const storageOf = (rid, home = radHome()) => path.join(home, 'storage', String(rid).replace(/^rad:/, ''));
const git = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });

/** the tips of some branches in every namespace of a storage repo → Map(branch → [{ nid, sha }]) */
function storageTips(dir, branches) {
  let out = '';
  try { out = git(dir, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/namespaces/']); } catch { return new Map(); }
  const tips = new Map();
  for (const line of out.split('\n').filter(Boolean)) {
    const [ref, sha] = line.split(' ');
    const m = ref.match(/^refs\/namespaces\/([^/]+)\/refs\/heads\/(.+)$/);
    if (m && branches.has(m[2])) tips.set(m[2], [...(tips.get(m[2]) || []), { nid: m[1], sha }]);
  }
  return tips;
}
/** the event files at a commit, filtered by the hashes wanted (the file name carries the first 16) → [event] */
function eventsAt(dir, sha, pre) {
  let ls = '';
  try { ls = git(dir, ['ls-tree', '-r', '-z', '--full-tree', sha, 'events']); } catch { return []; }
  const files = ls.split('\0').filter(Boolean).map(l => { const [meta, p] = l.split('\t'); const [, type, oid] = meta.split(' '); return { type, oid, p }; })
    .filter(x => x.type === 'blob' && x.p.endsWith('.json') && (!pre || pre.has(x.p.slice(-21, -5))));
  const blobs = catBlobs(dir, files.map(x => x.oid));
  return files.map(x => { try { return JSON.parse(blobs.get(x.oid).toString('utf8')); } catch { return null; } }).filter(Boolean);
}
function namedPeople(e) {
  const b = e.body || {}, out = [];
  for (const k of ['to', 'from', 'station', 'provider', 'courier', 'buyer', 'seller']) if (typeof b[k] === 'string' && /^z6Mk|^group:/.test(b[k])) out.push(b[k]);
  for (const l of [...(Array.isArray(b.legs) ? b.legs : []), ...(Array.isArray(b.items) ? b.items : [])]) for (const k of ['from', 'to']) if (typeof l?.[k] === 'string' && /^z6Mk/.test(l[k])) out.push(l[k]);
  return out;
}

/**
 * My piece through my own Radicle node (piece-sync.mjs pieceSync's result shape, for hashgraph-piece.mjs): the
 * branches of my piece's authors → their carriers (the seed's remotes) → followed → fetched from the seed (only the
 * followed namespaces come) → read from storage. A few rounds, each adding the people the last one found.
 */
export async function storageSync({ bridge, rid, me, branchOf = branchFor, seedAuthors = [], piece = null, only = null, rounds = 3, home = radHome(), seed = OCI_SEED, carriers: given = null, log = () => {} }) {
  const t0 = Date.now(), dir = storageOf(rid, home);
  const carriers = given || await seedCarriers(rid);
  const want = new Set([me, ...seedAuthors].filter(Boolean)), done = new Map(), events = new Map(), missing = [], followed = new Set();
  const pre = only ? new Set([...only].map(h => h.slice(0, 16))) : null;
  let fetched = 0, r = 0;
  for (; r < rounds; r++) {
    const todo = [...want].filter(a => !done.has(a));
    if (!todo.length) break;
    const plan = todo.map(a => ({ a, b: branchOf(a) })).filter(x => { if (x.b && carriers.has(x.b)) return true; done.set(x.a, null); missing.push(x.a); return false; });
    const nids = [...new Set(plan.flatMap(x => carriers.get(x.b)))].filter(n => n !== bridge.nid && n !== seed);
    if (nids.length) { const f = await bridge.call('follow', { follow: nids }); nids.forEach(n => followed.add(n)); fetched += f.followed; }
    await bridge.call('fetch', { rid, seed }).catch(e => log(`radicle node: fetch from the seed: ${e.message}`));
    const tips = fs.existsSync(dir) ? storageTips(dir, new Set(plan.map(x => x.b))) : new Map();
    for (const x of plan) {
      const tip = (tips.get(x.b) || [])[0];
      if (!tip) { done.set(x.a, null); missing.push(x.a); continue; }
      const evs = eventsAt(dir, tip.sha, x.a === me ? null : pre);
      done.set(x.a, { branch: x.b, namespace: tip.nid, sha: tip.sha, events: evs.length });
      for (const e of evs) { events.set(eventHash(e), e); for (const p of namedPeople(e)) want.add(p); }
    }
    if (piece) for (const a of piece([...events.values()])) want.add(a);
    log(`radicle node: round ${r + 1}: ${plan.length} branch${plan.length === 1 ? '' : 'es'}, ${followed.size} namespaces followed`);
  }
  let bytes = 0;
  try { for (const f of fs.readdirSync(path.join(dir, 'objects', 'pack'))) bytes += fs.statSync(path.join(dir, 'objects', 'pack', f)).size; } catch { /* loose objects only */ }
  const branches = [...done].filter(([, v]) => v).map(([author, v]) => ({ author, ...v }));
  return { dir, url: `radicle node ${bridge.nid}`, via: 'node', branches, missing, events: [...events.values()], fetched, followed: followed.size, bytes, rounds: r, remote_branches: carriers.size, ms: Date.now() - t0 };
}

// ---- Door records: where my node can be dialled (peer discovery only; the sync itself is Radicle's) ----

/** my addresses on the local networks (what a phone or desktop next to me can dial) */
export function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter(a => a && !a.internal && a.family === 'IPv4').map(a => a.address);
}
export function makeDoor(identity, nid, { addrs = lanAddresses(), port = RADICLE_PORT, at = new Date().toISOString() } = {}) {
  return signRecord(DOOR_DOMAIN, { id: identity.id, nid, radicle: addrs.map(a => `${a}:${port}`), at }, identity.privateKeyPem);
}
/** a Door I may dial: signed by its person, fresh, well-formed */
export function doorValid(d, now = Date.now()) {
  if (!d || typeof d.id !== 'string' || typeof d.nid !== 'string' || !/^z6Mk/.test(d.nid) || !Array.isArray(d.radicle)) return false;
  const age = now - Date.parse(d.at);
  if (!(age > -5 * 60_000 && age < DOOR_TTL_MS)) return false;
  return d.radicle.every(a => typeof a === 'string' && /^[\w.:[\]-]+:\d{1,5}$/.test(a)) && verifyRecord(DOOR_DOMAIN, d, d.id);
}

// ---- a desktop's stock `rad` node as a bridge (no append / read: its branches are pushed by `ca sync`) ----

const NID_RE = /^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$/, RID_RE = /^rad:z[1-9A-HJ-NP-Za-km-z]{20,60}$/, ADDR_RE = /^[\w.[\]:-]+:\d{1,5}$/;
/** `rad …` — CA_RAD_BIN's rad (the Windows app bundles rad.exe: tools/windows/desktop-entry.mjs); else in WSL when this runs
 *  on Windows (the desktop's Radicle lives there) */
function radRun(args, { timeout = 60_000 } = {}) {
  for (const a of args) if (!/^[\w.:@[\]/=-]+$/.test(a)) return Promise.reject(new Error(`rad: refusing argument ${a}`));
  const own = ENV.CA_RAD_BIN ? path.join(ENV.CA_RAD_BIN, process.platform === 'win32' ? 'rad.exe' : 'rad') : null;
  const [cmd, argv] = own ? [own, args] : process.platform === 'win32'
    ? ['wsl.exe', ['-d', ENV.CA_WSL_DISTRO || 'Ubuntu', '--', 'bash', '-lc', `PATH="$HOME/.radicle/bin:$PATH" rad ${args.join(' ')}`]]
    : ['rad', args];
  const env = own ? { ...process.env, PATH: `${ENV.CA_RAD_BIN}${path.delimiter}${process.env.PATH}` } : process.platform === 'win32' ? process.env : { ...process.env, PATH: `${path.join(os.homedir(), '.radicle', 'bin')}${path.delimiter}${process.env.PATH}` };
  const once = () => new Promise((resolve, reject) => execFile(cmd, argv, { env, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 1 << 24 },
    (err, stdout, stderr) => (err ? reject(Object.assign(new Error(String(stderr || err.message).trim().split('\n').pop()), { out: String(stdout || '').replace(/\0/g, '') })) : resolve(stdout))));
  // wsl.exe now and then fails to reach its service (Wsl/Service/WSAETIMEDOUT, a UTF-16 message on stdout): try again
  return (async () => {
    for (let i = 0; ; i++) {
      try { return await once(); } catch (e) { if (i >= 2 || !/WSAETIMEDOUT|connection attempt failed/i.test(e.out || '')) throw e; await new Promise(r => setTimeout(r, 1500)); }
    }
  })();
}
/** the sessions of `rad node status` (its table: Node ID, Address, ✓/✗/!/•) */
export function parseRadSessions(out) {
  const rows = [];
  for (const m of String(out).matchAll(/(z6Mk[1-9A-HJ-NP-Za-km-z]{40,50})\s+(\S+)\s+([✓✗!•])/g)) rows.push({ nid: m[1], addr: m[2], connected: m[3] === '✓' });
  return rows;
}
/** → a bridge over `rad` (null when no node runs) */
export async function radCli() {
  let nid;
  try { nid = (await radRun(['node', 'status', '--only', 'nid'], { timeout: 20_000 })).trim().split('\n').pop().trim(); } catch { return null; }
  if (!NID_RE.test(nid)) return null;
  const need = (ok, what) => { if (!ok) throw new Error(`radicle: bad ${what}`); };
  async function call(route, body = {}) {
    if (route === 'status') {
      const out = await radRun(['node', 'status'], { timeout: 20_000 });
      return { ok: true, nid, listen: /not configured to listen/.test(out) ? [] : ['0.0.0.0:8776'], sessions: parseRadSessions(out) };
    }
    if (route === 'follow') {
      let followed = 0;
      for (const n of body.follow || []) { need(NID_RE.test(n), 'nid'); if (n !== nid) { await radRun(['follow', n]); followed++; } }
      return { ok: true, followed, unfollowed: 0 };
    }
    if (route === 'connect') {
      need(NID_RE.test(body.nid) && ADDR_RE.test(body.addr), 'peer');
      try { await radRun(['node', 'connect', `${body.nid}@${body.addr}`, '--timeout', '15s'], { timeout: 30_000 }); return { ok: true, connected: true }; } catch (e) { return { ok: true, connected: false, reason: e.message }; }
    }
    // every sync names its peer: --seed <that NID> --replicas 1 (never the public routing table, the 2026-11-18 leak)
    if (route === 'fetch' || route === 'announce') {
      need(RID_RE.test(body.rid), 'rid');
      const peer = body.seed || OCI_SEED;
      need(NID_RE.test(peer), 'seed');
      await radRun(['sync', route === 'fetch' ? '--fetch' : '--announce', body.rid, '--seed', peer, '--replicas', '1', '--timeout', '30s'], { timeout: 90_000 });
      return { ok: true };
    }
    throw new Error(`radicle ${route}: not on a desktop node (its branches are pushed by ca sync)`);
  }
  return { file: null, nid, features: ['fetch', 'announce', 'follow', 'connect', 'status'], call, rad: true };
}

/**
 * The node's loop, every `everyMs`:
 *   * my new events (and my profile) appended to my branches — where the node can (the phone's bridge); never in the demo
 *     (demo people live only on demo-<name> branches);
 *   * every Door that arrived (libp2p / Nostr / Gun): connect (unless connected), follow that node, fetch each repo
 *     from it, announce mine to it — again every DIAL_EVERY_MS. My own other devices and my piece's people first, at
 *     most MAX_DIALS a round.
 * node.piecePeople() (optional) → the ids of my piece's people.
 */
export function makeRadicleNode({ node, bridge: getBridge = () => openBridge(), rids = {}, demo = false, everyMs = 60_000, log = console.log }) {
  let bridge = null, timer = null, running = false, last = null, error = null, status = null, profileRev = null;
  const doors = new Map(), synced = new Map(), peers = new Map();
  const ensure = async () => (bridge ||= await getBridge());
  const can = (f) => (bridge?.features || []).includes(f);
  const repoRids = () => [rids['cryptoAnarchy-HashGraph'], rids['cryptoAnarchy-Profiles'], rids['cryptoAnarchy-Infrastructure'], rids['cryptoAnarchy-Industry']].filter(Boolean);
  let reposAt = 0;
  // the Infrastructure / Industry directions and the branches of my GSPs (user 2026-12-13: "the phone app should have a
  // radicle git node … like the chaosD6 one"): their carriers followed, the repos fetched from the seed — only those.
  // The demo too: the directions are only read (its GSP branches stay in the node's home)
  async function syncRepos() {
    const want = new Map();   // rid → (branch) => wanted
    for (const r of ['Infrastructure', 'Industry']) { const rid = rids[`cryptoAnarchy-${r}`], top = `cryptoAnarchy-${r}/`; if (rid) want.set(rid, (b) => b.startsWith(top) && b.split('/').length === 3); }
    const mine = new Map();
    for (const b of (demo ? [] : node.gspBranches?.()) || []) { const rid = rids[b.split('/')[0]]; if (rid) (mine.get(rid) || mine.set(rid, new Set()).get(rid)).add(b); }
    for (const [rid, set] of mine) { const prev = want.get(rid); want.set(rid, (b) => set.has(b) || !!prev?.(b)); }
    let followed = 0, fetched = 0;
    for (const [rid, wanted] of want) {
      const carriers = await seedCarriers(rid).catch(() => new Map());
      const nids = [...new Set([...carriers].filter(([b]) => wanted(b)).flatMap(([, n]) => n))].filter(n => n !== bridge.nid && n !== OCI_SEED);
      if (nids.length) followed += (await bridge.call('follow', { follow: nids }).catch(() => ({ followed: 0 }))).followed || 0;
      if (await bridge.call('fetch', { rid, seed: OCI_SEED }).then(() => true, () => false)) fetched++;
    }
    return { repos: want.size, fetched, followed };
  }
  async function tick() {
    if (running) return { ok: false, error: 'busy' };
    running = true;
    try {
      if (!(await ensure())) return { ok: false, error: (error = 'the Radicle node is not running') };
      const me = node.identity.id, out = { at: new Date().toISOString() };
      if (!demo && can('append') && rids['cryptoAnarchy-HashGraph']) out.ledger = await publishOwn(bridge, { rid: rids['cryptoAnarchy-HashGraph'], me, events: node.state().events });
      const prof = demo || !can('append') ? null : node.myProfile?.();
      if (prof && prof.rev !== profileRev && rids['cryptoAnarchy-Profiles']) { out.profile = await publishProfile(bridge, { rid: rids['cryptoAnarchy-Profiles'], profile: prof }); profileRev = prof.rev; }
      status = await bridge.call('status').catch(() => status);
      if (Date.now() - reposAt > 30 * 60_000) { reposAt = Date.now(); out.repos = await syncRepos(); }
      out.peers = await syncDoors();
      if (out.ledger?.appended) log(`radicle node: ${out.ledger.appended} of my events on my branch → ${out.ledger.oid?.slice(0, 10)}`);
      last = out; error = null;
      return { ok: true, ...out };
    } catch (e) {
      error = e.message;
      if (/ECONNREFUSED|fetch failed/.test(e.message + (e.cause?.code || ''))) bridge = null;   // the node restarted: find it again
      return { ok: false, error };
    } finally { running = false; }
  }
  /** a Door's node: connected, followed, fetched from, announced to → { nid, id, addr, connected, fetched, announced } */
  async function syncPeer(d) {
    const connectedNow = new Set((status?.sessions || []).filter(s => s.connected).map(s => s.nid));
    let addr = connectedNow.has(d.nid) ? 'connected' : null;
    for (const a of addr ? [] : d.radicle) {
      const c = await bridge.call('connect', { nid: d.nid, addr: a }).catch(e => ({ connected: false, reason: e.message }));
      if (c.connected) { addr = a; break; }
    }
    const p = { nid: d.nid, id: d.id, addr, connected: !!addr, fetched: 0, announced: 0, at: new Date().toISOString() };
    if (addr) {
      await bridge.call('follow', { follow: [d.nid] }).catch(() => {});
      for (const rid of repoRids()) {
        if (await bridge.call('fetch', { rid, seed: d.nid }).then(() => true, () => false)) p.fetched++;
        if (await bridge.call('announce', { rid, seed: d.nid }).then(() => true, () => false)) p.announced++;
      }
      log(`radicle node: ${d.id === node.identity.id ? 'my other device' : d.id.slice(0, 12)} (${d.nid.slice(0, 12)}) at ${addr}: followed, ${p.fetched} fetched, ${p.announced} announced`);
    }
    peers.set(d.nid, p);
    return p;
  }
  async function syncDoors() {
    const people = new Set(node.piecePeople?.() || []), me = node.identity.id;
    const rank = (d) => (d.id === me ? 0 : people.has(d.id) ? 1 : 2);
    const due = [...doors.values()].filter(d => d.nid !== bridge.nid && Date.now() - (synced.get(d.nid) || 0) >= DIAL_EVERY_MS)
      .sort((a, b) => rank(a) - rank(b)).slice(0, MAX_DIALS);
    let n = 0;
    for (const d of due) { synced.set(d.nid, Date.now()); if ((await syncPeer(d)).connected) n++; }
    return n;
  }
  return {
    get bridge() { return bridge; },
    tick,
    start() { const t = () => (globalThis.__caTrace?.job ?? ((_, f) => f()))('radicle loop', tick); setTimeout(t, 1500).unref?.(); timer = setInterval(t, everyMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
    /** my Door, for the live tiers to carry (null until the node runs). CA_RADICLE_ADDRS: where it can really be dialled
     *  (a desktop whose node sits behind WSL's NAT: the Windows address with a port forward) */
    door: () => (bridge ? makeDoor(node.identity, bridge.nid, ENV.CA_RADICLE_ADDRS ? { addrs: String(ENV.CA_RADICLE_ADDRS).split(',').map(x => x.trim()).filter(Boolean) } : {}) : null),
    /** a Door the live tiers brought (my other devices' too: one person, several nodes) */
    onDoor(d) {
      if (!doorValid(d) || d.nid === bridge?.nid) return;
      const had = doors.get(d.nid);
      doors.set(d.nid, d);
      if (!had || had.radicle.join() !== d.radicle.join()) synced.delete(d.nid);   // new, or moved: sync at the next tick
    },
    status: () => ({ running: !!bridge, nid: bridge?.nid || null, kind: bridge ? (bridge.rad ? 'rad' : 'app') : null, demo, last, error,
      sessions: status?.sessions || [], listen: status?.listen || [], doors: doors.size, peers: [...peers.values()] }),
  };
}
