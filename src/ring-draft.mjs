// The 1.7B helps me extend a ring between others (user 2026-12-15: "In the Extend the ring with me add the option to use
// 1.7B to help you find the vouchers you want, also list the expendable items … so I may easily know what the others
// have, in case they do not define the expendable vouchers list me 10 that I might need with 1.7B. If I get … uneven …
// let 1.7B help me balance the check"). The small model only CHOOSES among candidates; extendRing (barter.mjs) computes
// the legs and the balance, so whatever it says, the ring is checked by the same rule as by hand.
//   ringStock(S, { legs, me, profiles })     → what each party holds free beyond the ring: their published Expendable
//                                              list (profile.expendable: def ids) first, my wishes marked
//   draftRing(S, { mode: 'suggest'|'help'|'balance', legs, me, give, want, text, expendable, profiles, pack?, cfg, fetchImpl, onText })
//     pack: extending a packed deal — no change that makes it a round deal is proposed
//     suggest → { suggest: [{ def, name, units, unit_value, from, expendable, wish }] }   up to 10 I might need
//     help    → { give, want, result, why, source }   what I want (from my text and wishes) and what I give (my
//               expendable first), fitted
//     balance → { give, want, result, why, source }   the uneven check brought within tolerance: more or fewer units on
//               either side, one more of my vouchers (expendable first), or one more item of theirs
import { reserved, isInfraWork } from './economy.mjs';
import { askJson, progress } from './llm.mjs';
import { DRAFT_SCHEMA } from './offer-draft.mjs';
import { extendRing } from './barter.mjs';

const SUGGEST_SCHEMA = {
  type: 'object', required: ['pick', 'why'],
  properties: {
    pick: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', description: 'an id from the list (c1, c2 …)' } },
    why: { type: 'string', description: 'one short sentence' },
  },
};
const SYSTEM_SUGGEST = `You help one person join a barter ring in cryptoAnarchy. Nothing is paid in money; vouchers are swapped. From the list of what the other people of the ring hold, choose up to TEN items this person most likely needs: what they wish for or their text asks for first, then everyday needs that fit their interests, then things they hold none of. Answer with candidate ids (c1, c2 …) and a short reason.`;
const SYSTEM_WANT = `You help one person join a barter ring in cryptoAnarchy. Nothing is paid in money; vouchers are swapped. Choose ONE or TWO items from the list of what the other people of the ring hold, the ones this person wants: what their text asks for, then what they wish for. Answer with candidate ids (c1, c2 …) and a short reason. Do not compute quantities.`;
const SYSTEM_GIVE = `You help one person join a barter ring in cryptoAnarchy. Nothing is paid in money; vouchers are swapped. Choose ONE or TWO of the person's OWN vouchers from the candidate list to give for what they want: the ones they marked expendable first, the ones the others wish for, never what they wish for themselves, then what they hold most of. Answer with candidate ids (c1, c2 …) and a short reason. Do not compute quantities.`;
const SYSTEM_BALANCE = `You help one person balance a barter ring in cryptoAnarchy: every side must give about as much as it gets. Choose ONE of the listed changes, the one this person would mind least: taking from their Expendable list first, small changes before big ones, never giving what they wish for. Answer with ONE candidate id (c1, c2 …) and a short reason.`;

const defId = (d) => (typeof d === 'string' ? d.split('/').pop() : d?.id);
const valueOf = (S, h) => S.market.get(h.def.id)?.value || h.def.ref_value || 1;   // as extendRing
const usable = (h) => h && !h.revoked && !h.obligation && !isInfraWork(h.def) && !(h.gsp === 'good' && !h.minted) && !(h.gsp === 'promise' && (h.fulfilled || h.defaulted));
const wishSet = (S, p) => new Set([...(S.wishes.get(p)?.values() || [])].map(w => defId(w.def) || w.def).filter(Boolean));
const nameOfDef = (S, id) => [...S.holdings.values()].find(h => h.def.id === id)?.def.name || id;

/** What each party of the ring holds free beyond what it gives in it, by kind: their Expendable list first. */
export function ringStock(S, { legs = [], me, profiles = new Map(), limit = 12 } = {}) {
  const parties = [...new Set(legs.flatMap(l => [l.from, l.to]))].filter(p => p && p !== me);
  const inRing = new Map();
  for (const l of legs) inRing.set(`${l.holding}|${l.from}`, (inRing.get(`${l.holding}|${l.from}`) || 0) + (l.units || 0));
  const mine = wishSet(S, me), held = new Set([...S.holdings.values()].filter(h => (h.owners.get(me) || 0) > 0).map(h => h.def.id));
  return {
    parties: parties.map(p => {
      const exp = new Set((Array.isArray(profiles.get(p)?.expendable) ? profiles.get(p).expendable : []).map(String));
      const by = new Map();
      for (const h of S.holdings.values()) {
        if (!usable(h)) continue;
        const free = (h.owners.get(p) || 0) - reserved(S, h.id, p) - (inRing.get(`${h.id}|${p}`) || 0);
        if (free < 1) continue;
        const x = by.get(h.def.id) || by.set(h.def.id, { def: h.def.id, name: h.def.name || h.title, units: 0, unit_value: valueOf(S, h), gsp: h.gsp, expendable: exp.has(h.def.id), wish: mine.has(h.def.id), have: held.has(h.def.id) }).get(h.def.id);
        x.units += free;
      }
      const items = [...by.values()].sort((a, b) => (b.expendable - a.expendable) || (b.wish - a.wish) || (b.units * b.unit_value - a.units * a.unit_value) || (a.def < b.def ? -1 : 1));
      return { id: p, expendable_listed: exp.size > 0, items: items.slice(0, limit), more: Math.max(0, items.length - limit) };
    }),
  };
}

/** My vouchers I could give: free, usable (a service, a Good, an open project promise share), not what I wish for. */
function myVouchers(S, me, { exclude = new Set(), expendable = new Set(), wishedBy = new Set() } = {}) {
  const wished = wishSet(S, me), out = [];
  for (const h of S.holdings.values()) {
    if (!usable(h) || exclude.has(h.def.id) || wished.has(h.def.id)) continue;
    const free = (h.owners.get(me) || 0) - reserved(S, h.id, me);
    if (free < 1) continue;
    out.push({ h, units: free, value: valueOf(S, h), expendable: expendable.has(h.id), theyWish: wishedBy.has(h.def.id) });
  }
  return out.sort((a, b) => (b.expendable - a.expendable) || (b.theyWish - a.theyWish) || (b.units * b.value - a.units * a.value) || (a.h.id < b.h.id ? -1 : 1));
}

// the small model answers c3, 3, or the item's id (good_eggs_dozen): any of them names the candidate
async function choose(cfg, { system, user, schema, name, max, n, ids = [], labels = [], fetchImpl, say, onText }) {
  if (!cfg?.url) return { picks: null };
  const r = await askJson(cfg, { system, user, schema, name, maxTokens: 300, temperature: 0.2, ...(fetchImpl ? { fetchImpl } : {}), ...(onText ? { onText: (t) => say.writing(t) } : {}) });
  if (r.error) return { picks: null, llm_error: `1.7B: ${r.error}` };
  const at = (x) => { const t = String(x).trim(), m = /^c?(\d+)\b/i.exec(t); return m ? Number(m[1]) - 1 : ids.indexOf(t.split(/[\s—(:,]/)[0]); };
  const picks = [...new Set((Array.isArray(r.json?.pick) ? r.json.pick : []).map(at).filter(i => i >= 0 && i < n))].slice(0, max);
  const why = String(r.json.why || '').replace(/\s*\((?:c\d+(?:,\s*)?)+\)/gi, '').replace(/\bc(\d+)\b/gi, (m, d) => labels[Number(d) - 1] || m).slice(0, 220);
  return picks.length ? { picks, why } : { picks: null, llm_error: '1.7B: nothing valid picked' };
}

export async function draftRing(S, { mode = 'help', legs = [], me, give = [], want = [], text = '', expendable = [], profiles = new Map(), pack = false, cfg = null, fetchImpl, onText = null } = {}) {
  const say = progress(onText), t0 = Date.now();
  const stock = ringStock(S, { legs, me, profiles, limit: 40 });
  if (!stock.parties.length) return { error: 'no ring to extend', ms: 0 };
  const exp = new Set(expendable.map(String));
  const profileOf = S.persons.get(me) && profiles.get(me);
  const about = [profileOf?.interests?.length ? `interests: ${profileOf.interests.join(', ')}` : '', profileOf?.expertise?.length ? `expertise: ${profileOf.expertise.join(', ')}` : '', text ? `what they say: ${String(text).slice(0, 300)}` : ''].filter(Boolean).join('\n');
  const myWishes = [...wishSet(S, me)].map(id => nameOfDef(S, id));
  // all the kinds the ring's people hold free, once each (the one who holds most of it)
  const kinds = new Map();
  for (const p of stock.parties) for (const x of p.items) { const k = kinds.get(x.def); if (!k) kinds.set(x.def, { ...x, from: [p.id] }); else { k.units += x.units; k.from.push(p.id); k.expendable ||= x.expendable; } }
  const kindList = [...kinds.values()].sort((a, b) => (b.wish - a.wish) || (b.expendable - a.expendable) || (a.have - b.have) || (b.units * b.unit_value - a.units * a.unit_value) || (a.def < b.def ? -1 : 1));
  const line = (x, i) => `c${i + 1}: ${x.def} — ${x.name} (≈ ${(x.unit_value / 100).toFixed(2)} gL; they hold ${x.units}${x.expendable ? '; on their Expendable list' : ''}${x.wish ? '; this person wishes for it' : ''}${x.have ? '; this person holds some' : ''})`;
  const ext = (g, w) => extendRing(S, { legs, me, give: g, want: w, pack });   // pack: a round result is never fair

  if (mode === 'suggest') {
    const cands = kindList.slice(0, 30);
    if (!cands.length) return { suggest: [], why: 'the people of this ring hold nothing free beyond the ring', ms: Date.now() - t0 };
    say.step(`asking the 1.7B which of the ${cands.length} kinds they hold I might need…`);
    const c = await choose(cfg, { system: SYSTEM_SUGGEST, user: `${myWishes.length ? `They wish for: ${myWishes.join(', ')}.\n` : ''}${about ? `${about}\n` : ''}What the others hold:\n${cands.map(line).join('\n')}`, schema: SUGGEST_SCHEMA, name: 'ring_suggest', max: 10, n: cands.length, ids: cands.map(x => x.def), labels: cands.map(x => x.name), fetchImpl, say, onText });
    const picks = c.picks ? c.picks.map(i => cands[i]) : [];
    for (const x of cands) { if (picks.length >= 10) break; if (!picks.includes(x)) picks.push(x); }   // fill up to 10 by rule
    return { suggest: picks.slice(0, 10), source: c.picks ? '1.7b' : 'rule', why: c.why || 'my wishes first, then what I hold none of', ...(c.llm_error ? { llm_error: c.llm_error } : {}), ms: Date.now() - t0 };
  }

  let w = (Array.isArray(want) ? want : []).map(x => ({ def: defId(x?.def), units: Number.isInteger(x?.units) && x.units > 0 ? x.units : 1 })).filter(x => x.def);
  let g = (Array.isArray(give) ? give : []).map(x => ({ holding: String(x?.holding || ''), units: Number.isInteger(x?.units) && x.units > 0 ? x.units : 1 })).filter(x => S.holdings.get(x.holding));
  let source = 'rule', why = '', llmError;
  const wishedByThem = new Set(stock.parties.flatMap(p => [...wishSet(S, p.id)]));

  if (mode === 'help') {
    if (!w.length) {
      const cands = kindList.slice(0, 20);
      if (!cands.length) return { error: 'the people of this ring hold nothing free beyond the ring', ms: Date.now() - t0 };
      say.step(`asking the 1.7B what I want of the ${cands.length} kinds they hold…`);
      const c = await choose(cfg, { system: SYSTEM_WANT, user: `${myWishes.length ? `They wish for: ${myWishes.join(', ')}.\n` : ''}${about ? `${about}\n` : ''}What the others hold:\n${cands.map(line).join('\n')}`, schema: DRAFT_SCHEMA, name: 'ring_want', max: 2, n: cands.length, ids: cands.map(x => x.def), labels: cands.map(x => x.name), fetchImpl, say, onText });
      const picks = c.picks ? c.picks.map(i => cands[i]) : [cands[0]];
      if (c.picks) { source = '1.7b'; why = c.why; } else { llmError = c.llm_error; why = cands[0].wish ? `I wish for ${cands[0].name}` : `they hold most of ${cands[0].name}`; }
      w = picks.map(x => ({ def: x.def, units: 1 }));
    }
    if (!g.length) {
      const cands = myVouchers(S, me, { exclude: new Set(w.map(x => x.def)), expendable: exp, wishedBy: wishedByThem }).slice(0, 20);
      if (!cands.length) return { error: 'none of my vouchers is free to give', ms: Date.now() - t0 };
      say.step(`asking the 1.7B which of my ${cands.length} vouchers to give…`);
      const list = cands.map((c, i) => `c${i + 1}: ${c.h.def.id} — ${c.h.title || c.h.def.name} (≈ ${(c.value / 100).toFixed(2)} gL; they hold ${c.units} free${c.expendable ? '; marked expendable' : ''}${c.theyWish ? '; the others wish for it' : ''})`).join('\n');
      const c = await choose(cfg, { system: SYSTEM_GIVE, user: `They want: ${w.map(x => `${kinds.get(x.def)?.name || x.def} ×${x.units}`).join('; ')}.\n${text ? `What they say: ${String(text).slice(0, 300)}\n` : ''}Their vouchers:\n${list}`, schema: DRAFT_SCHEMA, name: 'ring_give', max: 2, n: cands.length, ids: cands.map(c => c.h.def.id), labels: cands.map(c => c.h.title || c.h.def.name), fetchImpl, say, onText });
      let picks = c.picks ? c.picks.map(i => cands[i]) : [cands[0]];
      if (c.picks) { source = '1.7b'; why = [why, c.why].filter(Boolean).join(' · '); } else { llmError ||= c.llm_error; why = [why, cands[0].expendable ? `${cands[0].h.title} is on my Expendable list` : `I hold most of ${cands[0].h.title}`].filter(Boolean).join(' · '); }
      // my units cover what I want, shared among the picks (extendRing tunes them); one unit worth far more than all
      // I want is no fit (a flat for a soap): the cheaper pick stays
      const W = w.reduce((a, x) => a + (kinds.get(x.def)?.unit_value || 1) * x.units, 0);
      const fits = picks.filter(c => c.value <= W * 1.5);
      picks = fits.length ? fits : [[...picks].sort((x, y) => x.value - y.value)[0]];
      g = picks.map(c => ({ holding: c.h.id, units: Math.max(1, Math.min(c.units, Math.round(W / picks.length / c.value))) }));
    }
  }

  let result = ext(g, w);
  // a packed deal: what I want from two of its people would close a circle — the fewest wants left out so that one holds it all
  const pre = [];
  while (pack && result.problems?.some(p => /ONE of its people/.test(p)) && w.length > 1) {
    const tries = w.map((x, i) => ({ x, w2: w.filter((_, j) => j !== i) })).map(t => ({ ...t, r: ext(g, t.w2) })).filter(t => !t.r.problems?.some(p => /ONE of its people/.test(p)));
    const t = tries.sort((a, b) => (a.x.units * (kinds.get(a.x.def)?.unit_value || 1)) - (b.x.units * (kinds.get(b.x.def)?.unit_value || 1)))[0]
      || { x: w[w.length - 1], w2: w.slice(0, -1), r: ext(g, w.slice(0, -1)) };
    pre.push(`leave ${kinds.get(t.x.def)?.name || t.x.def} out of what I want (one person holds the rest)`);
    w = t.w2; result = t.r;
  }
  if (pre.length) why = [why, ...pre].filter(Boolean).join(' · ');
  if (result.problems) return { give: g, want: w, result, why, source, problems: result.problems, ...(llmError ? { llm_error: llmError } : {}), ms: Date.now() - t0 };
  if (result.fair) { say.step('fair as it is'); return { give: g, want: w, result, why: why || 'fair as it is', source, proposals: pre.length ? [{ what: pre.join(', then '), kind: 'leave', give: g, want: w, result, fair: true, imbalance: result.imbalance, recommended: true }] : [], ...(llmError ? { llm_error: llmError } : {}), ms: Date.now() - t0 }; }

  // uneven (user 2026-12-15: "balance it (1.7B) should actually propose to increase/decrease units or what I give or
  // want or something else"): proposals of each kind — the units of what I give, of what I want, one more voucher of
  // mine, one more item of theirs, leaving one out — each carried on by rule (up to 4 more small steps) until it is
  // within the tolerance; the 1.7B recommends the one I would mind least, I choose
  const free = (hid) => { const h = S.holdings.get(hid); return h ? (h.owners.get(me) || 0) - reserved(S, h.id, me) : 0; };
  const nameH = (hid) => S.holdings.get(hid)?.title || S.holdings.get(hid)?.def.name || hid.slice(0, 8);
  const vH = (hid) => (S.holdings.get(hid) ? valueOf(S, S.holdings.get(hid)) : 1), vK = (id) => kinds.get(id)?.unit_value || 1;
  const stepOpts = (g, w, now, cap = 160) => {
    const opts = [];
    const tryOpt = (kind, what, ng, nw, cost, pri = 1) => {
      if (opts.length >= cap) return;
      const r = ext(ng, nw);
      if (r.problems || r.round || !(r.imbalance < now - 1e-9)) return;   // a packed deal never turns round
      opts.push({ kind, what, give: ng, want: nw, r, cost, pri });
    };
    g.forEach((x, i) => {
      for (let n = 1; n <= Math.min(20, free(x.holding)); n++) if (n !== x.units) tryOpt('give', `${n > x.units ? 'give' : 'give only'} ${n} ${nameH(x.holding)}${exp.has(x.holding) ? ' (expendable)' : ''}`, g.map((y, j) => (j === i ? { ...y, units: n } : y)), w, Math.abs(n - x.units) * vH(x.holding), exp.has(x.holding) ? 0 : 1);
      if (g.length > 1) tryOpt('leave', `leave ${nameH(x.holding)} out of what I give`, g.filter((_, j) => j !== i), w, x.units * vH(x.holding), 2);
    });
    w.forEach((x, i) => {
      const has = kinds.get(x.def)?.units || 1;
      for (let n = 1; n <= Math.min(10, has); n++) if (n !== x.units) tryOpt('take', `${n > x.units ? 'take' : 'take only'} ${n} ${kinds.get(x.def)?.name || x.def}`, g, w.map((y, j) => (j === i ? { ...y, units: n } : y)), Math.abs(n - x.units) * vK(x.def), 1);
      if (w.length > 1) tryOpt('leave', `leave ${kinds.get(x.def)?.name || x.def} out of what I want`, g, w.filter((_, j) => j !== i), x.units * vK(x.def), 2);
    });
    const others = myVouchers(S, me, { exclude: new Set([...w.map(x => x.def), ...g.map(x => S.holdings.get(x.holding)?.def.id)]), expendable: exp, wishedBy: wishedByThem });
    for (const c of [...new Set([...others.slice(0, 6), ...[...others].sort((a, b) => a.value - b.value).slice(0, 4)])])
      for (let n = 1; n <= Math.min(6, c.units); n++) tryOpt('mine', `add ${c.h.title || c.h.def.name} ×${n} to what I give${c.expendable ? ' (from my Expendable list)' : ''}`, [...g, { holding: c.h.id, units: n }], w, n * c.value, c.expendable ? 0 : 2);
    for (const k of kindList.filter(k => !w.some(x => x.def === k.def)).slice(0, 6))
      for (let n = 1; n <= Math.min(4, k.units); n++) tryOpt('theirs', `add ${k.name} ×${n} to what I want${k.expendable ? ' (their expendable)' : ''}`, g, [...w, { def: k.def, units: n }], n * k.unit_value, k.expendable || k.wish ? 0 : 2);
    return opts;
  };
  const rank = (opts) => [...opts].sort((a, b) => (b.r.fair - a.r.fair) || (a.r.fair ? a.pri - b.pri || a.cost - b.cost : a.r.imbalance - b.r.imbalance || a.cost - b.cost));
  const finish = (o) => {
    let cur = o;
    const chain = [o.what];
    for (let k = 0; k < 4 && !cur.r.fair; k++) { const next = rank(stepOpts(cur.give, cur.want, cur.r.imbalance, 60))[0]; if (!next) break; cur = next; chain.push(next.what); }
    return { ...cur, kind: o.kind, pri: o.pri, what: [...pre, ...chain].join(', then '), steps: chain.length };
  };
  say.step(`uneven (${Math.round(result.imbalance * 1000) / 10} %): trying small changes…`);
  const now0 = result.round ? Infinity : result.imbalance;   // a round pack: any packed way out is nearer
  const first = stepOpts(g, w, now0);
  // other vouchers of mine instead of the ones I give (user 2026-12-15: "in case of unable for the 1.7B to resolve it with
  // the tolerance, propose another vouchre/s that I maight give, not repeating the same"): one or two, fitted to what I get
  {
    const got = result.legs.filter(l => l.to === me).reduce((a, l) => a + l.value, 0) || 1;
    const pool = myVouchers(S, me, { exclude: new Set([...w.map(x => x.def), ...g.map(x => S.holdings.get(x.holding)?.def.id)]), expendable: exp, wishedBy: wishedByThem }).slice(0, 12);
    const alt = (cs) => {
      const give2 = cs.map(c => ({ holding: c.h.id, units: Math.max(1, Math.min(c.units, Math.round(got / cs.length / c.value))) }));
      const r2 = ext(give2, w);
      if (r2.problems || r2.round || !(r2.imbalance < now0 - 1e-9)) return;
      first.push({ kind: 'other', what: `instead, give ${give2.map((x, i) => `${cs[i].h.title || cs[i].h.def.name} ×${x.units}`).join(' + ')}${cs.some(c => c.expendable) ? ' (from my Expendable list)' : ''}`, give: give2, want: w, r: r2, cost: give2.reduce((a, x, i) => a + x.units * cs[i].value, 0), pri: cs.every(c => c.expendable) ? 0 : 1 });
    };
    for (const c of pool) alt([c]);
    for (let i = 0; i < Math.min(5, pool.length); i++) for (let j = i + 1; j < Math.min(5, pool.length); j++) alt([pool[i], pool[j]]);
  }
  if (!first.length) return { give: g, want: w, result, proposals: [], why: 'no small change brings it nearer — choose other vouchers', source, ...(llmError ? { llm_error: llmError } : {}), ms: Date.now() - t0 };
  const seen = new Set(), proposals = [];
  for (const kind of ['give', 'take', 'mine', 'other', 'theirs', 'leave'])
    for (const o of rank(first.filter(o => o.kind === kind)).slice(0, kind === 'other' ? 3 : 2)) {
      const p = finish(o), key = JSON.stringify([p.give.map(x => x.holding).sort(), p.want.map(x => x.def).sort()]);   // no two with the same vouchers and items
      if (!seen.has(key)) { seen.add(key); proposals.push(p); }
    }
  proposals.sort((a, b) => (b.r.fair - a.r.fair) || (a.r.fair ? a.steps - b.steps || a.pri - b.pri || a.cost - b.cost : a.r.imbalance - b.r.imbalance || a.steps - b.steps));   // none fair: the nearest first
  const anyFair = proposals.some(p => p.r.fair);
  const top = proposals.filter((p, i, l) => !anyFair || p.r.fair || l.slice(0, i).filter(q => !q.r.fair).length < 2).slice(0, 6), fairOnes = top.filter(p => p.r.fair);   // fair ones, then at most 2 nearer
  say.step(`${fairOnes.length} of ${top.length} proposals within ±${result.tolerance_pct} %${fairOnes.length > 1 ? ' — asking the 1.7B which one I would mind least…' : ''}`);
  let pick = top[0], said = '';
  if (fairOnes.length > 1) {
    const c = await choose(cfg, { system: SYSTEM_BALANCE, user: `${myWishes.length ? `They wish for: ${myWishes.join(', ')}.\n` : ''}${text ? `What they say: ${String(text).slice(0, 300)}\n` : ''}Changes (each ends at the worst side's imbalance shown):\n${fairOnes.map((o, i) => `c${i + 1}: ${o.what} → ${Math.round(o.r.imbalance * 1000) / 10} %`).join('\n')}`, schema: DRAFT_SCHEMA, name: 'ring_balance', max: 1, n: fairOnes.length, labels: fairOnes.map(o => `“${o.what}”`), fetchImpl, say, onText });
    if (c.picks) { pick = fairOnes[c.picks[0]]; source = '1.7b'; said = c.why; } else llmError ||= c.llm_error;
  }
  // nothing fair: is the deal itself uneven where I cannot reach? (a suggested packed deal may be: user 2026-12-15) — I
  // trade with one person of a packed deal, so the other sides stay as they were
  let stuck = '';
  if (!anyFair) {
    const sides = [...new Set(legs.flatMap(l => [l.from, l.to]))].map(p => {
      const gv = legs.filter(l => l.from === p).reduce((a, l) => a + (S.holdings.get(l.holding) ? valueOf(S, S.holdings.get(l.holding)) : 1) * l.units, 0);
      const gt = legs.filter(l => l.to === p).reduce((a, l) => a + (S.holdings.get(l.holding) ? valueOf(S, S.holdings.get(l.holding)) : 1) * l.units, 0);
      return { p, gv, gt, off: Math.abs(gv - gt) / Math.max(1, gv, gt) };
    });
    const partner = new Set((pick?.r?.legs || []).flatMap(l => (l.from === me ? [l.to] : l.to === me ? [l.from] : [])));
    const bad = sides.filter(x => x.off > result.tolerance_pct / 100 && !(pack ? partner.has(x.p) : false)).sort((a, b) => b.off - a.off);
    if (bad.length && (pack || bad.length > 1)) stuck = `the deal itself is uneven before I join: ${bad.slice(0, 2).map(x => `${profiles.get(x.p)?.display_name || profiles.get(x.p)?.handle || x.p.slice(0, 10)} gives ≈ ${(x.gv / 100).toFixed(2)} gL, gets ≈ ${(x.gt / 100).toFixed(2)} gL`).join('; ')}${pack ? ' — in a packed deal I trade with one person, so I cannot even those sides: choose another packed deal, or a ring' : ''}`;
  }
  const out = top.map(p => ({ what: p.what, kind: p.kind, give: p.give, want: p.want, result: p.r, fair: p.r.fair, imbalance: p.r.imbalance, recommended: p === pick }));
  return { give: pick.give, want: pick.want, result: pick.r, change: pick.what, proposals: out, ...(stuck ? { stuck } : {}), why: [why, said, pick.what].filter(Boolean).join(' · '), source, ...(llmError ? { llm_error: llmError } : {}), ms: Date.now() - t0 };
}
