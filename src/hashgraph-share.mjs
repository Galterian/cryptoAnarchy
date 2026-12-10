// Who holds the regional HashGraph (user 2026-12-10: "hashgraph is guaranteed not only by the radicle, but also by each
// user because they hold a piece of the hashgraph: his transactions with other people and the people he traded with,
// voucher info. Each user should have the percentage of the regional hashgraph he holds"). Pure, from the fold.
//   piece(p) = p's own events
//            + linked: what p's events point at (other_parent, the offer / swap / pick-up a body names) and what points
//              at p's events (the other side of each trade, the station's ack, a vote's proposal)
//            + vouchers: the history of every voucher p holds — its registration and every event naming it (moves,
//              offers, trades, stock), whoever signed them: what proves the voucher is genuine
//            + partners: the voucher info (registration) of what the people I traded with hold — only theirs
//              (user 2026-12-10 "Also the vouchers of the people I am trading with only")
//   share(p) = |piece(p) ∩ events of p's region| / |events of p's region|   (region = the author's region)
//   pieceOf(ctx, id) → { region, own, linked, vouchers, partners: Set<hash>, partnerList }   the events a node keeps
//   hashgraphShare(ctx, id) → { region, total, held, pct, own, linked, vouchers, partners, cake }
//   tradeBoxes({ S, profiles }, { region, limit }) → { region, lanes: [{ id, name }], trades: [{ id, at, a, b, what, units }] }
import { eventHash } from './events.mjs';

const REF_KEYS = ['offer', 'swap', 'pickup', 'redeem', 'ring', 'proposal', 'delivery', 'trade'];
const refsOf = (e) => [e.other_parent, ...REF_KEYS.map(k => e.body?.[k])].filter(x => typeof x === 'string').map(x => x.split(':')[0]);
const root = (h) => String(h).split(':')[0];
/** the vouchers an event names (body.holding, give lists, ring legs, pack items, produce inputs …) by their registration */
function holdingRoots(x, out = new Set(), key = '') {
  if (typeof x === 'string') { if (key === 'holding') out.add(root(x)); }
  else if (Array.isArray(x)) for (const v of x) holdingRoots(v, out, key);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) holdingRoots(v, out, k);
  return out;
}
const regionOfPerson = (S, profiles, id) => S.persons.get(id)?.region || profiles?.get?.(id)?.region || 'global';

const memo = new WeakMap();
function index(S, events, profiles) {
  let x = memo.get(S);
  if (x && x.n === events.length) return x;
  const byHash = new Map(), pointedBy = new Map(), byAuthor = new Map(), byRegion = new Map(), byVoucher = new Map();
  const push = (m, k, v) => (m.get(k) || m.set(k, []).get(k)).push(v);
  for (const e of events) {
    const h = e._hash || eventHash(e);
    byHash.set(h, e);
    push(byAuthor, e.author, h);
    const r = regionOfPerson(S, profiles, e.author);
    (byRegion.get(r) || byRegion.set(r, new Set()).get(r)).add(h);
    for (const t of refsOf(e)) push(pointedBy, t, h);
    for (const v of holdingRoots(e.body)) push(byVoucher, v, h);
  }
  x = { n: events.length, byHash, pointedBy, byAuthor, byRegion, byVoucher };
  memo.set(S, x);
  return x;
}

export function pieceOf({ S, events, profiles }, id) {
  const X = index(S, events, profiles), region = regionOfPerson(S, profiles, id);
  const own = new Set(X.byAuthor.get(id) || []), linked = new Set(), vouchers = new Set();
  for (const h of own) {
    for (const t of refsOf(X.byHash.get(h))) if (X.byHash.has(t) && !own.has(t)) linked.add(t);
    for (const t of X.pointedBy.get(h) || []) if (!own.has(t)) linked.add(t);
  }
  const roots = new Set();
  for (const hd of S.holdings.values()) if ((hd.owners.get(id) || 0) > 0) roots.add(root(hd.id));
  for (const r of roots) for (const h of [r, ...(X.byVoucher.get(r) || [])]) if (X.byHash.has(h) && !own.has(h) && !linked.has(h)) vouchers.add(h);
  // the people I traded with (not the pools), and the registrations of the vouchers they hold
  const met = new Map();
  for (const t of S.trades.values()) {
    const other = t.seller === id ? t.buyer : t.buyer === id ? t.seller : null;
    if (!other || String(other).startsWith('pool:') || other === id) continue;
    const m = met.get(other) || met.set(other, { id: other, trades: 0, last: '', vouchers: 0 }).get(other);
    m.trades++; if (t.at > m.last) m.last = t.at;
  }
  const partners = new Set(), seen = new Set([...own, ...linked, ...vouchers]);
  for (const hd of S.holdings.values()) for (const [o, u] of hd.owners) {
    if (!(u > 0) || !met.has(o)) continue;
    const r = root(hd.id);
    met.get(o).vouchers++;
    if (X.byHash.has(r) && !seen.has(r)) partners.add(r);
  }
  return { region, own, linked, vouchers, partners, partnerList: [...met.values()].sort((a, b) => b.trades - a.trades), regionEvents: X.byRegion.get(region) || new Set(), byHash: X.byHash };
}

export function hashgraphShare(ctx, id) {
  const p = pieceOf(ctx, id);
  const inR = (set) => { let n = 0; for (const h of set) if (p.regionEvents.has(h)) n++; return n; };
  const cake = { own: inR(p.own), linked: inR(p.linked), vouchers: inR(p.vouchers), partners: inR(p.partners) };
  const held = cake.own + cake.linked + cake.vouchers + cake.partners, total = p.regionEvents.size;
  return { region: p.region, total, held, pct: total ? Math.round((held / total) * 1000) / 10 : 0, own: p.own.size, linked: p.linked.size, vouchers: p.vouchers.size, partners: p.partners.size, cake,
    partner_list: p.partnerList.slice(0, 24) };
}

/** The region's trades as boxes between participants: the latest `limit`, the people in them as lanes. */
export function tradeBoxes({ S, profiles }, { region, limit = 60, catalog = null } = {}) {
  const defs = new Map((catalog?.list?.() || []).map(d => [d.id, d]));
  const label = (holding, def) => { const hd = S.holdings.get(holding), d = hd?.def || defs.get(typeof def === 'string' ? def : def?.id); return { name: hd?.title || d?.name || String(def?.id || def || '?'), unit: d?.unit && d.unit !== 'unit' ? d.unit : '' }; };
  const inR = (id) => !region || regionOfPerson(S, profiles, id) === region;
  const name = (id) => profiles?.get?.(id)?.handle || String(id).slice(0, 10);
  const trades = [...S.trades.values()].filter(t => t.seller && t.buyer && !String(t.seller).startsWith('pool:') && !String(t.buyer).startsWith('pool:') && (inR(t.seller) || inR(t.buyer)))
    .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit).reverse()
    .map(t => ({ id: t.id, at: t.at, a: t.seller, b: t.buyer, what: label(t.holding, t.def).name, unit: label(t.holding, t.def).unit, units: t.units, value: t.measured?.take ?? t.value ?? null, back_value: t.measured?.give ?? null,
      gift: !!t.gift, greedy: !!t.greedy, barter: (t.barter || []).map(l => ({ def: l.def, units: l.units, ...label(l.holding, l.def) })) }));
  const count = new Map();
  for (const t of trades) for (const p of [t.a, t.b]) count.set(p, (count.get(p) || 0) + 1);
  const lanes = [...count].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, name: name(id), trades: n, local: inR(id) }));
  return { region: region || null, lanes, trades };
}

/** My piece as a real graph (user 2026-12-10 "like a real graph of transactions/events"): the latest `limit` events of
 *  it, each on its author's lane (me, then my partners, then the others), joined to the events it names — its other
 *  parent, the offer / swap it answers, the registration of a voucher it moves. */
export function pieceGraph(ctx, id, { limit = 160, names = (x) => x, catalog = null } = {}) {
  const p = pieceOf(ctx, id), S = ctx.S;
  const cat = new Map();
  for (const [k, set] of [['own', p.own], ['linked', p.linked], ['vouchers', p.vouchers], ['partners', p.partners]]) for (const h of set) cat.set(h, k);
  const all = [...cat.keys()].map(h => p.byHash.get(h)).filter(Boolean)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const shown = all.slice(-limit), hs = new Map(shown.map(e => [e._hash || eventHash(e), e]));
  // the text of each box: what it is about, in names (a voucher's title, a definition's name), and the lists it carries
  const defs = new Map((catalog?.list?.() || []).map(d => [d.id, d]));
  const hdOf = (h) => S.holdings.get(h) || S.holdings.get(root(h));
  const defOf = (d) => (d ? defs.get(typeof d === 'string' ? d : d.id) || (typeof d === 'object' ? d : null) : null);
  const unitOf = (d) => (d?.unit && d.unit !== 'unit' ? d.unit : '');
  const line = (x) => { const hd = x.holding ? hdOf(x.holding) : null, d = hd?.def || defOf(x.def); return { name: hd?.title || d?.name || String(x.def?.id || x.def || x.holding || '').slice(0, 24), units: x.units ?? null, unit: unitOf(d) }; };
  const events = [...hs].map(([h, e]) => {
    const b = e.body || {}, vs = [...holdingRoots(b)];
    const offer = typeof b.offer === 'string' ? p.byHash.get(root(b.offer)) || ctx.events.find(x => (x._hash || '') === root(b.offer)) : null;
    const hd = hdOf(b.holding || offer?.body?.holding || vs[0] || (e.type === 'gsp_register' || e.type === 'produce' ? h : ''));
    const d = hd?.def || defOf(b.def);
    const what = hd?.title || d?.name || b.title || '';
    const list = b.give || b.legs || b.items || b.inputs || b.want || b.barter || null;
    const items = Array.isArray(list) ? list.slice(0, 4).map(line) : [];
    const refs = [...new Set([...refsOf(e), ...vs])].filter(r => r !== h && hs.has(r));
    return { h, author: e.author, at: e.at, type: e.type, cat: cat.get(h), what, units: typeof b.units === 'number' ? b.units : null, unit: unitOf(d),
      to: b.to || b.station || (offer && offer.author !== e.author ? offer.author : null), items, more: Array.isArray(list) ? Math.max(0, list.length - 4) : 0, list: b.give ? 'give' : b.want ? 'want' : b.inputs ? 'inputs' : list ? 'items' : null,
      value: typeof b.vote === 'number' ? b.vote : null, refs };
  });
  const order = [id, ...p.partnerList.map(x => x.id)];
  const count = new Map();
  for (const e of events) count.set(e.author, (count.get(e.author) || 0) + 1);
  const lanes = [...order.filter(a => count.has(a)), ...[...count.keys()].filter(a => !order.includes(a)).sort((a, b) => count.get(b) - count.get(a))]
    .map(a => ({ id: a, name: names(a), me: a === id, partner: p.partnerList.some(x => x.id === a), events: count.get(a) }));
  return { total: all.length, shown: events.length, lanes, events };
}

/** The vouchers of me and of the people I traded with, in their catalog groups (big boxes with the lists). */
export function voucherBoxes(ctx, id, { catalog, names = (x) => x, limit = 12 } = {}) {
  const S = ctx.S, p = pieceOf(ctx, id);
  const people = [{ id, me: true, trades: null, last: null }, ...p.partnerList.slice(0, limit)];
  return people.map(x => {
    const groups = new Map();
    let units = 0;
    for (const hd of S.holdings.values()) {
      const u = hd.owners.get(x.id) || 0;
      if (!(u > 0)) continue;
      const g = catalog?.group ? catalog.group(hd.def) : (hd.def?.repo || 'Other');
      const list = groups.get(g) || groups.set(g, new Map()).get(g);
      const name = hd.title || hd.def?.name || hd.def?.id || hd.id;
      const it = list.get(name) || list.set(name, { name, units: 0, unit: hd.def?.unit || '', vouchers: 0, kind: hd.gsp }).get(name);
      it.units += u; it.vouchers++; units += u;
    }
    return { id: x.id, name: names(x.id), me: !!x.me, trades: x.trades, last: x.last, units,
      groups: [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([g, m]) => ({ group: g, items: [...m.values()].sort((a, b) => b.units - a.units) })) };
  });
}

/** A person's vouchers that had activity in a month (user 2026-12-10: "if there is activity in this month show only
 *  the vouchers with activity for this period"): what they hold now, each with its events that month — its
 *  registration and every event naming it. Without a month: the latest month with activity. */
export function voucherActivity(ctx, who, { month = null, catalog = null, names = (x) => x } = {}) {
  const S = ctx.S, X = index(S, ctx.events, ctx.profiles);
  const held = new Map();
  for (const hd of S.holdings.values()) {
    const u = hd.owners.get(who) || 0;
    if (!(u > 0)) continue;
    const r = root(hd.id), x = held.get(r) || held.set(r, { root: r, title: hd.title || hd.def?.name || r.slice(0, 10), units: 0, unit: hd.def?.unit && hd.def.unit !== 'unit' ? hd.def.unit : '', group: catalog?.group ? catalog.group(hd.def) : (hd.def?.repo || 'Other') }).get(r);
    x.units += u;
  }
  const evOf = (r) => [...new Set([r, ...(X.byVoucher.get(r) || [])])].map(h => X.byHash.get(h)).filter(Boolean);
  const months = new Map(), all = [];
  for (const v of held.values()) {
    const evs = evOf(v.root).map(e => ({ h: e._hash || eventHash(e), at: e.at, type: e.type, author: e.author, author_name: names(e.author), units: typeof e.body?.units === 'number' ? e.body.units : null, to: typeof e.body?.to === 'string' ? names(e.body.to) : null }))
      .sort((a, b) => (a.at < b.at ? -1 : 1));
    for (const e of evs) months.set(e.at.slice(0, 7), (months.get(e.at.slice(0, 7)) || 0) + 1);
    all.push({ ...v, events: evs });
  }
  const ms = [...months].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([m, n]) => ({ month: m, events: n }));
  const m = month && months.has(month) ? month : month ? month : ms[0]?.month || null;
  const active = all.map(v => ({ ...v, events: v.events.filter(e => e.at.slice(0, 7) === m) })).filter(v => v.events.length);
  const groups = new Map();
  for (const v of active) (groups.get(v.group) || groups.set(v.group, []).get(v.group)).push(v);
  return { who, name: names(who), month: m, months: ms, held: held.size, active: active.length,
    groups: [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([g, items]) => ({ group: g, items: items.sort((a, b) => b.events.length - a.events.length) })) };
}

/** The history of the vouchers one event involves (user 2026-12-10: "when I click … a box with 'offers Beef (kg) …
 *  wants Silicon (kg)' to open the voucher history of the vouchers involved only"): the vouchers it names, and those
 *  named by the events joined to it (the take of an offer brings what was given back). Each with every event naming
 *  it, oldest first, and who holds it now. */
export function eventVouchers(ctx, hash, { catalog = null, names = (x) => x } = {}) {
  const S = ctx.S, X = index(S, ctx.events, ctx.profiles), h = root(hash), e = X.byHash.get(h);
  if (!e) return { event: null, vouchers: [] };
  const near = [e, ...refsOf(e).map(r => X.byHash.get(r)), ...(X.pointedBy.get(h) || []).map(r => X.byHash.get(r))].filter(Boolean);
  const roots = new Set();
  for (const x of near) for (const r of holdingRoots(x.body)) roots.add(r);
  if (e.type === 'gsp_register' || e.type === 'produce') roots.add(h);
  const holdingsOf = new Map();
  for (const hd of S.holdings.values()) { const r = root(hd.id); if (roots.has(r)) (holdingsOf.get(r) || holdingsOf.set(r, []).get(r)).push(hd); }
  const vouchers = [...roots].filter(r => X.byHash.has(r) || holdingsOf.has(r)).map(r => {
    const hds = holdingsOf.get(r) || [], hd = hds[0], d = hd?.def;
    const holders = new Map();
    for (const x of hds) for (const [o, u] of x.owners) if (u > 0) holders.set(o, (holders.get(o) || 0) + u);
    const evs = [...new Set([r, ...(X.byVoucher.get(r) || [])])].map(x => X.byHash.get(x)).filter(Boolean)
      .map(x => ({ h: x._hash || eventHash(x), at: x.at, type: x.type, author: x.author, author_name: names(x.author), units: typeof x.body?.units === 'number' ? x.body.units : null, to: typeof x.body?.to === 'string' ? names(x.body.to) : null, this: (x._hash || eventHash(x)) === h }))
      .sort((a, b) => (a.at < b.at ? -1 : 1));
    return { root: r, title: hd?.title || d?.name || r.slice(0, 10), unit: d?.unit && d.unit !== 'unit' ? d.unit : '', group: catalog?.group && d ? catalog.group(d) : (d?.repo || 'Other'),
      issuer: names(X.byHash.get(r)?.author || hd?.author || ''), holders: [...holders].sort((a, b) => b[1] - a[1]).map(([o, u]) => ({ id: o, name: names(o), units: u })), events: evs };
  });
  return { event: { h, at: e.at, type: e.type, author: e.author, author_name: names(e.author) }, vouchers };
}
