// Git plumbing for the data repos (Profiles, HashGraph). Writes go through a temporary index straight into a branch
// (no checkout, no worktree switch), so one peer can keep many ledgers in one clone and a crash never leaves a
// half-switched worktree. Only fast-forward updates (update-ref with the old value), like chaosD6 pushDimension.
//
// Reads union every place a branch can live: refs/heads/…, refs/remotes/<r>/…, and — when pointed at Radicle
// storage — refs/namespaces/<nid>/refs/heads/… (chaosD6 listPublishedDimensions).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const git = (cwd, args, { input, env } = {}) => execFileSync('git', args, {
  cwd, input: typeof input === 'string' ? Buffer.from(input) : input, env: { ...process.env, ...env }, encoding: 'buffer', maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'],
});
const gitText = (cwd, args, opts) => git(cwd, args, opts).toString('utf8').trim();
const tryText = (cwd, args, opts) => { try { return gitText(cwd, args, opts); } catch { return ''; } };

export function ensureRepo(dir, { bare = false, initialBranch = 'main' } = {}) {
  if (!fs.existsSync(path.join(dir, bare ? 'HEAD' : '.git'))) {
    fs.mkdirSync(dir, { recursive: true });
    git(dir, ['init', ...(bare ? ['--bare'] : []), '-q', '-b', initialBranch]);
  }
  return dir;
}

export const refExists = (dir, ref) => !!tryText(dir, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
export const revParse = (dir, ref) => tryText(dir, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);

/**
 * Add/replace files on `branch` in one commit. files: { 'path/in/tree': string|Buffer }.
 * remove: paths to delete. Returns the new commit id. Throws if `branch` moved meanwhile (caller retries).
 */
export function commitFiles(dir, branch, files, { message, name, email, date, remove = [] } = {}) {
  const ref = `refs/heads/${branch}`;
  const old = revParse(dir, ref);
  const idx = path.join(os.tmpdir(), `ca-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const env = { GIT_INDEX_FILE: idx };
  try {
    if (old) git(dir, ['read-tree', old], { env }); else git(dir, ['read-tree', '--empty'], { env });
    for (const [p, content] of Object.entries(files)) {
      const blob = gitText(dir, ['hash-object', '-w', '--stdin'], { input: Buffer.isBuffer(content) ? content : Buffer.from(content) });
      git(dir, ['update-index', '--add', '--cacheinfo', `100644,${blob},${p}`], { env });
    }
    for (const p of remove) tryText(dir, ['update-index', '--force-remove', p], { env });
    const tree = gitText(dir, ['write-tree'], { env });
    if (old && gitText(dir, ['rev-parse', `${old}^{tree}`]) === tree) return old;   // nothing changed
    const who = { GIT_AUTHOR_NAME: name || 'cryptoanarchy', GIT_AUTHOR_EMAIL: email || 'peer@cryptoanarchy.local', GIT_COMMITTER_NAME: name || 'cryptoanarchy', GIT_COMMITTER_EMAIL: email || 'peer@cryptoanarchy.local', ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) };
    const commit = gitText(dir, ['commit-tree', tree, ...(old ? ['-p', old] : []), '-m', message || 'update'], { env: who });
    git(dir, ['update-ref', ref, commit, old || '0000000000000000000000000000000000000000']);
    return commit;
  } finally { fs.rmSync(idx, { force: true }); }
}

/** Every ref that holds `prefix/…` (e.g. 'ledger/'), across heads, remotes and Radicle namespaces. */
export function listRefs(dir, prefix) {
  const out = tryText(dir, ['for-each-ref', '--format=%(refname) %(objectname)', `refs/heads/${prefix}`, 'refs/remotes/', 'refs/namespaces/']);
  const rows = [];
  for (const line of out.split('\n').filter(Boolean)) {
    const [ref, oid] = line.split(' ');
    let m = ref.match(/^refs\/heads\/(.+)$/) || ref.match(/^refs\/remotes\/[^/]+\/(.+)$/) || ref.match(/^refs\/namespaces\/([^/]+)\/refs\/heads\/(.+)$/);
    if (!m) continue;
    const ns = ref.startsWith('refs/namespaces/') ? m[1] : null;
    const branch = ns ? m[2] : m[1];
    if (!branch.startsWith(prefix)) continue;
    rows.push({ ref, oid, branch, namespace: ns });
  }
  return rows;
}

/** { path → Buffer } of the blobs under `sub` in `ref` (whole tree when sub is ''). */
export function readTree(dir, ref, sub = '') {
  const ls = tryText(dir, ['ls-tree', '-r', '-z', '--full-tree', ref, ...(sub ? [sub] : [])]);
  if (!ls) return new Map();
  const entries = ls.split('\0').filter(Boolean).map(l => { const [meta, p] = l.split('\t'); const [, type, oid] = meta.split(' '); return { type, oid, p }; }).filter(e => e.type === 'blob');
  const blobs = catBlobs(dir, entries.map(e => e.oid));
  return new Map(entries.map(e => [e.p, blobs.get(e.oid)]));
}

/** Read many blobs with one `git cat-file --batch`. */
export function catBlobs(dir, oids) {
  const uniq = [...new Set(oids)];
  const res = new Map();
  if (!uniq.length) return res;
  const buf = git(dir, ['cat-file', '--batch'], { input: uniq.join('\n') + '\n' });
  let i = 0;
  while (i < buf.length) {
    const nl = buf.indexOf(10, i);
    const [oid, , size] = buf.subarray(i, nl).toString('utf8').split(' ');
    const n = Number(size);
    res.set(oid, buf.subarray(nl + 1, nl + 1 + n));
    i = nl + 1 + n + 1;
  }
  return res;
}

/** Commits of `ref` that touched `file`, oldest first. */
export function historyOf(dir, ref, file) {
  return tryText(dir, ['rev-list', '--reverse', ref, '--', file]).split('\n').filter(Boolean);
}

export const gitAvailable = () => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
