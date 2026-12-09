// Semi-automatic matching (Prezi "eXchange": wish list ↔ tradable declarations, phones get notified).
// In the barter economy a suggestion says what of mine the offer wants (give); price is only the gL measure.
// Pure: suggests, never trades — the person accepts with a signed `accept` event (the atomic swap).
//   suggestions(S, person, { where }) → [{ wish, offer, price, pay_with: 'lions'|'barter', distance_km, affordable }]
import { balanceOf } from './economy.mjs';

const R_EARTH = 6371;
export function km(a, b) {
  if (!a || !b) return null;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R_EARTH * Math.asin(Math.sqrt(h)) * 10) / 10;
}

export function suggestions(S, person, { where = new Map(), limit = 20 } = {}) {
  const out = [];
  const wl = S.wishes.get(person);
  if (!wl) return out;
  const me = where.get(person) || null;
  const bal = balanceOf(S, person);
  const barterMode = (S.rules.trade?.settlement || 'lions') === 'barter';
  const mine = new Map();   // def id → free units I hold (for barter offers)
  const give = new Map();   // def id → [{ holding, units }] what I could hand over
  for (const h of S.holdings.values()) {
    const u = h.owners.get(person);
    if (!u || h.revoked) continue;
    mine.set(h.def.id, (mine.get(h.def.id) || 0) + u);
    (give.get(h.def.id) || give.set(h.def.id, []).get(h.def.id)).push({ holding: h.id, units: u });
  }
  for (const wish of wl.values()) {
    for (const o of S.offers.values()) {
      if (!o.open || o.seller === person || o.def !== wish.def || (o.to && o.to !== person)) continue;
      if (S.as_of && o.expires_at < S.as_of) continue;
      if (wish.max_price !== null && o.price > wish.max_price) continue;
      const per = o.per || 1;
      const units = Math.max(per, Math.floor(Math.min(wish.units, o.units_left) / per) * per);
      if (units > o.units_left) continue;
      const barterOk = !o.want || o.want.every(w => (mine.get(w.def) || 0) >= w.units * units / per);
      const loc = where.get(o.seller) || o.loc;
      out.push({ wish: wish.def, offer: o.id, seller: o.seller, units, price: o.price, value: S.market.get(o.def)?.value ?? o.price, want: o.want,
        pay_with: o.want ? 'barter' : barterMode ? 'gift' : 'lions', give: o.want ? o.want.map(w => ({ def: w.def, units: w.units * units / per, from: give.get(w.def) || [] })) : [], per,
        affordable: barterMode ? barterOk : o.price * units <= bal && barterOk, distance_km: km(me, loc), seller_trade: S.ratings?.view(o.seller)?.trade ?? 50 });
    }
  }
  // the better-rated provider first at the same price (S-09: "rank by the seller's trade score")
  return out.sort((a, b) => (b.affordable - a.affordable) || (a.price - b.price) || (b.seller_trade - a.seller_trade) || ((a.distance_km ?? 1e9) - (b.distance_km ?? 1e9))).slice(0, limit);
}
