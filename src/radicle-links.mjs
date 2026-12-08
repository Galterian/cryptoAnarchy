// Where a record lives on Radicle, as links a person can open: the explorer page of the file on the author's own
// branch in the publisher's namespace, and a clone of only that branch (never the whole HashGraph).
//   explorer  https://dimensions-4e9ae.web.app/nodes/localhost:8080/rad:<rid>/remotes/<nid>/tree/<branch>/<path>
//   clone     git clone --single-branch --depth 1 --branch <branch> http://localhost:8080/<rid>.git/<nid>
// (radicle-httpd serves a namespace's refs at <rid>.git/<nid>; the bare <rid>.git only has the canonical main.)
// Env: CA_EXPLORER (https://dimensions-4e9ae.web.app)  CA_RAD_NODE (localhost:8080)  CA_RAD_NID (the publishing node)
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
  node: env.CA_RAD_NODE || 'localhost:8080',
  nid: env.CA_RAD_NID || 'z6Mkrh3gkVD8E4cJgibm1NDmStUCJuVASwmtq9C1Juvag6yy',
});

/**
 * Links for `file` on `branch` of repo `rid` (rad:…) in namespace `nid`. → { rid, nid, branch, path, explorer, branch_url, clone }
 * explorer opens the file itself, branch_url the branch's tree; clone fetches only that branch, depth 1.
 */
export function radicleLinks({ rid, branch, path = '', nid }, cfg = linkConfig()) {
  if (!rid || !branch) return null;
  nid = nid || cfg.nid;
  const base = `${cfg.explorer}/nodes/${cfg.node}/${rid}/remotes/${nid}/tree/${branch}`;
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  return { rid, nid, branch, path, explorer: path ? `${base}/${enc(path)}` : base, branch_url: base,
    clone: `git clone --single-branch --depth 1 --branch ${branch} http://${cfg.node}/${rid.replace(/^rad:/, '')}.git/${nid}` };
}

/** The branch an author's records are on: `demo-<handle>` for demo people, else ledger/persons/<id> (groups alike). */
export const authorBranch = (author, { demo = false, handle } = {}) => (demo && handle ? demoBranch(handle) : branchFor(author));
