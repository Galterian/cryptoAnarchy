// A GSP's preparation document on its own Radicle branch (user 2026-12-12: "Since each specific GSP has its branch, if
// someone has updated this radicle branch and you push encounter on a conflict you will be notified to remember your
// changes, then they will be removed and you will be able to add them again (no merge resolution for now)").
// Every participant pushes into their own Radicle namespace; the GSP's current document is the newest head of its
// branch across mine, the remotes and the namespaces. Saving checks that head first: if it moved since I opened the
// document, nothing is written — I get theirs, and my edits back to add again.
//   gsp.json { schema, id, kind, group, title, description, supply_chain: [{ what, units, from? }], prerequisites: [text],
//              participants: [{ id, status }], rev, updated_by, updated_at }
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ensureRepo, revParse, commitFiles, gitAvailable } from './gitstore.mjs';

export const GSP_FILE = 'gsp.json';
export const GSP_DOC = 'ca.gsp/1';
const git = (dir, args) => { try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 24 }).trim(); } catch { return ''; } };

/** Every head of `branch` in `dir`: my local one, the remotes', and each Radicle namespace's. */
export function headsOf(dir, branch) {
  const out = git(dir, ['for-each-ref', '--format=%(refname) %(objectname) %(committerdate:unix)', 'refs/heads/', 'refs/remotes/', 'refs/namespaces/']);
  return out.split('\n').filter(Boolean).map(l => { const [ref, head, at] = l.split(' '); return { ref, head, at: Number(at) || 0 }; })
    .filter(x => x.ref === `refs/heads/${branch}` || (x.ref.endsWith(`/${branch}`) && !x.ref.startsWith('refs/heads/')));
}
/** The newest head (the latest push wins; equal times by ref name), or null. */
export function newestOf(dir, branch) {
  const hs = headsOf(dir, branch);
  return hs.sort((a, b) => b.at - a.at || (a.ref < b.ref ? -1 : 1))[0] || null;
}
export function readDoc(dir, head) {
  const t = head ? git(dir, ['show', `${head}:${GSP_FILE}`]) : '';
  try { return t ? JSON.parse(t) : null; } catch { return null; }
}
// Without git (iOS: no child processes): <dir>/.gsp-docs/<branch>.json { head, doc }, the head a hash of the document —
// kept on this device only, the same rule: saved over the head I opened, else a conflict
let hasGit = null;
const noGit = () => (hasGit ??= gitAvailable()) === false;
const docFile = (dir, branch) => path.join(dir, '.gsp-docs', `${branch.replace(/[^A-Za-z0-9._-]+/g, '__')}.json`);
const readFileDoc = (dir, branch) => { try { return JSON.parse(fs.readFileSync(docFile(dir, branch), 'utf8')); } catch { return null; } };
/** { head, doc } of the GSP's branch now (head null: nothing pushed yet). */
export function loadGsp(dir, branch) {
  if (noGit()) { const f = readFileDoc(dir, branch); return { head: f?.head || null, doc: f?.doc || null, from: f ? 'this device' : null }; }
  const top = newestOf(dir, branch);
  return { head: top?.head || null, doc: top ? readDoc(dir, top.head) : null, from: top?.ref || null };
}
/**
 * The same through this device's Radicle node (the phone, chaosD6's way: no checkout; its node appends to the branch in
 * its own namespace, signs the refs and announces). storage() → the repo's storage dir (after the fetch: others' heads).
 */
export async function saveGspVia(bridge, { rid, storage, branch, doc, base = null, by = 'cryptoanarchy', at = new Date().toISOString(), seed }) {
  await bridge.call('fetch', { rid, seed }).catch(() => null);   // the newest heads first
  const dir = storage(), top = dir ? newestOf(dir, branch) : null;
  if ((top?.head || null) !== (base || null)) return { conflict: true, head: top?.head || null, theirs: top ? readDoc(dir, top.head) : null, mine: doc, from: top?.ref || null };
  const rev = ((dir && readDoc(dir, top?.head))?.rev || 0) + 1;
  const next = { ...doc, schema: GSP_DOC, rev, updated_by: by, updated_at: at };
  const r = await bridge.call('append', { rid, seed, ref: `refs/heads/${branch}`, files: { [GSP_FILE]: JSON.stringify(next, null, 1) + '\n' },
    message: `${doc.title || doc.id}: rev ${rev}\n`, name: by.slice(0, 40), email: 'gsp@cryptoanarchy.local', timestamp: Math.floor(Date.parse(at) / 1000) });
  return { head: r.oid, doc: next, pushed: { via: 'node', results: [{ branch, ok: true, out: 'on my Radicle node: signed and announced' }] } };
}
/**
 * Save my version of the document, made from `base` (the head I opened; null for the first). When the branch moved
 * meanwhile: { conflict: true, head, theirs, mine } and nothing is written. fetch(dir) / publish(dir, [branch]) are the
 * transport (Radicle: rad sync --fetch / git push + announce); without them it stays local.
 */
export function saveGsp(dir, branch, doc, { base = null, by = 'cryptoanarchy', at = new Date().toISOString(), fetch = null, publish = null } = {}) {
  if (noGit()) {
    const cur = readFileDoc(dir, branch);
    if ((cur?.head || null) !== (base || null)) return { conflict: true, head: cur?.head || null, theirs: cur?.doc || null, mine: doc, from: 'this device' };
    const next = { ...doc, schema: GSP_DOC, rev: (cur?.doc?.rev || 0) + 1, updated_by: by, updated_at: at };
    const head = crypto.createHash('sha1').update(JSON.stringify(next)).digest('hex');
    fs.mkdirSync(path.dirname(docFile(dir, branch)), { recursive: true });
    fs.writeFileSync(docFile(dir, branch), JSON.stringify({ head, doc: next }));
    return { head, doc: next, pushed: null, fetched: false, local: true };
  }
  ensureRepo(dir);
  const fetched = fetch ? fetch(dir) : null;
  const top = newestOf(dir, branch);
  if ((top?.head || null) !== (base || null)) return { conflict: true, head: top?.head || null, theirs: top ? readDoc(dir, top.head) : null, mine: doc, from: top?.ref || null };
  if (top && revParse(dir, `refs/heads/${branch}`) !== top.head) git(dir, ['update-ref', `refs/heads/${branch}`, top.head]);   // build on the newest
  const rev = (readDoc(dir, top?.head)?.rev || 0) + 1;
  const next = { ...doc, schema: GSP_DOC, rev, updated_by: by, updated_at: at };
  const head = commitFiles(dir, branch, { [GSP_FILE]: JSON.stringify(next, null, 1) + '\n' }, { message: `${doc.title || doc.id}: rev ${rev}`, name: by.slice(0, 40), date: at });
  const pushed = publish ? publish(dir, [branch]) : null;
  return { head, doc: next, pushed, fetched: !!fetched };
}
