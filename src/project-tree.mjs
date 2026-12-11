// The supply chain a project is expected to need, before anything is made (user 2026-12-09: "When I choose Community
// Bicycles I want to be able to plan the tree structure expected that is actually a community bike supply chain stands
// for … the same tree structure … with the shiftings"). From the catalog: the template delivers a product; each product
// lists its inputs per unit and its labour hours per unit; a leaf (no inputs) is a raw material to source.
// A product the catalog does not have (user 2026-12-11: a skateboard planned on the bicycle chain) comes with the
// project's own recipe, drafted by the 8B and kept with the project on the ledger (project_plan.recipe), never in the
// catalog: its parts, their inputs (catalog items, other parts, or raw materials the catalog lacks) and work hours.
// Scheduled by people (user 2026-12-11: "no parallel work from different people, the schedule is flat"): the party is
// its roles (frame builder ×2, assembler, organiser …); each part is made by the people of its role — split between
// them — or by whoever is free first; one person does one part at a time, so parts that do not wait for each other run
// side by side on different people. A raw material takes `source_days` to bring (the organiser's). The bars have the
// shape of supplyChain()'s, so the page draws them with the same timeline.

const DAY = 864e5;
export const RECIPE_LIMITS = { parts: 20, inputs: 8, roles: 6 };

const txt = (x, n) => (typeof x === 'string' ? x.trim().replace(/\s+/g, ' ').slice(0, n) : '');
const num = (x, lo, hi) => { const v = Number(x); return Number.isFinite(v) && v >= lo && v <= hi ? v : null; };

/**
 * A recipe, checked and normalised (the same on every node: used by the fold, so no catalog, clock or network here;
 * `resolve(ref)` — the catalog's — is optional and only lets an id given as a string become a { repo, id } ref).
 *   { product: { name, unit, labour_hours, inputs }, units_per_share, roles: [{ role, count }],
 *     parts: [{ id, name, labour_hours, role?, deliver_days?, inputs }] }   deliver_days: how long the part travels to where it is used
 *   an input may have its own deliver_days (to the workshop) and source_days (to find or order a raw material)   inputs: [{ def: { repo, id } | part: 'p1' | raw: name, units }]
 * → { recipe } or { error }
 */
export function normRecipe(r, { resolve = null } = {}) {
  if (!r || typeof r !== 'object') return { error: 'recipe: an object' };
  const parts = Array.isArray(r.parts) ? r.parts : [];
  if (parts.length > RECIPE_LIMITS.parts) return { error: `recipe: at most ${RECIPE_LIMITS.parts} parts` };
  const ids = new Set();
  const out = { parts: [] };
  const inputs = (list, where) => {
    if (list !== undefined && !Array.isArray(list)) return { error: `recipe: ${where} inputs a list` };
    if ((list || []).length > RECIPE_LIMITS.inputs) return { error: `recipe: ${where} at most ${RECIPE_LIMITS.inputs} inputs` };
    const xs = [];
    for (const x of list || []) {
      const units = num(x?.units, 1e-6, 1e5);
      if (units === null) return { error: `recipe: ${where} input units 0..100000` };
      let ref = null;
      if (typeof x.part === 'string') ref = { part: txt(x.part, 12) };
      else if (x.def && typeof x.def === 'object' && typeof x.def.id === 'string') ref = { def: { repo: txt(x.def.repo, 20), id: txt(x.def.id, 60) } };
      else if (typeof x.raw === 'string' && txt(x.raw, 60)) ref = { raw: txt(x.raw, 60) };
      if (!ref) return { error: `recipe: ${where} input: def, part or raw` };
      const dd = x.deliver_days == null ? null : num(x.deliver_days, 0, 60), sd = x.source_days == null ? null : num(x.source_days, 0, 60);
      if (x.deliver_days != null && dd === null) return { error: `recipe: ${where} input deliver_days 0..60` };
      if (x.source_days != null && sd === null) return { error: `recipe: ${where} input source_days 0..60` };
      const sup = txt(x.supply, 40);   // which supply (orange box) it comes with, when a part has more than one
      xs.push({ ...ref, units, ...(dd != null ? { deliver_days: Math.round(dd * 10) / 10 } : {}), ...(sd != null ? { source_days: Math.round(sd * 10) / 10 } : {}), ...(sup ? { supply: sup } : {}) });
    }
    return { xs };
  };
  for (const p of parts) {
    const id = txt(p?.id, 12), name = txt(p?.name, 60);
    if (!/^[a-z0-9_-]{1,12}$/i.test(id) || ids.has(id) || !name) return { error: 'recipe: each part has its own id and a name' };
    ids.add(id);
    const lh = num(p.labour_hours ?? 0, 0, 1000);
    if (lh === null) return { error: `recipe: ${id} labour_hours 0..1000` };
    const i = inputs(p.inputs, id);
    if (i.error) return i;
    const dd = p.deliver_days == null ? null : num(p.deliver_days, 0, 60);
    if (p.deliver_days != null && dd === null) return { error: `recipe: ${id} deliver_days 0..60` };
    out.parts.push({ id, name, labour_hours: lh, ...(txt(p.role, 40) ? { role: txt(p.role, 40) } : {}), ...(dd != null ? { deliver_days: Math.round(dd * 10) / 10 } : {}), inputs: i.xs });
  }
  const pr = r.product || {};
  const pname = txt(pr.name, 60);
  if (!pname) return { error: 'recipe: the product has a name' };
  const plh = num(pr.labour_hours ?? 0, 0, 1000), pi = inputs(pr.inputs, 'product');
  if (plh === null) return { error: 'recipe: product labour_hours 0..1000' };
  if (pi.error) return pi;
  if (!pi.xs.length) return { error: 'recipe: the product is made of something' };
  out.product = { name: pname, unit: txt(pr.unit, 20) || 'piece', labour_hours: plh, ...(txt(pr.role, 40) ? { role: txt(pr.role, 40) } : {}), inputs: pi.xs };
  out.units_per_share = Number.isInteger(r.units_per_share) && r.units_per_share >= 1 && r.units_per_share <= 100 ? r.units_per_share : 1;
  const roles = Array.isArray(r.roles) ? r.roles.slice(0, RECIPE_LIMITS.roles) : [];
  out.roles = roles.map(x => ({ role: txt(x?.role, 40), count: Number.isInteger(x?.count) ? Math.min(20, Math.max(1, x.count)) : 1 })).filter(x => x.role);
  // every part named exists, and no part is made of itself
  const byId = new Map(out.parts.map(p => [p.id, p]));
  const all = [out.product, ...out.parts];
  for (const p of all) for (const x of p.inputs) if (x.part && !byId.has(x.part)) return { error: `recipe: no part ${x.part}` };
  const state = new Map();
  const loops = (id) => { if (state.get(id) === 1) return true; if (state.get(id) === 2) return false; state.set(id, 1); const l = byId.get(id).inputs.some(x => x.part && loops(x.part)); state.set(id, 2); return l; };
  if (out.parts.some(p => loops(p.id))) return { error: 'recipe: a part is made of itself' };
  if (resolve) for (const p of all) for (const x of p.inputs) if (x.def && !x.def.repo) { const d = ['goods', 'industry', 'services', 'infrastructure'].map(repo => resolve({ repo, id: x.def.id })).find(Boolean); if (d) x.def = { repo: d.repo, id: d.id }; }
  return { recipe: out };
}

/** The recipe as defs (`recipe:<id>`), on top of the catalog: what plannedTree expands. */
function recipeCatalog(catalog, recipe) {
  const dd = (x) => ({ ...(x.deliver_days != null ? { deliver_days: x.deliver_days } : {}), ...(x.source_days != null ? { source_days: x.source_days } : {}), ...(x.supply ? { supply: x.supply } : {}) });
  const toInput = (x) => (x.part ? { def: { repo: 'recipe', id: x.part }, units: x.units, ...dd(x) } : x.raw ? { def: { repo: 'raw', id: x.raw }, units: x.units, ...dd(x) } : { def: x.def, units: x.units, ...dd(x) });
  const own = new Map([['product', { id: 'recipe:product', repo: 'recipe', name: recipe.product.name, gsp: 'good', role: recipe.product.role, proposed: true, raw: { inputs: recipe.product.inputs.map(toInput), labour_hours: recipe.product.labour_hours } }],
    ...recipe.parts.map(p => [p.id, { id: `recipe:${p.id}`, repo: 'recipe', name: p.name, gsp: 'good', role: p.role, proposed: true, raw: { inputs: p.inputs.map(toInput), labour_hours: p.labour_hours, ...(p.deliver_days != null ? { deliver_days: p.deliver_days } : {}) } }])]);
  return {
    resolve(ref) {
      if (ref?.repo === 'recipe') return own.get(ref.id) || null;
      if (ref?.repo === 'raw') return { id: `raw:${ref.id}`, repo: 'raw', name: ref.id, gsp: 'good', proposed: true, raw: {} };
      if (ref && !ref.repo && ref.id) return ['goods', 'industry', 'services', 'infrastructure'].map(repo => catalog.resolve({ repo, id: ref.id })).find(Boolean) || null;
      return catalog.resolve(ref);
    },
  };
}

/** The people of the party: one per head of each role (else `party` workers). */
export function partyOf(roles, party) {
  const out = [];
  for (const r of roles || []) for (let i = 1; i <= (r.count || 1); i++) out.push({ name: r.count > 1 ? `${r.role} ${i}` : r.role, role: r.role });
  if (!out.length) for (let i = 1; i <= Math.max(1, party || 1); i++) out.push({ name: `worker ${i}`, role: 'worker' });
  return out;
}
const ORGANISER = /organi[sz]|coordinat|lead|manag/i;
const ASSEMBLER = /assembl|finish/i;
const stem = (w) => w.toLowerCase().replace(/(ers?|ing|s)$/, '');
/** Who may make a part: its role's people (a recipe names it; for a catalog part, a role whose words are in the part's
 *  name — "frame builder" makes the "Bicycle frame"; the top product goes to an assembler), else anyone but the organiser. */
function whoMakes(n, people, top) {
  const byRole = (role) => people.filter(p => p.role.toLowerCase() === String(role).toLowerCase());
  if (n.role && byRole(n.role).length) return byRole(n.role);
  const words = n.name.toLowerCase().split(/[^a-zа-я0-9]+/).filter(w => w.length > 3).map(stem);
  const roles = [...new Set(people.map(p => p.role))].filter(r => !ORGANISER.test(r));
  const hit = roles.find(r => r.toLowerCase().split(/\s+/).filter(w => w.length > 3).map(stem).some(w => words.includes(w)))
    || (top ? roles.find(r => ASSEMBLER.test(r)) : null);
  if (hit) return byRole(hit);
  const makers = people.filter(p => !ORGANISER.test(p.role));
  return makers.length ? makers : people;
}

/** What someone holds now, by def id (from the fold's state): a catalog part on hand is brought ready-made, not made. */
export function availableIn(S) {
  const out = new Set();
  for (const h of S?.holdings?.values?.() || []) if (h.def?.id && h.gsp !== 'promise' && [...(h.owners?.values?.() || [])].some(u => u > 0)) out.add(h.def.id);
  return out;
}

/** deliverDays: a part made in another workshop (its makers' roles are not the next part's) travels that long to it, as the
 *  parts of the bicycle chain come from different regions (user 2026-12-11: "leave a few days for delivering the parts");
 *  the raw materials and ready parts travel from their supplier to the workshop too, after they are found (sourceDays).
 *  available: the def ids someone holds (availableIn) — a catalog part on hand is brought ready-made; one nobody has is
 *  made from its raw materials, a new part (user 2026-12-11: "in case a one-step product is not available").
 *  → { bars, start, end, days, promised_days, late_days, hours, workers, people: [{ name, role, hours, parts }], raw: [{def, name, units, proposed?}], parts, truncated, product, proposed? } or null */
export function plannedTree(catalog, template, { shares = 1, start = null, party = null, hoursPerDay = 6, sourceDays = 2, deliverDays = 2, maxParts = 120, recipe = null, available = null } = {}) {
  const t = template?.raw ? template : catalog.resolve(template);
  const cat = recipe ? recipeCatalog(catalog, recipe) : catalog;
  const product = recipe ? cat.resolve({ repo: 'recipe', id: 'product' }) : (t?.raw?.promise?.delivers ? catalog.resolve(t.raw.promise.delivers) : null);
  if (!product || (!t && !recipe)) return null;
  const roles = recipe?.roles?.length ? recipe.roles : (t?.raw?.party?.roles || []);
  const people = partyOf(roles, party || t?.raw?.party?.max_party);
  const perShare = recipe ? recipe.units_per_share : (Number(t?.raw?.promise?.units_per_share) || 1);
  let parts = 0, truncated = false;
  const expand = (d, units, depth, path, seen, edgeDays, edgeSource, supply) => {
    parts++;
    const raw = d.raw || {}, inputs = Array.isArray(raw.inputs) ? raw.inputs : [];
    // a catalog item with no inputs is brought, not made by the party (the product itself is made); so is a catalog part someone has
    const ready = depth > 1 && d.repo !== 'recipe' && inputs.length > 0 && !!available?.has(d.id);
    const brought = depth > 1 && d.repo !== 'recipe' && (!inputs.length || ready);
    const node = { part: path, def: d.id, repo: d.repo, name: d.name, gsp: d.gsp, role: d.role, proposed: !!d.proposed, given: edgeDays ?? raw.deliver_days, src: edgeSource ?? null, supply: supply || null, ready,
      fresh: !brought && inputs.length > 0 && (!!d.proposed || (!!available && d.repo !== 'recipe' && !available.has(d.id))),   // a new part: nobody has one yet
      missing: !inputs.length && !d.proposed && !!available && !available.has(d.id), units: Math.ceil(units - 1e-9), hours: brought ? 0 : (Number(raw.labour_hours) || 0) * units, depth, children: [] };
    if (seen.has(d.id) || brought) return node;   // a recipe that loops: stop there; a ready part is not taken apart
    for (const [i, x] of inputs.entries()) {
      if (parts >= maxParts) { truncated = true; break; }
      const c = cat.resolve(x.def);
      if (!c) continue;
      node.children.push(expand(c, (Number(x.units) || 0) * units, depth + 1, `${path}.${i}`, new Set([...seen, d.id]), x.deliver_days, x.source_days, x.supply));
    }
    return node;
  };
  const root = expand(product, shares * perShare, 1, 'p', new Set());

  // the schedule: the longest way to the end first; each part when its inputs are in and its people are free
  const all = [];
  const walk = (n, parent) => { n.parent = parent; all.push(n); n.children.forEach(c => walk(c, n)); };
  walk(root, null);
  const tail = new Map();
  const tailOf = (n) => { if (!tail.has(n)) tail.set(n, (n.children.length || n.hours ? n.hours / hoursPerDay : (n.src ?? sourceDays)) + (n.parent ? (n.given ?? deliverDays) : 0) + (n.parent ? tailOf(n.parent) : 0)); return tail.get(n); };
  const rolesOf = new Map(all.map(n => [n, new Set(whoMakes(n, people, n === root).map(p => p.role))]));
  const free = new Map(people.map(p => [p.name, 0])), work = new Map(people.map(p => [p.name, { hours: 0, parts: 0 }]));
  const organiser = people.find(p => ORGANISER.test(p.role));
  const done = new Set(), left = new Set(all);
  while (left.size) {
    const ready = [...left].filter(n => n.children.every(c => done.has(c)));
    const n = ready.sort((a, b) => tailOf(b) - tailOf(a))[0];
    const at = Math.max(0, ...n.children.map(c => c.arrive));
    if (!n.children.length && !n.hours) {                       // a raw material: brought
      const sd = n.src ?? sourceDays;   // the days to find or order it: the recipe input's own, else sourceDays
      n.start = at; n.end = at + sd; n.who = organiser ? [organiser.name] : [];
      n.days = sd;
      if (n.parent) n.deliver = n.given != null ? n.given : deliverDays;   // from the supplier to the workshop
    } else if (!n.hours) {                                      // put together, no work hours given
      n.start = n.end = at; n.who = []; n.days = 0;
    } else {
      // as many of them as finish it soonest: a big part is shared, a small one goes to whoever is free first
      const can = whoMakes(n, people, n === root).sort((a, b) => free.get(a.name) - free.get(b.name));
      let team = [can[0]], best = Infinity;
      for (let k = 1; k <= can.length; k++) {
        const ts = can.slice(0, k), fin = Math.max(...ts.map(p => Math.max(at, free.get(p.name)))) + n.hours / k / hoursPerDay;
        if (fin < best - 1e-9) { best = fin; team = ts; }
      }
      const each = n.hours / team.length / hoursPerDay;
      n.start = Math.min(...team.map(p => Math.max(at, free.get(p.name))));
      n.end = Math.max(...team.map(p => Math.max(at, free.get(p.name)) + each));
      for (const p of team) { free.set(p.name, Math.max(at, free.get(p.name)) + each); const w = work.get(p.name); w.hours += n.hours / team.length; w.parts++; }
      n.who = team.map(p => p.name); n.days = Math.round((n.end - n.start) * 10) / 10;
      if (n.parent) n.deliver = n.given != null ? n.given : team.some(p => rolesOf.get(n.parent).has(p.role)) ? 0 : deliverDays;   // the recipe's own days first
    }
    n.arrive = n.end + (n.deliver || 0);
    done.add(n); left.delete(n);
  }
  const total = Math.ceil(root.end - 1e-9), promised = Number(t?.raw?.promise?.deliver_days) || null;
  const t0 = start ? Date.parse(start) : 0, at = (day) => new Date(t0 + day * DAY).toISOString();
  const name = recipe ? `${product.name} (proposed)` : t.name;
  const bars = [{ part: 'project', name, gsp: 'promise', depth: 0, parent: null, start: at(0), end: at(Math.max(total, promised || 0)), project: true, planned: true, days: Math.max(total, promised || 0) }];
  const raw = new Map();
  let hours = 0;
  for (const n of all) {
    hours += n.hours;
    bars.push({ part: n.part, name: n.name, def: n.def, gsp: n.gsp, depth: n.depth, parent: n.parent ? n.parent.part : 'project', start: at(n.start), end: at(n.end), units: n.units, hours: Math.round(n.hours * 10) / 10, days: n.days, produced: n.children.length > 0 || n.hours > 0, planned: true, who: n.who, ...(n.deliver ? { deliver_days: n.deliver, arrive: at(n.arrive) } : {}), ...(n.proposed ? { proposed: true } : {}), ...(n.fresh ? { new_part: true } : {}), ...(n.supply ? { supply: n.supply } : {}), ...(n.ready ? { ready: true } : {}), ...(n.missing ? { missing: true } : {}) });
    if (!n.children.length && !n.hours) { const r = raw.get(n.def) || raw.set(n.def, { def: n.def, name: n.name, units: 0, ...(n.proposed ? { proposed: true } : {}) }).get(n.def); r.units += n.units; }
  }
  return { bars, hops: [], stages: [], start: at(0), end: at(Math.max(total, promised || 0)), days: total, promised_days: promised, late_days: promised ? Math.max(0, total - promised) : 0,
    hours: Math.round(hours * 10) / 10, workers: people.length, people: people.map(p => ({ name: p.name, role: p.role, hours: Math.round(work.get(p.name).hours * 10) / 10, parts: work.get(p.name).parts })),
    raw: [...raw.values()].sort((a, b) => b.units - a.units), parts, truncated, product: { id: product.id, name: product.name, units: root.units }, ...(recipe ? { proposed: true } : {}) };
}
