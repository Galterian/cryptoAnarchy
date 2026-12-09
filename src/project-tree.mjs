// The supply chain a project is expected to need, before anything is made (user 2026-12-09: "When I choose Community
// Bicycles I want to be able to plan the tree structure expected that is actually a community bike supply chain stands
// for … the same tree structure … with the shiftings"). From the catalog only: the template delivers a product; each
// product lists its inputs per unit and its labour hours per unit; a leaf (no inputs) is a raw material to source.
// Scheduled just in time backwards from the delivery: each part is made right before the part it goes into, in
// ceil(hours / (party × hours a day)) days; a raw material takes `source_days` to bring. The bars have the shape of
// supplyChain()'s, so the page draws them with the same timeline.

const DAY = 864e5;

/** → { bars, start, end, days, promised_days, late_days, hours, raw: [{def, name, units}], parts, truncated } or null */
export function plannedTree(catalog, template, { shares = 1, start = null, party = null, hoursPerDay = 6, sourceDays = 2, maxParts = 120 } = {}) {
  const t = template?.raw ? template : catalog.resolve(template);
  const ref = t?.raw?.promise?.delivers;
  const product = ref ? catalog.resolve(ref) : null;
  if (!t || !product) return null;
  const workers = Math.max(1, party || t.raw?.party?.max_party || (t.raw?.party?.roles || []).reduce((a, r) => a + (r.count || 0), 0) || 1);
  const perShare = Number(t.raw?.promise?.units_per_share) || 1;
  let parts = 0, truncated = false;
  const expand = (d, units, depth, path, seen) => {
    parts++;
    const raw = d.raw || {}, inputs = Array.isArray(raw.inputs) ? raw.inputs : [];
    const node = { part: path, def: d.id, repo: d.repo, name: d.name, gsp: d.gsp, units: Math.ceil(units - 1e-9), hours: (Number(raw.labour_hours) || 0) * units, depth, children: [] };
    if (seen.has(d.id)) return node;   // a recipe that loops: stop there
    for (const [i, x] of inputs.entries()) {
      if (parts >= maxParts) { truncated = true; break; }
      const c = catalog.resolve(x.def);
      if (!c) continue;
      node.children.push(expand(c, (Number(x.units) || 0) * units, depth + 1, `${path}.${i}`, new Set([...seen, d.id])));
    }
    node.days = node.children.length || node.hours ? Math.max(node.hours ? 1 : 0, Math.ceil(node.hours / (workers * hoursPerDay))) : sourceDays;
    node.need = node.days + Math.max(0, ...node.children.map(c => c.need));
    return node;
  };
  const root = expand(product, shares * perShare, 1, 'p', new Set());
  const total = root.need, promised = Number(t.raw?.promise?.deliver_days) || null;
  const t0 = start ? Date.parse(start) : 0, at = (day) => new Date(t0 + day * DAY).toISOString();
  const bars = [{ part: 'project', name: t.name, gsp: 'promise', depth: 0, parent: null, start: at(0), end: at(Math.max(total, promised || 0)), project: true, planned: true, days: Math.max(total, promised || 0) }];
  const raw = new Map();
  let hours = 0;
  // backwards: a part ends when the part it goes into starts
  const place = (n, end, parent) => {
    const s = end - n.days;
    hours += n.hours;
    bars.push({ part: n.part, name: n.name, def: n.def, gsp: n.gsp, depth: n.depth, parent, start: at(s), end: at(end), units: n.units, hours: Math.round(n.hours * 10) / 10, days: n.days, produced: n.children.length > 0, planned: true });
    if (!n.children.length) { const r = raw.get(n.def) || raw.set(n.def, { def: n.def, name: n.name, units: 0 }).get(n.def); r.units += n.units; }
    for (const c of n.children) place(c, s, n.part);
  };
  place(root, total, 'project');
  return { bars, hops: [], stages: [], start: at(0), end: at(Math.max(total, promised || 0)), days: total, promised_days: promised, late_days: promised ? Math.max(0, total - promised) : 0,
    hours: Math.round(hours * 10) / 10, workers, raw: [...raw.values()].sort((a, b) => b.units - a.units), parts, truncated, product: { id: product.id, name: product.name, units: root.units } };
}
