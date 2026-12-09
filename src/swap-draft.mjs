// The station proposes my swap with the 1.7B (user 2026-12-09: "the station will always propose you near by 2-3%
// tolerance (you cant get a benefit of it easily)" … "via 1.7B" … "ok, let it be +- 5% on the station"). I say what I
// bring (and, in words, what I would like); the small model only CHOOSES one or two of the things the pool holds (the
// ones on that station's shelf first). The numbers are computed here: what I get is within the station tolerance
// (rules trade.station_tolerance_pct) of what I give, and the pool never gives more than that over — if my units do not
// fit, fewer of them are proposed. Infrastructure work is never swapped at a station. No 1.7B → the same choice by a
// rule: my wishes the pool holds, then what it holds most of.
//   draftSwap({ S, person, catalog, give: [{ holding, units }], text?, station?, pool?, cfg?, fetchImpl? })
//     → { source: '1.7b'|'station', draft: { give, want, station, pool }, give_value, get_value, pct, tolerance_pct, why, problems, ms, llm_error? }
import { reserved, isInfraWork, stockAt } from './economy.mjs';
import { askJson } from './llm.mjs';
import { DRAFT_SCHEMA } from './offer-draft.mjs';

const SYSTEM = `You are a public barter station in cryptoAnarchy. Nothing is paid in money; vouchers are swapped with the station's common pool. A person brings vouchers; choose ONE or TWO items from the candidate list (what the pool holds) to give them back: prefer what they wish for or what their text asks for, then what lies on this station's shelf. Answer with candidate ids (c1, c2 …) and a short reason. Do not compute quantities.`;

const valueOf = (S, id) => S.market.get(id)?.value || 0;
const isPool = (o) => typeof o === 'string' && o.startsWith('pool:');

/** What the pool can give: each def with its free units, on this station's shelf first, my wishes first. */
export function poolCandidates({ S, person, catalog, pool, station, exclude = new Set(), limit = 20 }) {
  const out = new Map();
  for (const h of S.holdings.values()) {
    if (h.revoked || h.obligation || h.gsp === 'promise' || (h.gsp === 'good' && !h.minted) || exclude.has(h.def.id) || isInfraWork(h.def)) continue;
    const n = h.owners.get(pool) || 0;
    if (n < 1 || valueOf(S, h.def.id) <= 0) continue;
    const shelf = station && station !== 'any' ? stockAt(S, h.id, station) : 0;
    const x = out.get(h.def.id) || out.set(h.def.id, { d: catalog.list().find(d => d.id === h.def.id) || h.def, units: 0, shelf: 0, wish: false }).get(h.def.id);
    x.units += n; x.shelf += shelf;
  }
  for (const w of S.wishes.get(person)?.values() || []) { const x = out.get(typeof w.def === 'string' ? w.def.split('/').pop() : w.def?.id || w.def); if (x) x.wish = true; }
  return [...out.values()].sort((a, b) => (b.wish - a.wish) || (b.shelf - a.shelf) || (b.units - a.units) || (a.d.id < b.d.id ? -1 : 1)).slice(0, limit);
}

/** The swap nearest even within ±tol (the pool never over +tol): fewer units of my first voucher when they do not fit. */
export function stationFit({ give, picks, tol }) {
  let best = null;
  for (let drop = 0; drop < give[0].units; drop++) {
    const g = give.map((x, i) => (i === 0 ? { ...x, units: x.units - drop } : x));
    const G = g.reduce((a, x) => a + x.unit * x.units, 0);
    const want = picks.map(p => ({ p, units: Math.max(1, Math.min(p.units, Math.round(G / picks.length / p.value))) }));
    const W = () => want.reduce((a, w) => a + w.units * w.p.value, 0);
    const cheap = [...want].sort((x, y) => x.p.value - y.p.value)[0];
    while (W() > G * (1 + tol) && cheap.units > 1) cheap.units--;
    while (cheap.units < cheap.p.units && W() + cheap.p.value <= G * (1 + tol) && Math.abs(W() + cheap.p.value - G) < Math.abs(W() - G)) cheap.units++;
    const off = W() / G - 1, fits = Math.abs(off) <= tol + 1e-9;
    const cand = { give: g, want, G, W: W(), off, fits };
    if (fits) return cand;                                  // the most of what I brought that fits
    if (!best || Math.abs(off) < Math.abs(best.off)) best = cand;
  }
  return best;
}

export async function draftSwap({ S, person, catalog, give = [], text = '', station = 'any', pool, cfg = null, fetchImpl } = {}) {
  const t0 = Date.now(), problems = [];
  const R = S.rules, region = S.persons.get(person)?.region || 'global';
  const P = isPool(pool) ? pool : `pool:${region}`;
  const tolPct = Math.min(R.trade?.barter_tolerance_pct ?? 15, R.trade?.station_tolerance_pct ?? 5), tol = tolPct / 100;
  const mine = [];
  for (const g of Array.isArray(give) ? give.slice(0, 8) : []) {
    const h = S.holdings.get(g?.holding);
    if (!h || h.revoked) return { error: 'no such voucher', ms: 0 };
    if (h.obligation || isInfraWork(h.def)) return { error: 'infrastructure work is bartered only for other infrastructure work — not at a station', ms: 0 };
    if (h.gsp === 'good' && !h.minted) return { error: `${h.title}: a new Good must be attested first`, ms: 0 };
    const free = (h.owners.get(person) || 0) - reserved(S, h.id, person);
    if (free < 1) return { error: `no free units of ${h.title} (open offers or waiting swaps hold them)`, ms: 0 };
    const n = Number.isInteger(g.units) && g.units >= 1 ? Math.min(g.units, free) : free;
    if (Number.isInteger(g.units) && n !== g.units) problems.push(`${h.title}: ${g.units} → ${n} (free)`);
    const unit = valueOf(S, h.def.id);
    if (unit <= 0) return { error: `${h.title} has no market value yet`, ms: 0 };
    mine.push({ holding: h.id, units: n, unit, h });
  }
  if (!mine.length) return { error: 'say what you bring (a voucher and its units)', ms: 0 };
  const cands = poolCandidates({ S, person, catalog, pool: P, station, exclude: new Set(mine.map(m => m.h.def.id)) });
  if (!cands.length) return { error: `${P} holds nothing to swap for yet`, ms: Date.now() - t0 };
  let picks = null, why = '', source = 'station', llmError;
  if (cfg?.url) {
    const list = cands.map((c, i) => `c${i + 1}: ${c.d.id} — ${c.d.name || c.d.id} (≈ ${(valueOf(S, c.d.id) / 100).toFixed(2)} gL per ${c.d.unit || 'unit'}; the pool has ${c.units}${c.shelf ? `, ${c.shelf} on this shelf` : ''}${c.wish ? '; they wish for it' : ''})`).join('\n');
    const user = `They bring: ${mine.map(m => `${m.h.title} (${m.h.def.id}) ×${m.units}, ≈ ${(m.unit / 100).toFixed(2)} gL each`).join('; ')}.\n${text ? `What they would like: ${String(text).slice(0, 300)}\n` : ''}Candidates:\n${list}`;
    const r = await askJson(cfg, { system: SYSTEM, user, schema: DRAFT_SCHEMA, name: 'swap_draft', maxTokens: 200, temperature: 0.2, ...(fetchImpl ? { fetchImpl } : {}) });
    if (r.error) llmError = `1.7B: ${r.error}`;
    else {
      picks = [];
      for (const id of (Array.isArray(r.json?.pick) ? r.json.pick : []).slice(0, 2).map(x => String(x).trim())) {
        const c = cands[Number(/^c(\d+)$/.exec(id)?.[1]) - 1] || cands.find(c => c.d.id === id);
        if (!c) { problems.push(`dropped ${id}: not a candidate`); continue; }
        if (!picks.includes(c)) picks.push(c);
      }
      if (picks.length) { source = '1.7b'; why = String(r.json.why || '').slice(0, 200); }
      else { picks = null; llmError = '1.7B: nothing valid picked'; }
    }
  }
  if (!picks) { picks = [cands[0]]; why = cands[0].wish ? `you wish for ${cands[0].d.name}` : cands[0].shelf ? `${cands[0].d.name} is on this station's shelf` : `the pool holds most of ${cands[0].d.name}`; }
  const fit = stationFit({ give: mine, picks: picks.map(c => ({ d: c.d, units: c.units, value: valueOf(S, c.d.id) })), tol });
  if (!fit.fits) problems.push(`the nearest the pool can do is ${fit.off > 0 ? '+' : ''}${Math.round(fit.off * 1000) / 10} % (the station keeps within ±${tolPct} %)`);
  for (const m of mine) { const g = fit.give.find(x => x.holding === m.holding); if (!g || g.units < m.units) problems.push(`${m.h.title}: ${m.units} → ${g?.units || 0} (so the station stays within ±${tolPct} %)`); }
  return {
    source, why, problems, ms: Date.now() - t0, ...(llmError ? { llm_error: llmError } : {}),
    draft: { give: fit.give.map(g => ({ holding: g.holding, units: g.units })), want: fit.want.map(w => ({ def: { repo: w.p.d.repo, id: w.p.d.id }, units: w.units })), station: station || 'any', pool: P },
    give_value: fit.G, get_value: fit.W, pct: Math.round(fit.off * 1000) / 10, tolerance_pct: tolPct, fair: fit.fits,
  };
}
