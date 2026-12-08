// Map + histogram views of the HashGraph ("like a google map and a histogram of the transactions").
// Pure functions over the verified events and the folded ledger state. Amounts are gL MEASURES: in the barter economy
// nothing is paid, so a trade's amount is the measured value of what changed hands (trade.measured.take).
//   points(): one marker per located event      flows(): buyer → seller lines for trades, person → pool for gifts
//   grid():   heat cells (cell° × cell°)        histogram(): counts + volume per bucket (day|week|month) per type
import { GROUP_RE } from './events.mjs';

const VOLUME_TYPES = new Set(['accept', 'transfer', 'exit', 'give', 'ring_sign']);
/** Measured gL value of an applied event (trade, gift, executed ring), else the paid amount, else null. */
export function amountOf(e, S) {
  const t = S?.trades.get(e._hash);
  if (t) return t.total || t.measured?.take || 0;
  if (e.type === 'swap') { const x = S?.swaps?.get(e._hash); return x && !x.station_ack ? x.measured.give : null; }
  if (e.type === 'station_ack' && e.body.swap) return S?.swaps?.get(e.body.swap)?.measured.give ?? null;
  if (e.type === 'redeem' || (e.type === 'station_ack' && e.body.redeem)) { const id = e.body.redeem || e._hash; return S?.redemptions?.find(r => r.id === id)?.value ?? null; }
  if (e.type === 'give') return S?.gifts?.find(g => g.id === e._hash)?.value ?? null;
  if (e.type === 'ring_sign') { const r = S?.rings?.get(e.body.ring); return r && r.status === 'done' && r.done_at === e.at ? r.legs.reduce((a, l) => a + l.value, 0) : null; }
  if (e.type === 'transfer' || e.type === 'exit') return e.body.amount;
  return null;
}

export function points(events, S) {
  const out = [];
  const applied = S && new Set(S.applied);
  for (const e of events) {
    if (!e.loc) continue;
    const h = e._hash;
    if (applied && !applied.has(h)) continue;
    const t = S?.trades.get(h);
    out.push({ hash: h, type: e.type, author: e.author, at: e.at, lat: e.loc.lat, lon: e.loc.lon, region: e.loc.region || null,
      amount: amountOf(e, S),
      label: t ? (t.barter?.length ? `${t.units} × ${t.def} ⇄ ${t.barter.map(b => `${b.units} × ${b.def}`).join(' + ')}` : t.gift ? `${t.units} × ${t.def} (gift)` : `${t.units} × ${t.def} @ ${t.price}`) : e.type === 'gsp_register' ? `${e.body.units} × ${e.body.def?.id}` : e.type });
  }
  return out;
}

/** Last known location of each person (from their latest located event, else their profile home). */
export function whereIs(events, profiles = new Map()) {
  const last = new Map();
  for (const e of events) if (e.loc && (!last.has(e.author) || last.get(e.author).at < e.at)) last.set(e.author, { at: e.at, lat: e.loc.lat, lon: e.loc.lon, region: e.loc.region || null });
  for (const [id, p] of profiles) if (!last.has(id) && p.home) last.set(id, { at: p.updated_at, lat: p.home.lat, lon: p.home.lon, region: p.region || null, from: 'profile' });
  return last;
}

export function flows(events, S, profiles) {
  const where = whereIs(events, profiles);
  const out = [];
  for (const t of S.trades.values()) {
    const a = where.get(t.buyer), b = where.get(t.seller);
    if (a && b) out.push({ kind: t.barter?.length ? 'barter' : t.gift ? 'gift' : 'trade', from: t.buyer, to: t.seller, a: [a.lat, a.lon], b: [b.lat, b.lon], amount: t.total || t.measured?.take || 0, def: t.def, at: t.at });
  }
  for (const r of S.rings?.values() || []) {
    if (r.status !== 'done') continue;
    for (const l of r.legs) { const a = where.get(l.from), b = where.get(l.to); if (a && b) out.push({ kind: 'ring', from: l.from, to: l.to, a: [a.lat, a.lon], b: [b.lat, b.lon], amount: l.value, def: l.def, at: r.done_at, ring: r.id }); }
  }
  for (const g of S.gifts || []) {
    const a = where.get(g.from), b = g.to.startsWith('pool:') ? null : where.get(g.to);
    if (a && b) out.push({ kind: 'gift', from: g.from, to: g.to, a: [a.lat, a.lon], b: [b.lat, b.lon], amount: g.value, def: g.def, at: g.at });
  }
  for (const x of S.transfers || []) {
    const a = where.get(x.from), b = x.to.startsWith('pool:') ? null : where.get(x.to);
    if (a && b) out.push({ kind: 'transfer', from: x.from, to: x.to, a: [a.lat, a.lon], b: [b.lat, b.lon], amount: x.amount, at: x.at });
  }
  return out;
}

export function grid(pts, cell = 0.05) {
  const cells = new Map();
  for (const p of pts) {
    const k = `${Math.floor(p.lat / cell)}:${Math.floor(p.lon / cell)}`;
    const c = cells.get(k) || cells.set(k, { lat: (Math.floor(p.lat / cell) + 0.5) * cell, lon: (Math.floor(p.lon / cell) + 0.5) * cell, events: 0, volume: 0 }).get(k);
    c.events++; c.volume += p.amount || 0;
  }
  return [...cells.values()];
}

const bucketOf = (iso, by) => {
  if (by === 'month') return iso.slice(0, 7);
  if (by === 'week') {
    const d = new Date(iso.slice(0, 10) + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  }
  return iso.slice(0, 10);
};

/** → { by, buckets: [{ bucket, total, volume, types: { type: n } }] } — only applied events, sorted by bucket. */
export function histogram(events, S, { by = 'day', author } = {}) {
  const m = new Map();
  const applied = S && new Set(S.applied);
  for (const e of events) {
    if (applied && !applied.has(e._hash)) continue;
    if (author && e.author !== author && S?.trades.get(e._hash)?.seller !== author) continue;
    const k = bucketOf(e.at, by);
    const b = m.get(k) || m.set(k, { bucket: k, total: 0, volume: 0, types: {} }).get(k);
    b.total++;
    b.types[e.type] = (b.types[e.type] || 0) + 1;
    if (VOLUME_TYPES.has(e.type)) b.volume += amountOf(e, S) || 0;
  }
  return { by, buckets: [...m.values()].sort((a, b) => (a.bucket < b.bucket ? -1 : 1)) };
}

/** Who is active: persons/groups with event counts, for the side list of the map. */
export function activity(events) {
  const m = new Map();
  for (const e of events) {
    const a = m.get(e.author) || m.set(e.author, { id: e.author, group: GROUP_RE.test(e.author), events: 0, first: e.at, last: e.at }).get(e.author);
    a.events++; if (e.at < a.first) a.first = e.at; if (e.at > a.last) a.last = e.at;
  }
  return [...m.values()].sort((a, b) => b.events - a.events);
}
