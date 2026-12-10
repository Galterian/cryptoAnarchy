// Draft my offer with the 1.7B (user 2026-12-09: "Use 1.7B for helping me generate my offer"). The small model only
// CHOOSES what to ask for my voucher — one or two catalog items from a short list (my wishes, what is on the market,
// what suits the free text). The numbers are computed here: the bundle (per) and the units of each wanted item so that
// both sides are worth about the same gL, within the barter tolerance. Infrastructure work is asked only for
// infrastructure work (rules trade.infra_for_infra). No 1.7B (offline, busy, refused) → the same choice by a rule:
// my wishes first, then what the market offers most.
// The aim is ±10 % (or the barter tolerance if tighter); what I already wrote, if within it and nothing nearer or wished
// for comes up, is OK as it is (user 2026-12-10). onText(json): the steps as they happen, and the 1.7B's answer as written.
//   draftOffer({ S, person, catalog, holding, units?, text?, current?: { per, want }, cfg?, fetchImpl?, onText? })
//     → { source: '1.7b'|'matcher', draft: { holding, units, per, want: [{ def, units }], days }, give, ask, pct, fair,
//         tolerance_pct, ok_as_is?, why, problems, ms, llm_error? }
import { reserved, isInfraWork } from './economy.mjs';
import { askJson, progress } from './llm.mjs';

export const DRAFT_SCHEMA = {
  type: 'object', required: ['pick', 'why'],
  properties: {
    pick: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string', description: 'an id from the list (c1, c2 …)' } },
    why: { type: 'string', maxLength: 200 },
  },
};
const SYSTEM = `You help one person write a barter offer in cryptoAnarchy. Nothing is paid in money; vouchers are swapped. Choose ONE or TWO items from the candidate list that this person should ask in exchange for their voucher: prefer what they wish for or what their text asks for, then what is easy to get nearby. Answer with candidate ids (c1, c2 …) and a short reason. Do not compute quantities.`;

const valueOf = (S, id) => S.market.get(id)?.value || 0;

/** Up to 20 candidate defs for what to ask: my wishes, then what others offer most (none of my own voucher's def). */
export function candidates({ S, person, catalog, holding, limit = 20 }) {
  const h = S.holdings.get(holding);
  if (!h) return [];
  const infra = !!S.rules.trade?.infra_for_infra && isInfraWork(h.def);
  const ok = (d) => d && d.id !== h.def.id && d.gsp !== 'promise' && valueOf(S, d.id) > 0 && (!S.rules.trade?.infra_for_infra || isInfraWork(d) === infra);
  const out = new Map();
  const add = (d, why, n = 0) => { if (!ok(d)) return; const x = out.get(d.id); if (x) { x.n += n; return; } out.set(d.id, { d, why, n }); };
  for (const w of S.wishes.get(person)?.values() || []) add(catalog.resolve(w.def) || catalog.list().find(d => d.id === w.def), 'my wish', 1000);
  for (const o of S.offers.values()) {
    if (!o.open || o.seller === person || (S.as_of && o.expires_at < S.as_of)) continue;
    add(catalog.list().find(d => d.id === o.def), 'offered on the market', o.units_left);
  }
  return [...out.values()].sort((a, b) => b.n - a.n || (a.d.id < b.d.id ? -1 : 1)).slice(0, limit);
}

/** What the helper aims for (user 2026-12-10: "we must be under 10% tolerance"): ±10 %, or the barter tolerance if tighter. */
export const HELPER_TOL_PCT = 10;

/**
 * The bundle and units nearest to fair: per (my units per bundle, 1…units) and, for each wanted item, its units —
 * searched, not split by halves, so one dear item does not force the ask over (a 30.8 gL fork for a 26 gL voucher is
 * +18 %, never +66 %). offered: the whole bundles of the units I have. → { per, units, want: [{ d, units }], give, ask, off }
 */
export function fairUnits({ unit, units, picks }) {
  let best = null;
  const near = (x) => [...new Set([Math.floor(x), Math.ceil(x)])].map(u => Math.max(1, u));
  for (let per = 1; per <= units; per++) {
    const give = unit * per, total = per * Math.floor(units / per);
    const combos = [];
    if (picks.length === 1) for (const u of near(give / picks[0].value)) combos.push([u]);
    else {
      const [a, b] = picks, maxA = Math.max(1, Math.ceil(give / a.value) + 1);
      for (let ua = 1; ua <= Math.min(maxA, 500); ua++) for (const ub of near((give - ua * a.value) / b.value)) combos.push([ua, ub]);
    }
    for (const us of combos) {
      const ask = us.reduce((s, u, i) => s + u * picks[i].value, 0), off = Math.abs(ask - give) / Math.min(ask, give);
      if (!best || off < best.off - 1e-9) best = { per, units: total, want: picks.map((d, i) => ({ d, units: us[i] })), give, ask, off };
    }
    if (best?.off === 0) break;                   // the fairest bundle; on a tie, the smaller one
  }
  return best;
}

export async function draftOffer({ S, person, catalog, holding, units, text = '', current = null, cfg = null, fetchImpl, onText = null } = {}) {
  const t0 = Date.now(), problems = [], say = progress(onText);
  const h = S.holdings.get(holding);
  if (!h || h.revoked) return { error: 'no such voucher', ms: 0 };
  if (h.obligation && !S.rules.trade?.infra_for_infra) return { error: 'an obligation is not offered', ms: 0 };
  const free = (h.owners.get(person) || 0) - reserved(S, h.id, person);
  if (free < 1) return { error: 'no free units of it (open offers hold them)', ms: 0 };
  const n = Number.isInteger(units) && units >= 1 ? Math.min(units, free) : free;
  if (n !== units && Number.isInteger(units)) problems.push(`units ${units} → ${n} (free)`);
  const unit = valueOf(S, h.def.id);
  const tolPct = Math.min(HELPER_TOL_PCT, S.rules.trade?.barter_tolerance_pct ?? 15), tol = tolPct / 100;
  const pctOf = (f) => Math.round((f.ask / f.give - 1) * 1000) / 10;
  const sg = (p) => `${p > 0 ? '+' : ''}${p} %`;
  say.step(`my voucher: ${h.title} ×${n}, ≈ ${(unit / 100).toFixed(2)} gL each — aiming within ±${tolPct} %`);

  // what is in the form now: if it is already within the tolerance, it may be fine as it is
  let cur = null;
  if (current && Array.isArray(current.want) && current.want.length) {
    const per = Math.max(1, Math.trunc(Number(current.per) || 1)), give = unit * per;
    const ask = current.want.reduce((s, w) => s + Math.max(0, Math.trunc(Number(w.units) || 0)) * valueOf(S, w.def?.id || w.def), 0);
    if (give > 0 && ask > 0) {
      cur = { give, ask, off: Math.abs(ask - give) / Math.min(ask, give), ids: new Set(current.want.map(w => w.def?.id || w.def)) };
      cur.pct = pctOf(cur);
      say.step(`what I wrote: ${sg(cur.pct)} — ${cur.off <= tol + 1e-9 ? `within ±${tolPct} %` : `outside ±${tolPct} %`}`);
    }
  }

  const cands = candidates({ S, person, catalog, holding });
  if (!cands.length) return { error: 'nothing to ask for yet: no wishes and no offers on the market', ms: Date.now() - t0 };
  say.step(`${cands.length} candidate${cands.length === 1 ? '' : 's'}: my wishes first, then what the market offers`);
  let picks = null, why = '', source = 'matcher', llmError;
  if (cfg?.url) {
    say.step('asking the 1.7B which to ask for…');
    const list = cands.map((c, i) => `c${i + 1}: ${c.d.id} — ${c.d.name} (≈ ${(valueOf(S, c.d.id) / 100).toFixed(2)} gL per ${c.d.unit || 'unit'}; ${c.why})`).join('\n');
    const user = `My voucher: ${h.title} (${h.def.id}), ${n} units, ≈ ${(unit / 100).toFixed(2)} gL each.\n${text ? `What I would like: ${String(text).slice(0, 300)}\n` : ''}Candidates:\n${list}`;
    const r = await askJson(cfg, { system: SYSTEM, user, schema: DRAFT_SCHEMA, name: 'offer_draft', maxTokens: 200, temperature: 0.2, ...(fetchImpl ? { fetchImpl } : {}), ...(onText ? { onText: (t) => say.writing(t) } : {}) });
    if (r.error) llmError = `1.7B: ${r.error}`;
    else {
      const ids = (Array.isArray(r.json?.pick) ? r.json.pick : []).slice(0, 2).map(x => String(x).trim());
      picks = [];
      for (const id of ids) {
        const c = cands[Number(/^c(\d+)$/.exec(id)?.[1]) - 1] || cands.find(c => c.d.id === id);
        if (!c) { problems.push(`dropped ${id}: not a candidate`); continue; }
        if (!picks.includes(c)) picks.push(c);
      }
      if (picks.length) { source = '1.7b'; why = String(r.json.why || '').slice(0, 200); }
      else { picks = null; llmError = '1.7B: nothing valid picked'; }
    }
    say.step(picks ? `the 1.7B picked ${picks.map(c => c.d.name).join(' and ')}` : `${llmError} — choosing by rule`);
  }
  if (!picks) { picks = [cands[0]]; why = picks[0].why === 'my wish' ? `you wish for ${picks[0].d.name}` : `${picks[0].d.name} is what the market offers most`; }

  // the numbers: searched within the tolerance; two items that cannot meet it → the one that does, alone
  say.step(`fitting the units within ±${tolPct} %…`);
  const asD = (c) => ({ ...c.d, value: valueOf(S, c.d.id) });
  let fit = fairUnits({ unit, units: n, picks: picks.map(asD) });
  if (picks.length > 1 && fit.off > tol + 1e-9) {
    const alone = picks.map(c => ({ c, f: fairUnits({ unit, units: n, picks: [asD(c)] }) })).sort((a, b) => a.f.off - b.f.off)[0];
    if (alone.f.off < fit.off - 1e-9) {
      const other = picks.find(c => c !== alone.c);
      problems.push(`${other.d.name} too: ${sg(pctOf(fit))} — asked ${alone.c.d.name} alone`);
      say.step(`both items together come to ${sg(pctOf(fit))}: only ${alone.c.d.name}`);
      fit = alone.f; picks = [alone.c];
    }
  }
  // my units cannot meet it (one dear item for one cheap unit): a bigger bundle of my free units
  if (fit.off > tol + 1e-9 && n < free) {
    const more = fairUnits({ unit, units: free, picks: picks.map(asD) });
    if (more.off < fit.off - 1e-9) { problems.push(`units ${n} → ${more.units} so the bundle can be fair`); say.step(`${n} unit${n === 1 ? '' : 's'} cannot meet it: bundles of ${more.per}`); fit = more; }
  }
  const pct = pctOf(fit), fair = fit.off <= tol + 1e-9;
  say.step(`${picks.map(c => c.d.name).join(' + ')}: ${sg(pct)} ${fair ? `— within ±${tolPct} %` : `— the nearest it gets (outside ±${tolPct} %)`}`);
  const base = {
    source, why, problems, ms: Date.now() - t0, tolerance_pct: tolPct, ...(llmError ? { llm_error: llmError } : {}),
    draft: { holding: h.id, units: fit.units, per: fit.per, want: fit.want.map(w => ({ def: { repo: w.d.repo, id: w.d.id }, units: w.units })), days: 14 },
    give: fit.give, ask: fit.ask, pct, fair,
  };
  // what I wrote is within the tolerance and this is no nearer, nor brings a wish of mine: say it is OK, change nothing
  if (cur && cur.off <= tol + 1e-9) {
    const wishes = new Set([...(S.wishes.get(person)?.values() || [])].map(w => w.def?.id || w.def));
    const newWish = picks.some(c => wishes.has(c.d.id) && !cur.ids.has(c.d.id));
    if (!(fair && fit.off < cur.off - 0.02) && !newWish) {
      say.step(`it is OK as it is: ${sg(cur.pct)} is within ±${tolPct} % — nothing better to suggest`);
      return { ...base, ok_as_is: true, pct: cur.pct, fair: true, give: cur.give, ask: cur.ask, why: `it is OK as it is: ${sg(cur.pct)}, within ±${tolPct} % — nothing better to suggest` };
    }
    base.why = `${why}${why ? ' — ' : ''}yours was already within ±${tolPct} % (${sg(cur.pct)}); this one is ${newWish ? 'a wish of mine' : 'nearer'}`;
  }
  return base;
}
