// Selective sync: fetch only my piece of the HashGraph from Radicle (user 2026-12-10: "use the radicle git clone with
// --single-branch --depth 1 as much as you can … a node could then fetch selectively: its piece"). Every person's
// ledger is one branch whose tree holds all their events (hashgraph-store.mjs: events/<month>/<seq>-<hash>.json), so
// the tip of a branch at depth 1 is that person's whole ledger — no history needed.
//   * one local bare repo, <home>/piece-sync/hashgraph.git, holding only the branches I need, shallow (depth 1)
//   * the seed's git over HTTPS (radicle-httpd: <OCI_HTTPD>/<rid>.git, namespaced refs), one `git ls-remote` to see
//     the tips, one `git fetch --depth 1 --no-tags <url> <ref>:<local> …` for the branches that changed
//   * whose branches: me and the authors I am told (the stored piece, or in the demo the exact authors of my piece),
//     then the people the fetched events name (whom I gave to, the stations) and what `piece(events)` finds — a few
//     rounds, each adding the people the last one found
//   await pieceSync({ home, url, me, branchOf, seedAuthors, piece, rounds }) → { branches, events, fetched, bytes, ms, rounds }
//   await lsRemote(url) → [{ sha, ref, namespace, branch }]        readBranch(dir, local) → [event]
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { catBlobs } from './gitstore.mjs';
import { eventHash } from './events.mjs';
import { OCI_HTTPD } from './radicle.mjs';

const ENV = globalThis.__caEnv ?? process.env;
/** the seed's HTTPS git of a repo (radicle-httpd) */
export const seedGitUrl = (rid, base = ENV.CA_SEED_HTTPD || OCI_HTTPD) => `${String(base).replace(/\/+$/, '')}/${String(rid).replace(/^rad:/, '')}.git`;
export const ledgerBranch = (author) => (String(author).startsWith('group:') ? `ledger/groups/${String(author).slice(6)}` : `ledger/persons/${author}`);

// git over HTTPS through a corporate proxy: on Windows the system store (schannel) knows the proxy's root; elsewhere
// the PEM Node is given (NODE_EXTRA_CA_CERTS, or CA_GIT_CAINFO) is tried when the default bundle fails
async function gitRun(args, { cwd } = {}) {
  const base = process.platform === 'win32' && /^https?:/.test(args.find(a => /:\/\//.test(a)) || '') ? ['-c', 'http.sslBackend=schannel'] : [];
  const run = (env = {}) => new Promise((resolve, reject) => execFile('git', [...base, ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env }, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120_000, windowsHide: true },
    (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr })) : resolve(stdout))));
  try { return await run(); } catch (e) {
    let err = e;
    const ca = ENV.CA_GIT_CAINFO || ENV.NODE_EXTRA_CA_CERTS;
    if (process.platform !== 'win32' && ca && /SSL|certificate/i.test(String(e.stderr || e.message))) { try { return await run({ GIT_SSL_CAINFO: ca }); } catch (e2) { err = e2; } }
    throw new Error(String(err.stderr || err.message).trim().split('\n').pop());
  }
}

/** the branch tips a remote has: plain heads and Radicle namespaced heads */
export async function lsRemote(url) {
  const out = await gitRun(['ls-remote', url]);
  const rows = [];
  for (const line of out.split('\n').filter(Boolean)) {
    const [sha, ref] = line.split('\t');
    const m = ref.match(/^refs\/namespaces\/([^/]+)\/refs\/heads\/(.+)$/) || ref.match(/^refs\/heads\/(.+)$/);
    if (!m) continue;
    rows.push(ref.startsWith('refs/namespaces/') ? { sha, ref, namespace: m[1], branch: m[2] } : { sha, ref, namespace: null, branch: m[1] });
  }
  return rows;
}

const localRef = (branch, ns) => `refs/heads/piece/${ns ? `${ns}/` : ''}${branch}`;

/** the event files of a branch tip: [{ oid, p }] — one ls-tree per new tip, kept in <dir>/piece-index.json by commit */
function filesOf(dir, local, sha, index) {
  if (index.tips[sha]) return index.tips[sha];
  let ls = '';
  try { ls = execFileSync('git', ['ls-tree', '-r', '-z', '--full-tree', local, 'events'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 }); } catch { return []; }
  const files = ls.split('\0').filter(Boolean).map(l => { const [meta, p] = l.split('\t'); const [, type, oid] = meta.split(' '); return { type, oid, p }; })
    .filter(x => x.type === 'blob' && x.p.endsWith('.json')).map(({ oid, p }) => ({ oid, p }));
  index.tips[sha] = files; index.dirty = true;
  return files;
}
const loadIndex = (dir) => { try { return { tips: JSON.parse(fs.readFileSync(path.join(dir, 'piece-index.json'), 'utf8')).tips || {}, dirty: false }; } catch { return { tips: {}, dirty: false }; } };
function saveIndex(dir, index, keep) {
  if (!index.dirty) return;
  const tips = Object.fromEntries(Object.entries(index.tips).filter(([sha]) => keep.has(sha)));
  fs.writeFileSync(path.join(dir, 'piece-index.json'), JSON.stringify({ tips }));
}
const localTips = (dir) => {
  let out = '';
  try { out = execFileSync('git', ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/piece/'], { cwd: dir, encoding: 'utf8' }); } catch { /* none */ }
  return new Map(out.split('\n').filter(Boolean).map(l => l.split(' ')));
};
/** the events in some files of the repo, with one `git cat-file --batch` — one per file, null for a broken one */
function readFiles(dir, files) {
  const blobs = catBlobs(dir, files.map(x => x.oid));
  return files.map(x => { try { return JSON.parse(blobs.get(x.oid).toString('utf8')); } catch { return null; } });
}
/** the events of a fetched branch (its tree at the tip); only: the event hashes wanted (a file name carries the first
 *  16 characters of its hash, so the others are not even read) */
export function readBranch(dir, local, only = null) {
  const sha = localTips(dir).get(local);
  if (!sha) return [];
  const pre = only ? new Set([...only].map(h => h.slice(0, 16))) : null;
  return readFiles(dir, filesOf(dir, local, sha, { tips: {} }).filter(x => !pre || pre.has(x.p.slice(-21, -5)))).filter(Boolean);
}

/** every fetched branch's events (a node that keeps only its piece reads these instead of a full clone) */
export function readPieceRepo(home) {
  const dir = path.join(home, 'piece-sync', 'hashgraph.git');
  if (!fs.existsSync(path.join(dir, 'HEAD'))) return { events: [], sources: [] };
  let refs = '';
  try { refs = execFileSync('git', ['for-each-ref', '--format=%(refname)', 'refs/heads/piece/'], { cwd: dir, encoding: 'utf8' }); } catch { /* none */ }
  const seen = new Map(), sources = [];
  for (const ref of refs.split('\n').filter(Boolean)) {
    let n = 0;
    for (const e of readBranch(dir, ref)) { const h = eventHash(e); if (!seen.has(h)) { seen.set(h, e); n++; } }
    sources.push({ branch: ref.replace('refs/heads/piece/', ''), namespace: null, new_events: n, piece: true });
  }
  return { events: [...seen.values()], sources };
}

function namedPeople(e) {
  const b = e.body || {}, out = [];
  for (const k of ['to', 'from', 'station', 'provider', 'courier', 'buyer', 'seller']) if (typeof b[k] === 'string' && /^z6Mk|^group:/.test(b[k])) out.push(b[k]);
  for (const l of [...(Array.isArray(b.legs) ? b.legs : []), ...(Array.isArray(b.items) ? b.items : [])]) for (const k of ['from', 'to']) if (typeof l?.[k] === 'string' && /^z6Mk/.test(l[k])) out.push(l[k]);
  return out;
}

export async function pieceSync({ home, url, me, branchOf = ledgerBranch, seedAuthors = [], piece = null, only = null, rounds = 3, log = () => {} }) {
  const t0 = Date.now(), dir = path.join(home, 'piece-sync', 'hashgraph.git');
  if (!fs.existsSync(path.join(dir, 'HEAD'))) { fs.mkdirSync(dir, { recursive: true }); execFileSync('git', ['init', '-q', '--bare', dir]); }
  const remote = await lsRemote(url);
  const byBranch = new Map();
  for (const r of remote) if (!byBranch.has(r.branch) || r.namespace) byBranch.set(r.branch, r);   // one copy is enough: events are self-authenticating
  const want = new Set([me, ...seedAuthors].filter(Boolean)), done = new Map(), events = new Map(), missing = [];
  const index = loadIndex(dir), pre = only ? new Set([...only].map(h => h.slice(0, 16))) : null;
  let fetched = 0, r = 0, tips = localTips(dir);
  for (; r < rounds; r++) {
    const todo = [...want].filter(a => !done.has(a));
    if (!todo.length) break;
    const specs = [], plan = [];
    for (const a of todo) {
      const b = branchOf(a), rr = b ? byBranch.get(b) : null;
      if (!rr) { done.set(a, null); missing.push(a); continue; }
      const local = localRef(rr.branch, rr.namespace);
      plan.push({ a, rr, local });
      if (tips.get(local) !== rr.sha) specs.push(`+${rr.ref}:${local}`);
    }
    if (specs.length) {
      for (let i = 0; i < specs.length; i += 40) await gitRun(['fetch', '-q', '--depth', '1', '--no-tags', url, ...specs.slice(i, i + 40)], { cwd: dir });
      fetched += specs.length;
      tips = localTips(dir);
      log(`piece sync: round ${r + 1}: fetched ${specs.length} branch${specs.length === 1 ? '' : 'es'} (depth 1)`);
    }
    // the files wanted from every branch of this round, read with one cat-file (my own branch: all of it)
    const pick = plan.map(x => ({ ...x, files: filesOf(dir, x.local, x.rr.sha, index).filter(f => x.a === me || !pre || pre.has(f.p.slice(-21, -5))) }));
    const evs = readFiles(dir, pick.flatMap(x => x.files));
    const byOid = new Map(pick.flatMap(x => x.files).map((f, i) => [f.oid, evs[i]]));
    for (const x of pick) {
      done.set(x.a, { branch: x.rr.branch, namespace: x.rr.namespace, sha: x.rr.sha, events: x.files.length });
      for (const f of x.files) { const e = byOid.get(f.oid); if (!e) continue; events.set(eventHash(e), e); for (const p of namedPeople(e)) want.add(p); }
    }
    if (piece) for (const a of piece([...events.values()])) want.add(a);
  }
  saveIndex(dir, index, new Set([...done.values()].filter(Boolean).map(v => v.sha)));
  let bytes = 0;
  try { for (const f of fs.readdirSync(path.join(dir, 'objects', 'pack'))) bytes += fs.statSync(path.join(dir, 'objects', 'pack', f)).size; } catch { /* loose objects only */ }
  const branches = [...done].filter(([, v]) => v).map(([author, v]) => ({ author, ...v }));
  return { dir, url, branches, missing, events: [...events.values()], fetched, bytes, rounds: r, remote_branches: byBranch.size, ms: Date.now() - t0 };
}
