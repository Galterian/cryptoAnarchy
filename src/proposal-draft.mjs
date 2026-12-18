// A governance proposal drafted by the 8B from an analysis of the market and of what people need (user 2026-12-09:
// "use 8B to analyze the market and the person needs for proposal draft … the proposal for governance change is a
// deeper analysis required that takes my text and analysis he made and show the proposal").
// The node computes the facts (marketFacts: demand vs supply per item, what the pools lack for the monthly package,
// undone obligations, greedy marks, trade ratings, the rules a rule_change may set, the open proposals); the 8B reads
// them with my text, writes its analysis and drafts ONE proposal (text, rule_change or monthly_package), with its risks
// and what it would need to know more. The Infrastructure and Industry priorities (everyone's ▲ symbols, a passed
// shortage call = P1) and the capacity shortages (a monthly reserve under 20 %) weigh in (user 2026-12-16: "The
// infrastructure and Industry priorities should influence the 8B governance proposals"). The draft is checked by the fold's own proposal checks (proposalProblem); what
// does not pass is kept as a text proposal with the problem said, so nothing the 8B worked out is lost. No 8B → the
// facts and a text proposal from the strongest finding.
//   draftProposal({ S, person, catalog, text?, cfg?, fetchImpl? })
//     → { source: '8b'|'facts', facts, analysis: [string], draft: proposal body, why, risks, needs, questions, problems, ms, llm_error? }
import { changeableRules, proposalProblem, personView, priorityView, capacityStats, capacityShortages, capacityPlan } from './economy.mjs';
import { askJson } from './llm.mjs';

export const PROPOSAL_SCHEMA = {
  type: 'object', required: ['analysis', 'kind', 'title', 'text'],
  properties: {
    analysis: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 240 }, description: 'what the facts show, most important first' },
    kind: { type: 'string', enum: ['text', 'rule_change', 'monthly_package', 'capacity_increase'] },
    def: { type: 'string', description: 'capacity_increase: the item id (from the priorities or the shortages)' },
    title: { type: 'string', maxLength: 100 },
    text: { type: 'string', maxLength: 1200, description: 'the proposal as the members will read it' },
    path: { type: 'string', description: 'rule_change: one path from the list of changeable rules' },
    value: { description: 'rule_change: the new value (number or true/false), within the bounds' },
    items: { type: 'array', maxItems: 30, description: 'monthly_package: what each member gets (obligation: true = infrastructure hours each owes)',
      items: { type: 'object', required: ['def', 'units'], properties: { def: { type: 'string' }, units: { type: 'integer', minimum: 1 }, obligation: { type: 'boolean' } } } },
    vote_days: { type: 'integer', minimum: 3, maximum: 60 },
    why: { type: 'string', maxLength: 400 },
    risks: { type: 'array', maxItems: 4, items: { type: 'string', maxLength: 200 } },
    needs: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 200 }, description: 'what you would need to know more to propose it better' },
    questions: { type: 'array', maxItems: 4, items: { type: 'string', maxLength: 160 }, description: 'questions for the person' },
  },
};

const SYSTEM = `You advise one member of cryptoAnarchy, a barter economy, on a governance proposal. Nothing is paid in money:
vouchers for goods, services and work are bartered; the golden Lion (gL) only measures value; every member gets a monthly
package from the common pool and owes infrastructure hours. Read the facts (computed from the shared ledger) and the
member's text. First write your analysis: what the market and the people's needs show, most important first, with the
numbers. Then draft ONE proposal that addresses the member's concern and what the facts show: kind text (a call or a
decision in words), rule_change (one rule from the list, a value within its bounds) or monthly_package (the items each
member gets; ids from the facts) or capacity_increase (def: an item to make P1 because it runs short). Weigh the
Infrastructure and Industry priorities (P1 first) and the capacity shortages: what the members put first and what runs
out comes first, unless the member's text asks for something else. Do as much as you can: always give a complete proposal; list its risks, what you would
need to know more, and questions for the member. Answer as JSON.`;

const gl = (minor) => `${(minor / 100).toFixed(2)} gL`;
const defId = (d) => (typeof d === 'string' ? d.split('/').pop() : d?.id);

/** The facts of the ledger a proposal can rest on (pure: no clock, no network). */
export function marketFacts(S, person, { top = 8 } = {}) {
  const asOf = S.as_of || '';
  const items = new Map();
  const it = (id, name) => items.get(id) || items.set(id, { id, name: name || id, value: S.market.get(id)?.value || 0, supply: 0, pool: 0, offered: 0, wished: 0, wishers: 0, trades: 0 }).get(id);
  for (const h of S.holdings.values()) {
    if (h.revoked || h.obligation || (h.gsp === 'good' && !h.minted)) continue;
    const x = it(h.def.id, h.def.name || h.title);
    for (const [o, u] of h.owners) { if (u <= 0) continue; if (String(o).startsWith('pool:')) x.pool += u; else x.supply += u; }
  }
  for (const o of S.offers.values()) if (o.open && (!asOf || o.expires_at >= asOf)) it(o.def).offered += o.units_left;
  for (const ws of S.wishes.values()) for (const w of ws.values()) { const id = defId(w.def); if (!id || !(w.units > 0)) continue; const x = it(id); x.wished += w.units; x.wishers++; }
  const since = asOf ? new Date(Date.parse(asOf) - 30 * 86_400_000).toISOString() : '';
  for (const t of S.trades.values()) if (!since || t.at >= since) it(t.def).trades++;
  const all = [...items.values()].filter(x => x.value > 0);
  const scarce = all.filter(x => x.wished > 0).map(x => ({ ...x, gap: x.wished - x.offered - x.pool })).sort((a, b) => b.gap - a.gap || b.wishers - a.wishers).slice(0, top);
  const idle = all.filter(x => x.offered + x.pool > 0).map(x => ({ ...x, idle: x.offered + x.pool - x.wished })).sort((a, b) => b.idle * b.value - a.idle * a.value).slice(0, 5);
  const busiest = [...all].sort((a, b) => b.trades - a.trades).slice(0, 5).filter(x => x.trades);
  const me = person ? personView(S, person) : null;
  const pkg = me?.package;
  const members = [...S.persons.values()].filter(p => p.start_paid);
  const views = members.map(p => S.ratings.view(p.id));
  let owed = 0, done = 0;
  for (const h of S.holdings.values()) if (h.obligation && !h.revoked) { owed += h.units; done += h.units - [...h.owners.values()].reduce((a, u) => a + u, 0); }
  // the Infrastructure and Industry priorities: everyone's ▲ on groups, directions, generic and known GSPs (P1 first)
  const nameOf = new Map();
  for (const h of S.holdings.values()) if (!nameOf.has(`${h.def.repo}/${h.def.id}`)) nameOf.set(`${h.def.repo}/${h.def.id}`, h.def.name || h.title);
  const targetName = (t) => { const k = t.slice(0, t.indexOf(':')), rest = t.slice(k.length + 1), parts = rest.split('/');
    return k === 'def' ? nameOf.get(rest) || parts.at(-1) : k === 'gen' ? parts.at(-1).replace(/_/g, ' ') : k === 'gsp' ? S.gsps?.get(parts.slice(1).join('/'))?.title || parts.at(-1) : parts.slice(1).join(' / ').replace(/_/g, ' '); };
  const priorities = [...(S.priorities?.keys() || []), ...(S.capacity_calls?.keys() || [])].filter((t, i, a) => a.indexOf(t) === i && /^(group|direction|gen|def|gsp):(infrastructure|industry|goods|services|projects)\//.test(t))
    .map(t => ({ t, v: priorityView(S, t) })).filter(x => x.v.people || x.v.shortage)
    .sort((a, b) => (b.v.shortage ? 1 : 0) - (a.v.shortage ? 1 : 0) || b.v.avg - a.v.avg || b.v.people - a.v.people || (a.t < b.t ? -1 : 1)).slice(0, top)
    .map(({ t, v }) => ({ target: t, side: /^\w+:infrastructure\//.test(t) ? 'infrastructure' : 'industry', level: t.slice(0, t.indexOf(':')), name: targetName(t), marker: v.marker, people: v.people, ...(v.shortage ? { shortage: true } : {}), ...(t.startsWith('def:') ? { id: t.slice(t.lastIndexOf('/') + 1) } : {}) }));
  const shortages = capacityShortages(S).slice(0, top).map(x => ({ id: x.id, repo: x.repo, name: x.name, kind: x.kind, capacity: x.capacity, used: x.used, reserve_pct: x.reserve_pct }));
  const lowest = [...capacityStats(S).values()].filter(x => x.used > 0 && (x.repo === 'industry' || x.repo === 'infrastructure')).sort((a, b) => a.reserve_pct - b.reserve_pct).slice(0, 5)
    .map(x => ({ id: x.id, name: x.name, capacity: x.capacity, used: x.used, reserve_pct: x.reserve_pct }));
  // next month's pool reserve by priority (user 2026-12-18): × its priority ÷ the others' mean, the biggest moves first
  const nextMonth = [...capacityPlan(S).entries()].filter(([, p]) => p.factor !== 1 && p.base > 0).sort((a, b) => Math.abs(b[1].plan - b[1].base) - Math.abs(a[1].plan - a[1].base)).slice(0, 8)
    .map(([k, p]) => ({ id: k.slice(k.indexOf('/') + 1), name: nameOf.get(k) || k, now: p.base, next_month: p.plan, factor: p.factor }));
  return {
    priorities, shortages, lowest_reserves: lowest, next_month: nextMonth,
    as_of: asOf, region: me?.wallet?.region || S.persons.get(person)?.region || null,
    members: members.length, greedy: views.filter(v => v.greedy > 0).length, avg_trade: Math.round(views.reduce((a, v) => a + v.trade, 0) / Math.max(1, views.length)),
    avg_score: Math.round(views.reduce((a, v) => a + v.score, 0) / Math.max(1, views.length)),
    trades_30d: busiest.length ? [...S.trades.values()].filter(t => !since || t.at >= since).length : 0, fair_barters: S.totals?.fair_barters || 0,
    scarce: scarce.map(x => ({ id: x.id, name: x.name, value: x.value, wished: x.wished, wishers: x.wishers, offered: x.offered, pool: x.pool })),
    idle: idle.map(x => ({ id: x.id, name: x.name, value: x.value, offered: x.offered, pool: x.pool, wished: x.wished })),
    busiest: busiest.map(x => ({ id: x.id, name: x.name, trades: x.trades })),
    package: pkg ? { next_at: pkg.next_at, items: (pkg.items || []).filter(x => !x.obligation).map(x => ({ id: defId(x.def), units: x.units, get: x.get, short: x.short })), short: (pkg.items || []).filter(x => x.short > 0).map(x => defId(x.def)) } : null,
    obligations: { issued: owed, done, pct: owed ? Math.round((100 * done) / owed) : null },
    open_proposals: [...S.proposals.values()].filter(p => p.status === 'open').map(p => ({ kind: p.kind, title: p.body?.title || p.kind, ...(p.body?.path ? { path: p.body.path, value: p.body.value } : {}) })).slice(0, 10),
  };
}

/** The facts as the 8B reads them (compact: the OCI 8B reads ~8 tokens/s). */
export function factsText(f, rules) {
  const row = (x, extra) => `${x.id} (${x.name}, ${gl(x.value)}): ${extra}`;
  return [
    `As of ${f.as_of.slice(0, 10)}, region ${f.region || '—'}: ${f.members} members, ${f.trades_30d} trades in 30 days (${f.fair_barters} fair barters between people), average trade rating ${f.avg_trade}/100, score ${f.avg_score}/100, ${f.greedy} marked greedy.`,
    `Wanted more than offered (wished · offered · in the pools):\n${f.scarce.map(x => `- ${row(x, `wished ${x.wished} by ${x.wishers}, offered ${x.offered}, pool ${x.pool}`)}`).join('\n') || '- none'}`,
    `Offered or pooled, little wished:\n${f.idle.map(x => `- ${row(x, `offered ${x.offered}, pool ${x.pool}, wished ${x.wished}`)}`).join('\n') || '- none'}`,
    `Most traded: ${f.busiest.map(x => `${x.id} ×${x.trades}`).join(', ') || 'none'}.`,
    f.package ? `Monthly package (next ${String(f.package.next_at || '').slice(0, 10)}): ${f.package.items.map(x => `${x.id} ×${x.units} (I get ${x.get}${x.short ? `, pools short ${x.short}` : ''})`).join(', ') || 'none set'}.` : 'Monthly package: none set.',
    `Infrastructure obligations: ${f.obligations.issued} hours issued, ${f.obligations.done} done${f.obligations.pct == null ? '' : ` (${f.obligations.pct} %)`}.`,
    `Infrastructure and Industry priorities (everyone's ▲, P1 first):\n${(f.priorities || []).map(p => `- ${p.marker} ${p.side} ${p.level} ${p.name}${p.id ? ` (${p.id})` : ''}: ${p.people} people${p.shortage ? ', SHORTAGE CALL passed' : ''}`).join('\n') || '- none'}`,
    `Capacity shortages (monthly reserve = left / (left + used in 30 days), the line is 20 %):\n${(f.shortages || []).map(x => `- ${x.id} (${x.name}, ${x.kind}): ${x.capacity} left, ${x.used} used, reserve ${x.reserve_pct} %`).join('\n') || '- none'}${f.lowest_reserves?.length ? `\nLowest Infrastructure / Industry reserves: ${f.lowest_reserves.map(x => `${x.id} ${x.reserve_pct} %`).join(', ')}` : ''}`,
    `Next month's pool reserve by priority (this month's capacity × its priority ÷ the others' mean):\n${(f.next_month || []).map(x => `- ${x.id} (${x.name}): ${x.now} → ${x.next_month} (×${x.factor})`).join('\n') || '- all the same as this month'}`,
    `Open proposals: ${f.open_proposals.map(p => `${p.kind} “${p.title}”${p.path ? ` ${p.path}=${p.value}` : ''}`).join('; ') || 'none'}.`,
    `Changeable rules (path=value [bounds]): ${changeableRules(rules).map(r => `${r.path}=${r.value}${r.bounds ? ` [${r.bounds[0]}..${r.bounds[1]}]` : ''}`).join('; ')}.`,
  ].join('\n');
}

/** The 8B's raw proposal → a signable proposal body (checked by the fold's rules), or a text proposal saying why not. */
export function validateProposal(raw, { S, catalog }) {
  const problems = [];
  const clip = (x, n) => String(x ?? '').trim().slice(0, n);
  const title = clip(raw?.title, 100) || 'Proposal';
  let text = clip(raw?.text, 1200);
  let body = { kind: ['text', 'rule_change', 'monthly_package', 'capacity_increase'].includes(raw?.kind) ? raw.kind : 'text', title, vote_days: Number.isInteger(raw?.vote_days) && raw.vote_days >= 3 && raw.vote_days <= 60 ? raw.vote_days : S.rules.governance?.default_days || 14 };
  if (raw?.kind && body.kind !== raw.kind) problems.push(`kind ${raw.kind} → text`);
  if (body.kind === 'rule_change') {
    const rule = changeableRules(S.rules).find(r => r.path === raw.path);
    let value = raw.value;
    if (rule && typeof rule.value === 'number' && typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) value = Number(value);
    if (rule && typeof rule.value === 'boolean' && (value === 'true' || value === 'false')) value = value === 'true';
    Object.assign(body, { path: raw.path, value });
    if (rule && value === rule.value) problems.push(`${raw.path} is already ${value}`);
  }
  if (body.kind === 'capacity_increase') {
    const d = catalog.list().find(c => c.id === defId(raw?.def));
    if (d) body.def = { repo: d.repo, id: d.id }; else problems.push(`capacity_increase: ${raw?.def || 'no item'} is not in the catalog`);
  }
  if (body.kind === 'monthly_package') {
    const items = [];
    for (const x of Array.isArray(raw.items) ? raw.items.slice(0, 30) : []) {
      const d = catalog.list().find(c => c.id === defId(x?.def));
      if (!d) { problems.push(`dropped ${x?.def}: not in the catalog`); continue; }
      if (!Number.isInteger(x.units) || x.units < 1) { problems.push(`dropped ${d.id}: units must be whole`); continue; }
      items.push({ def: { repo: d.repo, id: d.id }, units: Math.min(1000, x.units), ...(x.obligation ? { obligation: true } : {}) });
    }
    body.items = items;
  }
  const why = proposalProblem(S, catalog, body);
  if (why) {
    // keep what the 8B proposed, in words, and say why it cannot be voted as it is
    problems.push(`${why} → kept as a text proposal`);
    const was = body.kind === 'capacity_increase' ? ` (proposed: raise the capacity of ${raw?.def || '—'})` : body.kind === 'rule_change' ? ` (proposed: ${body.path} = ${JSON.stringify(body.value)})` : body.kind === 'monthly_package' ? ` (proposed package: ${(body.items || []).map(i => `${i.def.id} ×${i.units}`).join(', ') || 'empty'})` : '';
    body = { kind: 'text', title, vote_days: body.vote_days };
    text = `${text}${was}`.slice(0, 1400);
  }
  if (text) body.text = text;
  return { body, problems };
}

/** No 8B: a text proposal from the strongest finding (the most wished item short of supply), or my own text. */
export function factsProposal(f, text = '') {
  const s = f.scarce[0];
  if (text) return { kind: 'text', title: String(text).split(/[.!?\n]/)[0].slice(0, 100) || 'Proposal', text: String(text).slice(0, 1200) + (s ? `\n\nThe ledger: ${s.name} is wished ${s.wished}× by ${s.wishers} members, offered ${s.offered}, the pool holds ${s.pool}.` : '') };
  const sh = (f.shortages || []).find(x => (f.priorities || []).some(p => p.id === x.id)) || f.shortages?.[0];
  if (sh) return { kind: 'capacity_increase', def: sh.id, title: `More capacity for ${sh.name}`, text: `${sh.name} runs short: ${sh.capacity} left after ${sh.used} were used in 30 days (a monthly reserve of ${sh.reserve_pct} %, under the 20 % line). Make it P1 so that members who can provide more of it are asked first.` };
  if (!s) return { kind: 'text', title: 'Review the monthly package', text: 'The market shows no clear shortage; let us review what the monthly package holds.' };
  return { kind: 'text', title: `More ${s.name} in ${f.region || 'the region'}`, text: `${s.name} is wished ${s.wished}× by ${s.wishers} members, but only ${s.offered} are offered and the pool holds ${s.pool}. Let members who can make or bring ${s.name} offer it, and let the pool take it for the monthly package.` };
}

export async function draftProposal({ S, person, catalog, text = '', cfg = null, fetchImpl, onText = null } = {}) {
  const t0 = Date.now();
  const facts = marketFacts(S, person);
  const base = { facts, ms: 0 };
  const fromFacts = (llmError) => {
    const { body, problems } = validateProposal(factsProposal(facts, text), { S, catalog });
    const analysis = [
      ...facts.scarce.slice(0, 3).map(x => `${x.name}: wished ${x.wished}× by ${x.wishers}, offered ${x.offered}, pool ${x.pool}`),
      ...(facts.package?.short?.length ? [`the pools are short of ${facts.package.short.join(', ')} for the monthly package`] : []),
      ...(facts.obligations.pct != null ? [`infrastructure obligations ${facts.obligations.pct} % done`] : []),
      ...facts.shortages.slice(0, 3).map(x => `${x.name} runs short: ${x.reserve_pct} % of its monthly reserve (${x.capacity} left, ${x.used} used)`),
      ...(facts.priorities.length ? [`first priorities: ${facts.priorities.slice(0, 4).map(p => `${p.name} ${p.marker}`).join(', ')}`] : []),
    ];
    return { ...base, source: 'facts', analysis, draft: body, why: 'from the ledger facts (the 8B was not asked or not reachable)', risks: [], needs: [], questions: [], problems, ms: Date.now() - t0, ...(llmError ? { llm_error: llmError } : {}) };
  };
  if (!cfg?.url) return fromFacts(cfg ? 'no 8B configured' : undefined);
  const user = `${factsText(facts, S.rules)}\n\nThe member's text: ${String(text || '').slice(0, 1500) || '(none: propose what the facts call for most)'}`;
  const r = await askJson(cfg, { system: SYSTEM, user, schema: PROPOSAL_SCHEMA, name: 'proposal_draft', maxTokens: 1500, onText, ...(fetchImpl ? { fetchImpl } : {}) });
  if (r.error) return fromFacts(`8B: ${r.error}`);
  const { body, problems } = validateProposal(r.json, { S, catalog });
  const list = (x, n, m) => (Array.isArray(x) ? x : []).map(s => String(s).trim().slice(0, m)).filter(Boolean).slice(0, n);
  return { ...base, source: '8b', via: r.via, analysis: list(r.json.analysis, 6, 240), draft: body, why: String(r.json.why || '').slice(0, 400),
    risks: list(r.json.risks, 4, 200), needs: list(r.json.needs, 5, 200), questions: list(r.json.questions, 4, 160), problems, ms: Date.now() - t0, ...(r.fell_back ? { fell_back: r.fell_back } : {}) };
}
