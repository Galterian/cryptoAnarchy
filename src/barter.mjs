// Barter rings: match wishes against other participants' wishes. A ring is A → B → C → A where each party holds a
// voucher the next one wishes for (2 parties = a direct swap). The golden Lion is only the yardstick: units on each
// leg are chosen so that what everyone gives and gets is worth about the same in gL.
//   findRings(S, { maxLen, limit, tolerance, focus, where, maxKm }) → [{ legs, parties, balance, imbalance, km }]
// Pure: it suggests. Anyone posts a suggestion as a `ring` event; every giver signs it (`ring_sign`); the last
// signature swaps all vouchers at once (economy.mjs applyRing / signRing).
// Scale (8 billion people): the graph is built per shard — a region, or the cells around `focus` — so each peer
// searches its neighbourhood, and long-distance rings come from shards that overlap.
import { km } from './matcher.mjs';
import { ID_RE as ID } from './identity.mjs';


export function supplyOf(S) {
  const reservedBy = new Map();
  for (const o of S.offers.values()) if (o.open) reservedBy.set(`${o.holding}|${o.seller}`, (reservedBy.get(`${o.holding}|${o.seller}`) || 0) + o.units_left);
  const out = new Map();     // owner → Map(def → { holding, free, value })
  for (const h of S.holdings.values()) {
    if (h.revoked || (h.gsp === 'good' && !h.minted) || (h.gsp === 'promise' && (h.fulfilled || h.defaulted))) continue;
    const value = S.market.get(h.def.id)?.value || h.def.ref_value || 1;
    for (const [o, u] of h.owners) {
      if (!ID.test(o) && !o.startsWith('group:')) continue;
      const free = u - (reservedBy.get(`${h.id}|${o}`) || 0);
      if (free < 1) continue;
      const m = out.get(o) || out.set(o, new Map()).get(o);
      const cur = m.get(h.def.id);
      if (!cur || cur.free < free) m.set(h.def.id, { holding: h.id, def: h.def.id, free, value });
    }
  }
  return out;
}

export function findRings(S, { maxLen = 4, limit = 30, tolerance = (S.rules.trade?.barter_tolerance_pct ?? 15) / 100, focus = null, where = null, maxKm = Infinity, budget = 200000 } = {}) {
  const supply = supplyOf(S);
  const wishes = S.wishes;
  const active = (id) => { const p = S.persons.get(id); return id.startsWith('group:') || (p && p.start_paid && !p.left); };
  // edges giver → taker, with what flows
  const nodes = [...new Set([...supply.keys()].filter(id => wishes.has(id) && active(id)))].sort();
  const edges = new Map();
  for (const giver of nodes) {
    const have = supply.get(giver);
    const out = [];
    for (const taker of nodes) {
      if (taker === giver) continue;
      if (where && maxKm < Infinity) { const a = where.get(giver), b = where.get(taker); if (!a || !b || km(a, b) > maxKm) continue; }
      let best = null;
      for (const w of wishes.get(taker).values()) {
        const s = have.get(w.def);
        if (!s || w.units < 1) continue;
        if (w.max_price && s.value > w.max_price) continue;
        if (!best || s.value * Math.min(s.free, w.units) > best.value * best.max) best = { ...s, max: Math.min(s.free, w.units) };
      }
      if (best) out.push({ to: taker, ...best });
    }
    edges.set(giver, out);
  }
  // bounded DFS for simple cycles, each found once (its smallest id is the start)
  const cycles = [];
  let steps = 0;
  const starts = focus ? [focus].filter(f => edges.has(f)) : nodes;
  for (const start of starts) {
    const path = [start], legs = [], seen = new Set([start]);
    const dfs = (u) => {
      if (++steps > budget || cycles.length >= limit * 4) return;
      for (const e of edges.get(u) || []) {
        if (e.to === start && legs.length + 1 >= 2) { cycles.push([...legs, { from: u, ...e }]); continue; }
        if (seen.has(e.to) || path.length >= maxLen || (!focus && e.to < start)) continue;
        seen.add(e.to); path.push(e.to); legs.push({ from: u, ...e });
        dfs(e.to);
        seen.delete(e.to); path.pop(); legs.pop();
      }
    };
    dfs(start);
  }
  const rings = [];
  const keyOf = new Set();
  for (const c of cycles) {
    const key = c.map(l => `${l.from}>${l.to}:${l.def}`).sort().join(',');
    if (keyOf.has(key)) continue;
    keyOf.add(key);
    // balance in gL: try each leg's possible totals as the target; per leg take floor or ceil units of target/value
    // (2^legs combinations, legs ≤ 6) and keep the combination whose worst party is closest to even.
    const imb = (u) => Math.max(...c.map((l, i) => { const g = u[i] * l.value, r = u[(i + c.length - 1) % c.length] * c[(i + c.length - 1) % c.length].value; return Math.abs(g - r) / Math.max(g, r); }));
    let best = null;
    const targets = new Set();
    for (const l of c) for (let u = 1; u <= Math.min(l.max, 24); u++) targets.add(u * l.value);
    for (const t of targets) {
      for (let mask = 0; mask < 1 << c.length; mask++) {
        const u = c.map((l, i) => Math.max(1, Math.min(l.max, (mask >> i) & 1 ? Math.ceil(t / l.value) : Math.floor(t / l.value))));
        const x = imb(u), sum = u.reduce((a, n, i) => a + n * c[i].value, 0);
        if (!best || x < best.x - 1e-9 || (Math.abs(x - best.x) < 1e-9 && sum < best.sum)) best = { u, x, sum };
      }
    }
    const legs = c.map((l, i) => ({ from: l.from, to: l.to, holding: l.holding, def: l.def, units: best.u[i], unit_value: l.value, value: best.u[i] * l.value }));
    const parties = legs.map(l => l.from);
    const balance = parties.map(p => ({ party: p, gives: legs.find(l => l.from === p).value, gets: legs.find(l => l.to === p).value }));
    const imbalance = best.x;
    let dist = null;
    if (where) { dist = 0; for (const l of legs) { const a = where.get(l.from), b = where.get(l.to); dist += a && b ? km(a, b) : 0; } dist = Math.round(dist); }
    rings.push({ legs, parties, balance, imbalance: Math.round(imbalance * 1000) / 1000, fair: imbalance <= tolerance, km: dist });
  }
  rings.sort((a, b) => (b.fair - a.fair) || (a.imbalance - b.imbalance) || (a.legs.length - b.legs.length) || ((a.km ?? 0) - (b.km ?? 0)));
  return rings.slice(0, limit);
}

/** The `ring` event body for a suggestion (what gets signed). */
export const ringBody = (r, days) => ({ legs: r.legs.map(({ from, to, holding, units }) => ({ from, to, holding, units })), ...(days ? { days } : {}) });
