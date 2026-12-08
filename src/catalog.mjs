// GSP catalog: the definitions in the data repos (cryptoAnarchy-Goods / -Services / -Infrastructure / -Industry /
// -Projects). Same conventions as the chaosD6 definition repos: one JSON per definition at <dir>/<id>.json, id ==
// file name, a kind prefix, `index.json` = { kinds: { <dir>: { <id>: sha256(canonicalJson(def)) } } }.
//
// An event names a definition by { repo, id, sha256? }. With sha256 the exact version must match (content address,
// chaosD6 HANDSHAKE.md); without it the repo's current version is used.
import fs from 'node:fs';
import path from 'node:path';
import { hashOf } from './canonical.mjs';

export const REPOS = {
  goods: { dir: 'cryptoAnarchy-Goods', kinds: ['goods'] },
  services: { dir: 'cryptoAnarchy-Services', kinds: ['services'] },
  infrastructure: { dir: 'cryptoAnarchy-Infrastructure', kinds: ['infrastructure'] },
  industry: { dir: 'cryptoAnarchy-Industry', kinds: ['industries', 'factories', 'products'] },
  projects: { dir: 'cryptoAnarchy-Projects', kinds: ['projects'] },
};
const GSP = new Set(['good', 'service', 'promise']);

const title = (s) => String(s || 'other').replace(/[_-]+/g, ' ').replace(/^\w/, c => c.toUpperCase());
const REPO_TITLE = { goods: 'Goods', services: 'Services', projects: 'Projects', infrastructure: 'Infrastructure', industry: 'Industry' };
export function groupOf(d, industryById = () => null) {
  if (!d) return 'Other';
  if (d.repo === 'industry') {
    const ind = d.raw?.schema === 'ca.industry/1' ? d : industryById(d.industry || d.raw?.industry);
    return `Industry · ${ind ? ind.name : title(String(d.industry || d.raw?.industry || '').replace(/^ind_/, ''))}`;
  }
  return `${REPO_TITLE[d.repo] || title(d.repo)} · ${title(d.category || d.raw?.category || d.raw?.domain)}`;
}

/** Normalised view the ledger uses (economy.mjs reads only these fields). */
export function normaliseDef(def, repo, sha256) {
  if (!def || typeof def.id !== 'string' || !GSP.has(def.gsp)) return null;
  return {
    id: def.id, repo, sha256, name: def.name || def.id, gsp: def.gsp, kind: def.kind || repo,
    ref_value: Number.isInteger(def.ref_value) && def.ref_value > 0 ? def.ref_value : 1,
    lifespan: def.lifespan === 'long' ? 'long' : 'short', max_units: def.max_units || 1e6,
    deliver_days: def.promise?.deliver_days, delivers: def.promise?.delivers || null,
    raw_material: !!def.raw_material, unit: def.unit || 'unit', raw: def,
    voucher: def.voucher || null, category: def.category || def.domain || null, industry: def.industry || null,
  };
}

export function createCatalog() {
  const defs = new Map();   // `${repo}/${id}` → { def, sha256 }
  const byHash = new Map(); // sha256 → normalised def
  const add = (repo, def) => {
    const sha256 = hashOf(def);
    const n = normaliseDef(def, repo, sha256);
    if (!n) return null;
    defs.set(`${repo}/${def.id}`, n);
    byHash.set(sha256, n);
    return n;
  };
  return {
    add,
    resolve(ref) {
      if (!ref || typeof ref !== 'object') return null;
      if (ref.sha256 && byHash.has(ref.sha256)) { const d = byHash.get(ref.sha256); return !ref.id || d.id === ref.id ? d : null; }
      if (ref.sha256) return null;
      return defs.get(`${ref.repo}/${ref.id}`) || null;
    },
    list(repo) { return [...defs.values()].filter(d => !repo || d.repo === repo); },
    /** "Industry · Bicycles", "Goods · Food", "Services · Repair", "Infrastructure · Roads", "Projects · Energy" */
    group(d) { return groupOf(d, (id) => defs.get(`industry/${id}`)); },
    size: () => defs.size,
  };
}

/** Load every data repo found under `root` (the crypto-anarchy folder). Missing repos are skipped. */
export function loadCatalog(root, catalog = createCatalog()) {
  for (const [repo, { dir, kinds }] of Object.entries(REPOS)) {
    const base = path.join(root, dir);
    for (const kind of kinds) {
      const kdir = path.join(base, kind);
      if (!fs.existsSync(kdir)) continue;
      for (const f of fs.readdirSync(kdir).filter(f => f.endsWith('.json')).sort()) {
        try { catalog.add(repo, JSON.parse(fs.readFileSync(path.join(kdir, f), 'utf8'))); } catch { /* the repo's own check reports bad files */ }
      }
    }
  }
  return catalog;
}
