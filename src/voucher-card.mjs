// Shareable voucher cards: one QR code per voucher (holding). The card is a small signed record that says "this
// voucher, held by me, is worth about this much (gL)". It is self-contained and works offline. Whoever scans it checks
// the signature with the id inside, then their own fold of the HashGraph (the truth: units can have moved since).
//
//   card  { schema: 'ca.voucher/1', net, holding, def, name, voucher, units, value, loc?, deliver_by?, by, as_of, sig }
//         value = gL minor units per unit (the measure, never a price); the rest (total units, region, history) is in
//         the HashGraph under `holding`
//   uri   cryptoanarchy:voucher:<canonical JSON of the card>      → the QR code's text (raw JSON keeps the code small;
//         decodeCard also reads cryptoanarchy:voucher?c=<base64url>, for links that must be URL-safe)
// Signature: ed25519 under cryptoAnarchy's own domain "cryptoanarchy-voucher/1" (src/identity.mjs signRecord).
import { signRecord, verifyRecord, ID_RE } from './identity.mjs';
import { canonicalJson } from './canonical.mjs';
import { qrEncode, qrSvg, qrText } from './qr.mjs';

export const CARD_SCHEMA = 'ca.voucher/1';
export const CARD_DOMAIN = 'cryptoanarchy-voucher/1';
export const CARD_PREFIX = 'cryptoanarchy:voucher:';
export const CARD_LINK_PREFIX = 'cryptoanarchy:voucher?c=';
const round = (x) => Math.round(x * 1000) / 1000;   // ~100 m: enough to find the voucher, the HashGraph has the rest

/** The card of one holding as `by` sees it in state S (unsigned). null when the holding is unknown. */
export function cardFor(S, holdingId, { by, network = 'global' } = {}) {
  const h = S.holdings.get(holdingId);
  if (!h) return null;
  const card = {
    schema: CARD_SCHEMA, net: network, holding: h.id, def: h.def.repo ? `${h.def.repo}/${h.def.id}` : h.def.id,
    name: h.title, voucher: h.def.voucher || h.def.raw?.voucher || h.gsp, units: h.owners.get(by) || 0,
    value: S.market.get(h.def.id)?.value ?? null, by, as_of: S.as_of,
  };
  if (h.loc && Number.isFinite(h.loc.lat) && Number.isFinite(h.loc.lon)) card.loc = { lat: round(h.loc.lat), lon: round(h.loc.lon) };
  if (h.deliver_by) card.deliver_by = h.deliver_by;
  return card;
}
export const signCard = (card, privateKeyPem) => signRecord(CARD_DOMAIN, card, privateKeyPem);
export const cardUri = (signed) => CARD_PREFIX + canonicalJson(signed);
export const cardLink = (signed) => CARD_LINK_PREFIX + Buffer.from(canonicalJson(signed), 'utf8').toString('base64url');

/** The card inside a uri (or the base64url part alone, or the card JSON itself). Throws on garbage. */
export function decodeCard(x) {
  if (x && typeof x === 'object') return x;
  const s = String(x || '').trim();
  if (s.startsWith('{')) return JSON.parse(s);
  const card = s.startsWith(CARD_PREFIX) ? JSON.parse(s.slice(CARD_PREFIX.length))
    : JSON.parse(Buffer.from(s.replace(/^.*[?&]c=/, ''), 'base64url').toString('utf8'));
  if (!card || card.schema !== CARD_SCHEMA) throw new Error('not a cryptoAnarchy voucher card');
  return card;
}

/**
 * Check a scanned card: the signature, and (with S) what this peer's own fold of the HashGraph says now.
 * → { ok, signature, card, ledger: { found, holder_units, units_ok, def_ok, value_now } | null, problems: [] }
 */
export function verifyCard(x, S = null) {
  const problems = [];
  let card;
  try { card = decodeCard(x); } catch (e) { return { ok: false, signature: false, card: null, ledger: null, problems: [e.message] }; }
  const signature = ID_RE.test(String(card.by)) && verifyRecord(CARD_DOMAIN, card, card.by);
  if (!signature) problems.push('bad signature (or not signed by the id on the card)');
  let ledger = null;
  if (S) {
    const h = S.holdings.get(card.holding);
    if (!h) { problems.push('this voucher is not in my HashGraph (yet): sync, then scan again'); ledger = { found: false }; }
    else {
      const held = h.owners.get(card.by) || 0;
      const def = h.def.repo ? `${h.def.repo}/${h.def.id}` : h.def.id;
      ledger = { found: true, holder_units: held, units_ok: held >= card.units, def_ok: def === card.def, revoked: !!h.revoked, value_now: S.market.get(h.def.id)?.value ?? null };
      if (!ledger.units_ok) problems.push(`the signer holds ${held} unit(s) now, the card says ${card.units}`);
      if (!ledger.def_ok) problems.push(`the card says ${card.def}, the ledger says ${def}`);
      if (h.revoked) problems.push('the voucher was revoked');
    }
  }
  return { ok: problems.length === 0, signature, card, ledger, problems };
}

// ---- swap QR codes: a signed swap event waiting for a station (src/economy.mjs applySwap) ----------------------------
//   cryptoanarchy:swap:<canonical JSON of the signed ca.event/1>    the station verifies it, previews, and acks
export const SWAP_PREFIX = 'cryptoanarchy:swap:';
export const PICKUP_PREFIX = 'cryptoanarchy:pickup:';   // a signed redeem with a station: show it, the station hands the good out
export const swapUri = ({ _hash, ...e }) => (e.type === 'redeem' || e.type === 'pickup' ? PICKUP_PREFIX : SWAP_PREFIX) + canonicalJson(e);
/** A scanned station QR: a swap or a pick-up (redeem) event. */
export function decodeSwap(x) {
  const s = String(x || '').trim();
  const pre = [SWAP_PREFIX, PICKUP_PREFIX].find(p => s.startsWith(p));
  const e = JSON.parse(pre ? s.slice(pre.length) : s);
  if (!e || !['swap', 'redeem', 'pickup'].includes(e.type)) throw new Error('not a cryptoAnarchy swap or pick-up');
  return e;
}
export function swapQr(event, { ecl = 'M', scale = 4 } = {}) {
  const uri = swapUri(event);
  let q; try { q = qrEncode(uri, { ecl }); } catch (err) { if (ecl === 'L') throw err; q = qrEncode(uri, { ecl: 'L' }); }   // a big pack: less error correction, one code
  return { uri, qr: { version: q.version, size: q.size, ecl: q.ecl, mask: q.mask }, svg: qrSvg(q, { scale, title: event.type === 'swap' ? 'swap at a station' : 'pick up at a station' }), text: qrText(q) };
}

// ---- delivery QR codes: goods bartered online, owed to a station or a person (src/economy.mjs applyCourier) -----------
//   card  { schema: 'ca.delivery/1', net, delivery, holding, def, name, units, from, to, due_by, by, as_of, sig }
//   uri   cryptoanarchy:delivery:<canonical JSON>   the sender (or receiver) shows it; the courier scans it, checks the
//         signature and its own fold, then signs courier {delivery, status: picked_up | delivered}
export const DELIVERY_SCHEMA = 'ca.delivery/1';
export const DELIVERY_DOMAIN = 'cryptoanarchy-delivery/1';
export const DELIVERY_PREFIX = 'cryptoanarchy:delivery:';
export function deliveryCard(S, id, { by, network = 'global' } = {}) {
  const d = S.deliveries?.get(id);
  if (!d) return null;
  const h = S.holdings.get(d.holding);
  return { schema: DELIVERY_SCHEMA, net: network, delivery: d.id, holding: d.holding, def: h?.def.repo ? `${h.def.repo}/${h.def.id}` : d.def, name: d.name, units: d.units,
    from: d.from, to: d.to, due_by: d.due_by, by, as_of: S.as_of };
}
export const deliveryUri = (signed) => DELIVERY_PREFIX + canonicalJson(signed);
export function decodeDelivery(x) {
  if (x && typeof x === 'object') return x;
  const s = String(x || '').trim();
  const c = JSON.parse(s.startsWith(DELIVERY_PREFIX) ? s.slice(DELIVERY_PREFIX.length) : s);
  if (!c || c.schema !== DELIVERY_SCHEMA) throw new Error('not a cryptoAnarchy delivery');
  return c;
}
/** A scanned delivery: signed by its sender or receiver? and what my fold says now. */
export function verifyDelivery(x, S = null) {
  const problems = [];
  let c;
  try { c = decodeDelivery(x); } catch (e) { return { ok: false, signature: false, card: null, ledger: null, problems: [e.message] }; }
  const signature = ID_RE.test(String(c.by)) && (c.by === c.from || c.by === c.to) && verifyRecord(DELIVERY_DOMAIN, c, c.by);
  if (!signature) problems.push('bad signature (or not signed by its sender or receiver)');
  let ledger = null;
  if (S) {
    const d = S.deliveries?.get(c.delivery);
    if (!d) { problems.push('this delivery is not in my HashGraph (yet): sync, then scan again'); ledger = { found: false }; }
    else {
      ledger = { found: true, status: d.status, courier: d.courier, due_by: d.due_by, late: !!d.late };
      if (d.holding !== c.holding || d.units !== c.units || d.from !== c.from || d.to !== c.to) problems.push('the card does not match the ledger');
    }
  }
  return { ok: problems.length === 0, signature, card: c, ledger, problems };
}
export function deliveryQr(S, id, { identity, network, ecl = 'M', scale = 4 } = {}) {
  const card = deliveryCard(S, id, { by: identity.id, network });
  if (!card) return null;
  const signed = signRecord(DELIVERY_DOMAIN, card, identity.privateKeyPem);
  const uri = deliveryUri(signed);
  const q = qrEncode(uri, { ecl });
  return { card: signed, uri, qr: { version: q.version, size: q.size, ecl: q.ecl, mask: q.mask }, svg: qrSvg(q, { scale, title: `deliver ${card.name} ×${card.units}` }), text: qrText(q) };
}

/** Everything a client shows: the signed card, its uri, the QR code (SVG + terminal text). */
export function voucherQr(S, holdingId, { identity, network, ecl = 'M', scale = 4 } = {}) {
  const card = cardFor(S, holdingId, { by: identity.id, network });
  if (!card) return null;
  const signed = signCard(card, identity.privateKeyPem);
  const uri = cardUri(signed);
  const q = qrEncode(uri, { ecl });
  return { card: signed, uri, link: cardLink(signed), qr: { version: q.version, size: q.size, ecl: q.ecl, mask: q.mask }, svg: qrSvg(q, { scale, title: `${card.name} ×${card.units}` }), text: qrText(q) };
}
