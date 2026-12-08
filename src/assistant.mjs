// The barter assistant: the 8B proposes barters against other participants' goods, services and efforts; the golden
// Lion is only its yardstick. The 8B reads a compact picture of my vouchers, my wishes, nearby offers, who wishes for
// what I hold and the matcher's rings, plus an optional free-text wish ("I need my bike fixed, I can bake bread"), and
// answers with proposals. Every proposal is then checked here against the folded ledger (defs exist, I hold the
// units, the offer is open, the gL measure of both sides) and turned into a ready-to-sign event; anything that does
// not check out is dropped with a reason. No 8B (offline, busy, not configured) → the deterministic matcher answers.
//   propose({ S, person, catalog, profiles, events, text, cfg, fetchImpl }) → { source, proposals, dropped, ms, error? }
// A proposal: { kind: accept|offer|ring|wish|give, event: { type, body, other_parent? }, gives, gets, fair, why }
import { findRings, ringBody, supplyOf } from './barter.mjs';
import { suggestions, km } from './matcher.mjs';
import { whereIs } from './stats.mjs';
import { askJson } from './llm.mjs';

const KINDS = ['accept', 'offer', 'ring', 'wish', 'give'];
const gl = (minor) => `${(minor / 100).toFixed(2)} gL`;

export const ANSWER_SCHEMA = {
  type: 'object', required: ['proposals'],
  properties: {
    proposals: { type: 'array', maxItems: 8, items: { type: 'object', required: ['kind', 'why'], properties: {
      kind: { type: 'string', enum: KINDS },
      offer: { type: 'string', description: 'accept: the offer id (o1, o2 … from the list)' },
      ring: { type: 'string', description: 'ring: the ring id (r1, r2 …)' },
      holding: { type: 'string', description: 'offer/give: my voucher id (v1, v2 …)' },
      units: { type: 'integer', minimum: 1 },
      want: { type: 'array', description: 'offer: what I want IN TOTAL for the units offered', items: { type: 'object', required: ['def', 'units'], properties: { def: { type: 'string' }, units: { type: 'integer', minimum: 1 } } } },
      def: { type: 'string', description: 'wish: a catalog id' },
      to: { type: 'string', description: 'give: a person id or pool:<region>' },
      why: { type: 'string', maxLength: 240 },
    } } },
  },
};

const SYSTEM = `You help one person barter in cryptoAnarchy. Nothing is ever paid in money: people swap vouchers that stand for goods, services, project effort, industry effort or infrastructure participation, or give them away. The golden Lion (gL) is ONLY a measure of value, used to make swaps fair: a fair barter gives and gets about the same gL (within 15 %).
Propose at most 6 concrete actions that get the person what they wish for, using only ids from the lists:
- accept: take an open offer (o#) and hand over what it wants from my vouchers (the system picks the vouchers);
- ring: sign one of the matcher's barter rings (r#);
- offer: offer some units of one of my vouchers (v#) for catalog items (def ids) in total (want), chosen so both sides are worth about the same gL;
- wish: add a catalog item (def id) to my wish list when the free text asks for something not listed;
- give: give a voucher away (to a person or the pool) only if the text asks for it.
Prefer nearby people, fair measures, and the person's own wishes. Explain each in one short sentence ("why"). Answer JSON only.`;

/** The compact picture the 8B reads (ids are short handles; the map back is kept in `ref`). */
export function context({ S, person, catalog, profiles = new Map(), events = [], text = '', maxOffers = 25, maxDefs = 60 }) {
  const where = whereIs(events, profiles);
  const me = where.get(person);
  const name = (id) => profiles.get(id)?.handle || String(id).slice(0, 10);
  const value = (defId) => S.market.get(defId)?.value ?? catalog.list().find(d => d.id === defId)?.ref_value ?? 0;
  const ref = { v: new Map(), o: new Map(), r: new Map() };
  const mine = supplyOf(S).get(person) || new Map();
  const vouchers = [...mine.values()].map((s, i) => { ref.v.set(`v${i + 1}`, s); return `v${i + 1}: ${s.def} ×${s.free} (≈ ${gl(s.value)} each)`; });
  const wishes = [...(S.wishes.get(person)?.values() || [])].map(w => `${w.def} ×${w.units}`);
  const offers = [...S.offers.values()].filter(o => o.open && o.seller !== person && o.expires_at >= S.as_of && (!o.to || o.to === person))
    .map(o => ({ o, d: km(me, where.get(o.seller) || o.loc) ?? 9999 })).sort((a, b) => a.d - b.d).slice(0, maxOffers)
    .map(({ o, d }, i) => { ref.o.set(`o${i + 1}`, o); return `o${i + 1}: ${name(o.seller)} (${Math.round(d)} km) offers ${o.def} ×${o.units_left} (≈ ${gl(value(o.def))} each) ${o.want ? `for ${o.want.map(w => `${w.def} ×${w.units}`).join(' + ')} per unit` : 'as a gift'}`; });
  const wanted = [];
  for (const [who, wl] of S.wishes) {
    if (who === person) continue;
    for (const w of wl.values()) if (mine.has(w.def)) wanted.push(`${name(who)} (${Math.round(km(me, where.get(who)) ?? 9999)} km) wishes ${w.def} ×${w.units}`);
  }
  const rings = findRings(S, { focus: person, where, limit: 5 }).map((r, i) => { ref.r.set(`r${i + 1}`, r); return `r${i + 1}: ${r.legs.map(l => `${name(l.from)}→${name(l.to)} ${l.def} ×${l.units}`).join(', ')} (imbalance ${Math.round(r.imbalance * 100)} %)`; });
  const words = String(text).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
  const defs = catalog.list().map(d => ({ d, hit: words.some(w => (d.id + ' ' + d.name).toLowerCase().includes(w)) }))
    .sort((a, b) => b.hit - a.hit).slice(0, maxDefs).map(({ d }) => `${d.id} (${d.name}, ≈ ${gl(value(d.id))})`);
  const prompt = [
    `Me: ${name(person)}${me?.region ? ` in ${me.region}` : ''}.`,
    text ? `My words: "${String(text).slice(0, 400)}"` : '',
    `My vouchers:\n${vouchers.join('\n') || '(none)'}`,
    `My wishes: ${wishes.join(', ') || '(none)'}`,
    `Open offers near me:\n${offers.join('\n') || '(none)'}`,
    `People who wish for what I have:\n${wanted.slice(0, 15).join('\n') || '(none)'}`,
    `Matcher rings with me:\n${rings.join('\n') || '(none)'}`,
    `Catalog (id, name, measure):\n${defs.join('\n')}`,
  ].filter(Boolean).join('\n\n');
  return { prompt, ref, where };
}

/** Check one raw proposal against the ledger → { proposal } | { dropped: why }. */
export function validate(raw, { S, person, catalog, ref }) {
  const value = (defId) => S.market.get(defId)?.value ?? catalog.list().find(d => d.id === defId)?.ref_value ?? 0;
  const tol = (S.rules.trade?.barter_tolerance_pct ?? 15) / 100;
  const resolve = (id) => catalog.list().find(d => d.id === id) || null;
  const mine = supplyOf(S).get(person) || new Map();
  const fairOf = (gives, gets) => gives === 0 && gets === 0 ? true : Math.abs(gives - gets) / Math.max(gives, gets) <= tol;
  const why = String(raw?.why || '').slice(0, 240);
  switch (raw?.kind) {
    case 'accept': {
      const o = ref.o.get(raw.offer);
      if (!o || !o.open) return { dropped: `no such open offer ${raw.offer}` };
      const per = o.per || 1;
      const units = Math.min(o.units_left, Math.max(per, Math.round((Number.isInteger(raw.units) ? raw.units : per) / per) * per));
      if (units % per) return { dropped: `${raw.offer} is sold in bundles of ${per}` };
      const give = [];
      for (const w of o.want || []) {
        const s = mine.get(w.def), n = w.units * units / per;
        if (!s || s.free < n) return { dropped: `I don't hold ${n} × ${w.def} for ${raw.offer}` };
        give.push({ holding: s.holding, units: n });
      }
      const gets = value(o.def) * units, gives = (o.want || []).reduce((a, w) => a + value(w.def) * w.units * units / per, 0);
      return { proposal: { kind: 'accept', event: { type: 'accept', body: { offer: o.id, units, ...(give.length ? { give } : {}) }, other_parent: o.id }, gives, gets, fair: !o.want || fairOf(gives, gets), why } };
    }
    case 'ring': {
      const r = ref.r.get(raw.ring);
      if (!r) return { dropped: `no such ring ${raw.ring}` };
      const b = r.balance.find(x => x.party === person);
      const open = [...(S.rings?.values() || [])].find(x => x.status === 'open' && JSON.stringify(x.legs.map(l => [l.from, l.to, l.holding, l.units])) === JSON.stringify(r.legs.map(l => [l.from, l.to, l.holding, l.units])));
      const event = open ? { type: 'ring_sign', body: { ring: open.id }, other_parent: open.id } : { type: 'ring', body: ringBody(r) };
      return { proposal: { kind: 'ring', event, gives: b?.gives || 0, gets: b?.gets || 0, fair: r.fair, why, legs: r.legs } };
    }
    case 'offer': {
      const s = ref.v.get(raw.holding);
      if (!s) return { dropped: `no such voucher ${raw.holding}` };
      const units = Math.max(1, Math.min(s.free, Number.isInteger(raw.units) ? raw.units : 1));
      const want = [];
      for (const w of Array.isArray(raw.want) ? raw.want.slice(0, 4) : []) {
        const d = resolve(w.def);
        if (!d) return { dropped: `unknown catalog id ${w.def}` };
        if (d.gsp === 'promise' && s.def.startsWith('prj_')) return { dropped: 'no promise for a promise' };
        want.push({ def: { repo: d.repo, id: d.id }, units: Math.max(1, w.units | 0) });
      }
      if (!want.length) return { dropped: 'an offer must say what it wants' };
      const gives = s.value * units, gets = want.reduce((a, w) => a + value(w.def.id) * w.units, 0);
      return { proposal: { kind: 'offer', event: { type: 'offer', body: { holding: s.holding, units, want, per: units, days: 14 } }, gives, gets, fair: fairOf(gives, gets), why } };
    }
    case 'wish': {
      const d = resolve(raw.def);
      if (!d) return { dropped: `unknown catalog id ${raw.def}` };
      return { proposal: { kind: 'wish', event: { type: 'wish', body: { def: { repo: d.repo, id: d.id }, units: Math.max(1, Number.isInteger(raw.units) ? raw.units : 1) } }, gives: 0, gets: 0, fair: true, why } };
    }
    case 'give': {
      const s = ref.v.get(raw.holding);
      if (!s) return { dropped: `no such voucher ${raw.holding}` };
      const to = String(raw.to || '');
      if (!(to.startsWith('pool:') || S.persons.has(to) || to.startsWith('group:')) || to === person) return { dropped: `unknown recipient ${to}` };
      const units = Math.max(1, Math.min(s.free, Number.isInteger(raw.units) ? raw.units : 1));
      return { proposal: { kind: 'give', event: { type: 'give', body: { holding: s.holding, units, to } }, gives: s.value * units, gets: 0, fair: true, why } };
    }
    default: return { dropped: `unknown kind ${raw?.kind}` };
  }
}

/** The deterministic answer (no 8B): the matcher's offers I can answer and its rings. */
export function matcherProposals({ S, person, catalog, profiles = new Map(), events = [] }) {
  const { ref, where } = context({ S, person, catalog, profiles, events });
  const out = [];
  const byOffer = new Map([...ref.o].map(([k, o]) => [o.id, k]));
  for (const s of suggestions(S, person, { where, limit: 8 })) {
    if (!s.affordable || !byOffer.has(s.offer)) continue;
    const v = validate({ kind: 'accept', offer: byOffer.get(s.offer), units: 1, why: `${s.wish} is on your wish list${s.distance_km != null ? `, ${s.distance_km} km away` : ''}` }, { S, person, catalog, ref });
    if (v.proposal) out.push(v.proposal);
  }
  for (const [k, r] of ref.r) if (r.fair) { const v = validate({ kind: 'ring', ring: k, why: `a ${r.legs.length}-way barter ring: everyone gets a wish` }, { S, person, catalog, ref }); if (v.proposal) out.push(v.proposal); }
  return out;
}

export async function propose({ S, person, catalog, profiles = new Map(), events = [], text = '', cfg = null, fetchImpl } = {}) {
  const t0 = Date.now();
  const ctx = context({ S, person, catalog, profiles, events, text });
  if (!cfg?.url) return { source: 'matcher', proposals: matcherProposals({ S, person, catalog, profiles, events }), dropped: [], ms: Date.now() - t0, error: 'no 8B configured' };
  const r = await askJson(cfg, { system: SYSTEM, user: ctx.prompt, schema: ANSWER_SCHEMA, name: 'barter', ...(fetchImpl ? { fetchImpl } : {}) });
  if (r.error) return { source: 'matcher', proposals: matcherProposals({ S, person, catalog, profiles, events }), dropped: [], ms: Date.now() - t0, error: `8B: ${r.error}` };
  const proposals = [], dropped = [];
  for (const raw of (r.json.proposals || []).slice(0, 8)) {
    const v = validate(raw, { S, person, catalog, ref: ctx.ref });
    if (v.proposal) proposals.push(v.proposal); else dropped.push({ raw, why: v.dropped });
  }
  return { source: '8b', via: r.via, proposals, dropped, ms: Date.now() - t0, ...(r.fell_back ? { fell_back: r.fell_back } : {}) };
}
