// Definition checks for the cryptoAnarchy data repos (template: chaosD6 GameModels tools/check.mjs + the Effects
// fair-line validator). This file is the source; tools/defs-sync.mjs copies it byte-for-byte into each data repo's
// tools/ and records its sha256 in tools/pins.json (players must not edit tools/).
//
//   node tools/check.mjs [--json]      run from a data repo: schema, ranges, enums, ids, cross-refs, JsonLogic,
//                                      fair-line price verdicts, index.json freshness
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const canonicalJson = (x) => Array.isArray(x) ? `[${x.map(canonicalJson).join(',')}]`
  : x && typeof x === 'object' ? `{${Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson(x[k])}`).join(',')}}`
  : JSON.stringify(x);
export const sha = (x) => crypto.createHash('sha256').update(canonicalJson(x)).digest('hex');

// ---- kinds ------------------------------------------------------------------------------------------------
const GOOD_CATEGORIES = ['food', 'drink', 'clothing', 'housing', 'furniture', 'tools', 'vehicles', 'electronics', 'energy', 'health', 'education', 'art', 'raw_material', 'digital', 'household', 'other'];
const SERVICE_CATEGORIES = ['care', 'beauty', 'repair', 'transport', 'education', 'health', 'household', 'digital', 'legal', 'creative', 'food', 'security', 'construction', 'housing', 'utilities', 'telecom', 'fitness', 'hospitality', 'other'];
const PROJECT_CATEGORIES = ['energy', 'mobility', 'food', 'housing', 'education', 'health', 'water', 'culture', 'digital', 'environment', 'other'];
const INFRA_DOMAINS = ['roads', 'police', 'healthcare', 'water', 'energy', 'education', 'transport', 'parks', 'waste', 'communications', 'housing', 'militia', 'justice', 'culture', 'social', 'environment'];
// infrastructure obligations in groups (user 2026-12-12: community work … seeding trees, replanting, gardens … repairing,
// repainting, building …)
export const INFRA_GROUPS = ['community_work', 'greening', 'repair_and_building', 'learning', 'health_support', 'safety'];
const SECTORS = ['agriculture', 'automotive', 'electronics', 'construction', 'textiles', 'energy', 'food_processing', 'chemicals', 'machinery', 'software', 'pharma', 'furniture', 'bicycles', 'printing'];
export const REPO_OF_PREFIX = { good_: 'goods', svc_: 'services', infra_: 'infrastructure', ind_: 'industry', fac_: 'industry', prod_: 'industry', prj_: 'projects' };
export const DIR_OF_PREFIX = { good_: 'goods', svc_: 'services', infra_: 'infrastructure', ind_: 'industries', fac_: 'factories', prod_: 'products', prj_: 'projects' };
export const SIBLING_DIR = { goods: 'cryptoAnarchy-Goods', services: 'cryptoAnarchy-Services', infrastructure: 'cryptoAnarchy-Infrastructure', industry: 'cryptoAnarchy-Industry', projects: 'cryptoAnarchy-Projects' };

// What a voucher stands for (barter economy: every holding is a voucher; the golden Lion only measures it).
export const VOUCHER_KINDS = ['good', 'service', 'project_effort', 'industry_effort', 'infrastructure_participation'];

const common = {
  schema: { t: 'string' }, id: { t: 'string' }, name: { t: 'string', max: 80 }, version: { t: 'semver' },
  text: { t: 'string', max: 1200, opt: true }, tags: { t: 'strings', opt: true }, source: { t: 'object', opt: true },
  card: { t: 'object', opt: true }, voucher: { t: 'enum', of: VOUCHER_KINDS, opt: true }, requirements: { t: 'logic', opt: true }, max_units: { t: 'int', min: 1, max: 1e9, opt: true },
};
const priced = { ref_value: { t: 'int', min: 1, max: 1e12 }, unit: { t: 'string', max: 24 }, lifespan: { t: 'enum', of: ['short', 'long'] }, inputs: { t: 'refunits', opt: true }, labour_hours: { t: 'num', min: 0, max: 100000, opt: true } };

export const KINDS = {
  goods: { schema: 'ca.good/1', prefix: 'good_', gsp: ['good'], fields: { ...common, ...priced, gsp: { t: 'enum', of: ['good'] },
    category: { t: 'enum', of: GOOD_CATEGORIES }, expiry_days: { t: 'int', min: 1, max: 36500, opt: true }, raw_material: { t: 'bool', opt: true },
    quality: { t: 'object', opt: true } } },
  services: { schema: 'ca.service/1', prefix: 'svc_', gsp: ['service'], fields: { ...common, ...priced, gsp: { t: 'enum', of: ['service'] },
    category: { t: 'enum', of: SERVICE_CATEGORIES }, duration_minutes: { t: 'int', min: 1, max: 525600 }, where: { t: 'enum', of: ['on_site', 'remote', 'provider_site'] },
    skills: { t: 'strings', opt: true }, consumes: { t: 'refunits', opt: true }, social_service: { t: 'bool', opt: true }, cancellation_hours: { t: 'int', min: 0, max: 720, opt: true } } },
  infrastructure: { schema: 'ca.infrastructure/1', prefix: 'infra_', gsp: ['good', 'service'], fields: { ...common, ...priced, gsp: { t: 'enum', of: ['good', 'service'] },
    domain: { t: 'enum', of: INFRA_DOMAINS }, category: { t: 'enum', of: INFRA_GROUPS, opt: true }, owner: { t: 'enum', of: ['pool'] }, scope: { t: 'enum', of: ['local', 'regional', 'central'] },
    budget: { t: 'object' }, capacity: { t: 'object' }, zone: { t: 'object' }, governance: { t: 'object' }, maintenance_days: { t: 'int', min: 1, max: 36500 },
    logic: { t: 'object', opt: true } } },
  industries: { schema: 'ca.industry/1', prefix: 'ind_', gsp: null, fields: { ...common, sector: { t: 'enum', of: SECTORS }, branch: { t: 'string' },
    factories: { t: 'ids', prefix: 'fac_' }, products: { t: 'ids', prefix: 'prod_' } } },
  factories: { schema: 'ca.factory/1', prefix: 'fac_', gsp: ['good'], fields: { ...common, ...priced, gsp: { t: 'enum', of: ['good'] }, industry: { t: 'id', prefix: 'ind_' },
    produces: { t: 'array' }, inputs_per_cycle: { t: 'refunits', opt: true }, workers: { t: 'object' }, capacity: { t: 'object' }, ownership: { t: 'object' },
    energy_kwh_per_cycle: { t: 'num', min: 0, max: 1e9, opt: true } } },
  products: { schema: 'ca.product/1', prefix: 'prod_', gsp: ['good', 'service'], fields: { ...common, ...priced, gsp: { t: 'enum', of: ['good', 'service'] }, industry: { t: 'id', prefix: 'ind_' },
    category: { t: 'enum', of: GOOD_CATEGORIES }, expiry_days: { t: 'int', min: 1, max: 36500, opt: true } } },
  projects: { schema: 'ca.project/1', prefix: 'prj_', gsp: ['promise'], fields: { ...common, ...priced, gsp: { t: 'enum', of: ['promise'] },
    category: { t: 'enum', of: PROJECT_CATEGORIES, opt: true }, goal: { t: 'string', max: 600 }, promise: { t: 'object' }, funding: { t: 'object' }, party: { t: 'object' }, milestones: { t: 'array', opt: true },
    social: { t: 'bool', opt: true }, scope: { t: 'enum', of: ['local', 'regional', 'central'], opt: true } } },
};

// JsonLogic roots a definition may read (chaosD6 CONTEXT_ROOTS): the acting person, the holding, the region, the rules.
export const LOGIC_ROOTS = new Set(['person', 'holding', 'region', 'rules', 'pool', 'trade', 'now']);
const LOGIC_OPS = new Set(['var', 'missing', 'cond', 'if', '?:', 'and', 'or', '!', '!!', '==', '===', '!=', '!==', '>', '>=', '<', '<=', '+', '-', '*', '/', '%', 'min', 'max', 'floor', 'round', 'cat', 'substr', 'in', 'merge', 'map', 'filter', 'reduce', 'all', 'some', 'none']);

function scanLogic(rule, errs, where, conds) {
  if (Array.isArray(rule)) { rule.forEach(r => scanLogic(r, errs, where, conds)); return; }
  if (!rule || typeof rule !== 'object') return;
  const keys = Object.keys(rule);
  if (keys.length !== 1) return;   // a literal object (data)
  const op = keys[0], a = rule[op];
  if (!LOGIC_OPS.has(op)) { errs.push(`${where}: unknown JsonLogic op ${op}`); return; }
  if (op === 'var') { const p = Array.isArray(a) ? a[0] : a; if (typeof p === 'string' && p && !LOGIC_ROOTS.has(p.split('.')[0]) && !['current', 'accumulator'].includes(p.split('.')[0])) errs.push(`${where}: var root "${p.split('.')[0]}" not allowed (${[...LOGIC_ROOTS].join(', ')})`); }
  if (op === 'cond') { const n = Array.isArray(a) ? a[0] : a; if (!conds.has(n)) errs.push(`${where}: unknown condition ${n}`); }
  scanLogic(a, errs, where, conds);
}

function checkField(v, spec, key, errs, where) {
  if (v === undefined) { if (!spec.opt) errs.push(`${where}: ${key} missing`); return; }
  const bad = (m) => errs.push(`${where}: ${key} ${m}`);
  switch (spec.t) {
    case 'string': if (typeof v !== 'string' || !v.trim()) bad('must be a non-empty string'); else if (spec.max && v.length > spec.max) bad(`longer than ${spec.max}`); break;
    case 'semver': if (!/^\d+\.\d+\.\d+$/.test(String(v))) bad('must be semver x.y.z'); break;
    case 'int': if (!Number.isInteger(v) || v < spec.min || v > spec.max) bad(`must be an integer ${spec.min}..${spec.max}`); break;
    case 'num': if (!Number.isFinite(v) || v < spec.min || v > spec.max) bad(`must be a number ${spec.min}..${spec.max}`); break;
    case 'bool': if (typeof v !== 'boolean') bad('must be true/false'); break;
    case 'enum': if (!spec.of.includes(v)) bad(`must be one of ${spec.of.join(', ')}`); break;
    case 'strings': if (!Array.isArray(v) || !v.every(s => typeof s === 'string')) bad('must be a list of strings'); break;
    case 'object': if (!v || typeof v !== 'object' || Array.isArray(v)) bad('must be an object'); break;
    case 'array': if (!Array.isArray(v)) bad('must be a list'); break;
    case 'logic': if (!v || typeof v !== 'object') bad('must be JsonLogic'); break;
    case 'id': if (typeof v !== 'string' || !v.startsWith(spec.prefix)) bad(`must be a ${spec.prefix}* id`); break;
    case 'ids': if (!Array.isArray(v) || !v.every(s => typeof s === 'string' && s.startsWith(spec.prefix))) bad(`must be a list of ${spec.prefix}* ids`); break;
    case 'refunits': if (!Array.isArray(v) || !v.every(x => x?.def && typeof x.def.id === 'string' && typeof x.def.repo === 'string' && Number.isFinite(x.units) && x.units > 0)) bad('must be [{ def: { repo, id }, units > 0 }]'); break;
    default: bad(`unknown spec ${spec.t}`);
  }
}

/** Load every definition of a repo dir → { defs: Map id → { kind, def, file } , errs } */
export function loadRepo(repoDir) {
  const defs = new Map(), errs = [];
  for (const [kind] of Object.entries(KINDS)) {
    const d = path.join(repoDir, kind);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter(f => f.endsWith('.json')).sort()) {
      let def;
      try { def = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch (e) { errs.push(`${kind}/${f}: bad JSON (${e.message})`); continue; }
      if (def.id !== f.slice(0, -5)) errs.push(`${kind}/${f}: id "${def.id}" must equal the file name`);
      if (defs.has(def.id)) errs.push(`${kind}/${f}: duplicate id`);
      defs.set(def.id, { kind, def, file: `${kind}/${f}` });
    }
  }
  return { defs, errs };
}

/**
 * Check a repo. siblings: Map repoName → defs Map (for cross-repo refs). hourValue: minor units per labour hour.
 * → { errs[], warns[], verdicts[{ id, ratio, verdict }], count }
 */
export function checkRepo(repoDir, { siblings = new Map(), hourValue = 1369, policy = { tolerance: 0.3, hard_cap: 3, hard_floor: 0.25 } } = {}) {
  const { defs, errs } = loadRepo(repoDir);
  const warns = [], verdicts = [];
  let conds = new Set();
  const condFile = path.join(repoDir, 'lib', 'conditions.json');
  if (fs.existsSync(condFile)) {
    try { const c = JSON.parse(fs.readFileSync(condFile, 'utf8')); conds = new Set(Object.keys(c.conditions || {})); for (const [n, r] of Object.entries(c.conditions || {})) scanLogic(r, errs, `lib/conditions.json#${n}`, conds); } catch (e) { errs.push(`lib/conditions.json: ${e.message}`); }
  }
  const lookup = (ref) => {
    if (!ref) return null;
    const own = defs.get(ref.id);
    const prefix = Object.keys(REPO_OF_PREFIX).find(p => ref.id.startsWith(p));
    if (own && REPO_OF_PREFIX[prefix] === ref.repo) return own.def;
    const sib = siblings.get(ref.repo);
    return sib ? sib.get(ref.id)?.def || null : undefined;   // undefined = cannot tell (sibling repo missing)
  };
  for (const { kind, def, file } of defs.values()) {
    const K = KINDS[kind];
    if (def.schema !== K.schema) errs.push(`${file}: schema must be ${K.schema}`);
    if (!new RegExp(`^${K.prefix}[a-z0-9_]+$`).test(String(def.id))) errs.push(`${file}: id must match ${K.prefix}[a-z0-9_]+`);
    for (const [k, spec] of Object.entries(K.fields)) checkField(def[k], spec, k, errs, file);
    for (const k of Object.keys(def)) if (!K.fields[k]) errs.push(`${file}: unknown field ${k}`);
    if (def.requirements) scanLogic(def.requirements, errs, `${file}#requirements`, conds);
    if (def.logic) for (const [n, r] of Object.entries(def.logic)) scanLogic(r, errs, `${file}#logic.${n}`, conds);
    if (def.lifespan === 'short' && def.expiry_days > 3650) warns.push(`${file}: short lifespan but expiry_days ${def.expiry_days}`);
    // cross references
    const refs = [...(def.inputs || []), ...(def.consumes || []), ...(def.inputs_per_cycle || [])].map(x => x.def);
    if (def.promise?.delivers) refs.push(def.promise.delivers);
    for (const p of def.produces || []) refs.push({ repo: 'industry', id: p.product });
    for (const r of refs) {
      const got = lookup(r);
      if (got === null) errs.push(`${file}: reference ${r.repo}/${r.id} does not exist`);
      else if (got === undefined) warns.push(`${file}: cannot check ${r.repo}/${r.id} (repo ${SIBLING_DIR[r.repo]} not next to this one)`);
    }
    if (kind === 'industries') {
      for (const f of def.factories || []) if (!defs.has(f)) errs.push(`${file}: factory ${f} does not exist`);
      for (const p of def.products || []) if (!defs.has(p)) errs.push(`${file}: product ${p} does not exist`);
      if (def.branch !== `industry/${def.id.slice(4).replace(/_/g, '-')}`) errs.push(`${file}: branch must be industry/${def.id.slice(4).replace(/_/g, '-')}`);
    }
    if (kind === 'factories' || kind === 'products') if (!defs.has(def.industry)) errs.push(`${file}: industry ${def.industry} does not exist`);
    if (kind === 'factories') for (const p of def.produces || []) if (!(Number.isInteger(p.units) && p.units > 0 && Number.isInteger(p.every_days) && p.every_days >= 1)) errs.push(`${file}: produces needs { product, units > 0, every_days ≥ 1 }`);
    if (kind === 'infrastructure') {
      const c = def.capacity || {};
      for (const k of ['max_capacity', 'cost_per_use']) if (!Number.isInteger(c[k]) || c[k] < 0) errs.push(`${file}: capacity.${k} must be an integer ≥ 0`);
      if (!Number.isInteger(def.budget?.capex) || !Number.isInteger(def.budget?.opex_month)) errs.push(`${file}: budget needs integer capex and opex_month`);
      if (!['pool_spend', 'officer_election', 'militia_mandate'].includes(def.governance?.proposal)) errs.push(`${file}: governance.proposal must be pool_spend | officer_election | militia_mandate`);
      if (def.domain === 'militia' && !(def.governance?.max_days > 0 && def.governance.max_days <= 30)) errs.push(`${file}: a militia mandate must be temporary (governance.max_days 1..30)`);
    }
    if (kind === 'projects') {
      if (!Number.isInteger(def.promise?.deliver_days) || def.promise.deliver_days < 1) errs.push(`${file}: promise.deliver_days must be an integer ≥ 1`);
      if (!Number.isInteger(def.funding?.target) || def.funding.target < 1) errs.push(`${file}: funding.target must be an integer ≥ 1`);
      const share = (def.party?.roles || []).reduce((a, r) => a + (r.share_pct || 0), 0);
      if (def.party?.roles?.length && Math.abs(share - 100) > 0.001) errs.push(`${file}: party.roles share_pct must add up to 100 (got ${share})`);
      if (def.promise?.delivers && lookup(def.promise.delivers)?.gsp === 'promise') errs.push(`${file}: no promise for a promise`);
    }
    // fair line: value vs inputs + labour (chaosD6 rebalancing-check idea: ratio to a reference, band verdict)
    if (def.ref_value && (def.inputs?.length || def.labour_hours)) {
      let cost = (def.labour_hours || 0) * hourValue, unknown = false;
      for (const x of def.inputs || []) { const d = lookup(x.def); if (!d?.ref_value) { unknown = true; continue; } cost += d.ref_value * x.units; }
      if (cost > 0 && !unknown) {
        const ratio = Math.round((def.ref_value / cost) * 1000) / 1000;
        const verdict = ratio > policy.hard_cap || ratio < policy.hard_floor ? 'reject' : ratio > 1 + policy.tolerance ? 'overpriced' : ratio < 1 - policy.tolerance ? 'underpriced' : 'ok';
        verdicts.push({ id: def.id, ref_value: def.ref_value, cost: Math.round(cost), ratio, verdict });
        if (verdict === 'reject') errs.push(`${file}: ref_value ${def.ref_value} is ${ratio}× its inputs+labour (${Math.round(cost)}) — outside ${policy.hard_floor}..${policy.hard_cap}`);
      }
    }
  }
  return { errs, warns, verdicts, count: defs.size, defs };
}

/** index.json for a repo: { schema, kinds: { <dir>: { <id>: sha256 } } } */
export function buildIndex(repoDir) {
  const { defs } = loadRepo(repoDir);
  const kinds = {};
  for (const { kind, def } of [...defs.values()].sort((a, b) => (a.def.id < b.def.id ? -1 : 1))) (kinds[kind] || (kinds[kind] = {}))[def.id] = sha(def);
  return { schema: 'ca.index/1', kinds };
}
