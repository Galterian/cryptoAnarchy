// Where a record lives on Radicle, as links a person can open: the explorer page of the file on the author's own
// branch in the publisher's namespace, and a clone of only that branch (never the whole HashGraph).
//   explorer  https://dimensions-4e9ae.web.app/nodes/92-5-138-121.sslip.io/rad:<rid>/remotes/<nid>/tree/<branch>/<path>
//   clone     git clone --single-branch --depth 1 --branch <branch> https://92-5-138-121.sslip.io/<rid>.git/<nid>
// The node is the public OCI seed, so the links open for anyone (user 2026-12-11: localhost:8080 "Could not connect");
// CA_RAD_NODE=localhost:8080 points them at a radicle-httpd of one's own (plain http only for localhost).
// (radicle-httpd serves a namespace's refs at <rid>.git/<nid>; the bare <rid>.git only has the canonical main.)
// Env: CA_EXPLORER (https://dimensions-4e9ae.web.app)  CA_RAD_NODE (92-5-138-121.sslip.io)  CA_RAD_NID (the publishing node)
import fs from 'node:fs';
import path from 'node:path';
import { branchFor } from './hashgraph-store.mjs';

export const DEMO_PREFIX = 'demo-';
export const DATA_REPOS = { goods: 'cryptoAnarchy-Goods', services: 'cryptoAnarchy-Services', projects: 'cryptoAnarchy-Projects', infrastructure: 'cryptoAnarchy-Infrastructure', industry: 'cryptoAnarchy-Industry' };
export const demoBranch = (handle) => `${DEMO_PREFIX}${String(handle).toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`;

/** The data repo kind a holding's voucher belongs in ('goods' … 'industry'), from its catalog def. */
export function repoKind(h) {
  const r = h.def?.repo;
  if (r && DATA_REPOS[r]) return r;
  return h.gsp === 'service' ? 'services' : h.gsp === 'good' ? 'goods' : null;
}

export const linkConfig = (env = process.env) => ({
  explorer: (env.CA_EXPLORER || 'https://dimensions-4e9ae.web.app').replace(/\/+$/, ''),
  node: env.CA_RAD_NODE || '92-5-138-121.sslip.io',
  nid: env.CA_RAD_NID || 'z6Mkrh3gkVD8E4cJgibm1NDmStUCJuVASwmtq9C1Juvag6yy',
});

// The explorer resolves a branch name in a URL by prefix: `tree/demo-filip2/events/…` opens branch demo-filip with the
// path "2/events/…" (File not found; user 2026-12-09). So the explorer links name the branch's commit, read from the
// local clone (`dir`), which it resolves exactly; without a clone they fall back to the branch name.
const heads = new Map();
/** The commit a local branch points at (loose ref, then packed-refs), cached 30 s. → sha | null */
export function branchHead(dir, branch) {
  if (!dir || !branch) return null;
  const key = `${dir}|${branch}`, hit = heads.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.sha;
  let sha = null;
  try { sha = fs.readFileSync(path.join(dir, '.git', 'refs', 'heads', ...branch.split('/')), 'utf8').trim(); } catch {
    try {
      const line = fs.readFileSync(path.join(dir, '.git', 'packed-refs'), 'utf8').split('\n').find(l => l.endsWith(` refs/heads/${branch}`));
      sha = line ? line.split(' ')[0] : null;
    } catch { /* no clone */ }
  }
  if (!/^[0-9a-f]{40}$/.test(sha || '')) sha = null;
  heads.set(key, { sha, at: Date.now() });
  return sha;
}

/**
 * Links for `file` on `branch` of repo `rid` (rad:…) in namespace `nid`. → { rid, nid, branch, path, explorer, branch_url, clone }
 * explorer opens the file itself, branch_url the branch's tree (both at `rev`, the branch's commit, when known: given,
 * or read from the clone in `dir`); clone fetches only that branch, depth 1.
 */
export function radicleLinks({ rid, branch, path: file = '', nid, rev, dir }, cfg = linkConfig()) {
  if (!rid || !branch) return null;
  nid = nid || cfg.nid;
  rev = rev || branchHead(dir, branch);
  const base = `${cfg.explorer}/nodes/${cfg.node}/${rid}/remotes/${nid}/tree/${rev || branch}`;
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  return { rid, nid, branch, ...(rev ? { rev } : {}), path: file, explorer: file ? `${base}/${enc(file)}` : base, branch_url: base,
    clone: `git clone --single-branch --depth 1 --branch ${branch} ${/^(localhost|127\.)/.test(cfg.node) ? 'http' : 'https'}://${cfg.node}/${rid.replace(/^rad:/, '')}.git/${nid}` };
}

/** The branch an author's records are on: `demo-<handle>` for demo people, else ledger/persons/<id> (groups alike). */
export const authorBranch = (author, { demo = false, handle } = {}) => (demo && handle ? demoBranch(handle) : branchFor(author));
