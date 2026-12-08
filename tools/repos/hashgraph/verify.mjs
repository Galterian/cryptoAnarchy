// cryptoAnarchy-HashGraph: verify every ledger branch this clone (or a Radicle storage dir) carries.
//   node tools/verify.mjs [--dir <repo|rad storage>] [--profiles <Profiles repo>] [--json]
// Checks, per event file: shape, signature, file path = events/<YYYY-MM>/<seq8>-<hash16>.json, branch = the author's
// branch. Per author: seq 1..n without gaps, self_parent = hash of seq−1, no equivocation (two events, one seq),
// head.json = the tip. Group events and device signatures are checked against the Profiles repo when --profiles is
// given (otherwise reported as "membership not checked"). Exit 1 on any problem.
// Source: cryptoAnarchy/tools/repos/hashgraph/ (synced byte-for-byte by cryptoAnarchy/tools/repo-sync.mjs).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listRefs, readTree } from './lib/gitstore.mjs';
import { eventHash, verifyEvent, eventProblem, GROUP_RE } from './lib/events.mjs';
import { LEDGER_PREFIX, branchFor, eventPath } from './lib/hashgraph-store.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(arg('dir', path.join(here, '..')));
const profilesDir = arg('profiles', null);

let isMember = null, isDevice = null;
if (profilesDir) {
  const { loadProfiles } = await import('./lib/profiles.mjs');
  const { profiles } = loadProfiles(path.resolve(profilesDir));
  // same rules as the ledger (cryptoAnarchy/src/economy.mjs): a member counts only if their own profile names the group
  isMember = (g, signer) => (profiles.get(g)?.members || []).some(m => m.id === signer) && (!profiles.has(signer) || (profiles.get(signer).groups || []).includes(g));
  isDevice = (who, signer) => (profiles.get(who)?.devices || []).some(d => d.id === signer);
}

const problems = [], notes = [];
const byAuthor = new Map();          // author → Map(seq → Map(hash → event))
const heads = [];
let files = 0;
for (const r of listRefs(dir, LEDGER_PREFIX)) {
  const where = `${r.namespace ? r.namespace.slice(0, 12) + '…/' : ''}${r.branch}`;
  for (const [p, buf] of readTree(dir, r.oid)) {
    if (p === 'head.json') { try { heads.push({ where, branch: r.branch, head: JSON.parse(buf.toString('utf8')) }); } catch { problems.push(`${where}: head.json is not JSON`); } continue; }
    if (!p.startsWith('events/')) { notes.push(`${where}: extra file ${p}`); continue; }
    files++;
    let e;
    try { e = JSON.parse(buf.toString('utf8')); } catch { problems.push(`${where}/${p}: not JSON`); continue; }
    const shape = eventProblem(e);
    if (shape) { problems.push(`${where}/${p}: ${shape}`); continue; }
    const groupOrDevice = GROUP_RE.test(e.author) || (e.signer && e.signer !== e.author);
    const why = verifyEvent(e, { isMember: isMember || (() => true), isDevice: isDevice || (() => true) });
    if (why) { problems.push(`${where}/${p}: ${why}`); continue; }
    if (groupOrDevice && !profilesDir) notes.push(`${where}/${p}: membership not checked (pass --profiles)`);
    const h = eventHash(e);
    if (p !== eventPath(e, h)) problems.push(`${where}/${p}: path should be ${eventPath(e, h)}`);
    if (r.branch !== branchFor(e.author)) problems.push(`${where}/${p}: event of ${e.author.slice(0, 16)}… on the wrong branch`);
    const seqs = byAuthor.get(e.author) || byAuthor.set(e.author, new Map()).get(e.author);
    (seqs.get(e.seq) || seqs.set(e.seq, new Map()).get(e.seq)).set(h, e);
  }
}

const tips = new Map();
for (const [author, seqs] of byAuthor) {
  const max = Math.max(...seqs.keys());
  let prevHash = null, broken = false;
  for (let s = 1; s <= max; s++) {
    const at = seqs.get(s);
    if (!at) { problems.push(`${author.slice(0, 16)}…: gap at seq ${s}`); broken = true; break; }
    if (at.size > 1) { problems.push(`${author.slice(0, 16)}…: EQUIVOCATION at seq ${s} (${[...at.keys()].map(h => h.slice(0, 10)).join(' vs ')})`); broken = true; break; }
    const [[h, e]] = at;
    if (e.self_parent !== prevHash) { problems.push(`${author.slice(0, 16)}…: seq ${s} self_parent does not chain`); broken = true; break; }
    prevHash = h;
  }
  if (!broken) tips.set(author, { seq: max, hash: prevHash });
}
for (const { where, branch, head } of heads) {
  const tip = tips.get(head.author);
  if (branchFor(head.author || '') !== branch) problems.push(`${where}: head.json author is not the branch owner`);
  else if (tip && (head.seq > tip.seq || (head.seq === tip.seq && head.hash !== tip.hash))) problems.push(`${where}: head.json (seq ${head.seq}) does not match the events (tip ${tip.seq})`);
  else if (tip && head.seq < tip.seq) notes.push(`${where}: head.json at seq ${head.seq}, newer events (tip ${tip.seq}) carried by another namespace`);
}

const report = { dir, authors: byAuthor.size, files, events: [...byAuthor.values()].reduce((a, m) => a + [...m.values()].reduce((b, x) => b + x.size, 0), 0), problems, notes };
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 1));
else {
  for (const p of problems) console.log(`FAIL ${p}`);
  if (notes.length) console.log(`${notes.length} notes${process.argv.includes('--notes') ? ':\n  ' + notes.join('\n  ') : ' (--notes to list)'}`);
  console.log(problems.length ? `${problems.length} HashGraph problems` : `HashGraph ok: ${report.events} events by ${report.authors} authors in ${files} files`);
}
process.exit(problems.length ? 1 : 0);
