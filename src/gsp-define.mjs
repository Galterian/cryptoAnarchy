// New GSP (user 2026-12-12: "rename the Projects to New GSP … The New product should be renamed to new Goods, where you
// should mention the Group of the new Goods. A title and detailed description. Also the required infrastructure needed for
// producing this — in case you need a machine that is an infrastructure (optional). The infrastructure will be fully
// sponsored by the global pool. After these parameters are added you may call 8B to define the gL reference and its other
// parameters like weight, height, expiration as how long it is good to use"; "make the similar section … for services").
//
// A new Good or Service is a definition the catalog does not have. It travels inside the event that first makes it
// (produce {def, units, inputs, define}) or registers it (gsp_register {def, units, define}); the fold keeps it in
// S.new_defs and every later event may name it like a catalog def. The machines it needs are not paid by the maker:
// the global pool sponsors them (S.infra_requests), so they stay out of its fair line.
//   normDefine(raw, { gsp, catalog, by })  → { define, problems }   the one normal form (the ledger refolds it to compare)
//   fairOf(define, catalog, hourValue)    → { cost, ratio, verdict }  inputs + labour_hours × hour value vs ref_value
//   defineGsp({ S, catalog, gsp, group, name, text, infrastructure, template?, cfg, onText }) → { source, define, fair, problems, why }
//   template: a catalog item (or one defined in the ledger) the new one is based on (user 2026-12-12: "Goods and services
//   should be able to base on the templates as well"): its numbers are the start, the 8B adapts them to the description
import { hashOf } from './canonical.mjs';

export const HOUR_VALUE = 1369;                    // one labour hour (start pack / 168 h), as the data repos' policy.json
const BAND = { tolerance: 0.3, floor: 0.25, cap: 3 };
const WHERE = ['provider_site', 'on_site', 'remote'];   // the Services repo's enum: at the provider's, at the client's, online
const PREFIX = { good: 'good_', service: 'svc_' };
const REPO = { good: 'goods', service: 'services' };
const num = (x, lo, hi, dec = 2) => { const n = Number(x); return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 10 ** dec) / 10 ** dec : null; };
const txt = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const slugOf = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'new';
export const repoOf = (gsp) => REPO[gsp] || null;

/** The groups to pick from: the catalog's categories of that repo (food, clothing … / care, repair …). */
export function groupsOf(catalog, gsp) {
  const m = new Map();
  for (const d of catalog.list(REPO[gsp])) if (d.gsp === gsp && d.category) m.set(d.category, (m.get(d.category) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([c]) => c);
}

/** The one normal form of a new Good / Service definition (ca.good/1, ca.service/1). */
export function normDefine(raw, { gsp = raw?.gsp, catalog = null, by = null } = {}) {
  const problems = [];
  if (!REPO[gsp]) return { define: null, problems: ['define: a new Good or Service'] };
  const name = txt(raw?.name, 80);
  if (name.length < 2) return { define: null, problems: ['define: a title'] };
  const id = typeof raw?.id === 'string' && new RegExp(`^${PREFIX[gsp]}[a-z0-9_]{2,60}$`).test(raw.id) ? raw.id : `${PREFIX[gsp]}${slugOf(name)}`;
  const category = slugOf(raw?.category || 'other').slice(0, 30);
  const ref = Number.isInteger(raw?.ref_value) && raw.ref_value >= 1 && raw.ref_value <= 1e9 ? raw.ref_value : null;
  if (!ref) problems.push('define: a gL reference (ref_value)');
  const d = { schema: gsp === 'good' ? 'ca.good/1' : 'ca.service/1', id, name, version: '1.0.0', gsp, category, unit: txt(raw?.unit, 24) || (gsp === 'good' ? 'piece' : 'hour'), ref_value: ref || 1,
    lifespan: raw?.lifespan === 'long' ? 'long' : 'short' };
  const exp = num(raw?.expiry_days, 1, 36500, 0);
  if (exp) d.expiry_days = exp;                                        // how long it is good to use
  const lh = num(raw?.labour_hours, 0, 10000);
  if (lh) d.labour_hours = lh;
  if (gsp === 'good') {
    const w = num(raw?.weight_kg, 0.001, 100000, 3);
    if (w) d.weight_kg = w;
    const sz = {};
    for (const k of ['height', 'width', 'depth']) { const v = num(raw?.size_cm?.[k], 0.1, 100000, 1); if (v) sz[k] = v; }
    if (Object.keys(sz).length) d.size_cm = sz;
    const ins = [];
    for (const x of Array.isArray(raw?.inputs) ? raw.inputs.slice(0, 20) : []) {
      const ref2 = x?.def && typeof x.def === 'object' ? { repo: String(x.def.repo || ''), id: String(x.def.id || '') } : null, u = num(x?.units, 0.001, 100000, 3);
      if (!ref2 || !u) continue;
      if (catalog && !catalog.resolve(ref2)) { problems.push(`define: ${ref2.id} is not in the catalog — dropped from its inputs`); continue; }
      ins.push({ def: ref2, units: u });
    }
    if (ins.length) d.inputs = ins;
    if (raw?.raw_material === true) d.raw_material = true;
  } else {
    const dm = num(raw?.duration_minutes, 1, 525600, 0);
    if (dm) d.duration_minutes = dm;
    d.where = WHERE.includes(raw?.where) ? raw.where : 'provider_site';
  }
  const infra = (Array.isArray(raw?.infrastructure) ? raw.infrastructure : []).slice(0, 8).map(x => ({ name: txt(x?.name ?? x, 80), ...(txt(x?.text, 200) ? { text: txt(x.text, 200) } : {}) })).filter(x => x.name.length > 1);
  if (infra.length) { d.infrastructure = infra; d.infrastructure_sponsor = 'pool:global'; }
  const tags = [...new Set((Array.isArray(raw?.tags) ? raw.tags : []).map(t => slugOf(t).slice(0, 24)).filter(Boolean))].slice(0, 8);
  if (tags.length) d.tags = tags;
  d.text = String(raw?.text ?? '').trim().slice(0, 2000);
  d.source = { collection: 'ledger', by: typeof (raw?.source?.by ?? by) === 'string' ? String(raw?.source?.by ?? by).slice(0, 60) : 'someone' };
  return { define: d, problems };
}

/** The fair line: inputs (catalog ref values) + labour hours, against ref_value. Machines (sponsored) are left out. */
export function fairOf(d, catalog, hourValue = HOUR_VALUE) {
  let cost = (d.labour_hours || 0) * hourValue, unknown = false;
  for (const x of d.inputs || []) { const c = catalog?.resolve(x.def); if (c) cost += c.ref_value * x.units; else unknown = true; }
  cost = Math.round(cost);
  if (!cost || unknown) return { cost, ratio: null, verdict: 'unchecked' };
  const ratio = Math.round((d.ref_value / cost) * 100) / 100;
  return { cost, ratio, verdict: ratio < BAND.floor || ratio > BAND.cap ? 'rejected' : ratio > 1 + BAND.tolerance ? 'overpriced' : ratio < 1 - BAND.tolerance ? 'underpriced' : 'fair' };
}

/** The ledger's check of body.define → '' or why (the normal form, a free id, inside the fair line's hard band). */
export function defineProblem(define, b, { catalog, S, by }) {
  if (!define || typeof define !== 'object' || JSON.stringify(define).length > 8000) return 'define: a definition object (≤ 8 kB)';
  const { define: n, problems } = normDefine(define, { gsp: define.gsp, catalog, by });
  if (!n) return problems[0];
  if (hashOf(n) !== hashOf(define)) return 'define: not in its normal form (let the node draft it)';
  if (!b.def || b.def.repo !== REPO[n.gsp] || b.def.id !== n.id) return `define: def must be { repo: '${REPO[n.gsp]}', id: '${n.id}' }`;
  const had = S.new_defs?.get(`${REPO[n.gsp]}/${n.id}`);
  if (had && had.sha256 !== hashOf(n)) return `define: ${n.id} is defined already (by ${had.raw.source?.by?.slice(0, 10) || 'someone'}): pick another title`;
  if (!had && catalog.resolve({ repo: REPO[n.gsp], id: n.id })) return `define: ${n.id} is in the catalog already — make it from there`;
  if (fairOf(n, catalog).verdict === 'rejected') return 'define: its gL reference is outside the fair line (0.25× … 3× its inputs and work)';
  return '';
}

// ---- the 8B ------------------------------------------------------------------------------------------------------
const SCHEMA = {
  good: { type: 'object', required: ['unit', 'ref_value_gl', 'lifespan', 'why'], properties: {
    unit: { type: 'string', maxLength: 24 }, ref_value_gl: { type: 'number' }, labour_hours: { type: 'number' },
    weight_kg: { type: 'number' }, size_cm: { type: 'object', properties: { height: { type: 'number' }, width: { type: 'number' }, depth: { type: 'number' } } },
    lifespan: { type: 'string', enum: ['short', 'long'] }, expiry_days: { type: 'number' },
    inputs: { type: 'array', maxItems: 12, items: { type: 'object', required: ['use', 'units'], properties: { use: { type: 'string' }, units: { type: 'number' } } } },
    tags: { type: 'array', maxItems: 6, items: { type: 'string' } }, why: { type: 'string', maxLength: 400 } } },
  service: { type: 'object', required: ['unit', 'ref_value_gl', 'duration_minutes', 'why'], properties: {
    unit: { type: 'string', maxLength: 24 }, ref_value_gl: { type: 'number' }, duration_minutes: { type: 'number' }, labour_hours: { type: 'number' },
    where: { type: 'string', enum: WHERE }, lifespan: { type: 'string', enum: ['short', 'long'] }, expiry_days: { type: 'number' },
    tags: { type: 'array', maxItems: 6, items: { type: 'string' } }, why: { type: 'string', maxLength: 400 } } },
};
const SYSTEM = (gsp) => `You define a NEW ${gsp === 'good' ? 'Good' : 'Service'} for the cryptoAnarchy barter catalog. Nothing is paid in money; the golden Lion (gL) only measures value: one hour of work is worth ${HOUR_VALUE / 100} gL. From its group, title, description and the machines it needs (sponsored by the global pool — do NOT count them in its value), give: the unit it is counted in, its gL reference for one unit (about its materials plus its work hours, like the similar catalog items listed), the work hours per unit, ${gsp === 'good' ? 'its weight in kg and size in cm (height, width, depth) per unit, short or long lifespan, how many days it is good to use (expiry_days; leave it out if it keeps for years), and what it is made of: catalog ids from the list only, units per unit made' : 'how long it takes in minutes, where it is done (provider_site: at the provider’s, on_site: at the client’s, remote: online), and how many days a voucher of it stays good to use (expiry_days)'}. A short reason in why.`;

/** A template's numbers, as the fields of a new definition (its id, name, text and source are the new one's). */
export function fromTemplate(t) {
  const r = t?.raw || {};
  return { unit: r.unit || t?.unit, ref_value: r.ref_value ?? t?.ref_value, labour_hours: r.labour_hours, lifespan: r.lifespan || t?.lifespan, expiry_days: r.expiry_days, inputs: r.inputs, raw_material: r.raw_material,
    weight_kg: r.weight_kg, size_cm: r.size_cm, duration_minutes: r.duration_minutes, where: r.where, tags: r.tags, infrastructure: r.infrastructure };
}
function context({ catalog, gsp, group, name, text, infrastructure, template = null }) {
  const same = catalog.list(REPO[gsp]).filter(d => d.gsp === gsp && d.category === group).slice(0, 14);
  const near = same.length ? same : catalog.list(REPO[gsp]).filter(d => d.gsp === gsp).slice(0, 10);
  const line = (d) => `${d.id}: ${d.name} — ${d.ref_value / 100} gL per ${d.unit}${d.raw?.labour_hours ? `, ${d.raw.labour_hours} h` : ''}${d.raw?.expiry_days ? `, good ${d.raw.expiry_days} d` : ''}${d.raw?.duration_minutes ? `, ${d.raw.duration_minutes} min` : ''}`;
  const mats = gsp === 'good' ? [...catalog.list('goods').filter(d => d.raw_material || d.category === 'raw_material'), ...catalog.list('industry').filter(d => d.gsp === 'good')].slice(0, 40) : [];
  const tpl = template ? `\n\nIt is based on the template ${template.id} (${template.name}): ${JSON.stringify(fromTemplate(template))} — start from these numbers (ref_value in minor units, 100 = 1 gL) and change what the description changes.` : '';
  return `The new ${gsp}: “${name}” in the group ${group}.${tpl}\nDescription: ${String(text || '').slice(0, 1500) || '(none)'}\nMachines / infrastructure it needs (sponsored by the global pool): ${(infrastructure || []).map(x => x.name + (x.text ? ` (${x.text})` : '')).join('; ') || 'none'}\n\nSimilar catalog items:\n${near.map(line).join('\n')}${mats.length ? `\n\nMaterials and parts it may be made of (ids):\n${mats.map(line).join('\n')}` : ''}`;
}

/** Without the 8B: the group's median value and the nearest item's unit, lifespan and days. */
function byRule({ catalog, gsp, group, name }) {
  const same = catalog.list(REPO[gsp]).filter(d => d.gsp === gsp && d.category === group);
  const pool = same.length ? same : catalog.list(REPO[gsp]).filter(d => d.gsp === gsp);
  const words = slugOf(name).split('_').filter(w => w.length > 2);
  const near = [...pool].sort((a, b) => words.filter(w => b.name.toLowerCase().includes(w)).length - words.filter(w => a.name.toLowerCase().includes(w)).length)[0];
  const vals = pool.map(d => d.ref_value).sort((a, b) => a - b), med = vals[Math.floor(vals.length / 2)] || HOUR_VALUE;
  return { unit: near?.unit, ref_value: near && words.some(w => near.name.toLowerCase().includes(w)) ? near.ref_value : med, lifespan: near?.lifespan, expiry_days: near?.raw?.expiry_days,
    labour_hours: near?.raw?.labour_hours, duration_minutes: near?.raw?.duration_minutes, where: near?.raw?.where, why: `by rule: ${near ? `like ${near.name}` : 'the group’s median'} (the 8B was not asked or not reachable)` };
}

export async function defineGsp({ S, catalog, gsp, group, name, text = '', infrastructure = [], template = null, by = null, cfg = null, fetchImpl, onText = null } = {}) {
  const t0 = Date.now();
  if (!REPO[gsp]) return { error: 'a new Good or Service', ms: 0 };
  if (txt(name, 80).length < 2) return { error: 'a title first', ms: 0 };
  const tpl = template ? catalog.resolve(template) : null;
  if (template && (!tpl || tpl.gsp !== gsp)) return { error: `no such ${gsp} template`, ms: 0 };
  const base = { gsp, category: group, name, text, ...(tpl ? { infrastructure: tpl.raw?.infrastructure || [] } : {}), ...(infrastructure.length || !tpl ? { infrastructure } : {}) };
  const finish = (raw, source, extra = {}) => {
    const { define, problems } = normDefine({ ...base, ...raw }, { gsp, catalog, by });
    if (!define) return { error: problems.join('; '), ms: Date.now() - t0 };
    // a free id: one the catalog and the ledger do not have yet
    const taken = (id) => catalog.resolve({ repo: REPO[gsp], id }) || S?.new_defs?.has(`${REPO[gsp]}/${id}`);
    if (taken(define.id)) { const root = define.id.slice(0, 56); let k = 2; while (taken(`${root}_${k}`)) k++; define.id = `${root}_${k}`; }
    let fair = fairOf(define, catalog);
    if (fair.verdict === 'rejected') { problems.push(`${define.ref_value / 100} gL is outside the fair line — set to its inputs and work, ${fair.cost / 100} gL`); define.ref_value = fair.cost; fair = fairOf(define, catalog); }
    return { source, define, fair, problems, why: raw.why || '', ms: Date.now() - t0, ...extra };
  };
  const fallback = (why) => (tpl ? { ...fromTemplate(tpl), why: `the template ${tpl.name}, as it is${why ? ` (${why})` : ''}` } : byRule({ catalog, gsp, group, name }));
  if (!cfg?.url) return finish(fallback(), tpl ? 'template' : 'rule', { llm_error: 'no 8B configured' });
  const { askJson } = await import('./llm.mjs');
  const r = await askJson(cfg, { system: SYSTEM(gsp), user: context({ catalog, gsp, group, name, text, infrastructure, template: tpl }), schema: SCHEMA[gsp], name: `new_${gsp}`, maxTokens: 900, onText, ...(fetchImpl ? { fetchImpl } : {}) });
  if (r.error) return finish(fallback(`8B: ${r.error}`), tpl ? 'template' : 'rule', { llm_error: `8B: ${r.error}` });
  const j = r.json || {}, ids = new Map(catalog.list().map(d => [d.id, d]));
  const inputs = (Array.isArray(j.inputs) ? j.inputs : []).map(x => { const d = ids.get(String(x?.use || '').trim()) || catalog.list().find(c => c.name.toLowerCase() === String(x?.use || '').trim().toLowerCase()); return d ? { def: { repo: d.repo, id: d.id }, units: x.units } : null; }).filter(Boolean);
  return finish({ ...(tpl ? fromTemplate(tpl) : {}), ...j, ref_value: Math.round(Number(j.ref_value_gl) * 100) || tpl?.ref_value || null, inputs: inputs.length || !tpl ? inputs : tpl.raw?.inputs }, '8b', { via: r.via, ...(r.fell_back ? { fell_back: r.fell_back } : {}) });
}
