// Planning a new project (user 2026-12-09: "Add an option to start a new project", "use 8B to help me with the plan").
// A project is a promise voucher of a Projects-repo template (school garden, community bicycles, solar roof …): its
// lead registers it (gsp_register) and offers its shares (offer), each share asking the backers for what the project
// needs — materials and their own work hours (svc_project_work_hour, project effort) — worth about one share.
// The 8B drafts the plan from a free text; every part is then checked here against the catalog (the template and each
// asked def exist), the units are whole, the shares fit the template's party, and what a share asks is worth the
// share within the barter tolerance (else scaled to it). No 8B → the template's own plan: work hours worth a share.
//   planProject({ S, catalog, text, cfg, fetchImpl }) → { source, plan, problems, ms, llm_error? }
// The 8B also reports what it needs in addition (user 2026-12-09: "Make the 8B report what he needs in addition. To do as
// much as he can"): needs — materials, tools, skills, people, permissions, information or catalog items the plan cannot
// ask for yet; questions for the person; the assumptions it made to plan anyway. Nothing it says is lost: an ask that is
// not in the catalog becomes a need, and a plan for an unknown template keeps its steps, needs and questions on the
// template nearest the idea (source '8b+template').
// A product no template makes (user 2026-12-11: a skateboard planned on the bicycle chain): the 8B says the template
// does not fit (fits: false) and drafts the project's own recipe — its parts down to raw materials, work hours and roles —
// checked here (src/project-tree.mjs normRecipe) and kept with the project (project_plan.recipe), never in the catalog;
// a raw material the catalog lacks becomes a need. Without the 8B, an idea no template matches says so.
//   plan: { template, title, shares, days, asks: [{ def, name, units, value }], ask_value, share_value, fair, steps, fits, recipe?,
//           needs: [{ what, kind, why }], questions: [string], assumptions: [string], why, events: [gsp_register body, offer body (holding: the register event's hash, filled in on signing)] }
import { askJson } from './llm.mjs';
import { normRecipe, plannedTree, availableIn, RECIPE_LIMITS } from './project-tree.mjs';

export const NEED_KINDS = ['material', 'tool', 'skill', 'people', 'permission', 'place', 'information', 'catalog'];

const INPUTS = { type: 'array', maxItems: RECIPE_LIMITS.inputs, items: { type: 'object', required: ['use', 'units'], properties: { use: { type: 'string', description: 'a part id (p1 …), a catalog id from the list, or the short name of a raw material the list lacks' }, units: { type: 'number', description: 'per one unit of what it goes into' }, deliver_days: { type: 'number', description: 'days it travels from its supplier or workshop to where it is used (0 on the spot)' }, source_days: { type: 'number', description: 'a raw material: days to find or order it (2 when not said)' } } } };

export const PLAN_SCHEMA = {
  type: 'object', required: ['template', 'title', 'shares', 'asks', 'steps'],
  properties: {
    template: { type: 'string', description: 'the id of one of the project templates listed' },
    title: { type: 'string', maxLength: 80 },
    shares: { type: 'integer', minimum: 1, maximum: 50, description: 'how many backers (one share each)' },
    asks: { type: 'array', maxItems: 6, description: 'what ONE share asks from a backer: catalog ids from the list, materials and svc_project_work_hour',
      items: { type: 'object', required: ['def', 'units'], properties: { def: { type: 'string' }, units: { type: 'integer', minimum: 1 } } } },
    days: { type: 'integer', minimum: 7, maximum: 120, description: 'how long the shares are open' },
    steps: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 160 }, description: 'the plan, step by step' },
    why: { type: 'string', maxLength: 300 },
    needs: { type: 'array', maxItems: 10, description: 'what the project needs in addition that the shares cannot ask for (not in the list), or must be arranged outside the barter',
      items: { type: 'object', required: ['what', 'kind'], properties: { what: { type: 'string', maxLength: 120 }, kind: { type: 'string', enum: NEED_KINDS }, why: { type: 'string', maxLength: 160 } } } },
    questions: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 160 }, description: 'what you need to know from the person to plan it better' },
    assumptions: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 160 }, description: 'what you assumed because it was not said' },
    fits: { type: 'boolean', description: 'true if the template delivers what the idea makes; false if it is only the nearest' },
    recipe: { type: 'object', description: 'when fits is false: the product the idea makes, broken into its parts down to raw materials',
      required: ['product', 'parts'],
      properties: {
        product: { type: 'object', required: ['name', 'inputs'], properties: { name: { type: 'string', maxLength: 60 }, unit: { type: 'string', maxLength: 20 }, labour_hours: { type: 'number', description: 'assembly hours per unit' }, role: { type: 'string' }, inputs: INPUTS } },
        units_per_share: { type: 'integer', minimum: 1, maximum: 100 },
        roles: { type: 'array', maxItems: RECIPE_LIMITS.roles, items: { type: 'object', required: ['role', 'count'], properties: { role: { type: 'string', maxLength: 40 }, count: { type: 'integer', minimum: 1, maximum: 20 } } } },
        parts: { type: 'array', maxItems: RECIPE_LIMITS.parts, items: { type: 'object', required: ['id', 'name', 'inputs'], properties: { id: { type: 'string', description: 'p1, p2 …' }, name: { type: 'string', maxLength: 60 }, labour_hours: { type: 'number', description: 'work hours per unit' }, role: { type: 'string', description: 'one of roles' }, deliver_days: { type: 'number', description: 'days it travels to where it is used: 0 in the same workshop, more from another town or region' }, inputs: INPUTS } } },
      } },
  },
};

const SYSTEM = `You plan community projects in a barter economy. Nothing is paid in money: backers bring materials and their own
work hours, worth about one share each; the golden Lion (gL) only measures value. Pick the project template that fits the
person's idea, a short title, how many backers, what ONE share asks (catalog ids from the list only; include
svc_project_work_hour for the work), how long the shares stay open, and the steps to get it done. Do as much as you can: always give a complete plan, even
when something was not said — assume what is reasonable and list it under assumptions. Then report what you need in
addition: under needs, everything the project needs that the list does not offer or that must be arranged outside the
barter (a tool, a skill, permission for a site, a place, people, information; kind catalog = an item missing from the
list), and under questions what you would ask the person to plan it better.
Each template delivers one product. If none delivers what the idea makes, still pick the nearest template (it carries
the shares), set fits to false and give recipe: the product the idea makes, its parts down to raw materials (inputs per
unit: a part id, a catalog id from the list, or the short name of a raw material the list lacks), the work hours per
unit of each part, the roles of the people who make them (each part names its role), and the days each part and each
input travels to where it is used (deliver_days: 0 in the same workshop, 1–3 from another town, more from another
region) — the raw materials too, from their supplier to the workshop: they are ordered in advance, and the plan leaves
those days between the phases, as a supply chain does. A part the list does not offer, or that nobody has yet (marked
"nobody has it"), is a new part of the recipe, made from its own raw materials. Answer as JSON.`;

const WORK = 'svc_project_work_hour';
const gl = (minor) => `${(minor / 100).toFixed(2)} gL`;

export function templates(catalog) {
  return catalog.list('projects').filter(d => d.gsp === 'promise');
}
const shareValue = (t) => t.raw?.funding?.unit_price || t.ref_value || 0;
const valueOf = (S, d) => S?.market?.get(d.id)?.value ?? d.ref_value ?? 0;
const byId = (catalog, id) => catalog.list().find(d => d.id === id) || null;

/** The prompt: the templates, the defs a share may ask for (with their measure), the person's idea. */
export function planContext({ S, catalog, text = '', maxDefs = 70 }) {
  const have = S?.holdings ? availableIn(S) : null;
  const T = templates(catalog).map(t => `${t.id}: ${t.name} — ${t.raw?.goal || ''} (a share ≈ ${gl(shareValue(t))}; delivers ${t.raw?.promise?.delivers?.id || '—'} ×${t.raw?.promise?.units_per_share || 1} per share; ${t.raw?.funding?.min_backers || 1}..${t.raw?.party?.max_party || 20} backers)`);
  const defs = catalog.list().filter(d => (d.repo === 'goods' || d.id === WORK || d.repo === 'industry') && d.gsp !== 'promise')
    .sort((a, b) => (b.id === WORK) - (a.id === WORK) || a.id.localeCompare(b.id)).slice(0, maxDefs)
    .map(d => `${d.id} (${d.name}, ≈ ${gl(valueOf(S, d))} per ${d.unit || 'unit'}${have && d.id !== WORK ? (have.has(d.id) ? ', someone has it' : ', nobody has it') : ''})`);
  return `Project templates:\n${T.join('\n')}\n\nWhat a share may ask for:\n${defs.join('\n')}\n\nThe person's idea: ${text || '(none: suggest a useful local project)'}`;
}

/** The steps a recipe takes, in the order of its schedule (user 2026-12-11: "does not create the products required from
 *  raw materials and does not create the raw materials if they are missing as steps"): bring the raw materials, find or
 *  make the ones the catalog lacks, make each part — who, which days — and assemble the product. */
export function stepsOf(catalog, t, recipe, shares, available = null) {
  const tree = plannedTree(catalog, t, { shares, recipe, available });
  if (!tree) return [];
  const d = (iso) => Date.parse(iso) / 864e5, span = (b) => `Day ${Math.floor(d(b.start)) + 1}${Math.ceil(d(b.end)) > Math.floor(d(b.start)) + 1 ? `–${Math.ceil(d(b.end))}` : ''}`;
  const few = (xs, n = 4) => (xs.length > n ? `${xs.slice(0, n).join(', ')} +${xs.length - n} more` : xs.join(', '));
  const who = (b) => (b.who?.length ? ` — ${b.who.length > 2 ? `${b.who.length} people` : b.who.join(', ')}` : '');
  const bars = tree.bars.filter(b => !b.project);
  const raws = bars.filter(b => !b.produced), made = bars.filter(b => b.produced).sort((a, b) => d(a.start) - d(b.start) || d(a.end) - d(b.end));
  const sum = (xs) => { const m = new Map(); for (const b of xs) m.set(b.name, (m.get(b.name) || 0) + b.units); return few([...m].map(([n, u]) => `${n} ×${u}`)); };
  const out = [], at = [];
  const known = raws.filter(b => !b.proposed && !b.missing && !b.ready), lacking = raws.filter(b => b.proposed || b.missing), ready = raws.filter(b => b.ready);
  const org = tree.people.find(p => /organi[sz]|coordinat|lead|manag/i.test(p.role))?.name;
  const all = (xs) => ({ start: xs.reduce((a, b) => (b.start < a ? b.start : a), xs[0].start), end: xs.reduce((a, b) => (b.end > a ? b.end : a), xs[0].end) });
  if (known.length) out.push(`${span(all(known))} · Bring the raw materials: ${sum(known)}${org ? ` — ${org}` : ''}`);
  if (lacking.length) out.push(`${span(all(lacking))} · Find or make what the catalog lacks: ${sum(lacking)}${org ? ` — ${org}` : ''}`);
  if (ready.length) out.push(`${span(all(ready))} · Get the ready parts someone has: ${sum(ready)}${org ? ` — ${org}` : ''}`);
  for (const b of made) { out.push(`${span(b)} · ${b.depth === 1 ? 'Assemble' : 'Make'} ${b.name} ×${b.units}${who(b)}`); at.push(d(b.start)); }
  // the days a part travels to its next maker, one step per arrival (user 2026-12-11: "leave a few days for delivering")
  const trips = new Map();
  for (const b of made.filter(b => b.deliver_days)) { const to = tree.bars.find(x => x.part === b.parent), k = `${b.parent}|${span({ start: b.end, end: b.arrive })}`; const g = trips.get(k) || trips.set(k, { to, s: b.end, e: b.arrive, xs: [] }).get(k); g.xs.push(b); }
  // the materials, from their suppliers to the workshops: one step per arrival
  const mats = new Map();
  for (const b of raws.filter(b => b.deliver_days)) { const k = span({ start: b.end, end: b.arrive }); const g = mats.get(k) || mats.set(k, { s: b.end, e: b.arrive, xs: [] }).get(k); g.xs.push(b); }
  for (const g of mats.values()) { out.push(`${span({ start: g.s, end: g.e })} · Deliver the materials to the workshops: ${sum(g.xs)}`); at.push(d(g.s) + 1e-6); }
  for (const g of trips.values()) { out.push(`${span({ start: g.s, end: g.e })} · Deliver ${few(g.xs.map(b => `${b.name} ×${b.units}`), 3)} to ${g.to?.who?.length ? (g.to.who.length > 2 ? `the ${g.to.who.length} people making ${g.to.name}` : g.to.who.join(', ')) : g.to?.name || 'the assembly'}`); at.push(d(g.s) + 1e-6); }
  const first = out.length - at.length, order = at.map((s, i) => i).sort((a, b) => at[a] - at[b]);
  out.splice(first, at.length, ...order.map(i => out[first + i]));
  return out.map(s => (s.length > 160 ? `${s.slice(0, 159)}…` : s));
}

/** Check a raw plan (from the 8B or the template) and make it signable. → { plan, problems } */
export function validatePlan(raw, { S, catalog, tolerance = 0.15 } = {}) {
  const problems = [];
  const t = templates(catalog).find(x => x.id === raw?.template) || null;
  if (!t) return { plan: null, problems: [`no such project template: ${raw?.template}`] };
  const sv = shareValue(t);
  // backers: from the funding's minimum to as many shares as its target holds (party.max_party is the working party, not
  // the backers: community bikes = 10..20 backers, 4 builders; user 2026-12-09 "shares 10 → 4 (the template takes 10..4)")
  const f = t.raw?.funding || {}, lo = f.min_backers || 1;
  const hi = Math.max(lo, f.max_backers || (f.target && f.unit_price ? Math.floor(f.target / f.unit_price) : 0) || 50);
  let shares = Number.isInteger(raw.shares) ? raw.shares : lo;
  if (shares < lo || shares > hi) { problems.push(`shares ${shares} → ${Math.min(hi, Math.max(lo, shares))} (the template takes ${lo}..${hi} backers)`); shares = Math.min(hi, Math.max(lo, shares)); }
  const clip = (x, n) => String(x ?? '').trim().slice(0, n);
  const needs = (Array.isArray(raw.needs) ? raw.needs : []).slice(0, 10).map(n => (typeof n === 'string' ? { what: clip(n, 120), kind: 'information' } : { what: clip(n?.what, 120), kind: NEED_KINDS.includes(n?.kind) ? n.kind : 'information', ...(n?.why ? { why: clip(n.why, 160) } : {}) })).filter(n => n.what);
  let asks = [];
  for (const a of Array.isArray(raw.asks) ? raw.asks.slice(0, 6) : []) {
    const d = byId(catalog, String(a?.def || ''));
    if (!d || d.gsp === 'promise') { problems.push(`dropped ${a?.def}: not in the catalog (kept as a need)`); if (a?.def) needs.push({ what: `${String(a.def).slice(0, 80)}${Number.isFinite(a.units) ? ` ×${a.units}` : ''} per share`, kind: 'catalog', why: 'the share asked for it, but the catalog has no such item' }); continue; }
    if (!Number.isInteger(a.units) || a.units < 1) { problems.push(`dropped ${d.id}: units must be whole`); continue; }
    const same = asks.find(x => x.d.id === d.id);
    if (same) same.units += a.units; else asks.push({ d, units: a.units });
  }
  if (!asks.length) {
    const w = byId(catalog, WORK);
    if (w) { asks = [{ d: w, units: Math.max(1, Math.round(sv / Math.max(1, valueOf(S, w)))) }]; if (raw.asks?.length) problems.push('nothing valid asked: work hours worth a share'); }
  }
  let askValue = asks.reduce((a, x) => a + valueOf(S, x.d) * x.units, 0);
  // what a share asks should be worth the share (both sides of a barter within the tolerance)
  if (sv && askValue && Math.abs(askValue / sv - 1) > tolerance) {
    const k = sv / askValue;
    asks = asks.map(x => ({ ...x, units: Math.max(1, Math.round(x.units * k)) }));
    const before = askValue;
    askValue = asks.reduce((a, x) => a + valueOf(S, x.d) * x.units, 0);
    problems.push(`a share asked ${gl(before)} for a share of ${gl(sv)}: scaled to ${gl(askValue)}`);
  }
  // the project's own recipe. The 8B's "use" strings name a part by id or by name (user 2026-12-11: it wrote "deck",
  // "truck", "wheel" for its own parts p1…, which became raw materials — 0 h of work, nothing side by side), a catalog
  // item by id or by name ("steel tube" → Steel tube (kg)), else a raw material the catalog lacks
  let recipe = null, recipeSteps = null;
  if (raw.recipe && raw.fits !== true) {
    const r0 = raw.recipe, parts0 = (Array.isArray(r0.parts) ? r0.parts : []).slice(0, RECIPE_LIMITS.parts);
    const key = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-zа-я0-9]+/g, ' ').trim().replace(/(es|s)$/, '');
    const partBy = new Map();
    parts0.forEach((p, i) => { if (!p?.id) p.id = `p${i + 1}`; partBy.set(String(p.id).toLowerCase(), p.id); if (p.name) partBy.set(key(p.name), p.id); });
    const findPart = (u) => partBy.get(u.toLowerCase()) || partBy.get(key(u)) || [...partBy].find(([k]) => k.length > 3 && (key(u).split(' ')[0] === k.split(' ')[0]))?.[1] || null;
    const goods = catalog.list().filter(d => d.gsp !== 'promise' && d.repo !== 'projects');
    const words = (s) => key(s).split(' ').map(w => w.replace(/(es|s)$/, ''));
    const findDef = (u) => byId(catalog, u) || goods.find(d => key(d.name) === key(u)) || goods.find(d => { const a = words(d.name), b = words(u); return b.length && b.every((w, i) => a[i] === w); }) || null;
    const conv = (xs, self) => (Array.isArray(xs) ? xs : []).map(x => { const u = String(x?.use ?? x?.part ?? x?.def?.id ?? x?.raw ?? '').trim(); const pid = findPart(u); const d = pid ? null : findDef(u);
      const dd = { ...(x?.deliver_days != null ? { deliver_days: x.deliver_days } : {}), ...(x?.source_days != null ? { source_days: x.source_days } : {}), ...(x?.supply ? { supply: String(x.supply).slice(0, 40) } : {}) };
      return pid && pid !== self ? { part: pid, units: x.units, ...dd } : d && d.gsp !== 'promise' ? { def: { repo: d.repo, id: d.id }, units: x.units, ...dd } : { raw: u, units: x.units, ...dd }; }).filter(x => x.raw !== '');
    const product = { ...(r0.product || {}), inputs: conv(r0.product?.inputs) };
    const parts = parts0.map(p => ({ ...p, inputs: conv(p?.inputs, p.id) }));
    // a part nothing is made of goes into the product; work hours not given: 1 h per unit
    const used = new Set([product, ...parts].flatMap(p => p.inputs.filter(x => x.part).map(x => x.part)));
    for (const p of parts) if (!used.has(p.id)) { product.inputs.push({ part: p.id, units: 1 }); problems.push(`${p.name || p.id}: not in what the product is made of — added, ×1`); }
    const noHours = [product, ...parts].filter(p => !(Number(p.labour_hours) > 0));
    const perOne = (id) => Math.max(1, ...[product, ...parts].flatMap(p => p.inputs.filter(x => x.part === id).map(x => Number(x.units) || 1)));
    for (const p of noHours) p.labour_hours = p === product ? 1 : Math.max(0.05, Math.round(100 / perOne(p.id)) / 100);
    if (noHours.length) problems.push(`work hours not given: about 1 h per ${product.name || 'product'} assumed for each part (${noHours.map(p => `${p.name || p.id} ${p.labour_hours} h`).join(', ')})`);
    const r = normRecipe({ ...r0, product, parts });
    if (r.error) problems.push(`the 8B's recipe dropped: ${r.error}`);
    else {
      recipe = r.recipe;
      const lacks = new Set([recipe.product, ...recipe.parts].flatMap(p => p.inputs.filter(x => x.raw).map(x => x.raw)));
      needs.unshift(...[...lacks].map(m => ({ what: m, kind: 'material', why: `the recipe of ${recipe.product.name} needs it; the catalog has no such item yet` })));
      recipeSteps = stepsOf(catalog, t, recipe, shares, S?.holdings ? availableIn(S) : null);
    }
  }
  const fits = raw.fits === false || recipe ? false : raw.fits === true ? true : null;
  const days = Number.isInteger(raw.days) && raw.days >= 7 && raw.days <= 120 ? raw.days : 30;
  const title = String(raw.title || t.name).trim().slice(0, 80) || t.name;
  const ref = (d) => ({ repo: d.repo, id: d.id });
  const want = asks.map(x => ({ def: ref(x.d), units: x.units }));
  return {
    problems,
    plan: {
      template: { ...ref(t), name: t.name, goal: t.raw?.goal || '' }, title, shares, days,
      asks: asks.map(x => ({ def: ref(x.d), name: x.d.name, units: x.units, value: valueOf(S, x.d) * x.units })),
      ask_value: askValue, share_value: sv, fair: !sv || Math.abs(askValue / sv - 1) <= tolerance + 0.05,
      delivers: recipe ? { id: null, name: recipe.product.name, per_share: recipe.units_per_share, proposed: true } : t.raw?.promise?.delivers ? { ...t.raw.promise.delivers, per_share: t.raw.promise.units_per_share || 1 } : null,
      fits, ...(recipe ? { recipe } : {}),
      steps: (() => { const st = (Array.isArray(raw.steps) ? raw.steps : []).map(s => String(s).slice(0, 160)).filter(Boolean).slice(0, 8);
        if (!recipeSteps?.length) return st;
        const mid = recipeSteps.slice(0, 16 - Math.min(2, st.length));
        return [...new Set([...(st.length ? [st[0]] : []), ...mid, ...(st.length > 1 ? [st.at(-1)] : [])])].slice(0, 16); })(),
      why: String(raw.why || '').slice(0, 300),
      needs: needs.slice(0, 16),
      questions: (Array.isArray(raw.questions) ? raw.questions : []).map(q => clip(q, 160)).filter(Boolean).slice(0, 5),
      assumptions: (Array.isArray(raw.assumptions) ? raw.assumptions : []).map(q => clip(q, 160)).filter(Boolean).slice(0, 6),
      events: [
        { type: 'gsp_register', body: { def: ref(t), units: shares, title } },
        { type: 'offer', body: { holding: null, units: shares, want, days } },
      ],
    },
  };
}

/** The template's own plan: the template that matches the idea best, work hours worth a share. */
export function templatePlan({ catalog, text = '' }) {
  const T = templates(catalog);
  const words = String(text).toLowerCase().split(/[^a-zа-я0-9]+/).filter(w => w.length > 2);
  const score = (t) => words.filter(w => `${t.id} ${t.name} ${t.raw?.goal || ''} ${t.raw?.category || ''}`.toLowerCase().includes(w)).length;
  const t = [...T].sort((a, b) => score(b) - score(a))[0];
  if (!t) return null;
  const fits = templateFits(catalog, t, text) ? null : false;   // no word of the idea in the template or its product: it says so
  return { template: t.id, title: t.name, ...(fits === false && ideaWords(text).length ? { fits, needs: [{ what: `a recipe for “${String(text).trim().slice(0, 60)}”: no template makes it`, kind: 'catalog', why: `planned on ${t.name} only for its shares; ask the 8B for the product's own recipe` }] } : {}), shares: t.raw?.funding?.min_backers || 5, asks: [], days: 30,
    steps: ['Register the project and offer its shares', 'Find backers: they bring the materials and their work hours', `Do the work, then deliver each backer ${t.raw?.promise?.units_per_share || 1} × ${t.raw?.promise?.delivers?.id || 'what it promised'}`],
    why: 'the template’s own plan (the 8B was not asked or not reachable)' };
}

// Does a template make what the idea makes? The node checks it, not only the 8B (user 2026-12-11: a longboard planned
// as "Community bicycles", the 8B saying it fits): a word of the idea in the template or in the product it delivers.
const STOP = new Set(['want', 'make', 'brand', 'mine', 'that', 'this', 'have', 'with', 'from', 'partially', 'some', 'want', 'like', 'build', 'create', 'project', 'community', 'local', 'their', 'they', 'will', 'should', 'would', 'also', 'more', 'than', 'very', 'just', 'only', 'each', 'every']);
export function ideaWords(text) { return [...new Set(String(text).toLowerCase().split(/[^a-zа-я0-9]+/).filter(w => w.length > 3 && !STOP.has(w)))]; }
export function templateFits(catalog, t, text) {
  const words = ideaWords(text).map(w => w.replace(/(es|s)$/, ''));
  if (!words.length) return true;
  const d = t?.raw?.promise?.delivers ? catalog.resolve(t.raw.promise.delivers) : null;
  const hay = `${t?.id || ''} ${t?.name || ''} ${t?.raw?.goal || ''} ${t?.raw?.category || ''} ${d?.name || ''} ${d?.id || ''}`.toLowerCase();
  return words.some(w => hay.includes(w));
}

const RECIPE_ONLY = { type: 'object', required: ['recipe'], properties: { recipe: PLAN_SCHEMA.properties.recipe } };
const SYSTEM_RECIPE = `You break a product down for a community workshop in a barter economy. Give the recipe of the product the
person's idea makes: its parts down to raw materials (inputs per unit: a part id p1 …, a catalog id from the list, or the
short name of a raw material the list lacks), the work hours per unit of each part, and the roles of the people who make
them (each part names its role; roles with how many people), and the days each part and each input travels to where it
is used (deliver_days: 0 in the same workshop, 1–3 from another town, more from another region) — the raw materials
too, ordered in advance and delivered from their supplier to the workshop. A part the list does not offer, or that
nobody has yet (marked "nobody has it"), is a new part of the recipe, made from its own raw materials. Answer as JSON.`;

/** A draft plan (as edited on the page) in the 8B's own words, for it to revise (user 2026-12-11: "make a draft plan, so I
 *  may put additional remarks to 8B to update the plan"): ids for the asks, "use" strings in the recipe, and only the steps
 *  the 8B wrote — the "Day N" steps are worked out again from the recipe. */
export function draftFor8B(d) {
  const nr = d?.recipe ? normRecipe(d.recipe).recipe : null;
  const use = (x) => ({ use: x.part || x.def?.id || x.raw, units: x.units, ...(x.deliver_days != null ? { deliver_days: x.deliver_days } : {}), ...(x.source_days != null ? { source_days: x.source_days } : {}), ...(x.supply ? { supply: x.supply } : {}) });
  const recipe = nr ? { ...nr, product: { ...nr.product, inputs: nr.product.inputs.map(use) }, parts: nr.parts.map(p => ({ ...p, inputs: p.inputs.map(use) })) } : null;
  const s = (x, n) => String(x ?? '').slice(0, n);
  return {
    template: s(d?.template?.id || d?.template, 60), title: s(d?.title, 80), shares: Number(d?.shares) || 1, days: Number(d?.days) || 30,
    asks: (Array.isArray(d?.asks) ? d.asks : []).slice(0, 6).map(a => ({ def: s(a?.def?.id || a?.def, 60), units: Number(a?.units) || 1 })),
    steps: (Array.isArray(d?.steps) ? d.steps : []).map(x => s(x, 160)).filter(x => x && !/^Day \d/.test(x)).slice(0, 8),
    needs: (Array.isArray(d?.needs) ? d.needs : []).slice(0, 10).map(n => ({ what: s(n?.what, 120), kind: s(n?.kind, 20) })),
    ...(d?.fits === false || recipe ? { fits: false } : {}), ...(recipe ? { recipe } : {}),
  };
}

export async function planProject({ S, catalog, text = '', cfg = null, fetchImpl, onText = null, draft = null, remarks = '' } = {}) {
  const t0 = Date.now();
  const tolerance = (Number(S?.rules?.trade?.barter_tolerance_pct) || 15) / 100;
  const fallback = (error) => { const raw = templatePlan({ catalog, text }); const v = raw ? validatePlan(raw, { S, catalog, tolerance }) : { plan: null, problems: ['no project templates in the catalog'] }; return { source: 'template', ...v, ms: Date.now() - t0, ...(error ? { llm_error: error } : {}) }; };
  if (!cfg?.url) return fallback('no 8B configured');
  const was = draft ? draftFor8B(draft) : null;
  const user = was ? `${planContext({ S, catalog, text })}\n\nThe draft plan so far (JSON; its "Day N" steps are worked out from the recipe, so they are left out):\n${JSON.stringify(was)}\n\nThe person's remarks on the draft:\n${String(remarks || '').slice(0, 1200) || '(none)'}\n\nRevise the draft by the remarks: keep what they do not change, change what they ask (the recipe too: its parts, roles, work hours and deliver_days), and answer with the whole revised plan.`
    : planContext({ S, catalog, text });
  const r = await askJson(cfg, { system: SYSTEM, user, schema: PLAN_SCHEMA, name: 'project_plan', maxTokens: 2600, onText, ...(fetchImpl ? { fetchImpl } : {}) });
  if (r.error) return was ? { source: '8b', plan: null, problems: [`8B: ${r.error} — the draft is as it was`], llm_error: r.error, ms: Date.now() - t0 } : fallback(`8B: ${r.error}`);
  // revised without a word on the recipe: the draft's recipe stays
  if (was?.recipe && r.json && !r.json.recipe && r.json.fits !== true) r.json = { ...r.json, fits: false, recipe: was.recipe };
  const v = validatePlan(r.json, { S, catalog, tolerance });
  if (!v.plan) {
    // an unknown template: keep what the 8B worked out (title, steps, asks, needs, questions) on the template nearest the idea
    const base = templatePlan({ catalog, text: `${text} ${r.json?.template || ''} ${r.json?.title || ''}` });
    const s = base ? validatePlan({ ...base, ...r.json, template: base.template, needs: [{ what: `a project template like “${String(r.json?.template || '').slice(0, 60)}”`, kind: 'catalog', why: 'the 8B planned for a template the Projects repo does not have' }, ...(Array.isArray(r.json?.needs) ? r.json.needs : [])] }, { S, catalog, tolerance }) : { plan: null, problems: [] };
    if (!s.plan) return fallback(`8B plan dropped: ${v.problems.join('; ')}`);
    return { source: '8b+template', via: r.via, plan: s.plan, problems: [...v.problems, ...s.problems], ms: Date.now() - t0 };
  }
  // the 8B planned on a template that does not make it and gave no recipe: ask it once more, for the recipe only
  const tpl = templates(catalog).find(x => x.id === v.plan.template.id);
  if (!v.plan.recipe && !was?.recipe && text && !templateFits(catalog, tpl, text)) {
    const r2 = await askJson(cfg, { system: SYSTEM_RECIPE, user: `${planContext({ S, catalog, text })}\n\nThe templates do not make it (the nearest, ${tpl.name}, makes ${v.plan.delivers?.id || 'something else'}): give the recipe of what the idea makes.`, schema: RECIPE_ONLY, name: 'project_recipe', maxTokens: 1600, onText, ...(fetchImpl ? { fetchImpl } : {}) });
    const v2 = !r2.error && r2.json?.recipe ? validatePlan({ ...r.json, fits: false, recipe: r2.json.recipe }, { S, catalog, tolerance }) : null;
    if (v2?.plan?.recipe) return { source: '8b', via: r.via, ...v2, problems: [...v2.problems, `${tpl.name} does not make it: the 8B drafted its own recipe`], ms: Date.now() - t0 };
    v.plan.fits = false;
    v.plan.needs.unshift({ what: `a recipe for “${String(text).trim().slice(0, 60)}”: no template makes it`, kind: 'catalog', why: `planned on ${tpl.name} only for its shares${r2.error ? ` (8B: ${r2.error})` : ''}` });
    v.problems.push(`${tpl.name} does not make it, and the 8B gave no recipe${r2.error ? ` (${r2.error})` : ''}`);
  } else if (!v.plan.recipe && v.plan.fits === null) v.plan.fits = true;
  return { source: '8b', via: r.via, ...v, ms: Date.now() - t0, ...(r.fell_back ? { fell_back: r.fell_back } : {}) };
}
