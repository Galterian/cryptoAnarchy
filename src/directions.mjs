// The Infrastructure and Industry directions (user 2026-12-13: "the Infrastructure section based on this
// @state_infrastructure.json in the cryptoAnarchy-Infrastructure/<group>/<direction> branch and put in the json the list
// of the generic group-generic GSP and Industry section based on this @provisioned_industry.json in the
// cryptoAnarchy-Industry/<group>/<direction> branch … Move all the known GSP into the right industry and Infrastructure
// direction branches list").
//
// One branch per direction in its data repo, holding direction.json:
//   { schema: 'ca.direction/1', repo, group, direction, branch,
//     infrastructure: built: [{ id, name }], generic: [{ id, name, kind: support | expansion }]
//     industry:       machines: [{ id, name }], generic: [{ id, name, kind: good | service | project }]
//     gsps: [{ repo, id, name }]   the known (specific) GSPs placed here
//     categories: ['<repo>/<category>']   where a new definition of that category lands until it is placed }
// A generic GSP's id: gen:<repo>/<Group>/<Direction>/<slug> — the target its priority symbols are signed on.
// The current document of a direction is the newest head of its branch (mine, the remotes', every Radicle namespace's),
// like a GSP's branch — from the repo's checkout and from this device's Radicle storage (the phone's own node: chaosD6's
// way, it fetches the followed namespaces; user 2026-12-13: "the phone app should have a radicle git node").
// order: the sources' order (groups and directions are shown in it).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DATA_REPOS } from './radicle-links.mjs';
import { partOf } from './gsp.mjs';

export { partOf };

export const DIRECTION_FILE = 'direction.json';
export const DIRECTION_DOC = 'ca.direction/1';
export const DIRECTION_REPOS = ['infrastructure', 'industry'];
export const slugOf = (s) => String(s).toLowerCase().replace(/&/g, 'and').normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'item';
export const directionBranch = (repo, group, direction) => `${DATA_REPOS[repo]}/${partOf(group)}/${partOf(direction)}`;
export const genId = (repo, group, direction, name) => `gen:${repo}/${partOf(group)}/${partOf(direction)}/${slugOf(name)}`;

/**
 * The direction documents from the two sources and the placement of the known GSPs (pure).
 * infra: state_infrastructure.json, industry: provisioned_industry.json, place(def) → 'Group/Direction' | null,
 * categories: { '<repo>/<category>': 'Group/Direction' }. → Map repo → [doc]
 */
export function buildDirectionDocs({ infra, industry, catalog, place, categories = {} }) {
  const out = new Map(DIRECTION_REPOS.map(r => [r, []]));
  const key = (g, d) => `${g}/${d}`;
  const docs = new Map();
  for (const x of infra.state_infrastructure || []) {
    const doc = { schema: DIRECTION_DOC, repo: 'infrastructure', group: x.group, direction: x.direction, branch: directionBranch('infrastructure', x.group, x.direction),
      built: (x.built_infrastructure || []).map(n => ({ id: genId('infrastructure', x.group, x.direction, n), name: n })),
      generic: [...(x.required_citizen_effort?.support || []).map(n => ({ id: genId('infrastructure', x.group, x.direction, n), name: n, kind: 'support' })),
        ...(x.required_citizen_effort?.expansion || []).map(n => ({ id: genId('infrastructure', x.group, x.direction, n), name: n, kind: 'expansion' }))],
      gsps: [], categories: [] };
    docs.set(`infrastructure:${key(x.group, x.direction)}`, doc); out.get('infrastructure').push(doc);
  }
  for (const x of industry.provisioned_industry || []) {
    const o = x.citizen_outputs || {};
    const doc = { schema: DIRECTION_DOC, repo: 'industry', group: x.group, direction: x.direction, branch: directionBranch('industry', x.group, x.direction),
      machines: (x.provisioned_industry || []).map(n => ({ id: genId('industry', x.group, x.direction, n), name: n })),
      generic: [...(o.goods || []).map(n => ({ kind: 'good', name: n })), ...(o.services || []).map(n => ({ kind: 'service', name: n })), ...(o.projects || []).map(n => ({ kind: 'project', name: n }))]
        .map(g => ({ id: genId('industry', x.group, x.direction, `${g.kind} ${g.name}`), ...g })),
      gsps: [], categories: [] };
    docs.set(`industry:${key(x.group, x.direction)}`, doc); out.get('industry').push(doc);
  }
  const unplaced = [];
  for (const d of catalog.list()) {
    const side = d.repo === 'infrastructure' ? 'infrastructure' : 'industry', at = place(d);
    const doc = at && docs.get(`${side}:${at}`);
    if (doc) doc.gsps.push({ repo: d.repo, id: d.id, name: d.name }); else unplaced.push(`${d.repo}/${d.id}`);
  }
  for (const [cat, at] of Object.entries(categories)) {
    const side = cat.startsWith('infrastructure/') ? 'infrastructure' : 'industry', doc = docs.get(`${side}:${at}`);
    if (!doc) throw new Error(`category ${cat}: no direction ${at}`);
    doc.categories.push(cat);
  }
  for (const doc of docs.values()) {
    doc.gsps.sort((a, b) => (a.name < b.name ? -1 : 1)); doc.categories.sort();
    const ids = [...(doc.built || doc.machines), ...doc.generic].map(x => x.id);
    if (new Set(ids).size !== ids.length) throw new Error(`${doc.branch}: two generic GSPs share an id`);
  }
  for (const list of out.values()) list.forEach((d, i) => { d.order = i; });
  return { docs: out, unplaced };
}

const git = (dir, args) => { try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 }).trim(); } catch { return ''; } };
/** Every direction branch of a repo checkout: newest head per branch across heads, remotes and namespaces. */
export function directionHeads(dir, repo) {
  const top = DATA_REPOS[repo], out = new Map();
  const pats = [`refs/heads/${top}/`, `refs/remotes/*/${top}/*/*`, `refs/namespaces/*/refs/heads/${top}/*/*`];   // one * = one path part
  for (const l of git(dir, ['for-each-ref', '--format=%(refname) %(objectname) %(committerdate:unix)', ...pats]).split('\n').filter(Boolean)) {
    const [ref, head, at] = l.split(' '), parts = ref.split('/'), i = parts.lastIndexOf(top);
    if (i < 0 || parts.length !== i + 3) continue;
    const ok = (parts[1] === 'heads' && i === 2) || (parts[1] === 'remotes' && i === 3) || (parts[1] === 'namespaces' && parts[i - 1] === 'heads' && parts[i - 2] === 'refs');
    if (!ok) continue;
    const branch = parts.slice(i).join('/'), cur = out.get(branch);
    if (!cur || Number(at) > cur.at || (Number(at) === cur.at && ref < cur.ref)) out.set(branch, { branch, ref, head, at: Number(at) || 0 });
  }
  return [...out.values()];
}
const cache = new Map();   // dir → { sig, out, checked }
const RECHECK_MS = 15_000;   // the refs are listed again at most this often (a push or a fetch shows within it)
/** Many blobs in one git call: rev:path → text ('' when missing). */
function readBlobs(dir, specs) {
  if (!specs.length) return [];
  let buf;
  try { buf = execFileSync('git', ['cat-file', '--batch'], { cwd: dir, input: specs.join('\n') + '\n', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return specs.map(() => ''); }
  const out = [];
  let at = 0;
  for (let k = 0; k < specs.length; k++) {
    const nl = buf.indexOf(10, at), head = buf.subarray(at, nl).toString('utf8'), m = /^\S+ blob (\d+)$/.exec(head);
    if (!m) { out.push(''); at = nl + 1; continue; }
    const n = Number(m[1]);
    out.push(buf.subarray(nl + 1, nl + 1 + n).toString('utf8'));
    at = nl + 1 + n + 1;
  }
  return out;
}
/** The direction documents of `repo` under `root` ({ docs, source: 'branches' | 'none' }); storage: this
 *  device's Radicle storage of that repo (radicle.mjs storageDir), read too. */
export function loadDirections(root, repo, { storage = '' } = {}) {
  const dir = path.join(root, DATA_REPOS[repo]);
  const dirs = [fs.existsSync(path.join(dir, '.git')) ? dir : '', storage && fs.existsSync(storage) ? storage : ''].filter(Boolean);
  if (dirs.length) {
    const key = dirs.join('|'), c = cache.get(key), now = Date.now();
    if (c && now - c.checked < RECHECK_MS) return c.out;
    const best = new Map();
    for (const d of dirs) for (const h of directionHeads(d, repo)) { const cur = best.get(h.branch); if (!cur || h.at > cur.at) best.set(h.branch, { ...h, dir: d }); }
    const heads = [...best.values()], sig = heads.map(h => h.head).sort().join(',');
    if (c && c.sig === sig) { c.checked = now; return c.out; }
    const texts = new Map();
    for (const d of dirs) { const mine = heads.filter(h => h.dir === d); readBlobs(d, mine.map(h => `${h.head}:${DIRECTION_FILE}`)).forEach((t, k) => texts.set(mine[k], t)); }
    const docs = [];
    for (const h of heads) {
      const t = texts.get(h);
      let doc = null;
      try { doc = t ? JSON.parse(t) : null; } catch { doc = null; }
      if (doc?.schema === DIRECTION_DOC && doc.repo === repo) docs.push({ ...doc, head: h.head, from: h.ref });
    }
    if (docs.length) {
      const out = { docs, source: 'branches' };
      cache.set(key, { sig, out, checked: now });
      return out;
    }
  }
  return { docs: [], source: 'none' };
}
