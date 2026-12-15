// Barter rings: match wishes against other participants' wishes. A ring is A → B → C → A where each party holds a
// voucher the next one wishes for (2 parties = a direct swap). The golden Lion is only the yardstick: units on each
// leg are chosen so that what everyone gives and gets is worth about the same in gL.
//   findRings(S, { maxLen, limit, tolerance, focus, where, maxKm }) → [{ legs, parties, balance, imbalance, km }]
//   findPacks(S, { maxParties, maxLegs, limit, tolerance, focus }) → the same shape, but a party gives and gets a PACK:
//   several vouchers (good, service, project effort, industry effort, infrastructure participation) at once.
//   packWith(S, { me, give, want, with }) → my own packed deal: what I give for what I want, with the person who holds it.
//   isRound(legs) → a round deal: listed with the rings, even when a leg carries several vouchers.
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
    if (h.revoked || h.obligation || (h.gsp === 'good' && !h.minted) || (h.gsp === 'promise' && (h.fulfilled || h.defaulted))) continue;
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

// ---- packed deals (user 2026-12-08: "In barter rings provide a Packed deal: Some from people for other Pack of
// good<->service<->project effort<->industry effort<->infrastructure participance vouchers.")
// Parties come from the wish graph (a cycle of 2..maxParties people); inside that group EVERY voucher one holds that
// another wishes for becomes an item. Units are then tuned greedily (+1 / −1 on one item at a time) until each
// party's pack out and pack in are worth about the same in gL. A pack has at least one party with 2+ kinds of
// vouchers in or out (else it is a plain ring). It is posted and signed as a ring (several legs per party).
/** A round deal (user 2026-12-15: "if we have Radka · Olga · Ivo where every one of them is bartering with 2 sides like a
 *  round deal it should be listed under the Rings list"; "Ivo + Radka <-> Olga + Maria + Gergana" stays a packed deal):
 *  3+ parties, each bartering with exactly 2 of them (its neighbours, whichever way the vouchers go — a leg back as
 *  well is still a round), all in one circle. A party bartering with 3+ others makes it a packed deal. */
export function isRound(legs) {
  const nb = new Map();
  const add = (a, b) => { if (a !== b) (nb.get(a) || nb.set(a, new Set()).get(a)).add(b); };
  for (const l of legs) { add(l.from, l.to); add(l.to, l.from); }
  const parties = [...nb.keys()];
  if (parties.length < 3 || parties.some(p => nb.get(p).size !== 2)) return false;
  // one circle: walking on from neighbour to neighbour comes back having met every party
  let prev = null, cur = parties[0], n = 0;
  do { const next = [...nb.get(cur)].find(x => x !== prev); prev = cur; cur = next; n++; } while (cur !== parties[0] && n <= parties.length);
  return n === parties.length;
}

export function findPacks(S, { maxParties = 3, maxLegs = S.rules.trade?.pack_max_legs || 16, limit = 20, tolerance = (S.rules.trade?.barter_tolerance_pct ?? 15) / 100, focus = null, budget = 100000 } = {}) {
  const supply = supplyOf(S);
  const wishes = S.wishes;
  const active = (id) => { const p = S.persons.get(id); return id.startsWith('group:') || (p && p.start_paid && !p.left); };
  const nodes = [...supply.keys()].filter(id => wishes.has(id) && active(id)).sort();
  const itemsFor = (giver, taker) => {
    const have = supply.get(giver), out = [];
    for (const w of wishes.get(taker).values()) {
      const s = have.get(w.def);
      if (!s || w.units < 1 || (w.max_price && s.value > w.max_price)) continue;
      out.push({ from: giver, to: taker, holding: s.holding, def: s.def, value: s.value, max: Math.min(s.free, w.units), free: s.free });
    }
    return out;
  };
  const adj = new Map(nodes.map(g => [g, nodes.filter(t => t !== g && itemsFor(g, t).length)]));
  // party groups: simple cycles of the wish graph (each found once), up to maxParties
  const groups = new Map();
  let steps = 0;
  for (const start of focus ? [focus].filter(f => adj.has(f)) : nodes) {
    const path = [start];
    const dfs = (u) => {
      if (++steps > budget || groups.size >= limit * 6) return;
      for (const v of adj.get(u) || []) {
        if (v === start && path.length >= 2) { const k = [...path].sort().join(','); if (!groups.has(k)) groups.set(k, [...path].sort()); continue; }
        if (path.includes(v) || path.length >= maxParties || (!focus && v < start)) continue;
        path.push(v); dfs(v); path.pop();
      }
    };
    dfs(start);
  }
  const packs = [];
  for (const parties of groups.values()) {
    const items = parties.flatMap(g => parties.filter(t => t !== g).flatMap(t => itemsFor(g, t)));
    if (items.length > maxLegs * 2) items.splice(maxLegs * 2);
    const u = items.map(() => 1);
    const ok = (u) => {
      // a holding is shared by its items: the giver's free units bound them together
      const used = new Map();
      items.forEach((it, i) => used.set(`${it.holding}|${it.from}`, (used.get(`${it.holding}|${it.from}`) || 0) + u[i]));
      if (items.some((it, i) => u[i] > it.max || used.get(`${it.holding}|${it.from}`) > it.free)) return false;
      return parties.every(p => items.some((it, i) => u[i] > 0 && it.from === p) && items.some((it, i) => u[i] > 0 && it.to === p)) && u.filter(n => n > 0).length <= maxLegs;
    };
    const bal = (u) => parties.map(p => ({ party: p, gives: items.reduce((a, it, i) => a + (it.from === p ? u[i] * it.value : 0), 0), gets: items.reduce((a, it, i) => a + (it.to === p ? u[i] * it.value : 0), 0) }));
    const imb = (u) => Math.max(...bal(u).map(b => Math.abs(b.gives - b.gets) / Math.max(1, b.gives, b.gets)));
    // too many items for the legs: drop the least valuable until it fits
    while (u.filter(n => n > 0).length > maxLegs) { let j = -1; items.forEach((it, i) => { if (u[i] > 0 && (j < 0 || it.value < items[j].value)) j = i; }); u[j] = 0; }
    if (!ok(u)) continue;
    // keep every item (min 1 unit) while that can be balanced; only then let items drop out (min 0)
    const tune = (start, min) => {
      let v0 = start.slice(), cur = imb(v0);
      for (let step = 0; step < 300 && cur > 1e-9; step++) {
        let best = null;
        for (let i = 0; i < items.length; i++) for (const d of [1, -1]) {
          const v = v0.slice(); v[i] += d;
          if (v[i] < Math.min(min, start[i]) || !ok(v)) continue;
          const x = imb(v), sum = v.reduce((a, n, k) => a + n * items[k].value, 0);
          if (!best || x < best.x - 1e-9 || (Math.abs(x - best.x) < 1e-9 && sum > best.sum)) best = { v, x, sum };
        }
        if (!best || best.x >= cur - 1e-9) break;
        v0 = best.v; cur = best.x;
      }
      return { v: v0, cur };
    };
    let t = tune(u, 1);
    if (t.cur > tolerance) { const t0 = tune(u, 0); if (t0.cur < t.cur) t = t0; }
    u.splice(0, u.length, ...t.v);
    const cur = t.cur;
    const legs = items.map((it, i) => ({ from: it.from, to: it.to, holding: it.holding, def: it.def, units: u[i], unit_value: it.value, value: u[i] * it.value })).filter(l => l.units > 0);
    const kinds = (p, side) => new Set(legs.filter(l => l[side] === p).map(l => l.def)).size;
    if (!parties.some(p => kinds(p, 'from') >= 2 || kinds(p, 'to') >= 2)) continue;          // a plain ring, not a pack
    const balance = bal(u).map(b => ({ ...b, gives_kinds: kinds(b.party, 'from'), gets_kinds: kinds(b.party, 'to') }));
    packs.push({ pack: true, round: isRound(legs), legs, parties, balance, imbalance: Math.round(cur * 1000) / 1000, fair: cur <= tolerance, km: null, value: legs.reduce((a, l) => a + l.value, 0) });
  }
  packs.sort((a, b) => (b.fair - a.fair) || (a.imbalance - b.imbalance) || (b.legs.length - a.legs.length) || (b.value - a.value));
  return packs.slice(0, limit);
}

/** The `ring` event body for a suggestion (what gets signed). */
export const ringBody = (r, days) => ({ legs: r.legs.map(({ from, to, holding, units }) => ({ from, to, holding, units })), ...(days ? { days } : {}) });

// My own packed deal (user 2026-12-12: "the swaps without the station should be part of the package deal"): a swap
// with no station is a barter with a person, so it is a 2-party pack — what I give → them, what I want ← them — posted as
// a `ring` that both sign. The common pool is no party: its goods sit on station shelves (a station swap).
//   packWith(S, { me, give: [{ holding, units }], want: [{ def, units }], with? }) → { with, legs, gives, gets, … } or { problems }
export function packWith(S, { me, give = [], want = [], with: partner = null, tolerance = (S.rules.trade?.barter_tolerance_pct ?? 15) / 100 } = {}) {
  const problems = [];
  const reservedBy = new Map();
  for (const o of S.offers.values()) if (o.open) reservedBy.set(`${o.holding}|${o.seller}`, (reservedBy.get(`${o.holding}|${o.seller}`) || 0) + o.units_left);
  const free = (h, who) => (h.owners.get(who) || 0) - (reservedBy.get(`${h.id}|${who}`) || 0);
  const usable = (h) => h && !h.revoked && !h.obligation && !(h.gsp === 'good' && !h.minted) && !(h.gsp === 'promise' && (h.fulfilled || h.defaulted));
  const value = (h) => S.market.get(h.def.id)?.value || h.def.ref_value || 1;   // as supplyOf
  const defId = (d) => (typeof d === 'string' ? d : d?.id);
  if (!give.length) problems.push('name what you give');
  if (!want.length) problems.push('name what you want');
  const mine = [];
  for (const g of give) {
    const h = S.holdings.get(g?.holding);
    if (!usable(h)) { problems.push(`${h?.def?.id || 'a voucher'}: not one to barter (unattested, an obligation or closed)`); continue; }
    if (!Number.isInteger(g.units) || g.units < 1 || free(h, me) < g.units) { problems.push(`${h.def.id}: I hold only ${Math.max(0, free(h, me))} free`); continue; }
    mine.push({ h, units: g.units });
  }
  if (problems.length) return { problems };
  // the people who could give me what I want: every wanted kind, from their free units
  const wants = want.map(w => ({ def: defId(w?.def), units: w?.units })).filter(w => w.def && Number.isInteger(w.units) && w.units > 0);
  if (wants.length !== want.length) return { problems: ['a wanted item needs a kind and units'] };
  const person = (id) => { const p = S.persons.get(id); return p && p.start_paid && !p.left; };
  const people = partner ? [partner] : [...S.persons.keys()].filter(id => id !== me && person(id)).sort();
  const G = mine.reduce((a, x) => a + value(x.h) * x.units, 0);
  let best = null;
  for (const p of people) {
    if (p === me) { problems.push('a packed deal is with someone else'); continue; }
    const legs = [], short = [];
    for (const w of wants) {
      let need = w.units;
      const hs = [...S.holdings.values()].filter(h => h.def.id === w.def && usable(h) && free(h, p) > 0).sort((a, b) => free(b, p) - free(a, p) || (a.id < b.id ? -1 : 1));
      for (const h of hs) { if (need <= 0) break; const n = Math.min(need, free(h, p)); legs.push({ from: p, to: me, holding: h.id, def: w.def, units: n, value: value(h) * n }); need -= n; }
      if (need > 0) short.push(`${w.def} ×${need}`);
    }
    if (short.length) { if (partner) problems.push(`they hold too few: ${short.join(', ')}`); continue; }
    const T = legs.reduce((a, l) => a + l.value, 0), imbalance = Math.abs(G - T) / Math.max(G, T, 1);
    if (!best || imbalance < best.imbalance) best = { with: p, theirs: legs, gets: T, imbalance };
  }
  if (!best) return { problems: problems.length ? problems : ['nobody holds all of what I want: want less, or ask in the market'] };
  const legs = [...mine.map(x => ({ from: me, to: best.with, holding: x.h.id, def: x.h.def.id, units: x.units, value: value(x.h) * x.units })), ...best.theirs];
  if (legs.length > (S.rules.trade?.pack_max_legs || 16)) return { problems: [`a pack has at most ${S.rules.trade?.pack_max_legs || 16} legs`] };
  const fair = best.imbalance <= tolerance;
  // one kind each side and off balance: the units that balance it (closest to what I asked), to try again
  let fit = null;
  if (!fair && mine.length === 1 && wants.length === 1) {
    const h = mine[0].h, mf = free(h, me), th = best.theirs.map(l => S.holdings.get(l.holding));
    const tf = [...S.holdings.values()].filter(x => x.def.id === wants[0].def && usable(x)).reduce((a, x) => a + Math.max(0, free(x, best.with)), 0);
    const vg = value(h), vw = value(th[0]);
    for (let g = 1; g <= Math.min(mf, 60); g++) {
      const w = Math.min(tf, Math.max(1, Math.round((g * vg) / vw))), im = Math.abs(g * vg - w * vw) / Math.max(g * vg, w * vw);
      if (im > tolerance) continue;
      const far = Math.abs(g - mine[0].units) + Math.abs(w - wants[0].units);
      if (!fit || far < fit.far) fit = { far, give: [{ holding: h.id, units: g }], want: [{ def: want[0].def, units: w }], with: best.with };
    }
    if (fit) delete fit.far;
  }
  return { with: best.with, parties: [me, best.with].sort(), legs, gives: G, gets: best.gets, imbalance: Math.round(best.imbalance * 1000) / 1000, fair, tolerance_pct: Math.round(tolerance * 100), body: ringBody({ legs }), ...(fit ? { fit } : {}) };
}
