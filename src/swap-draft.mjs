// The station proposes my swap with the 1.7B (user 2026-12-09: "the station will always propose you near by 2-3%
// tolerance (you cant get a benefit of it easily)" … "via 1.7B" … "ok, let it be +- 5% on the station"). I say what I
// bring (and, in words, what I would like); the small model only CHOOSES one or two of the things the pool holds (the
// ones on that station's shelf first). The numbers are computed here: what I get is within the station tolerance
// (rules trade.station_tolerance_pct) of what I give, and the pool never gives more than that over — if my units do not
// fit, fewer of them are proposed. Infrastructure work is never swapped at a station. No 1.7B → the same choice by a
// rule: my wishes the pool holds, then what it holds most of.
// Shopping barter, both ways (user 2026-12-10: "the 1.7B should work in both ways, if I put something to I give and if I
// put something in I want … try to propose what I marked as expendable from my vouchers"):
//   only give → the station picks what I get; only want → it picks which of MY vouchers to give (the expendable ones
//   first, never what I wish for); both → the units are fitted, the items kept; measure → nothing changes, only the
//   measure (the check before signing: within ±tolerance_pct or it is not signed); step → one small change toward the
//   tolerance (user 2026-12-10: "add something small from any of the sides, increase the number, …"): one more / one
//   less of an item on either side, or a small extra item of mine (expendable first) or of the pool.
//   draftSwap({ S, person, catalog, give: [{ holding, units }], want?: [{ def, units }], expendable?: [holding], measure?, text?, station?, pool?, cfg?, fetchImpl? })
//     → { source: '1.7b'|'station'|'fit'|'measure', draft: { give, want, station, pool }, give_value, get_value, pct, tolerance_pct, fair, lines, why, problems, ms, llm_error? }
import { reserved, isInfraWork, stockAt } from './economy.mjs';
import { askJson, progress } from './llm.mjs';
import { DRAFT_SCHEMA } from './offer-draft.mjs';

const SYSTEM = `You are a public barter station in cryptoAnarchy. Nothing is paid in money; vouchers are swapped with the station's common pool. A person brings vouchers; choose ONE or TWO items from the candidate list (what the pool holds) to give them back: prefer what they wish for or what their text asks for, then what lies on this station's shelf. Answer with candidate ids (c1, c2 …) and a short reason. Do not compute quantities.`;
const SYSTEM_GIVE = `You are a public barter station in cryptoAnarchy. Nothing is paid in money; vouchers are swapped with the station's common pool. A person wants some things from the pool; choose ONE or TWO of the person's OWN vouchers from the candidate list to give for them: prefer the ones they marked expendable, never what they wish for, then what they hold most of. Answer with candidate ids (c1, c2 …) and a short reason. Do not compute quantities.`;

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

/** My vouchers I could give: free units, a market value, no obligations; the expendable ones first, never a wished-for one. */
export function myCandidates({ S, person, catalog, exclude = new Set(), expendable = new Set(), limit = 20 }) {
  const wished = new Set([...(S.wishes.get(person)?.values() || [])].map(w => w.def));
  const out = [];
  for (const h of S.holdings.values()) {
    if (h.revoked || h.obligation || h.gsp === 'promise' || (h.gsp === 'good' && !h.minted) || isInfraWork(h.def) || exclude.has(h.def.id) || wished.has(h.def.id)) continue;
    const free = (h.owners.get(person) || 0) - reserved(S, h.id, person), value = valueOf(S, h.def.id);
    if (free < 1 || value <= 0) continue;
    out.push({ h, d: catalog.list().find(d => d.id === h.def.id) || h.def, units: free, value, expendable: expendable.has(h.id) });
  }
  return out.sort((a, b) => (b.expendable - a.expendable) || (b.units * b.value - a.units * a.value) || (a.h.id < b.h.id ? -1 : 1)).slice(0, limit);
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

export async function draftSwap({ S, person, catalog, give = [], want = [], expendable = [], measure = false, step = false, text = '', station = 'any', pool, cfg = null, fetchImpl, onText = null } = {}) {
  const say = progress(onText);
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
  const wants = [];
  for (const w of Array.isArray(want) ? want.slice(0, 8) : []) {
    const id = typeof w?.def === 'string' ? w.def.split('/').pop() : w?.def?.id;
    const d = catalog.list().find(x => x.id === id), unit = valueOf(S, id);
    if (!d) return { error: `unknown item ${id}`, ms: 0 };
    if (isInfraWork(d)) return { error: 'infrastructure work is bartered only for other infrastructure work — not at a station', ms: 0 };
    if (unit <= 0) return { error: `${d.name || id} has no market value yet`, ms: 0 };
    wants.push({ d, units: Number.isInteger(w.units) && w.units >= 1 ? w.units : 1, unit });
  }
  if (!mine.length && !wants.length) return { error: 'say what you bring (I give) or what you want (I want)', ms: 0 };
  // what I can get of a def: the pool's free units + people's open offers of it (not mine)
  const availOf = (id) => [...S.holdings.values()].filter(h => h.def.id === id && !h.revoked).reduce((a, h) => a + Math.max(0, (h.owners.get(P) || 0) - reserved(S, h.id, P)), 0)
    + [...(S.offers?.values() || [])].filter(o => o.open && o.seller !== person && S.holdings.get(o.holding)?.def.id === id).reduce((a, o) => a + (o.units_left || 0), 0);
  const draftOf = (g, wt) => ({ give: g.map(x => ({ holding: x.holding, units: x.units })), want: wt.map(x => ({ def: { repo: x.d.repo, id: x.d.id }, units: x.units })), station: station || 'any', pool: P });
  const result = (source, g, wt, extra = {}) => {
    const G = g.reduce((a, x) => a + x.unit * x.units, 0), W = wt.reduce((a, x) => a + x.unit * x.units, 0), off = G ? W / G - 1 : Infinity;
    for (const x of wt) { const n = availOf(x.d.id); if (n < x.units) problems.push(`only ${n} ${x.d.name || x.d.id} to get (${P} + people's open offers)`); }
    return { source, why: '', problems, ms: Date.now() - t0, ...extra, draft: draftOf(g, wt), give_value: G, get_value: W, pct: Number.isFinite(off) ? Math.round(off * 1000) / 10 : null, tolerance_pct: tolPct, fair: Number.isFinite(off) && Math.abs(off) <= tol + 1e-9,
      lines: { give: g.map(x => ({ holding: x.holding, name: x.h.title, units: x.units, unit: x.unit, value: x.unit * x.units })), want: wt.map(x => ({ def: x.d.id, name: x.d.name || x.d.id, units: x.units, unit: x.unit, value: x.unit * x.units })) } };
  };
  // one small change toward the tolerance: the nearest one (fewest units moved when several reach it)
  if (step && mine.length && wants.length) {
    // first: no more than there is to get
    const short = wants.find(x => availOf(x.d.id) < x.units);
    if (short) { const n = availOf(short.d.id); short.units = n; const kept = wants.filter(x => x.units > 0); return { ...result('step', mine, kept.length ? kept : wants), why: n ? `only ${n} ${short.d.name || short.d.id} to get: ${n}` : `there is no ${short.d.name || short.d.id} to get: taken out` }; }
    const G0 = mine.reduce((a, x) => a + x.unit * x.units, 0), W0 = wants.reduce((a, x) => a + x.unit * x.units, 0), exp = new Set(expendable);
    const offOf = (G, W) => (G > 0 ? W / G - 1 : Infinity);
    const opts = [];
    const add = (o) => { o.off = offOf(o.G, o.W); opts.push(o); };
    const freeOf = (h) => (h.owners.get(person) || 0) - reserved(S, h.id, person);
    for (const m of mine) {
      for (let n = 1; n <= Math.min(20, freeOf(m.h) - m.units); n++) add({ G: G0 + n * m.unit, W: W0, n, pri: exp.has(m.holding) ? 0 : 1, what: `${n} more ${m.h.title} in what I give${exp.has(m.holding) ? ' (expendable)' : ''}`, apply: () => { m.units += n; } });
      for (let n = 1; n < Math.min(20, m.units); n++) add({ G: G0 - n * m.unit, W: W0, n, what: `${n} less ${m.h.title} in what I give`, apply: () => { m.units -= n; } });
    }
    const inPool = availOf;
    for (const x of wants) {
      for (let n = 1; n <= Math.min(20, inPool(x.d.id) - x.units); n++) add({ G: G0, W: W0 + n * x.unit, n, what: `${n} more ${x.d.name || x.d.id} in what I get`, apply: () => { x.units += n; } });
      for (let n = 1; n < Math.min(20, x.units); n++) add({ G: G0, W: W0 - n * x.unit, n, what: `${n} less ${x.d.name || x.d.id} in what I get`, apply: () => { x.units -= n; } });
    }
    for (const c of myCandidates({ S, person, catalog, exclude: new Set([...wants.map(x => x.d.id), ...mine.map(m => m.h.def.id)]), expendable: new Set(expendable), limit: 12 }))
      for (let n = 1; n <= Math.min(10, c.units); n++) add({ G: G0 + n * c.value, W: W0, n, pri: c.expendable ? 0 : 2, what: `added ${c.h.title} ×${n} to what I give${c.expendable ? ' (from my Expendable list)' : ''}`, apply: () => { mine.push({ holding: c.h.id, units: n, unit: c.value, h: c.h }); } });
    for (const c of poolCandidates({ S, person, catalog, pool: P, station, exclude: new Set([...wants.map(x => x.d.id), ...mine.map(m => m.h.def.id)]), limit: 12 }))
      for (let n = 1; n <= Math.min(10, c.units); n++) add({ G: G0, W: W0 + n * valueOf(S, c.d.id), n: n + 0.5, what: `added ${c.d.name || c.d.id} ×${n} to what I get`, apply: () => { wants.push({ d: c.d, units: n, unit: valueOf(S, c.d.id) }); } });
    const now = offOf(G0, W0);
    // I get more than I give: what I add comes from my Expendable list first; else the fewest units moved
    const rank = (o) => (now > tol ? o.pri ?? 1 : 0);
    const fair = opts.filter(o => Math.abs(o.off) <= tol + 1e-9).sort((a, b) => rank(a) - rank(b) || a.n - b.n || Math.abs(a.off) - Math.abs(b.off));
    const best = fair[0] || opts.filter(o => Math.abs(o.off) < Math.abs(now)).sort((a, b) => rank(a) - rank(b) || Math.abs(a.off) - Math.abs(b.off) || a.n - b.n)[0];
    if (!best) return { ...result('step', mine, wants), why: 'no small change brings it nearer' };
    best.apply();
    return { ...result('step', mine.filter(m => m.units > 0), wants.filter(x => x.units > 0)), why: best.what };
  }
  // the check before signing, or both sides named: keep the items
  if (measure || (mine.length && wants.length)) {
    if (measure || !mine.length || !wants.length) return result('measure', mine, wants);
    const a = stationFit({ give: mine, picks: wants.map(x => ({ d: x.d, units: Math.max(1, availOf(x.d.id)), value: x.unit })), tol });
    const b = stationFit({ give: wants.map(x => ({ ...x, holding: x.d.id })), picks: mine.map(m => ({ d: m.h.def, h: m.h, units: (m.h.owners.get(person) || 0) - reserved(S, m.h.id, person), value: m.unit })), tol });
    const ra = result('fit', a.give.map(g => ({ ...g, h: mine.find(m => m.holding === g.holding).h })), a.want.map(x => ({ d: x.p.d, units: x.units, unit: x.p.value })));
    const rb = result('fit', b.want.map(x => ({ holding: x.p.h.id, units: x.units, unit: x.p.value, h: x.p.h })), b.give.map(x => ({ d: x.d, units: x.units, unit: x.unit })));
    const r = ra.fair ? ra : rb.fair || Math.abs(rb.pct ?? Infinity) < Math.abs(ra.pct ?? Infinity) ? rb : ra;
    return { ...r, why: r.fair ? `the units fitted within ±${tolPct} %` : `these items do not meet within ±${tolPct} % with what I hold` };
  }
  // only what I want: which of my vouchers to give (the expendable ones first)
  if (!mine.length) {
    const cands = myCandidates({ S, person, catalog, exclude: new Set(wants.map(x => x.d.id)), expendable: new Set(expendable) });
    if (!cands.length) return { error: 'none of my vouchers is free to give (nothing expendable, or open offers hold them)', ms: Date.now() - t0 };
    let picks = null, why = '', source = 'station', llmError;
    if (cfg?.url) {
      const list = cands.map((c, i) => `c${i + 1}: ${c.d.id} — ${c.h.title || c.d.name} (≈ ${(c.value / 100).toFixed(2)} gL per ${c.d.unit || 'unit'}; they hold ${c.units} free${c.expendable ? '; marked expendable' : ''})`).join('\n');
      const user = `They want: ${wants.map(x => `${x.d.name || x.d.id} ×${x.units}, ≈ ${(x.unit / 100).toFixed(2)} gL each`).join('; ')}.\n${text ? `What they say: ${String(text).slice(0, 300)}\n` : ''}Their vouchers:\n${list}`;
      say.step(`asking the 1.7B which of my ${cands.length} vouchers to give…`);
      const r = await askJson(cfg, { system: SYSTEM_GIVE, user, schema: DRAFT_SCHEMA, name: 'swap_give', maxTokens: 200, temperature: 0.2, ...(fetchImpl ? { fetchImpl } : {}), ...(onText ? { onText: (t) => say.writing(t) } : {}) });
      if (r.error) llmError = `1.7B: ${r.error}`;
      else {
        picks = [];
        for (const id of (Array.isArray(r.json?.pick) ? r.json.pick : []).slice(0, 2).map(x => String(x).trim())) {
          const c = cands[Number(/^c(\d+)$/.exec(id)?.[1]) - 1];
          if (!c) { problems.push(`dropped ${id}: not one of my vouchers`); continue; }
          if (!picks.includes(c)) picks.push(c);
        }
        if (picks.length) { source = '1.7b'; why = String(r.json.why || '').slice(0, 200); } else { picks = null; llmError = '1.7B: nothing valid picked'; }
      }
    }
    if (!picks) { picks = [cands[0]]; why = cands[0].expendable ? `${cands[0].h.title} is marked expendable` : `I hold most of ${cands[0].h.title}`; }
    say.step(`${source === '1.7b' ? 'the 1.7B picked' : llmError ? `${llmError} — by rule` : 'by rule'}: ${picks.map(c => c.h.title || c.d.name).join(' and ')}; fitting the units within ±${tolPct} %…`);
    // what I want is the fixed side; my vouchers' units are fitted to it (fewer of the first wanted item when they cannot cover it)
    const fit = stationFit({ give: wants.map(x => ({ ...x, holding: x.d.id })), picks: picks.map(c => ({ d: c.d, h: c.h, units: c.units, value: c.value })), tol });
    const r = result(source, fit.want.map(x => ({ holding: x.p.h.id, units: x.units, unit: x.p.value, h: x.p.h })), fit.give.map(x => ({ d: x.d, units: x.units, unit: x.unit })), llmError ? { llm_error: llmError } : {});
    for (const x of wants) { const g = fit.give.find(y => y.d.id === x.d.id); if (g.units < x.units) problems.push(`${x.d.name || x.d.id}: ${x.units} → ${g.units} (what I hold covers no more)`); }
    if (!r.fair) problems.push(`the nearest is ${r.pct > 0 ? '+' : ''}${r.pct} % (the station keeps within ±${tolPct} %)`);
    return { ...r, why };
  }
  const cands = poolCandidates({ S, person, catalog, pool: P, station, exclude: new Set(mine.map(m => m.h.def.id)) });
  if (!cands.length) return { error: `${P} holds nothing to swap for yet`, ms: Date.now() - t0 };
  let picks = null, why = '', source = 'station', llmError;
  if (cfg?.url) {
    const list = cands.map((c, i) => `c${i + 1}: ${c.d.id} — ${c.d.name || c.d.id} (≈ ${(valueOf(S, c.d.id) / 100).toFixed(2)} gL per ${c.d.unit || 'unit'}; the pool has ${c.units}${c.shelf ? `, ${c.shelf} on this shelf` : ''}${c.wish ? '; they wish for it' : ''})`).join('\n');
    const user = `They bring: ${mine.map(m => `${m.h.title} (${m.h.def.id}) ×${m.units}, ≈ ${(m.unit / 100).toFixed(2)} gL each`).join('; ')}.\n${text ? `What they would like: ${String(text).slice(0, 300)}\n` : ''}Candidates:\n${list}`;
    say.step(`asking the 1.7B what to get from the ${cands.length} the pool holds…`);
    const r = await askJson(cfg, { system: SYSTEM, user, schema: DRAFT_SCHEMA, name: 'swap_draft', maxTokens: 200, temperature: 0.2, ...(fetchImpl ? { fetchImpl } : {}), ...(onText ? { onText: (t) => say.writing(t) } : {}) });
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
  say.step(`${source === '1.7b' ? 'the 1.7B picked' : llmError ? `${llmError} — by rule` : 'by rule'}: ${picks.map(c => c.d.name || c.d.id).join(' and ')}; fitting the units within ±${tolPct} %…`);
  const fit = stationFit({ give: mine, picks: picks.map(c => ({ d: c.d, units: c.units, value: valueOf(S, c.d.id) })), tol });
  if (!fit.fits) problems.push(`the nearest the pool can do is ${fit.off > 0 ? '+' : ''}${Math.round(fit.off * 1000) / 10} % (the station keeps within ±${tolPct} %)`);
  for (const m of mine) { const g = fit.give.find(x => x.holding === m.holding); if (!g || g.units < m.units) problems.push(`${m.h.title}: ${m.units} → ${g?.units || 0} (so the station stays within ±${tolPct} %)`); }
  // through result() like every other way, so it carries its lines (user 2026-12-11: without them the check could not
  // draw this try, and Sign & append was left without its click)
  const g = fit.give.map(x => ({ ...mine.find(m => m.holding === x.holding), units: x.units })).filter(x => x.h);
  const wt = fit.want.map(w => ({ d: w.p.d, units: w.units, unit: valueOf(S, w.p.d.id) }));
  return { ...result(source, g, wt, llmError ? { llm_error: llmError } : {}), why };
}
