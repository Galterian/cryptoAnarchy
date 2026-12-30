// Local API + web UI (template: chaosD6 ui-server.mjs, but node:http only — no express — so it runs on the phone).
// Binds 127.0.0.1 by default: the API signs with the local person key, so it must not be reachable from outside.
//
//   GET  /api/me                 identity, my profile, my wallet view, suggestions
//   GET  /api/state              totals, pools, invariant, market values, counts, rejected/forks/gaps
//   GET  /api/person/:id         person view (balance, lots with flags, holdings, offers, ratings, notices)
//   GET  /api/market             open offers + market values + wishes
//   GET  /api/catalog[?repo=]    GSP definitions from the data repos
//   GET  /api/map                points, flows, heat grid, last location of each person
//   GET  /api/map.tmj            the same map as a Tiled JSON map (layers heat, flows, events, pools, persons)
//   GET  /api/histogram?by=day|week|month[&author=]
//   GET  /api/barter?for=&limit=&maxKm=   barter rings the matcher finds (for= a person: only rings with them)
//   GET  /api/proposals          proposals with live tallies
//   GET  /api/events?author=&limit=
//   GET  /api/peer/events?from=   GET /api/peer/people   POST /api/peer/events { events, player }   demo peers: the shared sandbox (verified, no forks)
//   POST /api/demo/advance { days | to: 'next_month' }   demo: let time pass (month close → the monthly package)
//   GET  /api/network            ledger branches / namespaces the peer reads, profile problems
//   POST /api/act      { type, body, other_parent?, loc?, author? }   sign + append my next event
//   POST /api/onboard  { name, region?, take? (a demo member's id / @handle, or 'new'), lat?, lon?, birth_year?, gender?, bio?, interests?, expertise? }  the first start (src/onboard.mjs),
//                      a job: demo → a member of my region taken over, or a new one with its whole history ≈ 5,000 gL; else my profile
//   GET  /api/onboard  { needed, job: { running, steps, result, error }, regions, people (the demo members free to take over) }
//   POST /api/profile  { handle, display_name, region, home, bio, offers_services, groups, birth_year, gender, interests, expertise }
//   POST /api/offer-draft { holding, units?, text?, current?, expendable?, no_llm? }   the 1.7B picks what to ask for my voucher (or, with
//     no holding and current.want, which of my vouchers to give for it); the units are made fair here
//   POST /api/proposal-draft { text?, no_llm? }   the 8B analyses the market and people's needs and drafts a governance
//        proposal (checked by the fold's proposal rules); without the 8B, the ledger facts and a text proposal
//   GET  /api/directions?repo=infrastructure|industry   the groups → directions (their branches): generic GSPs, the
//        known GSPs placed there, each with everyone's priority and mine (sign { type: priority, target, value 0..5 })
//   GET  /api/gsps                      the GSPs I see (mine, invitations, open ones I qualify for)
//   GET  /api/gsp/:id                   one GSP: people, phases, its branch document (gsp.json), the template vote
//   POST /api/gsp-branch { gsp, doc, base }   save the preparation document on the GSP's branch; when someone pushed
//        since `base`: { conflict, theirs, mine } and nothing is written (no merge)
//   GET  /api/chat?thread=gsp:<id>|dm:<a>|<b>   the messages (local + permanent ones from the ledger); marks them read
//   POST /api/chat { gsp | to, text, permanent? }   send (signed, over the live tiers); permanent → a gsp_note event
//   GET  /api/notifications             invitations and unread chats (New GSP);  POST /api/chat-filter { min_rating, min_gsps }
//   POST /api/ring-extend { legs, give: [{ holding, units }], want: [{ def, units }], station?, pack? }   a ring between others with me in
//     it too: its parties give me what I want, I give them my vouchers, the units fitted → { legs, balance, fair, body }
//   POST /api/ring-stock { legs }   what each other party of the ring holds free beyond it, their Expendable list first
//   POST /api/ring-draft { mode: suggest|help|balance, legs, give, want, text?, expendable?, no_llm? }   the 1.7B: 10 I might
//     need, what I want and give, or the uneven ring balanced (ring-draft.mjs)
//   POST /api/pack-draft { give: [{ holding, units }], want: [{ def, units }], with? }   my own packed deal (a barter with a
//        person, no station): the person who holds what I want, the 2-party ring body and its balance — post it as `ring`
//   GET  /api/pool-stock?pool=        the pool's provisioned goods, services, industry (machines anyone may use, their
//        hours) and obligations, each with its priority marker; obligations with their gL factor
//   POST /api/swap-draft { give: [{ holding, units }], text?, station?, pool?, no_llm? }   the station proposes my swap: the 1.7B
//        picks what the pool holds, the units keep it within the station tolerance (±5 %)
//   POST /api/assistant { text?, for? }   the 8B proposes barters (validated; the matcher answers when the 8B is away)
//   POST /api/project-plan { text, no_llm?, draft?, remarks? }   the 8B drafts a new project (validated; the template's plan when
//                                                it is away), or revises a draft by the remarks
//   POST /api/gsp-define { gsp: good|service, group, name, text?, infrastructure?: [{ name, text? }], no_llm? }   New GSP: the 8B
//        defines a new Good / Service (gL reference, unit, weight, size, how long it is good …), in its normal form
//   GET  /api/pool-priorities?pool=pool:<region>&as=   what the common pool should get made first: everyone's priority sets
//        (wish { def, units, pool, priority }) → the marker P1 … P5, how many set it, units a month, what the pool holds
//   GET  /api/llm                where the 8B is (local / OCI gate) and whether it answers /health
//   GET  /api/voucher/:holding   my signed voucher card { card, uri, qr } (src/voucher-card.mjs) — the QR code's text
//   GET  /api/voucher/:holding/qr.svg   the card as a QR code (share it: print, screenshot, show on the phone)
//   POST /api/voucher/verify { uri }    a scanned card: signature + what my own HashGraph says now
//   POST /api/swap/preview { give, want, pool?, station?, tolerance_pct?, days? }   what a swap would do (nothing signed)
//   POST /api/swap  { … the same }      sign + append it; with station: it waits, and the answer carries its QR code
//   GET  /api/swap/:hash[/qr.svg]       my swap and its QR code (for the station to scan)
//   POST /api/station/scan { uri, ack? }   station: verify a scanned swap or pick-up, take it in, preview; ack: true = exchange / hand out
//   POST /api/redeem { holding, units, station?, provider?, days? }   use a voucher: consumed / service received / pick-up
//        (with station: it waits; the answer carries the pick-up QR code — the same GET /api/swap/:hash[/qr.svg] serves it)
//   POST /api/pickup { holding, units, station, days? }   take a Good home from a station's shelf and keep it (pick-up QR)
//   GET  /api/delivery/:id[/qr.svg]     a delivery I owe (or receive) as a signed QR code: show it to the courier
//   POST /api/courier/scan { uri, status? }   courier / receiver: verify a scanned delivery; status picked_up | delivered signs it
//   GET  /api/voucher/:holding/tree     the provenance tree: the product, its inputs (produce), theirs …, each with its
//        timeline (who, when, where, km) and the Radicle file of every step (rad:<HashGraph>, ledger/persons/<id>, events/…)
//   GET  /api/event/:hash               one signed HashGraph event + where it lives in Radicle
//   GET  /api/voucher/:holding/trace    the voucher's whole chain, from register to burn, with the stations holding it
//   GET  /api/barter … also packs: packed deals (each party gives and gets a pack of several vouchers)
//   POST /api/sync     { push?: true }                                  Radicle fetch + publish my branches
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRingChains } from './economy.mjs';
import { poolPriorities, poolStock, ledgerCatalog, invariant, personView, poolsView, tally, voucherTrace, provenanceTree, supplyChain, projectPlanView, projectTemplates } from './economy.mjs';
import { eventPath } from './hashgraph-store.mjs';
import { radicleLinks, authorBranch, DATA_REPOS, repoKind } from './radicle-links.mjs';
import { points, flows, grid, histogram, whereIs, activity } from './stats.mjs';
import { suggestions } from './matcher.mjs';
import { toTmj } from './tmj.mjs';
import { findRings, findPacks, ringBody, packWith, extendRing, isRound } from './barter.mjs';
import { ringStock, draftRing } from './ring-draft.mjs';
import { gspBranch, gspVisible, openProblem, templateReady, gspsOf, GSP_KINDS } from './gsp.mjs';
import { loadDirections, partOf, DIRECTION_REPOS } from './directions.mjs';
import { priorityView, kindOf } from './economy.mjs';
import { DEMO_PREFIX } from './radicle-links.mjs';
import { loadGsp, saveGsp, saveGspVia } from './gsp-branch.mjs';
import { threadOf, dmThread } from './gsp-chat.mjs';
import { radAvailable, fetch as radFetch, publish as radPublish, storageDir, OCI_SEED } from './radicle.mjs';
import { propose } from './assistant.mjs';
import { planProject, stepsOf } from './project-plan.mjs';
import { defineGsp, groupsOf, normDefine, fairOf } from './gsp-define.mjs';
import { suitedObligations } from './obligations.mjs';
import { draftOffer } from './offer-draft.mjs';
import { draftSwap } from './swap-draft.mjs';
import { draftProposal } from './proposal-draft.mjs';
import { changeableRules, officerScore, officerRoles, capacityStats, capacityPlan } from './economy.mjs';
import { plannedTree, normRecipe, availableIn } from './project-tree.mjs';
import { hashgraphShare, pieceGraph, voucherBoxes, voucherActivity, eventVouchers } from './hashgraph-share.mjs';

// The stations: whoever acks swaps and pick-ups, with their home (to pick the one I am at). → [{ id, name, region, lat, lon, acks }]
function stationsList(events, profiles) {
  const n = new Map();
  for (const e of events) if (e.type === 'station_ack' || e.type === 'station_stock') n.set(e.author, (n.get(e.author) || 0) + (e.type === 'station_ack' ? 1 : 0));   // a shelf with stock is a station too
  return [...n].map(([id, acks]) => { const p = profiles.get(id); return { id, name: p?.display_name || p?.handle || id.slice(0, 10), region: p?.region || null, lat: p?.home?.lat ?? null, lon: p?.home?.lon ?? null, acks }; })
    .sort((a, b) => b.acks - a.acks);
}
import { llmConfig, llmHealth } from './llm.mjs';
import { voucherQr, verifyCard, decodeSwap, swapQr, deliveryQr, verifyDelivery } from './voucher-card.mjs';
import { verifyEvent, eventHash } from './events.mjs';
import { versionBelow, gwEcosystems } from './economy.mjs';   // the rules: mine vs the network's (appVersion)

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

const plain = (x) => JSON.parse(JSON.stringify(x, (k, v) => (v instanceof Map ? Object.fromEntries(v) : v instanceof Set ? [...v] : v)));

export function views(node) {
  const st = () => node.state();
  // the pool a priorities / stock request is about: the one asked, else my region's; and every pool that holds or wants something
  const poolOf = (q) => {
    const { S } = st(), me = q.as || node.selfId?.() || node.identity.id;
    const region = S.persons.get(me)?.region || personView(S, me)?.region || 'global', pool = /^pool:[A-Za-z0-9-]{1,40}$/.test(q.pool || '') ? q.pool : `pool:${region}`;
    const pools = [...new Set([pool, ...(S.pool_wishes?.keys() || []), ...[...S.holdings.values()].flatMap(h => [...h.owners.keys()].filter(o => o.startsWith('pool:')))])].sort();
    return { S, me, pool, pools, c: ledgerCatalog(node.catalog(), S) };
  };
  const nameOf = (id) => shown(st().profiles.get(id)) || String(id).slice(0, 10);
  // where a GSP's branch lives: the data repo's checkout (a desktop; the demo's too, as demo-<id>); else this device's
  // Radicle storage (the phone's own node, chaosD6's way: it fetches the followed namespaces and writes its own); else
  // (the demo on a phone: nothing of the demo goes into the phone's namespace) the node's home
  const gspDir = (repo) => {
    const real = node.root && path.join(node.root, DATA_REPOS[repo]), rid = RIDS[DATA_REPOS[repo]] || null;
    if (real && fs.existsSync(path.join(real, '.git'))) return { dir: real, via: 'checkout', rid };
    if (!node.demo && rid) return { dir: storageDir(rid), via: 'node', rid };
    return { dir: path.join(node.home, 'gsp-branches', DATA_REPOS[repo]), via: 'home', rid };
  };
  const storageOfRepo = (repo) => (RIDS[DATA_REPOS[repo]] ? storageDir(RIDS[DATA_REPOS[repo]]) : '');
  // a demo GSP's branch is demo-<its branch> in the real repo (user 2026-12-13: "move them to the real branches but with
  // \"demo-\" prefix"), so the demo never writes a real GSP's branch
  // ("the real branch path /<group>/<direction>/demo-<GSP>. When browsing and managing them the demo- prefix will never be
  // visible"): name = the git branch, shown = what the app shows
  const branchOf = (g) => gspBranch(g, node.demo ? DEMO_PREFIX : '');
  // a new GSP's direction (its branch path): the Industry direction its group (category) lands in, unless it names one
  const directionFor = (body) => {
    if (!body || body.direction || !GSP_KINDS[body.kind] || typeof body.group !== 'string' || !node.root) return body;
    const cat = `${GSP_KINDS[body.kind]}/${body.group.trim().toLowerCase().replace(/[\s-]+/g, '_')}`;
    const doc = loadDirections(node.root, 'industry', { storage: storageOfRepo('industry') }).docs.find(d => (d.categories || []).includes(cat));
    return doc ? { ...body, direction: `${doc.group}/${doc.direction}` } : body;
  };
  const myFilter = (profiles, me) => ((me === node.identity.id ? node.myProfile?.() : null) || profiles.get(me))?.chat_filter || null;
  /** '' when `sender` may message the owner of `profile` (its chat_filter), else who may. */
  const chatFilterProblem = (S, profile, sender) => {
    const f = profile?.chat_filter;
    if (!f) return '';
    if (f.min_rating && S.ratings.score(sender) < f.min_rating) return `people with a rating of ${f.min_rating} or more`;
    if (f.min_gsps && gspsOf(S, sender) < f.min_gsps) return `people in ${f.min_gsps} or more GSPs`;
    return '';
  };
  const gspSummary = (S, g, me, why) => {
    const th = `gsp:${g.id}`, seen = node.chat.seenAt(me, th);
    const unread = g.people.has(me) ? [...node.chat.list(th), ...g.notes].filter(m => m.from !== me && m.at > seen).length : 0;
    return { id: g.id, kind: g.kind, repo: g.repo, group: g.group, title: g.title, summary: g.text.slice(0, 200), phase: g.phase, at: g.at, by: g.by, by_name: nameOf(g.by),
      people: [...g.people].map(([id, p]) => ({ id, name: nameOf(id), status: p.status, ...(p.role ? { role: p.role } : {}) })), mine: g.people.get(me)?.status || null, creator: g.by === me,
      open: g.open, ...(g.open && !g.people.has(me) ? { eligible: !why, why_not: why || null } : {}), branch: branchOf(g).shown, direction: g.direction, made: g.made, saved: g.saved, def_id: g.def_id, unread };
  };
  return {
    me() {
      const { S, events, profiles } = st();
      const me = node.selfId?.() || node.identity.id;
      return { id: me, node_id: node.identity.id, demo: !!node.demo, can_play: !!node.canPlay, onboard: !!node.needsOnboard?.(), claim: node.claim?.() ? (({ profile, ...c }) => c)(node.claim()) : null, host: node.demo ? !!node.answers : undefined, players: node.players, profile: me === node.identity.id ? node.myProfile() : profiles.get(me) || null, wallet: plain(personView(S, me)), suggestions: suggestions(S, me, { where: whereIs(events, profiles) }), rules: S.rules,
        // the community obligations that suit my profile (expertise, interests, age)
        suited_obligations: suitedObligations({ profile: me === node.identity.id ? node.myProfile() : profiles.get(me), catalog: node.catalog(), year: S.as_of ? new Date(S.as_of).getUTCFullYear() : new Date().getUTCFullYear() }) };
    },
    state() {
      const { S, events, sources, profiles } = st();
      return plain({
        as_of: S.as_of, totals: S.totals, pools: poolsView(S), invariant: invariant(S),
        persons: S.persons.size, members: [...S.persons.values()].filter(p => p.start_paid && !p.left).length,
        holdings: S.holdings.size, open_offers: [...S.offers.values()].filter(o => o.open && o.expires_at >= S.as_of).length, trades: S.trades.size, events: events.length,
        market: [...S.market.values()].map(m => ({ id: m.id, gsp: m.gsp, value: m.value, history: m.history.slice(-12) })),
        rejected: S.rejected.slice(-50), forks: S.forks, gaps: S.gaps, sources: sources.length, mandates: S.mandates, officers: S.officers,
        // every officer's term: the mandate, the feedback (stars → %), who rated it; the messages to officers (public notes)
        officer_terms: [...S.rules.governance.genesis_officers.map(p => ({ id: `genesis:${p}`, role: 'genesis_officer', person: p, region: 'global', genesis: true, mandate: S.rules.governance.officers?.mandates?.genesis_officer || '' })),
          ...S.officers.map(o => ({ id: o.proposal, ...o }))].map(t => ({ ...t, name: shown(profiles.get(t.person)) || t.person.slice(0, 12), feedback: officerScore(S, t.id),
          ratings: [...(S.officer_feedback?.get(t.id) || new Map())].map(([who, x]) => ({ who, name: shown(profiles.get(who)) || who.slice(0, 12), ...x })) })),
        officer_notes: (S.notes || []).filter(n => n.officer).slice(-300).map(n => ({ ...n, from_name: shown(profiles.get(n.from)) || n.from.slice(0, 12), to_name: shown(profiles.get(n.to)) || n.to.slice(0, 12), about_name: S.holdings.get(n.about)?.title || null })),
        officer_feedback_rules: S.rules.governance.officers?.feedback || null,
        // every kind of elected officer: the built-in ones and the ones the members made (officer_election with new_role)
        officer_roles: officerRoles(S),
        // disputes and their juries (exception-only officers: user 2026-12-16): open first, each juror's verdict
        disputes: [...(S.disputes?.values() || [])].sort((x, y) => ((x.status === 'open') === (y.status === 'open') ? (x.at < y.at ? 1 : -1) : x.status === 'open' ? -1 : 1)).slice(0, 100).map(d => {
          const nm = (id) => (id === 'ledger' ? 'the ledger' : shown(profiles.get(id)) || String(id).slice(0, 12));
          const h = S.holdings.get(d.about);
          return { id: d.id, by: d.by, by_name: nm(d.by), about: d.about, about_name: h ? h.title || h.def?.name : null, accused: h?.author || null, accused_name: h ? nm(h.author) : null, claim: d.claim, evidence: d.evidence, region: d.region, at: d.at, status: d.status,
            jury: (d.jury || []).map(id => ({ id, name: nm(id), spoke: !!(d.verdicts || []).some(v => v.officer === id) })), quorum: d.quorum ?? 1, genesis: !!d.genesis,
            verdicts: (d.verdicts || []).map(v => ({ ...v, name: nm(v.officer) })), verdict: d.verdict || null };
        }),
        currency: S.rules.currency,
        stations: stationsList(events, profiles),
        infra_requests: (S.infra_requests || []).slice(-50),   // machines new GSP need: the global pool sponsors them
      });
    },
    person(id) { return plain(personView(st().S, id)); },
    market() {
      const { S, profiles } = st();
      const name = (id) => shown(profiles.get(id)) || profiles.get(id)?.name || id.slice(0, 12);
      return plain({
        offers: [...S.offers.values()].filter(o => o.open && o.expires_at >= S.as_of).map(o => ({ ...o, seller_name: name(o.seller), title: S.holdings.get(o.holding)?.title, value: S.market.get(o.def)?.value, made_of: S.holdings.get(o.holding)?.made_from?.length || 0, project: S.holdings.get(o.holding)?.gsp === 'promise' })),
        values: [...S.market.values()].map(m => ({ id: m.id, gsp: m.gsp, value: m.value })),
        wishes: [...S.wishes].flatMap(([who, wl]) => [...wl.values()].map(w => ({ ...w, who, who_name: name(who) }))),
      });
    },
    poolPriorities(q = {}) {
      const { S, me, pool, pools, c } = poolOf(q);
      return plain({ pool, pools, items: poolPriorities(S, c, pool, me).map(x => ({ ...x, group: c.group(c.resolve({ repo: x.repo, id: x.def }) || { repo: x.repo }) })) });
    },
    // the pool's provisioned Goods, Services, Industry (machines anyone may use) and obligations (user 2026-12-12)
    poolStock(q = {}) {
      const { S, me, pool, pools, c } = poolOf(q);
      // next month's pool reserve (user 2026-12-18): what the pool holds × the item's priority ÷ the others' mean (capacityPlan)
      const plans = capacityPlan(S), r = poolStock(S, c, pool, me), g = (x) => { const p = plans.get(`${x.repo}/${x.def}`), f = x.kind === 'obligation' ? 1 : p?.factor ?? 1;
        return { ...x, group: c.group(c.resolve({ repo: x.repo, id: x.def }) || { repo: x.repo }), next_month: Math.round(x.units * f), plan_factor: f, plan_mean: p?.others_mean ?? null }; };
      return plain({ pool, pools, good: r.good.map(g), service: r.service.map(g), industry: r.industry.map(g), obligation: r.obligation.map(g) });
    },
    // ---- GSPs (user 2026-12-12): draft → preparation (its Radicle branch, a chat, open to people who meet requirements)
    // → started (only its people see it) → finished; saved as a template once enough is made and all its people agree
    gspList(q = {}) {
      const { S } = st(), me = q.as || node.selfId?.() || node.identity.id;
      const out = [];
      for (const g of S.gsps?.values() || []) {
        const why = g.open ? openProblem(S, g, me, S.ratings.score(me)) : 'not open';
        if (gspVisible(g, me, !why)) out.push(gspSummary(S, g, me, why));
      }
      const order = { pending: 0, involved: 1 };
      return plain(out.sort((a, b) => (order[a.mine] ?? 2) - (order[b.mine] ?? 2) || (a.at < b.at ? 1 : -1)));
    },
    gsp(id, q = {}) {
      const { S } = st(), me = q.as || node.selfId?.() || node.identity.id, g = S.gsps?.get(id);
      if (!g) throw Object.assign(new Error(`no such GSP ${id}`), { status: 404 });
      const why = g.open ? openProblem(S, g, me, S.ratings.score(me)) : 'not open';
      if (!gspVisible(g, me, !why)) throw Object.assign(new Error('only its people see this GSP now'), { status: 403 });
      const br = branchOf(g), { dir } = gspDir(br.repo), doc = dir ? loadGsp(dir, br.name) : { head: null, doc: null };
      const def = g.def_id ? S.new_defs?.get(`${g.repo}/${g.def_id}`) : null;
      const tp = [...S.proposals.values()].filter(p => p.kind === 'gsp_template' && p.body.gsp === g.id).sort((a, b) => (a.at < b.at ? 1 : -1))[0] || null;
      return plain({ ...gspSummary(S, g, me, why), text: g.text, phases: g.phases, define: def?.raw || null, template_of: g.template, branch: { repo: br.repo, name: br.shown, ...doc, from: undefined },
        template_ready: templateReady(S, g), template_units: S.rules.gsp?.template_units ?? 10,
        template_vote: tp ? { id: tp.id, status: tp.status, by: tp.author, votes: [...tp.votes].map(([v, x]) => ({ id: v, name: nameOf(v), value: x.value })) } : null,
        made_list: g.holdings.map(h => S.holdings.get(h)).filter(Boolean).map(h => ({ id: h.id, by: h.author, name: nameOf(h.author), units: h.units, at: h.at })) });
    },
    // the preparation document on the GSP's branch: saved only when nobody pushed since I opened it (no merge)
    async gspSave(b) {
      const { S } = st(), me = b.as || node.selfId?.() || node.identity.id, g = S.gsps?.get(b.gsp);
      if (!g) throw Object.assign(new Error('no such GSP'), { status: 404 });
      if (!g.people.has(me) || g.people.get(me).status !== 'involved') return { error: 'only its people edit the GSP' };
      if (g.phase !== 'preparation' && !(g.phase === 'draft' && g.by === me)) return { error: `the GSP is ${g.phase}: it is edited in preparation` };
      const d = b.doc || {}, t = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
      const doc = { id: g.id, kind: g.kind, group: g.group, title: g.title, description: t(d.description, 4000),
        supply_chain: (Array.isArray(d.supply_chain) ? d.supply_chain : []).slice(0, 40).map(x => ({ what: t(x?.what, 120), units: Number(x?.units) > 0 ? Math.round(Number(x.units) * 1000) / 1000 : 1, ...(t(x?.from, 80) ? { from: t(x.from, 80) } : {}) })).filter(x => x.what),
        prerequisites: (Array.isArray(d.prerequisites) ? d.prerequisites : []).slice(0, 30).map(x => t(x, 200)).filter(Boolean),
        participants: [...g.people].map(([id, p]) => ({ id, status: p.status, ...(p.role ? { role: p.role } : {}) })) };
      const br = branchOf(g), where = gspDir(br.repo), dir = where.dir;
      if (where.via === 'node') {   // the phone: through its own Radicle node
        const bridge = node.radicle?.bridge;
        if (!(bridge?.features || []).includes('append')) return { error: 'this device’s Radicle node is not running: the GSP’s branch is written by it' };
        const r = await saveGspVia(bridge, { rid: where.rid, storage: () => storageDir(where.rid), branch: br.name, doc, base: b.base || null, by: nameOf(me), seed: OCI_SEED });
        return plain({ ...r, from: undefined, branch: br.shown });
      }
      const real = !node.demo && radAvailable();
      const r = saveGsp(dir, br.name, doc, { base: b.base || null, by: nameOf(me), ...(real ? { fetch: radFetch, publish: radPublish } : {}) });
      return plain({ ...r, from: undefined, branch: br.shown, ...(r.conflict ? {} : { pushed: real ? r.pushed : node.demo ? `in ${DATA_REPOS[br.repo]} (the demo: published with the demo people)` : 'kept on this node (no Radicle here: not pushed)' }) });
    },
    // chat: a GSP's people (preparation on) or a person; permanent = on the ledger (gsp_note)
    chatPost(b) {
      const { S, profiles } = st(), me = b.as || node.selfId?.() || node.identity.id;
      const text = String(b.text || '').trim();
      if (!text) return { error: 'write something' };
      if (b.gsp) {
        const g = S.gsps?.get(b.gsp);
        if (!g || !g.people.has(me)) return { error: 'only its people write in a GSP' };
        if (g.phase === 'draft') return { error: 'the chat opens in preparation' };
      } else {
        if (!b.to || b.to === me || !S.persons.has(b.to)) return { error: 'to whom?' };
        const why = chatFilterProblem(S, profiles.get(b.to), me);
        if (why) return { error: `${nameOf(b.to)} takes messages only from ${why}` };
      }
      if (b.permanent) {
        const r = node.act('gsp_note', { text, ...(b.gsp ? { gsp: b.gsp } : { to: b.to }) });
        return plain({ applied: r.applied, why: r.why, permanent: true, ...(r.sandbox ? { sandbox: true } : {}) });
      }
      const m = node.signChat({ ...(b.gsp ? { gsp: b.gsp } : { to: b.to }), text });
      node.chat.add(m);
      node.live?.()?.sendChat?.(m);
      node.chat.markSeen(me, threadOf(m), m.at);
      return plain({ sent: true, message: m });
    },
    chat(q = {}) {
      const { S, profiles } = st(), me = q.as || node.selfId?.() || node.identity.id;
      const thread = String(q.thread || '');
      let list;
      if (thread.startsWith('gsp:')) {
        const g = S.gsps?.get(thread.slice(4));
        if (!g || !g.people.has(me)) throw Object.assign(new Error('only its people read a GSP chat'), { status: 403 });
        list = [...node.chat.list(thread), ...g.notes.map(n => ({ ...n, permanent: true }))];
      } else if (thread.startsWith('dm:')) {
        const [a, b2] = thread.slice(3).split('|');
        if (me !== a && me !== b2) throw Object.assign(new Error('not your conversation'), { status: 403 });
        const other = me === a ? b2 : a, f = myFilter(profiles, me);
        list = [...node.chat.list(thread), ...(S.notes || []).filter(n => (n.from === me && n.to === other) || (n.from === other && n.to === me)).map(n => ({ ...n, permanent: true }))]
          .filter(m => m.from === me || !chatFilterProblem(S, { chat_filter: f }, m.from));
      } else throw Object.assign(new Error('thread is gsp:<id> or dm:<a>|<b>'), { status: 400 });
      list.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
      const last = list.at(-1)?.at;
      if (last && !q.peek) node.chat.markSeen(me, thread, last);
      return plain({ thread, messages: list.map(m => ({ from: m.from, name: nameOf(m.from), text: m.text, at: m.at, mine: m.from === me, ...(m.permanent ? { permanent: true } : {}) })) });
    },
    // what waits for me in New GSP: invitations, and the chats with something I have not read
    notifications(q = {}) {
      const { S, profiles } = st(), me = q.as || node.selfId?.() || node.identity.id, f = myFilter(profiles, me);
      const invites = [...(S.gsps?.values() || [])].filter(g => g.people.get(me)?.status === 'pending').map(g => ({ gsp: g.id, title: g.title, kind: g.kind, by: g.by, name: nameOf(g.by), at: g.people.get(me).at }));
      const threads = new Map();
      const note = (thread, title, m, extra = {}) => {
        const t = threads.get(thread) || threads.set(thread, { thread, title, unread: 0, last: '', ...extra }).get(thread);
        if (m.at > t.last) t.last = m.at;
        if (m.from !== me && m.at > node.chat.seenAt(me, thread)) t.unread++;
      };
      for (const g of S.gsps?.values() || []) {
        if (!g.people.has(me) || g.phase === 'draft') continue;
        const th = `gsp:${g.id}`;
        threads.set(th, { thread: th, title: g.title, gsp: g.id, unread: 0, last: '' });
        for (const m of [...node.chat.list(th), ...g.notes]) note(th, g.title, m, { gsp: g.id });
      }
      const dms = [...node.chat.all().filter(m => m.to && (m.to === me || m.from === me)), ...(S.notes || []).filter(n => n.to === me || n.from === me)];
      for (const m of dms) {
        const other = m.from === me ? m.to : m.from;
        if (m.from !== me && chatFilterProblem(S, { chat_filter: f }, m.from)) continue;   // my filter: not shown
        note(dmThread(me, other), nameOf(other), m, { with: other });
      }
      const list = [...threads.values()].filter(t => t.last || t.gsp).sort((a, b) => b.unread - a.unread || (a.last < b.last ? 1 : -1));
      // Governance's own badge (user 2026-12-16: the triggered votes "visible as Governance notification (like the one for
      // New GSP)"): the votes the ledger opened by itself (a capacity shortage, an officer under 50 %) I have not voted on
      // (an election for an empty office: only my region's)
      const myRegion = S.persons.get(me)?.region || profiles.get(me)?.region || null;
      const gov = [...S.proposals.values()].filter(p => p.status === 'open' && p.author === 'ledger' && !p.votes.has(me) && !(p.kind === 'officer_recall' && p.body?.person === me) && !(p.body?.vacancy && p.region !== myRegion))
        .map(p => ({ id: p.id, kind: p.kind, title: p.body?.title || p.kind, target: p.target || null, side: p.kind === 'capacity_increase' ? (String(p.target).startsWith('def:infrastructure/') ? 'infrastructure' : 'industry') : 'officers', closes_at: p.closes_at }));
      return plain({ invites, threads: list, total: invites.length + list.reduce((a, t) => a + t.unread, 0), filter: f || null, governance: { votes: gov, total: gov.length } });
    },
    // who may message me (user 2026-12-13: "Anyone can contact you in chat unless you put a filter of rating of …,
    // participants of GSP in number, …"): kept in my signed profile
    chatFilter(b) {
      const n = (x, max) => (x === undefined || x === null || x === '' ? 0 : Number(x));
      const f = { min_rating: n(b.min_rating), min_gsps: n(b.min_gsps) };
      if (!(f.min_rating >= 0 && f.min_rating <= 100 && Number.isInteger(f.min_gsps) && f.min_gsps >= 0 && f.min_gsps <= 200)) return { error: 'min_rating 0..100, min_gsps 0..200' };
      const p = node.saveMyProfile({ chat_filter: f.min_rating || f.min_gsps ? f : null });
      return plain({ saved: true, filter: p.chat_filter || null });
    },
    // ---- the Infrastructure and Industry directions (user 2026-12-13): their groups, directions, generic GSPs and the
    // known GSPs placed in them (their branches), each with everyone's priority and mine (the priority symbols)
    directionFor,
    directions(q = {}) {
      const { S } = st(), me = q.as || node.selfId?.() || node.identity.id, c = ledgerCatalog(node.catalog(), S);
      const repo = q.repo === 'industry' ? 'industry' : 'infrastructure', side = (r) => (r === 'infrastructure' ? 'infrastructure' : 'industry');
      const { docs, source } = node.root ? loadDirections(node.root, repo, { storage: storageOfRepo(repo) }) : { docs: [], source: 'none' };
      const pv = (t) => priorityView(S, t, me);
      const KIND = { promise: 'project' };
      // each item's capacity (units), used in the window, monthly reserve % (user 2026-12-16: sorted by them)
      // and next month's capacity by its priority against the mean of the others' (user 2026-12-18)
      const caps = capacityStats(S), plans = capacityPlan(S), capOf = (repo, id) => { const x = caps.get(`${repo}/${id}`), p = plans.get(`${repo}/${id}`);
        return x ? { capacity: x.capacity, used: x.used, reserve_pct: x.reserve_pct, plan: p.plan, plan_factor: p.factor, plan_mean: p.others_mean } : {}; };
      const defItem = (d) => {
        const target = `def:${d.repo}/${d.id}`, g = d.defined?.gsp ? S.gsps?.get(d.defined.gsp) : null;
        return { target, repo: d.repo, id: d.id, name: d.name, kind: KIND[d.gsp] || kindOf(d), unit: d.unit, value: S.market.get(d.id)?.value ?? d.ref_value ?? null,
          ...(d.defined ? { ledger: true } : {}), ...(g ? { gsp_phase: g.phase } : {}), prio: pv(target), ...capOf(d.repo, d.id) };
      };
      const placed = new Set(), byCat = new Map();
      const dirs = docs.map(doc => {
        for (const x of doc.gsps || []) placed.add(`${x.repo}/${x.id}`);
        for (const k of doc.categories || []) byCat.set(k, doc);
        return { doc, extra: [] };
      });
      const cell = new Map(dirs.map(x => [x.doc, x]));
      const unplaced = [];
      for (const d of c.list()) {
        if (side(d.repo) !== repo || placed.has(`${d.repo}/${d.id}`)) continue;
        const doc = byCat.get(`${d.repo}/${d.category}`);
        (doc ? cell.get(doc).extra : unplaced).push(defItem(d));
      }
      for (const g of S.gsps?.values() || []) {   // a GSP without a definition (a project, a machine): by its group
        if (g.def_id || side(g.repo) !== repo) continue;
        const target = `gsp:${g.repo}/${g.id}`, doc = byCat.get(`${g.repo}/${String(g.group).toLowerCase()}`);
        const it = { target, repo: g.repo, id: g.id, name: g.title, kind: g.kind, gsp_phase: g.phase, prio: pv(target) };
        (doc ? cell.get(doc).extra : unplaced).push(it);
      }
      const groups = new Map();
      for (const { doc, extra } of dirs.sort((a, b) => (a.doc.order ?? 1e9) - (b.doc.order ?? 1e9) || (a.doc.branch < b.doc.branch ? -1 : 1))) {
        const gp = partOf(doc.group), dp = partOf(doc.direction);
        const G = groups.get(doc.group) || groups.set(doc.group, { group: doc.group, target: `group:${repo}/${gp}`, prio: pv(`group:${repo}/${gp}`), directions: [] }).get(doc.group);
        const gen = (x) => ({ ...x, target: x.id, prio: pv(x.id) });
        const gsps = [...(doc.gsps || []).map(x => c.resolve({ repo: x.repo, id: x.id })).filter(Boolean).map(defItem), ...extra];
        G.directions.push({ direction: doc.direction, target: `direction:${repo}/${gp}/${dp}`, prio: pv(`direction:${repo}/${gp}/${dp}`), branch: doc.branch, head: doc.head || null,
          ...(repo === 'infrastructure' ? { built: (doc.built || []).map(gen) } : { machines: (doc.machines || []).map(gen) }), generic: (doc.generic || []).map(gen), gsps });
      }
      // the capacity votes of this side (the ledger opens them for a shortage): open first, then the last closed ones
      const votes = [...S.proposals.values()].filter(p => p.kind === 'capacity_increase' && side(String(p.target || '').split(':')[1]?.split('/')[0] || '') === repo)
        .sort((a, b) => ((a.status === 'open') === (b.status === 'open') ? (a.at < b.at ? 1 : -1) : a.status === 'open' ? -1 : 1)).slice(0, 20)
        .map(p => ({ id: p.id, status: p.status, title: p.body?.title, name: p.body?.name, target: p.target, auto: !!p.body?.auto, author: p.author, at: p.at, closes_at: p.closes_at, reserve_pct: p.body?.reserve_pct ?? null,
          capacity: p.body?.capacity ?? null, used: p.body?.used ?? null, votes: p.votes.size, mine: p.votes.get(me)?.value ?? null }));
      return plain({ repo, source, groups: [...groups.values()], unplaced, votes, window_days: S.rules.governance?.capacity?.window_days ?? 30, reserve_below_pct: S.rules.governance?.capacity?.reserve_below_pct ?? 20 });
    },
    // each definition's place too (user 2026-12-15: the vouchers sorted by group and direction): 'Group / Direction' of the
    // direction branch that lists it, else the one its category lands in (as GET /api/directions places it)
    catalog(repo) {
      const c = ledgerCatalog(node.catalog(), st().S), placed = new Map(), byCat = new Map();
      for (const r of DIRECTION_REPOS) for (const doc of node.root ? loadDirections(node.root, r, { storage: storageOfRepo(r) }).docs : []) {
        const at = `${doc.group} / ${doc.direction}`;
        for (const x of doc.gsps || []) placed.set(`${x.repo}/${x.id}`, at);
        for (const k of doc.categories || []) byCat.set(k, at);
      }
      return c.list(repo || undefined).map(d => { const place = placed.get(`${d.repo}/${d.id}`) || byCat.get(`${d.repo}/${d.category}`);
        return { ...d, raw: d.raw, group: c.group(d), ...(place ? { place } : {}), ...(d.defined ? { defined: d.defined } : {}) }; });
    },
    // New GSP: the 8B defines a new Good / Service from its group, title, description and the machines it needs
    async gspDefine(b, onText = null) {
      const { S } = st(), c = ledgerCatalog(node.catalog(), S), gsp = b.gsp === 'service' ? 'service' : 'good';
      if (b.define && typeof b.define === 'object') {   // edited on the page: its normal form and fair line, before it is signed
        const { define, problems } = normDefine({ ...b.define, gsp }, { gsp, catalog: c, by: b.as || node.selfId?.() || node.identity.id });
        return plain({ source: 'check', define, fair: define ? fairOf(define, c) : null, problems, groups: groupsOf(c, gsp), ms: 0 });
      }
      const infra = (Array.isArray(b.infrastructure) ? b.infrastructure : []).slice(0, 8).map(x => ({ name: String(x?.name || '').slice(0, 80), text: String(x?.text || '').slice(0, 200) })).filter(x => x.name.trim());
      const r = await defineGsp({ S, catalog: c, gsp, group: String(b.group || 'other').slice(0, 30), name: String(b.name || '').slice(0, 80), text: String(b.text || '').slice(0, 2000), infrastructure: infra,
        template: b.template && typeof b.template === 'object' ? { repo: String(b.template.repo || ''), id: String(b.template.id || '') } : null,
        by: b.as || node.selfId?.() || node.identity.id, cfg: b.no_llm ? null : llmConfig(node.home), onText });
      return plain({ ...r, groups: groupsOf(c, gsp) });
    },
    // the regional HashGraph each one holds (src/hashgraph-share.mjs): my share, everybody's in the region, the trades as boxes
    hashgraph(q = {}) {
      const { S, events, profiles } = st();
      const id = q.for || node.selfId?.() || node.identity.id, share = hashgraphShare({ S, events, profiles }, id);
      const region = q.region || share.region;
      const people = [...S.persons.keys()].filter(p => (S.persons.get(p)?.region || profiles.get(p)?.region || 'global') === region)
        .map(p => ({ id: p, name: shown(profiles.get(p)) || p.slice(0, 12), ...hashgraphShare({ S, events, profiles }, p) })).sort((a, b) => b.pct - a.pct);
      // what this node really keeps on its drive (src/hashgraph-piece.mjs, ca serve): only for its own person
      const piece = node.piece && id === (node.selfId?.() || node.identity.id) ? { ...node.piece.status(), radicle_node: node.radicle?.status() || null } : null;
      const names = (x) => shown(profiles.get(x)) || String(x).slice(0, 10);
      const graph = pieceGraph({ S, events, profiles }, id, { limit: Math.min(Number(q.graph) || 160, 600), names, catalog: node.catalog() });
      const wallets = voucherBoxes({ S, events, profiles }, id, { catalog: node.catalog(), names });
      return plain({ for: id, share, region, people, piece, graph, wallets });
    },
    /** a person's vouchers with activity in a month (the HashGraph tab's modals) */
    hashgraphVouchers(q = {}) {
      const { S, events, profiles } = st();
      const names = (x) => shown(profiles.get(x)) || (String(x).startsWith('pool:') ? x : String(x).slice(0, 10));
      if (q.event) return plain(eventVouchers({ S, events, profiles }, String(q.event), { catalog: node.catalog(), names }));
      const who = q.who || node.selfId?.() || node.identity.id;
      return plain(voucherActivity({ S, events, profiles }, who, { month: q.month || null, catalog: node.catalog(), names: (x) => shown(profiles.get(x)) || String(x).slice(0, 10) }));
    },
    map() {
      const { S, events, profiles } = st();
      const pts = points(events, S);
      const where = whereIs(events, profiles);
      return plain({ points: pts, flows: flows(events, S, profiles), grid: grid(pts), persons: [...where].map(([id, w]) => ({ id, name: shown(profiles.get(id)) || id.slice(0, 12), ...w, balance: personView(S, id).balance })) });
    },
    tmj(q) { const { S, events, profiles } = st(); return toTmj({ S, events, profiles }, { ppd: Number(q.ppd) || 2000 }); },
    histogram(q) { const { S, events } = st(); return histogram(events, S, { by: q.by || 'day', author: q.author || undefined }); },
    barter(q) {
      const { S, events, profiles } = st();
      const where = whereIs(events, profiles);
      const name = (id) => shown(profiles.get(id)) || id.slice(0, 12);
      const rings = findRings(S, { focus: q.for || null, where, maxKm: Number(q.maxKm) || Infinity, limit: Math.min(Number(q.limit) || 20, 100) });
      const lim = Math.min(Number(q.limit) || 20, 100), found = findPacks(S, { focus: q.for || null, limit: lim * 3 });
      // a round deal of 3+ sides (each barters with its 2 neighbours) is a ring (barter.mjs isRound); each list up to the limit
      const packs = found.filter(p => !p.round).slice(0, lim), round = found.filter(p => p.round).slice(0, lim);
      return plain({ settlement: S.rules.trade?.settlement || 'lions', rings: [...rings, ...round].map(r => ({ ...r, names: r.parties.map(name), body: ringBody(r) })),
        packs: packs.map(r => ({ ...r, names: r.parties.map(name), body: ringBody(r) })),
        open: [...(S.rings?.values() || [])].filter(r => r.status === 'open' && r.expires_at >= S.as_of).slice(-50).map(r => ({ ...r, round: isRound(r.legs) })),   // a posted packed deal is extended as one
        // open rings: ring offers waiting for the one who closes them (user 2026-12-09)
        chains: openRingChains(S).map(c => ({ ...c, offers: c.offers.map(o => ({ ...o, name: name(o.seller) })) })),
        closed: [...(S.rings?.values() || [])].filter(r => r.auto).slice(-10).reverse().map(r => ({ ...r, names: r.parties.map(name), closer_name: name(r.closer) })),
        stations: [...new Set(events.filter(x => x.type === 'station_ack').map(x => x.author))] });
    },
    async assistant(b) {
      const { S, events, profiles, catalog } = st();
      return plain(await propose({ S, person: b.as || b.for || node.selfId?.() || node.identity.id, catalog, profiles, events, text: String(b.text || '').slice(0, 600), cfg: b.no_llm ? null : llmConfig(node.home) }));
    },
    async projectPlan(b, onText = null) {
      const { S, catalog } = st();
      const draft = b.draft && typeof b.draft === 'object' && JSON.stringify(b.draft).length < 40000 ? b.draft : null;   // a draft to revise by the remarks
      return plain(await planProject({ S, catalog, text: String(b.text || '').slice(0, 600), cfg: b.no_llm ? null : llmConfig(node.home), onText, draft, remarks: String(b.remarks || '').slice(0, 1200) }));
    },
    voucher(holding, q = {}) {
      const v = voucherQr(st().S, holding, { identity: node.identity, network: process.env.CA_NETWORK || 'global', ecl: ['L', 'M', 'Q', 'H'].includes(q.ecl) ? q.ecl : 'M', scale: Math.min(Math.max(Number(q.scale) || 4, 1), 16) });
      if (!v) throw Object.assign(new Error(`no such voucher ${holding}`), { status: 404 });
      return v;
    },
    verifyVoucher(b) {
      const { S, profiles } = st();
      const r = verifyCard(b.uri ?? b.card ?? '', S);
      const by = r.card?.by;
      return plain({ ...r, by_name: by ? shown(profiles.get(by)) || null : null, mine: by === node.identity.id });
    },
    swapPreview(b) {
      const r = node.preview('swap', swapBody(b));
      return plain({ applied: r.applied, why: r.why, ...swapView(r.S, r.event._hash) });
    },
    swap(b) {
      if (noStation(b)) return { applied: false, why: NO_STATION };
      const r = node.act('swap', swapBody(b));
      const { S } = st();
      return plain({ applied: r.applied, why: r.why, hash: r.event._hash, ...swapView(S, r.event._hash), ...(b.station && r.applied ? (({ svg, text, ...q }) => q)(swapQr(r.event)) : {}) });
    },
    tree(holding, q = {}) {
      const { S, events, profiles } = st();
      const t = provenanceTree(S, holding, { depth: Math.min(Number(q.depth) || 12, 30) });
      if (!t) throw Object.assign(new Error(`no such voucher ${holding}`), { status: 404 });
      const byHash = new Map(events.map(e => [e._hash, e]));
      const name = (id) => (id ? shown(profiles.get(id)) || (id.startsWith('pool:') ? id : id.slice(0, 12)) : null);
      const rid = RIDS['cryptoAnarchy-HashGraph'] || null;
      const deco = (n) => { const h = S.holdings.get(n.holding), kind = h && repoKind(h);
        return { ...n, issuer_name: name(n.issuer),
          // the voucher file on its issuer's branch in its data repo (Goods, Services, …)
          voucher_radicle: kind && !node.isSandbox?.(n.holding) ? radicleLinks({ rid: RIDS[DATA_REPOS[kind]], branch: authorBranch(n.issuer, { demo: node.demo, handle: profiles.get(n.issuer)?.handle }), path: `vouchers/${n.holding}.json`, dir: path.join(node.root, DATA_REPOS[kind]) }) : null,
          steps: n.steps.map(s => { const e = s.event && byHash.get(s.event);
            return { ...s, names: Object.fromEntries(['by', 'from', 'to', 'station', 'provider'].filter(k => s[k]).map(k => [k, name(s[k])])), ...(e && node.isSandbox?.(e._hash) ? { sandbox: true } : e ? { radicle: radicleRef(e, rid, profiles, node.demo, node.repos.hashgraph) } : {}) }; }),
          inputs: n.inputs.map(deco) }; };
      const top = deco(t);
      const ph = S.holdings.get(holding);
      return plain({ ...top, chain: supplyChain(top), plan: projectPlanView(ph), ...(ph?.gsp === 'promise' ? { planned_for: { template: { repo: ph.def.repo, id: ph.def.id }, shares: ph.units, start: ph.at } } : {}), planned: S.holdings.get(holding)?.gsp === 'promise' ? plannedTree(node.catalog(), S.holdings.get(holding).def, { shares: S.holdings.get(holding).units, start: S.holdings.get(holding).at, recipe: S.holdings.get(holding).plan?.recipe || null, available: availableIn(S) }) : null, lead: S.holdings.get(holding)?.author || null,
        // what the backers brought into a project (materials, work hours): boxes in its supply chain
        backed: [...(S.holdings.get(holding)?.paid_with || new Map())].map(([id, legs]) => ({ id, name: name(id), legs: legs.map(l => { const x = S.holdings.get(l.holding); return { holding: l.holding, name: x?.title || x?.def?.id || l.holding.slice(0, 8), def: x?.def.id || null, units: l.units }; }) })), radicle_repo: rid, explorer: top.voucher_radicle?.branch_url || (rid ? radicleLinks({ rid, branch: authorBranch(t.issuer, { demo: node.demo, handle: profiles.get(t.issuer)?.handle }), dir: node.repos.hashgraph })?.branch_url : null) });
    },
    event(hash) {
      const e = st().events.find(x => x._hash === hash);
      if (!e) throw Object.assign(new Error(`no such event ${hash}`), { status: 404 });
      const { _hash, ...signed } = e;
      return { hash, event: signed, ...(node.isSandbox?.(hash) ? { sandbox: true } : {}), radicle: node.isSandbox?.(hash) ? null : radicleRef(e, RIDS['cryptoAnarchy-HashGraph'] || null, st().profiles, node.demo, node.repos.hashgraph) };
    },
    trace(holding) {
      const { S, profiles } = st();
      const t = voucherTrace(S, holding);
      if (!t) throw Object.assign(new Error(`no such voucher ${holding}`), { status: 404 });
      const name = (id) => (id ? shown(profiles.get(id)) || (id.startsWith('pool:') ? id : id.slice(0, 12)) : null);
      return plain({ ...t, steps: t.steps.map(s => ({ ...s, names: Object.fromEntries(['by', 'from', 'to', 'station', 'provider'].filter(k => s[k]).map(k => [k, name(s[k])])) })),
        stocked_at: t.stocked_at.map(x => ({ ...x, name: name(x.station) })) });
    },
    pickup(b) {
      const body = { holding: b.holding, units: Number(b.units) || 1, station: b.station, ...(b.days ? { days: b.days } : {}) };
      const r = node.act('pickup', body);
      const { S } = st();
      return plain({ applied: r.applied, why: r.why, hash: r.event._hash, ...swapView(S, r.event._hash), ...(r.applied ? (({ svg, text, ...q }) => q)(swapQr(r.event)) : {}) });
    },
    delivery(id, q = {}) {
      const { S } = st();
      const d = S.deliveries?.get(id);
      if (!d) throw Object.assign(new Error(`no such delivery ${id}`), { status: 404 });
      if (d.from !== node.identity.id && d.to !== node.identity.id) throw Object.assign(new Error('only its sender or receiver shows a delivery QR'), { status: 403 });
      return { delivery: plain(d), ...deliveryQr(S, id, { identity: node.identity, network: process.env.CA_NETWORK || 'global', ecl: ['L', 'M', 'Q', 'H'].includes(q.ecl) ? q.ecl : 'M', scale: Math.min(Math.max(Number(q.scale) || 4, 1), 16) }) };
    },
    courierScan(b) {
      const { S, profiles } = st();
      const v = verifyDelivery(b.uri ?? '', S);
      const c = v.card;
      const name = (id) => (id ? shown(profiles.get(id)) || id.slice(0, 12) : null);
      const base = { ...v, names: c ? { from: name(c.from), to: c.to ? name(c.to) : 'any station' } : {}, me: node.identity.id };
      if (!v.signature || !v.ledger?.found || !b.status) return plain(base);
      const r = node.act('courier', { delivery: c.delivery, status: b.status, ...(b.note ? { note: b.note } : {}) }, { loc: b.loc });
      return plain({ ...base, applied: r.applied, why: r.why, delivery: st().S.deliveries.get(c.delivery) });
    },
    redeem(b) {
      const body = { holding: b.holding, units: Number(b.units) || 1, ...Object.fromEntries(['station', 'provider', 'days'].filter(k => b[k] !== undefined && b[k] !== '').map(k => [k, b[k]])) };
      const r = node.act('redeem', body);
      const { S } = st();
      return plain({ applied: r.applied, why: r.why, hash: r.event._hash, ...swapView(S, r.event._hash), ...(b.station && r.applied ? (({ svg, text, ...q }) => q)(swapQr(r.event)) : {}) });
    },
    swapGet(hash, q = {}) {
      const { S, events } = st();
      const e = events.find(x => x._hash === hash && ['swap', 'redeem', 'pickup'].includes(x.type));
      if (!e) throw Object.assign(new Error(`no such swap or pick-up ${hash}`), { status: 404 });
      return { event: e, ...swapQr(e, { ecl: ['L', 'M', 'Q', 'H'].includes(q.ecl) ? q.ecl : 'M', scale: Math.min(Math.max(Number(q.scale) || 4, 1), 16) }), ...plain(swapView(S, hash)) };
    },
    stationScan(b) {
      let e;
      try { e = decodeSwap(b.uri); } catch (err) { return { ok: false, why: `not a swap or pick-up QR: ${err.message}` }; }
      const bad = verifyEvent(e);
      if (bad) return { ok: false, why: `the swap does not verify: ${bad}` };
      const h = eventHash(e);
      const { profiles } = st();
      const station = e.body.station;
      const by = { id: e.author, name: shown(profiles.get(e.author)) || null };
      const kind = e.type;
      if (station !== 'any' && station !== node.identity.id) return { ok: false, by, kind, why: station ? `this ${kind === 'swap' ? 'swap' : 'pick-up'} waits for station ${String(station).slice(0, 12)}…, not this one` : 'this swap runs at once (no station): nothing to do here' };
      if (!node.demo) { node.ingest(e); node.live?.()?.publish?.(e); }
      if (b.ack) {
        const r = node.act('station_ack', { [kind]: h }, { other_parent: h });
        const { S } = st();
        return plain({ ok: r.applied, acked: r.applied, why: r.why, by, kind, hash: h, ...swapView(S, h) });
      }
      const p = node.preview('station_ack', { [kind]: h }, { other_parent: h, extra: [e] });
      const S0 = p.S, ph = S0.holdings.get(e.body.holding);
      return plain({ ok: p.applied, acked: false, why: p.why, by, kind, hash: h, preview: swapView(p.S, h), give: e.body.give, want: e.body.want,
        ...(kind !== 'swap' ? { holding: e.body.holding ?? e.body.items?.[0]?.holding, name: (ph || S0.holdings.get(e.body.items?.[0]?.holding))?.title || null, units: e.body.units ?? e.body.items?.[0]?.units, obligation: !!ph?.obligation, in_stock: st().S.stock?.get(e.body.holding ?? e.body.items?.[0]?.holding)?.get(node.identity.id) || 0,
          ...(Array.isArray(e.body.items) ? { items: e.body.items.map(it => ({ holding: it.holding, units: it.units, name: S0.holdings.get(it.holding)?.title || null, in_stock: st().S.stock?.get(it.holding)?.get(node.identity.id) || 0 })) } : {}) } : {}) });
    },
    async llm() {
      const one = async (c) => ({ url: c.url, fallback: c.fallback?.url || null, model: c.model, signer: c.signer?.id || null, key: !!c.key, health: await llmHealth(c) });
      return { ...(await one(llmConfig(node.home))), small: await one(llmConfig(node.home, undefined, { tier: 'small' })) };
    },
    async offerDraft(b, onText = null) {
      const { S, catalog } = st();
      const current = b.current && Array.isArray(b.current.want) ? { per: b.current.per, want: b.current.want.slice(0, 6) } : null;
      return plain(await draftOffer({ S, person: b.as || b.for || node.selfId?.() || node.identity.id, catalog, holding: String(b.holding || ''), units: Number.isInteger(b.units) ? b.units : undefined, text: String(b.text || '').slice(0, 300), current, expendable: (Array.isArray(b.expendable) ? b.expendable : []).map(String).slice(0, 200), cfg: b.no_llm ? null : llmConfig(node.home, undefined, { tier: 'small' }), onText }));
    },
    async proposalDraft(b, onText = null) {
      const { S, catalog } = st();
      const r = await draftProposal({ S, person: b.as || b.for || node.selfId?.() || node.identity.id, catalog, text: String(b.text || '').slice(0, 1500), cfg: b.no_llm ? null : llmConfig(node.home), onText });
      return plain({ ...r, rules: changeableRules(S.rules) });
    },
    // my own packed deal: a barter with a person, no station (user 2026-12-12) → the 2-party ring to sign
    // extend a ring between others with me (user 2026-12-15): what I want from its parties, what I give them → the ring to sign
    ringExtend(b) {
      const { S, profiles } = st(), me = b.as || node.selfId?.() || node.identity.id;
      const r = extendRing(S, { legs: Array.isArray(b.legs) ? b.legs.slice(0, 32) : [], me, give: Array.isArray(b.give) ? b.give.slice(0, 12) : [], want: Array.isArray(b.want) ? b.want.slice(0, 12) : [], pack: !!b.pack });
      if (r.problems) return plain(r);
      const station = typeof b.station === 'string' && b.station ? b.station : null;
      return plain({ ...r, names: r.parties.map(p => shown(profiles.get(p)) || p.slice(0, 12)), body: { ...r.body, ...(station ? { station } : {}) } });
    },
    // what the ring's people hold beyond it (their Expendable lists first), and the 1.7B's help: suggest / help / balance
    ringStock(b) {
      const { S, profiles } = st(), me = b.as || node.selfId?.() || node.identity.id;
      const legs = Array.isArray(b.legs) ? b.legs.slice(0, 32) : [];
      const r = ringStock(S, { legs, me, profiles });
      return plain({ parties: r.parties.map(p => ({ ...p, name: shown(profiles.get(p.id)) || p.id.slice(0, 12) })) });
    },
    async ringDraft(b, onText = null) {
      const { S, profiles } = st(), me = b.as || node.selfId?.() || node.identity.id;
      const arr = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
      return plain(await draftRing(S, { mode: ['suggest', 'help', 'balance'].includes(b.mode) ? b.mode : 'help', legs: arr(b.legs, 32), me, give: arr(b.give, 12), want: arr(b.want, 12), text: String(b.text || '').slice(0, 300), expendable: arr(b.expendable, 200).map(String), profiles, pack: !!b.pack, cfg: b.no_llm ? null : llmConfig(node.home, undefined, { tier: 'small' }), onText }));
    },
    packDraft(b) {
      const { S, profiles } = st(), me = b.as || node.selfId?.() || node.identity.id;
      const r = packWith(S, { me, give: Array.isArray(b.give) ? b.give.slice(0, 16) : [], want: Array.isArray(b.want) ? b.want.slice(0, 16) : [], with: b.with ? String(b.with) : null });
      return plain(r.problems ? r : { ...r, name: shown(profiles.get(r.with)) || r.with.slice(0, 12) });
    },
    async swapDraft(b, onText = null) {
      const { S, catalog } = st();
      const r = await draftSwap({ S, person: b.as || b.for || node.selfId?.() || node.identity.id, catalog, give: Array.isArray(b.give) ? b.give : [], want: Array.isArray(b.want) ? b.want : [], expendable: (Array.isArray(b.expendable) ? b.expendable : Array.isArray(b.tradeable) ? b.tradeable : []).map(String).slice(0, 200), measure: !!b.measure, step: !!b.step, text: String(b.text || '').slice(0, 300), station: b.station ? String(b.station) : 'any', pool: b.pool, cfg: b.no_llm ? null : llmConfig(node.home, undefined, { tier: 'small' }), onText });
      // the ledger, dry: would it run now? (what the pool and offers hold, my free units) — the check signs only then
      if (!r.error && r.draft?.give?.length && r.draft?.want?.length) { const p = node.preview('swap', { give: r.draft.give, want: r.draft.want, pool: r.draft.pool }); r.ledger = { ok: !!p.applied, why: p.why || '' }; }
      return plain(r);
    },
    // projects (Projects repo promises): lead, backers and what they brought (project effort = work hours), deliveries
    projects() {
      const { S, catalog } = st();
      const asOf = S.as_of;
      const out = [];
      for (const h of S.holdings.values()) {
        if (h.gsp !== 'promise' || !(h.def.repo === 'projects' || h.def.raw?.promise)) continue;
        const pr = h.def.raw?.promise || {}, dd = pr.delivers ? catalog.resolve(pr.delivers) : null;
        const value = S.market.get(h.def.id)?.value || h.def.ref_value || 0;
        const o = [...S.offers.values()].find(x => x.holding === h.id && x.seller === h.author && x.open && x.expires_at >= asOf) || null;
        const backers = [...(h.paid_with || new Map())].map(([id, legs]) => ({ id, legs }));
        for (const [id] of h.owners) if (id !== h.author && !String(id).startsWith('pool:') && !backers.some(b => b.id === id)) backers.push({ id, legs: [] });
        for (const d of h.delivered || []) if (!backers.some(b => b.id === d.to)) backers.push({ id: d.to, legs: [] });
        const rows = backers.map(b => {
          const paid = b.legs.map(l => { const x = S.holdings.get(l.holding); return { holding: l.holding, def: x?.def.id, name: x?.title || l.holding.slice(0, 8), units: l.units, effort: (x?.def.voucher || x?.def.raw?.voucher) === 'project_effort' }; });
          const got = (h.delivered || []).filter(d => d.to === b.id).map(d => ({ holding: d.holding, name: d.name, units: d.units, at: d.at }));
          const units = (h.owners.get(b.id) || 0) + got.reduce((a, g) => a + g.units, 0) / Math.max(1, pr.units_per_share || 1);
          return { id: b.id, units: Math.round(units * 100) / 100, paid, got };
        });
        const shares = rows.reduce((a, r) => a + r.units, 0);
        out.push({ id: h.id, title: h.title, def: h.def.id, def_name: h.def.name, lead: h.author, region: h.region, at: h.at, deliver_by: h.deliver_by || null,
          status: h.fulfilled ? 'delivered' : h.defaulted ? 'defaulted' : o ? 'funding' : 'in progress', fulfilled: h.fulfilled || null,
          delivers: dd ? { def: dd.id, name: dd.name, per_share: pr.units_per_share || 1 } : null, share_value: value, funding: h.def.raw?.funding || null, raised: Math.round(shares * (h.def.raw?.funding?.unit_price || h.def.ref_value || value)),
          offer: o ? { id: o.id, units_left: o.units_left, want: o.want, expires_at: o.expires_at } : null, backers: rows,
          effort_hours: rows.reduce((a, r) => a + r.paid.filter(x => x.effort).reduce((y, x) => y + x.units, 0), 0), plan: projectPlanView(h) });
      }
      return plain(out.sort((a, b) => (a.at < b.at ? 1 : -1)));
    },
    /** What the act forms pick from, by name (user 2026-12-09: "never put an edit like voucher (hash) … they should be
     *  dropdowns with filter on typing"): every list is [{ v: the id the event needs, l: a readable label, g: its group }]. */
    choices(q) {
      const { S, events, profiles } = st();
      const me = q.as || node.selfId?.() || node.identity.id, defN = new Map(node.catalog().list().map(d => [d.id, d.name]));
      const name = (id) => (!id ? '—' : id.startsWith('pool:') ? id : profiles.get(id)?.display_name || shown(profiles.get(id)) || id.slice(0, 10));
      const hname = (hid) => { const h = S.holdings.get(hid); return h ? (h.title || defN.get(h.def.id) || h.def.id) : hid.slice(0, 8); };
      const wants = (o) => (o.want?.length ? o.want.map(w => `${w.units}× ${defN.get(w.def.id || w.def) || w.def.id || w.def}`).join(' + ') : o.price === 0 ? 'gift' : '');
      const live = (o) => o.open && o.expires_at >= S.as_of;
      const offer = (o) => ({ v: o.id, l: `${hname(o.holding)} ×${o.units_left} from ${name(o.seller)}${wants(o) ? ` — for ${wants(o)}` : ''}`, g: o.seller === me ? 'mine' : 'others' });
      const persons = [...S.persons.values()].filter(p => !p.left).map(p => ({ v: p.id, l: `${name(p.id)}${profiles.get(p.id)?.region ? ` · ${profiles.get(p.id).region}` : ''}${p.id === me ? ' (me)' : ''}`, g: p.start_paid ? 'members' : 'newcomers' }))
        .sort((a, b) => a.l.localeCompare(b.l));
      const groups = [...profiles.values()].filter(p => p.schema && /group/.test(p.schema)).map(p => ({ v: `group:${p.name}`, l: p.display_name || p.name, g: 'groups' }));
      const regions = [...new Set([...S.persons.values()].map(p => profiles.get(p.id)?.region).filter(Boolean))].sort();
      const pools = ['global', ...regions].map(r => ({ v: `pool:${r}`, l: `common pool ${r}`, g: 'pools' }));
      const newcomers = [...new Set([...S.pending_vouches.keys(), ...[...S.persons.values()].filter(p => !p.start_paid).map(p => p.id)])].filter(id => id !== me)
        .map(id => ({ v: id, l: name(id), g: 'awaiting vouches' }));
      const goods = [...S.holdings.values()].filter(h => !h.revoked && h.gsp === 'good');
      return plain({
        offers: [...S.offers.values()].filter(live).map(offer),
        my_offers: [...S.offers.values()].filter(o => live(o) && o.seller === me).map(offer),
        rings: [...(S.rings?.values() || [])].filter(r => r.status === 'open' && r.expires_at >= S.as_of)
          .map(r => ({ v: r.id, l: r.legs.map(l => `${name(l.from)} → ${name(l.to)}: ${hname(l.holding)} ×${l.units}`).join(' · '), g: r.parties.includes(me) ? (r.signed.includes(me) ? 'signed by me' : 'waiting for me') : 'others' })),
        proposals: [...S.proposals.values()].filter(p => p.status === 'open').map(p => ({ v: p.id, l: `${p.body.title || p.kind} — ${p.kind.replace(/_/g, ' ')}, closes ${String(p.closes_at).slice(0, 10)}`, g: p.region || 'global' })),
        trades: [...S.trades.values()].filter(t => (t.buyer === me && !t.rated.buyer) || (t.seller === me && !t.rated.seller)).reverse().slice(0, 200)
          .map(t => ({ v: t.id, l: `${String(t.at).slice(0, 10)} ${hname(t.holding)} ×${t.units} ${t.buyer === me ? `from ${name(t.seller)}` : `to ${name(t.buyer)}`}`, g: 'not rated yet' })),
        persons, newcomers, pools, groups,
        targets: [...pools, ...groups, ...persons.filter(p => p.v !== me)],
        fund_targets: [...[...S.holdings.values()].filter(h => h.gsp === 'promise' && !h.revoked && !h.fulfilled && !h.defaulted).map(h => ({ v: h.id, l: `${hname(h.id)} by ${name(h.author)}`, g: 'projects' })), ...pools, ...groups, ...persons],
        stations: stationsList(events, profiles).map(x => ({ v: x.id, l: `${x.name}${x.region ? ` · ${x.region}` : ''}`, g: 'stations' })),
        attest: goods.filter(h => !h.minted && h.author !== me && !h.attests.has(me)).map(h => ({ v: h.id, l: `${hname(h.id)} ×${h.units} by ${name(h.author)} (${h.attests.size} attests)`, g: 'waiting for attests' })),
        pool_holdings: [...S.holdings.values()].filter(h => !h.revoked).flatMap(h => [...h.owners].filter(([o, u]) => o.startsWith('pool:') && u > 0).map(([o, u]) => ({ v: h.id, l: `${hname(h.id)} ×${u}`, g: o }))),
        // what I may open a dispute about (the trigger that wakes a jury): vouchers of others I hold or got
        disputable: [...S.holdings.values()].filter(h => h.author !== me && !h.revoked && !h.obligation && ((h.owners.get(me) || 0) > 0 || [...S.trades.values()].some(t => t.holding === h.id && t.buyer === me))).slice(-300).reverse()
          .map(h => ({ v: h.id, l: `${hname(h.id)} by ${name(h.author)}`, g: h.gsp === 'good' ? 'Goods' : h.gsp === 'service' ? 'Services' : 'Projects & other' })),
        goods: goods.filter(h => (h.owners.get(me) || 0) > 0 || [...h.owners.keys()].some(o => o.startsWith('pool:'))).map(h => ({ v: h.id, l: `${hname(h.id)} (${h.units} in circulation)`, g: (h.owners.get(me) || 0) > 0 ? 'mine' : 'in the pools' })),
        deliveries: [...(S.deliveries?.values() || [])].filter(d => ['owed', 'late', 'picked_up'].includes(d.status) && [d.from, d.to, d.courier, d.station].includes(me) || ['owed', 'late'].includes(d.status) && !d.courier)
          .map(d => ({ v: d.id, l: `${d.name || hname(d.holding)} ×${d.units}: ${name(d.from)} → ${name(d.to)} (${d.status}${d.via ? `, ${d.via}` : ''})`, g: [d.from, d.to, d.courier].includes(me) ? 'mine' : 'open for a courier' })),
        my_wishes: [...(S.wishes.get(me)?.values() || [])].map(w => { const d = node.catalog().list().find(x => x.id === w.def); return { v: w.def, l: `${defN.get(w.def) || w.def} ×${w.units}`, repo: d?.repo || null, units: w.units, g: w.gsp || '' }; }),
        shelf: [...(S.stock || new Map())].flatMap(([hid, by]) => [...by].filter(([, u]) => u > 0).map(([st, u]) => { const h = S.holdings.get(hid); return h && !h.revoked ? { v: hid, l: `${hname(hid)} ×${u}`, g: name(st), def: h.def.id, repo: h.def.repo, station: st, units: u } : null; })).filter(Boolean),
        rule_paths: changeableRules(S.rules).map(r => ({ v: r.path, l: `${r.path} = ${JSON.stringify(r.value)}${r.bounds ? ` (${r.bounds.join('..')})` : ''}`, g: r.path.split('.')[0] })),
      });
    },
    proposals() {
      const { S } = st();
      return plain([...S.proposals.values()].map(p => ({ ...p, live: tally(p, S.rules.governance), votes: [...p.votes].map(([who, v]) => ({ who, ...v })) })));
    },
    events(q) {
      let ev = st().events;
      if (q.author) ev = ev.filter(e => e.author === q.author);
      ev = [...ev].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, Math.min(Number(q.limit) || 200, 2000));
      return ev;
    },
    network() { const { sources, profileProblems, events } = st(); return { sources, profile_problems: profileProblems, activity: activity(events).slice(0, 200), repos: node.repos, live: node.live?.()?.stats() || null }; },
  };
}

// Where an event lives in Radicle: the HashGraph repo, its author's ledger branch, the one file it was written to.
// the event file on its author's own branch (demo-<name> in the demo), with explorer and single-branch clone links
/** The name shown for a person: the display name, else the handle (branches keep the handle). */
const shown = (p) => p?.display_name || p?.handle;
const radicleRef = (e, rid, profiles, demo, dir) => radicleLinks({ rid, branch: authorBranch(e.author, { demo, handle: profiles?.get(e.author)?.handle }), path: eventPath(e, e._hash), dir })
  || { rid, branch: authorBranch(e.author), path: eventPath(e, e._hash) };
let RIDS = {};
try { RIDS = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'publish', 'rids.json'), 'utf8')); } catch { /* not published */ }
// every barter ends with a scan (user 2026-12-12): a swap signed here names a station (its id or 'any') and waits for its
// QR to be scanned there — never "swap now". The ledger still folds older station-less swaps.
const NO_STATION = 'a swap needs a station (its id or any): Sign & append gives the QR code, and the swap runs when the station scans it. Without a station it is a barter with a person: a packed deal (Station → Packed deals → ＋ my own packed deal)';
const noStation = (b) => b?.station === undefined || b?.station === null || String(b.station).trim() === '';
const swapBody = (b) => ({ give: b.give, want: b.want, ...Object.fromEntries(['pool', 'station', 'tolerance_pct', 'days', 'take', 'deliver', 'delivery_days'].filter(k => b[k] !== undefined && b[k] !== '').map(k => [k, b[k]])) });
const swapView = (S, h) => ({ swap: S.swaps?.get(h) || null, redemption: S.redemptions?.find(r => r.id === h) || null, pickup: S.pickups?.find(r => r.id === h) || null, pickups: (S.pickups || []).filter(r => r.id === h), pending: S.pending_swaps?.get(h) ? (({ e, ...p }) => p)(S.pending_swaps.get(h)) : null });
async function body(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > 256 * 1024) throw new Error('body too big'); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

// the app's version and the published one (user 2026-12-10: "I should be able to get the version update"): the APK
// carries build.json (tools/android/version.py); https://<CA_HOST>/apk/version.json is the latest published APK.
// Checked at most every 10 minutes; offline → no update shown. The Windows app (build.json platform windows) reads
// version-windows.json beside it: its MSI (tools/windows/publish-msi.sh).
const UPDATE_URL = process.env.CA_UPDATE_URL || 'https://ca.92-5-138-121.sslip.io/apk/version.json';
const updateUrl = (platform) => (platform === 'windows' ? UPDATE_URL.replace(/version\.json$/, 'version-windows.json') : UPDATE_URL);
let latestSeen = { at: 0, v: null };
async function appVersion(node) {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(new URL(f, import.meta.url), 'utf8')); } catch { return null; } };
  const build = read('../build.json'), pkg = read('../package.json');
  const mine = { name: build?.name || pkg?.version || null, code: build?.code ?? null, mode: build?.mode || null, app: !!build, platform: build?.platform || null };
  if (Date.now() - latestSeen.at > 600_000) {
    latestSeen.at = Date.now();
    try { const r = await fetch(updateUrl(mine.platform), { signal: AbortSignal.timeout(5000) }); if (r.ok) latestSeen.v = await r.json(); } catch { /* offline */ }
  }
  const latest = latestSeen.v && Number.isInteger(latestSeen.v.code) ? latestSeen.v : null;
  // the published version is the APK's: iOS is told nothing
  // the rules (2026-12-29): the network's (published with the app) newer than mine → behind (the node stops signing once
  // they are in force); my rules file newer on disk than what this node loaded → restart it
  const ri = node?.rulesInfo?.() || null, net = latestSeen.v?.rules;
  const behind = ri?.loaded && net && typeof net.version === 'string' && versionBelow(ri.loaded.version, net.version) ? { version: net.version, from: net.from || null } : null;
  node?.setRulesBehind?.(behind);
  const rules = ri ? { ...ri.loaded, behind, restart: !!(ri.disk && versionBelow(ri.loaded?.version, ri.disk.version)), disk: ri.disk } : null;
  return { ...mine, latest, update: !!(mine.app && mine.platform !== 'ios' && latest && latest.code > (mine.code || 0)), url: latest ? new URL(latest.file, updateUrl(mine.platform)).href : null, rules };
}

/** Another machine (not loopback) may use only the demo peer sync: the API has no login (ca serve --listen). */
export const remoteBlocked = (addr, pathname) => !/^(127\.|::1$|::ffff:127\.)/.test(String(addr || '')) && !String(pathname).startsWith('/api/peer/');
export function startServer(node, { port = Number(process.env.CA_PORT) || 7457, host = process.env.CA_HOST || '127.0.0.1' } = {}) {
  const V = views(node);
  const rulesCheck = () => appVersion(node).catch(() => {});   // the network's rules vs mine (every 10 min at most: latestSeen)
  rulesCheck(); setInterval(rulesCheck, 15 * 60_000).unref?.();
  const server = http.createServer(async (req, res) => {
    const traced = node.trace?.request(req, res);   // desktop: src/trace.mjs
    const url = new URL(req.url, 'http://x');
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    // a host shared with other machines (ca serve --listen 0.0.0.0, a demo peer on another desktop: user 2026-12-30): the
    // API has no login, so another machine reaches only the demo peer sync — the wallet, acts and signing stay this machine's
    if (remoteBlocked(req.socket.remoteAddress, url.pathname)) return send(403, { error: 'from another machine only the demo peer sync (/api/peer/…) is open' });
    // { stream: true }: the 8B's answer as it is written — NDJSON lines { partial } (at most ~1.4/s), then { done } or { error }
    const streamed = async (b, fn) => {
      if (!b.stream) return send(200, await fn(null));
      res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      let last = 0, pending = null;
      const onText = (t) => { pending = t; if (Date.now() - last >= 700) { last = Date.now(); res.write(JSON.stringify({ partial: t }) + '\n'); pending = null; } };
      try { const r = await fn(onText); if (pending) res.write(JSON.stringify({ partial: pending }) + '\n'); res.end(JSON.stringify({ done: r }) + '\n'); }
      catch (e) { res.end(JSON.stringify({ error: String(e.message || e) }) + '\n'); }
    };
    try {
      const q = Object.fromEntries(url.searchParams);
      const p = url.pathname;
      if (req.method === 'GET') {
        if (p === '/api/version') return send(200, await appVersion(node));
        if (p === '/api/onboard') return send(200, plain({ needed: !!node.needsOnboard?.(), job: node.onboardJob?.() || null, regions: node.demo ? node.regions() : [], people: node.demo && node.needsOnboard?.() ? node.people() : [] }));
        if (p === '/api/me') return send(200, V.me());
        if (p === '/api/state') return send(200, V.state());
        if (p.startsWith('/api/person/')) return send(200, V.person(decodeURIComponent(p.slice(12))));
        if (p === '/api/market') return send(200, V.market());
        if (p === '/api/catalog') return send(200, V.catalog(q.repo));
        if (p === '/api/map') return send(200, V.map());
        if (p === '/api/hashgraph') return send(200, V.hashgraph(q));
        if (p === '/api/radicle-node') return send(200, node.radicle?.status() || { running: false, error: 'no Radicle node on this device (the phone app runs one; a desktop uses rad)' });
        if (p === '/api/hashgraph/vouchers') return send(200, V.hashgraphVouchers(q));
        if (p === '/api/map.tmj') { res.setHeader('content-disposition', 'attachment; filename="hashgraph-map.tmj"'); return send(200, V.tmj(q)); }
        if (p === '/api/histogram') return send(200, V.histogram(q));
        if (p === '/api/barter') return send(200, V.barter(q));
        if (p === '/api/proposals') return send(200, V.proposals());
        if (p === '/api/choices') return send(200, V.choices(q));
        if (p === '/api/project-tree') return send(200, plannedTree(node.catalog(), { repo: 'projects', id: String(q.template || '') }, { shares: Math.max(1, Math.min(10000, Number(q.shares) || 1)), start: q.start || new Date().toISOString(), available: availableIn(st().S) }) || { error: 'this template names no product to make' });
        if (p === '/api/projects') return send(200, V.projects());
        if (p === '/api/pool-priorities') return send(200, V.poolPriorities(q));
        if (p === '/api/pool-stock') return send(200, V.poolStock(q));
        if (p === '/api/gsps') return send(200, V.gspList(q));
        if (p === '/api/directions') return send(200, V.directions(q));
        if (p.startsWith('/api/gsp/')) return send(200, V.gsp(decodeURIComponent(p.slice(9)), q));
        if (p === '/api/chat') return send(200, V.chat(q));
        if (p === '/api/notifications') return send(200, V.notifications(q));
        if (p === '/api/project-templates') return send(200, plain(projectTemplates(node.state().S)));
        if (p === '/api/events') return send(200, V.events(q));
        if (p === '/api/peer/events' && node.demo) return send(200, node.peerEvents(q.from, { all: q.all !== '0' }));
        // a desktop joining as a peer (tools/desktop/fresh-start.sh --peer): whom it may play — not a station, not played
        // by a human (mine, the demo's, another peer's), not taken over; and which demo this host plays
        if (p === '/api/peer/people' && node.demo) return send(200, plain({ host: !!node.answers, people: node.answers ? node.people(q.region || null) : [], events: node.state().events.length }));
        if (p === '/api/network') return send(200, V.network());
        // the Resource Gateway (src/gateway.mjs): pairing requests waiting for me, my paired systems
        if (p === '/api/gateway') {
          const me = (node.demo && q.as) || node.selfId?.() || node.identity.id, S = node.state().S;
          // rev: changes when one of my gateway resources or hand-overs does (the wallet refreshes then)
          const rev = [...S.holdings.values()].filter(h => h.gw && (h.author === me || h.owners.has(me))).map(h => `${h.id.slice(0, 6)}${h.gw.state[0]}${h.owners.get(me) || 0}${S.market.get(h.def.id)?.value ?? ''}`).join('')
            + [...(S.gw_handovers?.values() || [])].filter(x => x.to === me || x.issuer === me).map(x => x.status[0]).join('') + [...(S.gateways?.values() || [])].filter(g => !g.revoked).length;
          // ecosystems: who else runs a system of my realms (their resources trade only among them)
          return send(200, plain({ port: node.gateway?.port || null, pending: node.gateway?.pending() || [], systems: [...(S.gateways?.values() || [])].filter(g => g.sponsor === me), ecosystems: gwEcosystems(S, me), rev }));
        }
        if (p === '/api/llm') return send(200, await V.llm());
        if (p.startsWith('/api/swap/')) {
          const [hid, file] = p.slice(10).split('/').map(decodeURIComponent);
          const v = V.swapGet(hid, q);
          if (file === 'qr.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }); return res.end(v.svg); }
          const { svg, ...rest } = v;
          return send(200, rest);
        }
        if (p.startsWith('/api/event/')) return send(200, V.event(decodeURIComponent(p.slice(11))));
        if (p.startsWith('/api/delivery/')) {
          const [did, file] = p.slice(14).split('/').map(decodeURIComponent);
          const v = V.delivery(did, q);
          if (file === 'qr.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }); return res.end(v.svg); }
          const { svg, ...rest } = v;
          return send(200, rest);
        }
        if (p.startsWith('/api/voucher/')) {
          const [hid, file] = p.slice(13).split('/').map(decodeURIComponent);
          if (file === 'trace') return send(200, V.trace(hid));
          if (file === 'tree') return send(200, V.tree(hid, q));
          const v = V.voucher(hid, q);
          if (file === 'qr.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }); return res.end(v.svg); }
          const { svg, ...rest } = v;
          return send(200, rest);
        }
        const file = path.join(WEB, p === '/' ? 'index.html' : path.normalize(p).replace(/^([/\\])+/, ''));
        if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, { error: 'not found' });
        // no-cache: a page and its script always come from the same node version (user 2026-12-09: an old page kept a bug)
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
        return fs.createReadStream(file).pipe(res);
      }
      if (req.method === 'POST') {
        const b = await body(req);
        if (b?.type) traced?.name(String(b.type).slice(0, 40));
        if (p === '/api/peer/events' && node.demo) return send(200, node.peerReceive(b.events, { player: b.player }));
        if (node.demo) node.actAs(b.as || null);   // demo sandbox: sign as the person being played (or this node)
        if (p === '/api/demo/advance' && node.demo) return send(200, node.advance(b));
        if (p === '/api/act' && String(b.type) === 'swap' && noStation(b.body)) return send(200, { applied: false, why: NO_STATION });
        if (p === '/api/act' && String(b.type) === 'gsp_create') b.body = V.directionFor(b.body);
        if (p === '/api/act') return send(200, node.act(String(b.type), b.body || {}, { other_parent: b.other_parent, loc: b.loc, author: b.author }));
        if (p === '/api/onboard') { const { as: _as, ...f } = b; return send(200, plain(node.startOnboard(f))); }   // the job: GET /api/onboard follows it
        if (p === '/api/profile') { const { as: _as, ...patch } = b; return send(200, node.saveMyProfile(patch)); }
        if (p === '/api/assistant') return send(200, await V.assistant(b));
        if (p === '/api/offer-draft') return streamed(b, (onText) => V.offerDraft(b, onText));
        if (p === '/api/pack-draft') return send(200, V.packDraft(b));
        if (p === '/api/ring-extend') return send(200, V.ringExtend(b));
        if (p === '/api/ring-stock') return send(200, V.ringStock(b));
        if (p === '/api/ring-draft') return streamed(b, (onText) => V.ringDraft(b, onText));
        if (p === '/api/gsp-branch') return send(200, await V.gspSave(b));
        if (p === '/api/chat') return send(200, V.chatPost(b));
        if (p === '/api/chat-filter') return send(200, V.chatFilter(b));
        if (p === '/api/swap-draft') return streamed(b, (onText) => V.swapDraft(b, onText));
        if (p === '/api/proposal-draft') return streamed(b, (onText) => V.proposalDraft(b, onText));
        if (p === '/api/project-plan') return streamed(b, (onText) => V.projectPlan(b, onText));
        if (p === '/api/gsp-define') return streamed(b, (onText) => V.gspDefine(b, onText));
        // the draft's supply chain with its own recipe (a product the catalog does not have)
        if (p === '/api/project-tree') {
          const r = b.recipe ? normRecipe(b.recipe, { resolve: (x) => node.catalog().resolve(x) }) : null;
          if (r?.error) return send(200, { error: r.error });
          // with a recipe, the plan's steps too: a schedule changed on the page (boxes moved, made longer) is the plan's again
          const tpl = { repo: 'projects', id: String(b.template || '') }, shares = Math.max(1, Math.min(10000, Number(b.shares) || 1)), have = availableIn(st().S);
          const tree = plannedTree(node.catalog(), tpl, { shares, start: b.start || new Date().toISOString(), recipe: r?.recipe || null, available: have });
          return send(200, tree ? { ...tree, ...(r?.recipe ? { steps: stepsOf(node.catalog(), node.catalog().resolve(tpl), r.recipe, shares, have) } : {}) } : { error: 'this template names no product to make' });
        }
        if (p === '/api/voucher/verify') return send(200, V.verifyVoucher(b));
        if (p === '/api/swap/preview') return send(200, V.swapPreview(b));
        if (p === '/api/swap') return send(200, V.swap(b));
        if (p === '/api/station/scan') return send(200, V.stationScan(b));
        if (p === '/api/hashgraph/piece') { if (!node.piece) return send(404, { error: 'this node keeps no HashGraph piece (ca serve keeps one)' }); node.piece.update({ force: true }); return send(200, plain(await node.piece.syncRadicle())); }
        if (p === '/api/sandbox/accept-delivery') { if (!node.demo || !node.canPlay) return send(403, { error: 'only in the demo sandbox' }); return send(200, plain(node.acceptDelivery(String(b.id || '')))); }
        if (p === '/api/sandbox/scan-done') { if (!node.demo || !node.canPlay) return send(403, { error: 'only in the demo sandbox' }); const r = node.scanDone(String(b.hash || '')); return send(200, { ...r, ...plain(swapView(node.state().S, String(b.hash || ''))) }); }
        if (p === '/api/redeem') return send(200, V.redeem(b));
        if (p === '/api/pickup') return send(200, V.pickup(b));
        if (p === '/api/courier/scan') return send(200, V.courierScan(b));
        if (p === '/api/sync') return send(200, node.sync({ push: b.push !== false }));
        if (p === '/api/gateway/approve') { if (!node.gateway) return send(404, { error: 'no gateway on this node (ca serve without --no-gateway)' }); return send(200, node.gateway.approve(String(b.system || ''))); }
        if (p === '/api/gateway/deny') return send(200, node.gateway?.deny(String(b.system || '')) || { ok: false });
      }
      return send(404, { error: 'not found' });
    } catch (e) {
      return send(e.status || 400, { error: String(e.message || e) });
    }
  });
  // the OCI 8B answers in minutes (llm.mjs: up to 30): Node's default 5-minute requestTimeout dropped the browser's
  // request mid-answer ("Failed to fetch", user 2026-12-09) — allow 35 minutes
  server.requestTimeout = 35 * 60_000;
  server.timeout = 0;
  // a fold blocks the loop for seconds (the first one, a big refold): the 5 s keep-alive default then closed the idle
  // sockets the browser had already sent its next requests on (net::ERR_FAILED, the app never booted) — keep them longer
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 121_000;
  server.listen(port, host);
  return server;
}
