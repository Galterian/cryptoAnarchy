// Draft my offer with the 1.7B (user 2026-12-09: "Use 1.7B for helping me generate my offer"). The small model only
// CHOOSES what to ask for my voucher — one or two catalog items from a short list (my wishes, what is on the market,
// what suits the free text). The numbers are computed here: the bundle (per) and the units of each wanted item so that
// both sides are worth about the same gL, within the barter tolerance. Infrastructure work is asked only for
// infrastructure work (rules trade.infra_for_infra). No 1.7B (offline, busy, refused) → the same choice by a rule:
// my wishes first, then what the market offers most.
//   draftOffer({ S, person, catalog, holding, units?, text?, cfg?, fetchImpl? })
//     → { source: '1.7b'|'matcher', draft: { holding, units, per, want: [{ def, units }], days }, give, ask, pct, fair, why, problems, ms, llm_error? }
import { reserved, isInfraWork } from './economy.mjs';
import { askJson } from './llm.mjs';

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

/** A bundle (per) so that per × my value ≈ Σ want units × value, within tol; offered: the whole bundles of the units I have. */
export function fairUnits({ unit, units, picks, tol }) {
  const share = 1 / picks.length;
  let best = null;
  for (let per = 1; per <= units; per++) {
    const total = per * Math.floor(units / per), give = unit * per;
    const want = picks.map(p => ({ d: p, units: Math.max(1, Math.round((give * share) / p.value)) }));
    const ask = want.reduce((a, w) => a + w.units * w.d.value, 0);
    const off = Math.abs(ask - give) / Math.min(ask, give);
    if (!best || off < best.off - 1e-9) best = { per, units: total, want, give, ask, off };
    if (off === 0) break;                       // the fairest bundle; on a tie, the smaller one
  }
  return best;
}

export async function draftOffer({ S, person, catalog, holding, units, text = '', cfg = null, fetchImpl } = {}) {
  const t0 = Date.now(), problems = [];
  const h = S.holdings.get(holding);
  if (!h || h.revoked) return { error: 'no such voucher', ms: 0 };
  if (h.obligation && !S.rules.trade?.infra_for_infra) return { error: 'an obligation is not offered', ms: 0 };
  const free = (h.owners.get(person) || 0) - reserved(S, h.id, person);
  if (free < 1) return { error: 'no free units of it (open offers hold them)', ms: 0 };
  const n = Number.isInteger(units) && units >= 1 ? Math.min(units, free) : free;
  if (n !== units && Number.isInteger(units)) problems.push(`units ${units} → ${n} (free)`);
  const unit = valueOf(S, h.def.id);
  const tol = (S.rules.trade?.barter_tolerance_pct ?? 15) / 100;
  const cands = candidates({ S, person, catalog, holding });
  if (!cands.length) return { error: 'nothing to ask for yet: no wishes and no offers on the market', ms: Date.now() - t0 };
  const fallbackPick = () => [cands[0]];
  let picks = null, why = '', source = 'matcher', llmError;
  if (cfg?.url) {
    const list = cands.map((c, i) => `c${i + 1}: ${c.d.id} — ${c.d.name} (≈ ${(valueOf(S, c.d.id) / 100).toFixed(2)} gL per ${c.d.unit || 'unit'}; ${c.why})`).join('\n');
    const user = `My voucher: ${h.title} (${h.def.id}), ${n} units, ≈ ${(unit / 100).toFixed(2)} gL each.\n${text ? `What I would like: ${String(text).slice(0, 300)}\n` : ''}Candidates:\n${list}`;
    const r = await askJson(cfg, { system: SYSTEM, user, schema: DRAFT_SCHEMA, name: 'offer_draft', maxTokens: 200, temperature: 0.2, ...(fetchImpl ? { fetchImpl } : {}) });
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
  }
  if (!picks) { picks = fallbackPick(); why = picks[0].why === 'my wish' ? `you wish for ${picks[0].d.name}` : `${picks[0].d.name} is what the market offers most`; }
  const fit = fairUnits({ unit, units: n, picks: picks.map(c => ({ ...c.d, value: valueOf(S, c.d.id) })), tol });
  const pct = Math.round((fit.ask / fit.give - 1) * 1000) / 10;
  return {
    source, why, problems, ms: Date.now() - t0, ...(llmError ? { llm_error: llmError } : {}),
    draft: { holding: h.id, units: fit.units, per: fit.per, want: fit.want.map(w => ({ def: { repo: w.d.repo, id: w.d.id }, units: w.units })), days: 14 },
    give: fit.give, ask: fit.ask, pct, fair: fit.off <= tol,
  };
}
