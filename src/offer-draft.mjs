// Draft my offer with the 1.7B (user 2026-12-09: "Use 1.7B for helping me generate my offer"). The small model only
// CHOOSES what to ask for my voucher — one or two catalog items from a short list (my wishes, what is on the market,
// what suits the free text). The numbers are computed here: the bundle (per) and the units of each wanted item so that
// both sides are worth about the same gL, within the barter tolerance. Infrastructure work is asked only for
// infrastructure work (rules trade.infra_for_infra). No 1.7B (offline, busy, refused) → the same choice by a rule:
// my wishes first, then what the market offers most.
// The aim is ±10 % (or the barter tolerance if tighter); what I already wrote, if within it and nothing nearer or wished
// for comes up, is OK as it is (user 2026-12-10). onText(json): the steps as they happen, and the 1.7B's answer as written.
//   draftOffer({ S, person, catalog, holding, units?, text?, current?: { per, want }, expendable?: [holding], cfg?, fetchImpl?, onText? })
//     → { source: '1.7b'|'matcher', draft: { holding, units, per, want: [{ def, units }], days }, give, ask, pct, fair,
//         tolerance_pct, ok_as_is?, why, problems, ms, llm_error? }
// No voucher, only what I want (user 2026-12-15: "work without setting up my voucher … only put I want in exchange … the
// 1.7B to be able to extract the proper match from my vouchers"): the 1.7B picks WHICH of my vouchers to give (the
// expendable ones first, never a wished-for one); the bundle of it is computed here, one bundle for what I want.
import { reserved, isInfraWork } from './economy.mjs';
import { askJson, progress } from './llm.mjs';

export const DRAFT_SCHEMA = {
  type: 'object', required: ['pick', 'why'],
  properties: {
    pick: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string', description: 'an id from the list (c1, c2 …)' } },
    why: { type: 'string', maxLength: 200 },
  },
};
const SYSTEM_GIVE = `You help one person write a barter offer in cryptoAnarchy. Nothing is paid in money; vouchers are swapped. The person already knows what they want in exchange; choose ONE or TWO of the person's OWN vouchers from the candidate list to offer for it: prefer the ones they marked expendable or their text names, never what they wish for, then what they hold most of. Answer with candidate ids (c1, c2 …) and a short reason. Do not compute quantities.`;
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

/** My vouchers I could offer for what I want: free units, a market value, the same infrastructure side; expendable first. */
export function giveCandidates({ S, person, catalog, wantIds, infra, expendable = new Set(), limit = 20 }) {
  const wished = new Set([...(S.wishes.get(person)?.values() || [])].map(w => (typeof w.def === 'string' ? w.def.split('/').pop() : w.def?.id)));
  const out = [];
  for (const h of S.holdings.values()) {
    if (h.revoked || h.gsp === 'promise' || (h.gsp === 'good' && !h.minted) || wantIds.has(h.def.id) || wished.has(h.def.id)) continue;
    if (h.obligation && !S.rules.trade?.infra_for_infra) continue;
    if (S.rules.trade?.infra_for_infra && isInfraWork(h.def) !== infra) continue;
    const free = (h.owners.get(person) || 0) - reserved(S, h.id, person), value = valueOf(S, h.def.id);
    if (free < 1 || value <= 0) continue;
    out.push({ h, d: catalog.list().find(d => d.id === h.def.id) || h.def, units: free, value, expendable: expendable.has(h.id) });
  }
  return out.sort((a, b) => (b.expendable - a.expendable) || (b.units * b.value - a.units * a.value) || (a.h.id < b.h.id ? -1 : 1)).slice(0, limit);
}

/** One bundle of my voucher for what I want: per units of it (1…free) nearest what I want. When no bundle of it meets
 *  what I want within tol, what I want is scaled — fewer or more of it (one item: 1…10× its units; several: all ×1…10) —
 *  to the amount nearest what I asked that does (12 taxi rides for 6 kg cheese, not a flat for 48 kg).
 *  wants: [{ value, units }] → { per, units: [..], give, ask, off, far } (far: how far from what I asked, 0 = as asked) */
export function fairBundle({ unit, free, wants, tol = 0.1 }) {
  const asked = wants.reduce((a, w) => a + w.value * w.units, 0);
  const scales = wants.length === 1 ? Array.from({ length: 10 * wants[0].units }, (_, u) => [u + 1]) : Array.from({ length: 10 }, (_, k) => wants.map(w => w.units * (k + 1)));
  let best = null, near = null;
  for (const us of scales) {
    const ask = us.reduce((a, u, n) => a + u * wants[n].value, 0), far = Math.abs(Math.log(ask / asked));
    for (const p of new Set([Math.floor(ask / unit), Math.ceil(ask / unit)])) {
      const per = Math.min(free, Math.max(1, p)), give = per * unit, off = Math.abs(ask - give) / Math.min(ask, give), x = { per, units: us, give, ask, off, far };
      if (off <= tol + 1e-9 && (!best || far < best.far - 1e-9 || (Math.abs(far - best.far) < 1e-9 && off < best.off))) best = x;
      if (!near || off < near.off - 1e-9) near = x;
    }
  }
  return best || near;
}

async function draftGive({ S, person, catalog, current, text, expendable, cfg, fetchImpl, say, onText, t0, problems, tolPct, tol, pctOf, sg }) {
  const wants = [];
  for (const w of current.want.slice(0, 6)) {
    const id = typeof w?.def === 'string' ? w.def.split('/').pop() : w?.def?.id;
    const d = catalog.list().find(x => x.id === id), u = Math.max(1, Math.trunc(Number(w.units) || 1));
    if (!d) return { error: `unknown item ${id}`, ms: 0 };
    if (valueOf(S, id) <= 0) return { error: `${d.name || id} has no market value yet`, ms: 0 };
    wants.push({ d, units: u });
  }
  const infra = wants.some(x => isInfraWork(x.d));
  if (S.rules.trade?.infra_for_infra && wants.some(x => isInfraWork(x.d) !== infra)) return { error: 'infrastructure work is bartered only for other infrastructure work: ask for one kind or the other', ms: 0 };
  const ask = wants.reduce((a, x) => a + valueOf(S, x.d.id) * x.units, 0);
  say.step(`what I want: ${wants.map(x => `${x.d.name || x.d.id} ×${x.units}`).join(' + ')}, ≈ ${(ask / 100).toFixed(2)} gL — which of my vouchers to give, within ±${tolPct} %`);
  const cands = giveCandidates({ S, person, catalog, wantIds: new Set(wants.map(x => x.d.id)), infra, expendable: new Set(expendable) });
  if (!cands.length) return { error: 'none of my vouchers is free to offer for it (open offers hold them, or it is what I want)', ms: Date.now() - t0 };
  say.step(`${cands.length} of my vouchers could go${cands.some(c => c.expendable) ? ' — the expendable ones first' : ''}`);
  const fitOf = (c) => ({ c, f: fairBundle({ unit: c.value, free: c.units, wants: wants.map(x => ({ value: valueOf(S, x.d.id), units: x.units })), tol }) });
  // the better fit: within the tolerance and nearest what I asked, then the nearest in value
  const fits = (x) => x.f.off <= tol + 1e-9, better = (x, y) => (fits(y) - fits(x)) || (fits(x) ? x.f.far - y.f.far : 0) || x.f.off - y.f.off;
  const asAsked = (x) => fits(x) && x.f.far < 1e-9;
  let picks = null, why = '', source = 'matcher', llmError;
  if (cfg?.url) {
    say.step('asking the 1.7B which of my vouchers to give…');
    const list = cands.map((c, i) => `c${i + 1}: ${c.d.id} — ${c.h.title || c.d.name} (≈ ${(c.value / 100).toFixed(2)} gL per ${c.d.unit || 'unit'}; they hold ${c.units} free${c.expendable ? '; marked expendable' : ''})`).join('\n');
    const user = `They want: ${wants.map(x => `${x.d.name || x.d.id} ×${x.units}, ≈ ${(valueOf(S, x.d.id) / 100).toFixed(2)} gL each`).join('; ')}.\n${text ? `What they say: ${String(text).slice(0, 300)}\n` : ''}Their vouchers:\n${list}`;
    const r = await askJson(cfg, { system: SYSTEM_GIVE, user, schema: DRAFT_SCHEMA, name: 'offer_give', maxTokens: 200, temperature: 0.2, ...(fetchImpl ? { fetchImpl } : {}), ...(onText ? { onText: (t) => say.writing(t) } : {}) });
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
    say.step(picks ? `the 1.7B picked ${picks.map(c => c.h.title).join(' or ')}` : `${llmError} — choosing by rule`);
  }
  // an offer gives one voucher: of the picks, the one that fits best; none fits → the first of mine that does
  let best = (picks || []).map(fitOf).sort(better)[0];
  if (!best || !asAsked(best)) {
    const all = cands.map(fitOf), byRule = all.find(asAsked) || [...all].sort(better)[0];
    if (best && byRule.c !== best.c && better(byRule, best) < 0) { problems.push(`${best.c.h.title} comes to ${sg(pctOf(best.f))}${fits(best) ? ` (only for ${wants.map((x, n) => `${x.d.name || x.d.id} ×${best.f.units[n]}`).join(' + ')})` : ''}: ${byRule.c.h.title} fits`); say.step(`${best.c.h.title} cannot meet it (${sg(pctOf(best.f))}): ${byRule.c.h.title} instead`); }
    if (!best || better(byRule, best) < 0) { best = byRule; source = 'matcher'; why = best.c.expendable ? `${best.c.h.title} is marked expendable` : `I hold most of ${best.c.h.title}`; }
  }
  const { c, f } = best;
  wants.forEach((x, n) => { if (f.units[n] !== x.units) problems.push(`${x.d.name || x.d.id}: ${x.units} → ${f.units[n]} (what ${c.h.title} meets within ±${tolPct} %)`); });
  if (c.h.obligation) problems.push(`${c.h.title} is an obligation`);
  const pct = pctOf(f), fair = f.off <= tol + 1e-9;
  say.step(`${c.h.title} ×${f.per} for ${wants.map((x, n) => `${x.d.name || x.d.id} ×${f.units[n]}`).join(' + ')}: ${sg(pct)} ${fair ? `— within ±${tolPct} %` : `— the nearest it gets (outside ±${tolPct} %)`}`);
  return {
    source, why, problems, ms: Date.now() - t0, tolerance_pct: tolPct, picked_voucher: true, ...(llmError ? { llm_error: llmError } : {}),
    draft: { holding: c.h.id, units: f.per, per: f.per, want: wants.map((x, n) => ({ def: { repo: x.d.repo, id: x.d.id }, units: f.units[n] })), days: 14 },
    give: f.give, ask: f.ask, pct, fair,
  };
}

export async function draftOffer({ S, person, catalog, holding, units, text = '', current = null, expendable = [], cfg = null, fetchImpl, onText = null } = {}) {
  const t0 = Date.now(), problems = [], say = progress(onText);
  if (!holding && current && Array.isArray(current.want) && current.want.length) {
    const tolPct = Math.min(HELPER_TOL_PCT, S.rules.trade?.barter_tolerance_pct ?? 15);
    return draftGive({ S, person, catalog, current, text, expendable, cfg, fetchImpl, say, onText, t0, problems, tolPct, tol: tolPct / 100,
      pctOf: (f) => Math.round((f.ask / f.give - 1) * 1000) / 10, sg: (p) => `${p > 0 ? '+' : ''}${p} %` });
  }
  if (!holding) return { error: 'choose my voucher, or say what I want in exchange (the 1.7B then picks the voucher)', ms: 0 };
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
