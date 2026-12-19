// The first start (user 2026-12-14: "for each new user that installs this app … he will be asked to fill his name (all
// the others are optional), and to allow the location service to get his region. If there is a match (he is in BG-22)
// the first name taken from BG-22 should be renamed to his. Skip Ana and Philip [the stations] … This is only till the
// app is in demo phase. Otherwise a new user should be generated with his monthly package as vouchers + some other
// vouchers until he gets ~ 5,000.00 gL"; "after filled, on a waiting widget generate the vouchers, trades, activities
// and all other relevant events to be a fully participant demo-user").
//
//   const ob = makeOnboarding(node internals)        (src/node.mjs wires it)
//   ob.needsOnboard()          demo: this node plays no member yet · otherwise: my profile has no name
//   ob.regions()               the demo's regions: members, the ones free to take over, the stations
//   ob.start(form) → job       runs onboard() in the background (the waiting widget polls ob.job())
//   await ob.onboard(form, { step })
//     demo, take:     the demo member I picked (form.take: id or @handle; people() lists them with their vouchers, trades,
//                     rings, packed deals) — like a match; form.take = 'new': a new member even where one is free
//     demo, a match:  the first member of my region (the demo's order) that is not a station, not played by a human and
//                     not taken gets my name (a new signed profile); topped up to ≈ 5,000 gL if it holds less
//     demo, none:     a new member: key from the demo seed, joins, two neighbours vouch, the monthly package, own
//                     vouchers (goods attested by neighbours), wishes, trades both ways with ratings, a barter ring and a packed deal, a gift to the
//                     commons, priorities and votes, then gifts up to ≈ 5,000 gL — every one a signed sandbox event
//     not the demo:   my profile (name, region, home)
// The region comes from the place: the nearest person's home within 40 km (offline, no lookup service).
import crypto from 'node:crypto';
import { identityFromSeed } from './identity.mjs';
import { newPerson, updatePerson } from './profiles.mjs';
import { packageOf, personView } from './economy.mjs';
import { findRings, findPacks, ringBody, isRound } from './barter.mjs';

export const ONBOARD_VALUE = 500_000;   // ≈ 5,000.00 gL (minor units)
export const REGION_NAMES = { 'BG-01': 'Blagoevgrad', 'BG-02': 'Burgas', 'BG-03': 'Varna', 'BG-04': 'Veliko Tarnovo', 'BG-13': 'Pazardzhik', 'BG-16': 'Plovdiv', 'BG-18': 'Ruse', 'BG-22': 'Sofia', 'BG-24': 'Stara Zagora' };
const REGION_RE = /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/;
const km = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r; return 6371 * Math.hypot(x, y); };
const pause = () => new Promise(r => setImmediate(r));
const pick = (a) => a[crypto.randomInt(a.length)];
const int = (lo, hi) => lo + crypto.randomInt(hi - lo + 1);
const ref = (d) => ({ repo: d.repo, id: d.id });
const bad = (m, status = 400) => Object.assign(new Error(m), { status });

/**
 * n: { demo, keySeed, answers, identity, fixedProfiles, sandboxProfiles, reserved, state, profiles, catalog, sign(who, type,
 *      body, opts) → { applied, why, event } (a rejected one is dropped), demoIdentity, demoAnswer, selfId, myProfile,
 *      saveMyProfile, claim() / takeClaim(c) }
 */
export function makeOnboarding(n) {
  const stationsOf = (events) => new Set(events.filter(e => e.type === 'station_ack' || e.type === 'station_stock').map(e => e.author));
  const renamed = (p) => { const q = n.sandboxProfiles.get(p.id); return !!q && q.display_name !== p.display_name; };
  const member = (S, id) => { const p = S.persons.get(id); return !!p?.start_paid && !p.left; };
  const claimable = (S, st, p) => !st.has(p.id) && !n.reserved.has(p.id) && p.id !== n.identity.id && !renamed(p) && member(S, p.id) && !!n.demoIdentity(p.id);

  function regionAt(here) {
    if (!here) return null;
    let best = null;
    for (const p of n.profiles().values()) if (p.region && Number.isFinite(p.home?.lat)) { const d = km(here, p.home); if (d <= 40 && (!best || d < best.d)) best = { d, region: p.region }; }
    return best?.region || null;
  }
  function needsOnboard() {
    if (!n.demo) return !n.myProfile()?.display_name;
    if (!n.keySeed || !n.answers) return false;
    return !member(n.state().S, n.selfId());
  }
  /** The demo's regions, the biggest first: { region, name, members, free, stations } */
  function regions() {
    const { S, events, profiles } = n.state(), st = stationsOf(events), out = new Map();
    for (const p of n.fixedProfiles || []) {
      if (!p.region || !member(S, p.id)) continue;
      const r = out.get(p.region) || out.set(p.region, { region: p.region, name: REGION_NAMES[p.region] || p.region, members: 0, free: 0, stations: [] }).get(p.region);
      r.members++;
      if (st.has(p.id)) r.stations.push(profiles.get(p.id)?.display_name || p.handle);
      else if (claimable(S, st, p)) r.free++;
    }
    return [...out.values()].sort((a, b) => b.members - a.members || (a.region < b.region ? -1 : 1));
  }
  /** The demo members free to take over (user 2026-12-19: "an option to reuse some of the demo users to take his place"),
   *  each with what comes with them: vouchers (≈ gL), trades, barter rings, packed deals, rating — a region's, or all */
  function people(region = null) {
    const { S, events, profiles } = n.state(), st = stationsOf(events);
    const done = [...(S.rings?.values() || [])].filter(r => r.status === 'done');
    return (n.fixedProfiles || []).filter(p => claimable(S, st, p) && (!region || p.region === region)).map(p => {
      const v = personView(S, p.id), rs = done.filter(r => r.parties.includes(p.id));
      return { id: p.id, handle: p.handle, name: profiles.get(p.id)?.display_name || p.display_name || p.handle, region: p.region || null, region_name: REGION_NAMES[p.region] || p.region || '',
        value: v.wealth?.value || 0, vouchers: v.holdings.length, trades: [...S.trades.values()].filter(t => !t.ring && (t.buyer === p.id || t.seller === p.id)).length,
        rings: rs.filter(r => isRound(r.legs)).length, packs: rs.filter(r => !isRound(r.legs)).length, score: Math.round(S.ratings.view(p.id).score) };
    }).sort((a, b) => (a.region || '').localeCompare(b.region || '') || b.value - a.value);
  }

  function form(f = {}) {
    const name = String(f.name || '').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 64) throw bad('your name, please (up to 64 characters)');
    const num = (x) => (x === null || x === undefined || x === '' ? NaN : Number(x));
    const home = Number.isFinite(num(f.lat)) && Number.isFinite(num(f.lon)) ? { lat: Math.round(num(f.lat) * 1e5) / 1e5, lon: Math.round(num(f.lon) * 1e5) / 1e5 } : null;
    const region = String(f.region || '').trim().toUpperCase() || regionAt(home);
    if (region && !REGION_RE.test(region)) throw bad('region: ISO 3166-2, e.g. BG-22');
    const by = f.birth_year === '' || f.birth_year === undefined ? undefined : Number(f.birth_year);
    if (by !== undefined && !(Number.isInteger(by) && by >= 1900 && by <= 2100)) throw bad('born: a year, e.g. 1985');
    const extra = { ...(by !== undefined ? { birth_year: by } : {}), ...(f.gender ? { gender: String(f.gender).slice(0, 32) } : {}), ...(f.bio ? { bio: String(f.bio).slice(0, 400) } : {}),
      ...(Array.isArray(f.interests) && f.interests.length ? { interests: f.interests.slice(0, 20).map(String) } : {}), ...(Array.isArray(f.expertise) && f.expertise.length ? { expertise: f.expertise.slice(0, 20).map(String) } : {}) };
    return { name, home, region, extra };
  }
  function ready() {
    if (!n.demo) return;
    if (!n.keySeed) throw bad('a read-only demo: no keys to play anyone');
    if (!n.answers) throw bad('this peer plays the person it was given: onboard on the host');
    if (!needsOnboard()) throw bad('this node already plays a member', 409);
  }

  async function onboard(f, { step = () => {} } = {}) {
    const fm = form(f), { name, home, extra } = fm;
    let region = fm.region;
    if (!n.demo) {
      step('signing your profile');
      const cur = n.myProfile();
      return { mode: 'profile', region, profile: n.saveMyProfile({ handle: cur?.handle || handleOf(name, () => false), display_name: name, ...(region ? { region } : {}), ...(home ? { home } : {}), ...extra }) };
    }
    ready();
    const { S, events } = n.state(), st = stationsOf(events);
    // take: a demo member I picked (their id or @handle) · 'new': a new member · none: the first free one of my region
    const take = String(f.take || '').trim().replace(/^@/, '');
    let match = null;
    if (take && take !== 'new') {
      match = n.fixedProfiles.find(p => p.id === take || p.handle === take) || null;
      if (!match || !claimable(S, st, match)) throw bad(`${take}: not a demo member free to take over (the list: ca onboard --people)`);
    } else if (!take) match = (region && n.fixedProfiles.find(p => p.region === region && claimable(S, st, p))) || null;
    if (match) {
      region = match.region || region;
      step(`taking over ${match.display_name}'s place in ${REGION_NAMES[region] || region}`);
      const cur = n.profiles().get(match.id);
      const p = updatePerson(cur, { display_name: name, ...extra }, n.demoIdentity(match.id));
      n.sandboxProfiles.set(match.id, p);
      n.invalidate();
      await pause();
      const g = makeGiver(match.id, region, home);
      // a barter ring and a packed deal, if their history has none yet (like the other participants) — after the top-up: something to give
      const done = [...(n.state().S.rings?.values() || [])].filter(r => r.status === 'done' && r.parties.includes(match.id));
      const had = { rings: done.filter(r => isRound(r.legs)).length, packs: done.filter(r => !isRound(r.legs)).length };
      const dc = { ...had, wishes: 0 };
      const before = g.worth();
      if (before < ONBOARD_VALUE * 0.95) { step('topping up your vouchers to ≈ 5,000 gL'); await g.fill(); }
      if (!had.rings || !had.packs) { step('a barter ring and a packed deal, with you in (what you hold now)'); await dealsFor(match.id, g, { counts: dc }); }
      n.takeClaim({ as: match.id, handle: match.handle, name, was: match.display_name, region, profile: p });
      step('done');
      return { mode: 'claimed', id: match.id, handle: match.handle, was: match.display_name, region, value: g.worth(), topped_up: g.count, rings: dc.rings, packs: dc.packs, new_rings: dc.rings - had.rings, new_packs: dc.packs - had.packs };
    }
    return newcomer(name, region, home, extra, step);
  }

  /** A handle from a name: its letters and digits and a short random tail (a new member's key comes from the seed and it). */
  function handleOf(name, taken) {
    const base = String(name).normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '').toLowerCase().slice(0, 20);
    let h;
    do h = `${base.length >= 2 ? base : 'member'}-${crypto.randomBytes(2).toString('hex')}`; while (taken(h));
    return h;
  }

  // What the neighbours can hand to `id`: free units (not promised in open offers) of attested goods and services, no
  // obligations; the nearest people first
  function makeGiver(id, region, home) {
    const { S: S0, profiles: P } = n.state();
    const at = home || P.get(id)?.home, dist = (p) => (at && p?.home ? km(at, p.home) : 1e4);
    const isDonor = (pid) => pid !== id && pid !== n.identity.id && !n.reserved.has(pid) && pid !== n.selfId() && !!n.demoIdentity(pid);
    const donors = [...S0.persons.values()].filter(p => p.start_paid && !p.left && isDonor(p.id)).map(p => p.id)
      .sort((a, b) => ((P.get(b)?.region === region) - (P.get(a)?.region === region)) || dist(P.get(a)) - dist(P.get(b)));
    const val = (h) => n.state().S.market.get(h.def.id)?.value || 0;
    const free = (owners = donors) => {
      const { S } = n.state(), offered = new Map(), out = [];
      for (const x of S.offers.values()) if (x.open) offered.set(`${x.seller}|${x.holding}`, (offered.get(`${x.seller}|${x.holding}`) || 0) + x.units_left);
      for (const h of S.holdings.values()) {
        if (h.revoked || h.obligation || (h.gsp === 'good' && !h.minted) || !['good', 'service'].includes(h.gsp)) continue;
        for (const [o, u] of h.owners) { const k = u - (offered.get(`${o}|${h.id}`) || 0); if (k > 0 && owners.includes(o)) out.push({ h, owner: o, units: k }); }
      }
      return out.sort((a, b) => owners.indexOf(a.owner) - owners.indexOf(b.owner) || (a.h.id < b.h.id ? -1 : 1));
    };
    const g = {
      donors, val, free, count: 0,
      worth: () => personView(n.state().S, id).wealth?.value || 0,
      give(x, units) { const r = n.sign(x.owner, 'give', { holding: x.h.id, units, to: id }); if (r.applied) g.count++; return r.applied; },
      /** the monthly package of my region (else the demo's voted one): its goods and services, not the obligations */
      async pack() {
        const S1 = n.state().S, reg = S1.persons.get(id)?.region || region;
        const pk = S1.packages?.get(reg) || S1.packages?.get('global') || [...(S1.packages?.values() || [])][0] || packageOf(S1, reg);
        const defs = new Set();
        for (const it of (pk?.items || []).filter(it => !it.obligation)) {
          const def = n.catalog().resolve(it.def);
          if (!def) continue;
          defs.add(def.id);
          let left = it.units;
          for (const x of free().filter(x => x.h.def.id === def.id)) {
            if (left <= 0) break;
            const u = Math.min(left, x.units);
            if (g.give(x, u)) left -= u;
          }
          await pause();
        }
        return defs;
      },
      /** other vouchers, one kind at a time (none above 750 gL: several kinds), the dearest that fits first, to ≈ the target */
      async fill(seen = new Set()) {
        for (let round = 0; round < 60; round++) {
          const rest = ONBOARD_VALUE - g.worth();
          if (rest < ONBOARD_VALUE * 0.02) break;
          const x = free().filter(x => !seen.has(x.h.def.id) && val(x.h) > 0 && val(x.h) <= Math.min(rest * 1.05, ONBOARD_VALUE * 0.15)).sort((a, b) => val(b.h) - val(a.h))[0];
          if (!x) break;
          seen.add(x.h.def.id);
          g.give(x, Math.max(1, Math.min(x.units, 3, Math.floor((rest * 1.05) / val(x.h)))));
          if (round % 4 === 3) await pause();
        }
      },
    };
    return g;
  }

  // barter rings and packed deals, like the demo's people have (user 2026-12-19: "recorded events of activity of
  // trades, rings and packed deals"): the matcher's fair ones with me in them, else balanced by hand from what people
  // wish and hold — posted by me, signed by every party, the last signature swaps the vouchers
  async function dealsFor(id, g, { mine = [], pkgDefs = new Set(), counts }) {
    const sign = (who, type, body, o) => n.sign(who, type, body, o);
    const tol = (Number(n.state().S.rules?.trade?.barter_tolerance_pct) || 15) / 100;
    const signable = (pid) => pid === id || g.donors.includes(pid);
    // post it (me), every party signs; the last signature swaps the vouchers
    const close = (legs) => {
      const ring = sign(id, 'ring', ringBody({ legs }));
      if (!ring.applied) return false;
      for (const party of [...new Set(legs.flatMap(l => [l.from, l.to]))]) sign(party, 'ring_sign', { ring: ring.event._hash }, { other_parent: ring.event._hash });
      return n.state().S.rings?.get(ring.event._hash)?.status === 'done';
    };
    const fairOf = (vals) => (Math.max(...vals) - Math.min(...vals)) / Math.max(...vals) <= tol;
    // units for each leg (≤ what is free) so every party gives about what it gets: the smallest total that fits
    const balance = (legs) => {
      let best = null;
      const rec = (i, us) => {
        if (i === legs.length) { const vals = us.map((u, k) => u * legs[k].v); if (fairOf(vals) && (!best || vals[0] < best.v)) best = { us: [...us], v: vals[0] }; return; }
        for (let u = 1; u <= Math.min(legs[i].free, 12); u++) { us.push(u); rec(i + 1, us); us.pop(); }
      };
      rec(0, []);
      return best && legs.map((l, k) => ({ from: l.from, to: l.to, holding: l.holding, units: best.us[k] }));
    };
    // the matcher's own first (fair, with me, every party one this node signs for)
    const mineIn = (r) => r.fair && r.parties.includes(id) && r.parties.every(signable);
    const found = findRings(n.state().S, { limit: 20, maxLen: 4, focus: id }).find(mineIn);
    if (found && close(found.legs)) counts.rings++;
    const wishesOf = (S, who) => new Set([...(S.wishes?.get(who)?.values() || [])].map(w => w.def));
    // else a circle me → A → B → me: A wishes what I give, B wishes what A gives; I wish what B gives (a wish like any)
    if (!counts.rings) {
      // what I give: any voucher I hold free (my own first, then the package's)
      const S = n.state().S, my = g.free([id]).sort((p, q) => pkgDefs.has(p.h.def.id) - pkgDefs.has(q.h.def.id));
      let tries = 0;
      outer: for (const x of my) for (const a of g.donors.slice(0, 40)) {
        if (!wishesOf(S, a).has(x.h.def.id)) continue;
        for (const y of g.free([a]).filter(y => y.h.def.id !== x.h.def.id)) for (const b of g.donors.slice(0, 40)) {
          if (b === a || !wishesOf(S, b).has(y.h.def.id)) continue;
          const z = g.free([b]).find(z => ![x.h.def.id, y.h.def.id].includes(z.h.def.id) && !pkgDefs.has(z.h.def.id) && g.val(z.h) > 0);
          if (!z) continue;
          const legs = balance([{ from: id, to: a, holding: x.h.id, free: x.units, v: g.val(x.h) }, { from: a, to: b, holding: y.h.id, free: y.units, v: g.val(y.h) }, { from: b, to: id, holding: z.h.id, free: z.units, v: g.val(z.h) }]);
          if (!legs) continue;
          if (!wishesOf(n.state().S, id).has(z.h.def.id) && sign(id, 'wish', { def: ref(z.h.def), units: legs[2].units }).applied) counts.wishes++;
          if (close(legs)) { counts.rings++; break outer; }
          if (++tries >= 8) break outer;
        }
      }
    }
    await pause();
    // a packed deal (a barter with one person, signed by both): the matcher's, else mine with a neighbour, balanced —
    // the one who wishes what I give first
    const pack = findPacks(n.state().S, { limit: 20, focus: id }).find(mineIn);
    if (pack && close(pack.legs)) counts.packs++;
    if (!counts.packs) {
      const S = n.state().S, my = g.free([id]);
      const others = g.free().filter(t => !pkgDefs.has(t.h.def.id) && g.val(t.h) > 0);
      let tries = 0;
      outer: for (const x of my) {
        const cands = others.filter(t => t.h.def.id !== x.h.def.id).sort((p, q) => wishesOf(S, q.owner).has(x.h.def.id) - wishesOf(S, p.owner).has(x.h.def.id));
        for (const t of cands.slice(0, 6)) {
          const legs = balance([{ from: id, to: t.owner, holding: x.h.id, free: x.units, v: g.val(x.h) }, { from: t.owner, to: id, holding: t.h.id, free: t.units, v: g.val(t.h) }]);
          if (!legs) continue;
          if (close(legs)) { counts.packs++; break outer; }
          if (++tries >= 6) break outer;
        }
      }
    }
  }

  // No match: a new member with a whole history of its own
  async function newcomer(name, region, home, extra, step) {
    step('your key and your profile');
    const handle = handleOf(name, (h) => [...n.profiles().values()].some(p => p.handle === h));
    const ident = identityFromSeed(crypto.createHash('sha256').update(`${n.keySeed}:${handle}`).digest());
    const id = ident.id;
    const prof = newPerson(ident, { handle, display_name: name, ...(region ? { region } : {}), ...(home ? { home } : {}), ...extra });
    n.sandboxProfiles.set(id, prof);
    n.invalidate();
    await pause();
    const counts = { vouches: 0, package: 0, registered: 0, attests: 0, wishes: 0, trades: 0, ratings: 0, rings: 0, packs: 0, commons: 0, priorities: 0, votes: 0, gifts: 0 };
    const sign = (who, type, body, o) => n.sign(who, type, body, o);

    step('joining: the neighbours vouch for you');
    const j = sign(id, 'person_join', {});
    if (!j.applied) { n.sandboxProfiles.delete(id); n.invalidate(); throw bad(`could not join: ${j.why}`); }
    const g = makeGiver(id, region, home);
    const need = Number(n.state().S.rules?.start_pack?.vouches_required) || 2;
    for (const v of g.donors) { if (counts.vouches >= need) break; if (sign(v, 'vouch', { person: id }).applied) counts.vouches++; }
    if (!member(n.state().S, id)) throw bad('not enough members could vouch for the new member');
    await pause();

    step('your monthly package');
    const c0 = g.count, pkgDefs = await g.pack();
    counts.package = g.count - c0;
    const pkgValue = g.worth();

    step('your own vouchers: what you make');
    const all = n.catalog().list().filter(d => ['good', 'service'].includes(d.gsp) && d.ref_value > 0 && d.ref_value <= 5000 && d.repo !== 'infrastructure'
      && !(Array.isArray(d.raw?.inputs) && d.raw.inputs.length) && !['project_effort', 'industry_effort'].includes(d.voucher || d.raw?.voucher) && d.raw?.schema !== 'ca.factory/1');
    const mine = [];
    // what the others wish for first: then a ring or a packed deal can close with what I make
    const wanted = new Set([...(n.state().S.wishes?.entries() || [])].filter(([who]) => who !== id).flatMap(([, m]) => [...m.values()].map(w => w.def)));
    for (const gsp of ['service', 'good']) {
      const list = all.filter(d => d.gsp === gsp && !pkgDefs.has(d.id));
      if (!list.length) continue;
      const pref = list.filter(d => wanted.has(d.id));
      const d = pick(pref.length ? pref : list), units = Math.max(2, Math.min(12, Math.floor(30_000 / d.ref_value)));
      const r = sign(id, 'gsp_register', { def: ref(d), units }, { loc: home ? { ...home, ...(region ? { region } : {}) } : undefined });
      if (!r.applied) continue;
      counts.registered++;
      mine.push({ h: r.event._hash, def: d, units });
      if (gsp === 'good') {   // the neighbours attest it (a Good changes hands only once attested)
        const want = Number(n.state().S.rules?.goods?.attest_required) || 0;
        for (const a of g.donors.slice(0, Math.max(want, 1) + 2)) { if (n.state().S.holdings.get(r.event._hash)?.minted) break; if (sign(a, 'attest', { holding: r.event._hash }).applied) counts.attests++; }
      }
    }
    await pause();

    step('your wishes');
    // what the neighbours hold free first (a ring or a packed deal can bring it), then anything
    const held = new Set(g.free().map(x => x.h.def.id));
    const wishable = [...all].sort(() => crypto.randomInt(3) - 1).filter(d => !pkgDefs.has(d.id) && !mine.some(m => m.def.id === d.id)).sort((a, b) => held.has(b.id) - held.has(a.id));
    for (const d of wishable.slice(0, 3)) {
      if (sign(id, 'wish', { def: ref(d), units: int(1, 4) }).applied) counts.wishes++;
    }
    await pause();

    step('trades: your offers answered, an offer of theirs taken, ratings');
    const rate = (trade, by, other) => { if (sign(by, 'rate', { trade, stars: int(4, 5) }).applied) counts.ratings++; if (other && sign(other, 'rate', { trade, stars: int(4, 5) }).applied) counts.ratings++; };
    // (a) mine: a few units of what I make for something a neighbour holds, worth about the same (fair: they answer)
    for (const m of mine) {
      const H = n.state().S.holdings.get(m.h);
      if (!H || (H.gsp === 'good' && !H.minted)) continue;
      const vH = g.val(H), have = H.owners.get(id) || 0;
      const x = g.free().find(x => !pkgDefs.has(x.h.def.id) && x.h.def.id !== H.def.id && g.val(x.h) >= vH && g.val(x.h) <= vH * Math.min(have, 4));
      if (!x) continue;
      const u = Math.max(1, Math.min(have, Math.round(g.val(x.h) / vH)));
      const o = sign(id, 'offer', { holding: m.h, units: u, per: u, want: [{ def: ref(x.h.def), units: 1 }] });
      if (!o.applied) continue;
      const a = n.demoAnswer(o.event._hash);
      if (a?.by) { counts.trades++; rate(a.event, id, a.by); }
    }
    // (b) theirs: an open offer I can meet (a gift, or what it wants from what I hold), small
    {
      const { S } = n.state(), mineFree = (def) => [...S.holdings.values()].filter(h => !h.revoked && !h.obligation && h.def.id === def && (h.owners.get(id) || 0) > 0);
      const opens = [...S.offers.values()].filter(o => o.open && o.seller !== id && (!o.to || o.to === id) && o.units_left >= (o.per || 1) && Date.parse(o.expires_at || '9999') > Date.parse(S.as_of || 0));
      let took = 0;
      for (const o of opens.sort(() => crypto.randomInt(3) - 1)) {
        if (took >= 2) break;
        const h = S.holdings.get(o.holding);
        if (!h || g.val(h) * (o.per || 1) > 60_000) continue;
        const give = [];
        let ok = true;
        for (const w of o.want || []) {
          let left = w.units;
          for (const x of mineFree(w.def)) { if (left <= 0) break; const k = Math.min(left, x.owners.get(id)); give.push({ holding: x.id, units: k }); left -= k; }
          if (left > 0) { ok = false; break; }
        }
        if (!ok) continue;
        const r = sign(id, 'accept', { offer: o.id || o.hash, units: o.per || 1, ...(give.length ? { give } : {}) }, { other_parent: o.id || o.hash });
        if (r.applied) { took++; counts.trades++; rate(r.event._hash, id, n.demoIdentity(o.seller) && !n.reserved.has(o.seller) ? o.seller : null); }
      }
    }
    await pause();

    // barter rings and packed deals, like the demo's people have (user 2026-12-19: "recorded events of activity of
    // trades, rings and packed deals"): the matcher's fair ones with me in them, posted by me, signed by every party —
    // the last signature swaps the vouchers; no packed deal found: my own with a neighbour (packWith, balanced)
    step('barter rings and packed deals: with you in, the units balanced');
    await dealsFor(id, g, { mine, pkgDefs, counts });
    await pause();

    step('the commons: a gift to the pool, your priorities, your votes');
    {
      const { S, events } = n.state(), reg = S.persons.get(id)?.region || region || 'global';
      const cheap = [...S.holdings.values()].filter(h => !h.revoked && !h.obligation && (h.gsp !== 'good' || h.minted) && (h.owners.get(id) || 0) > 0).sort((a, b) => g.val(a) - g.val(b))[0];
      if (cheap && sign(id, 'give', { holding: cheap.id, units: 1, to: `pool:${reg}` }).applied) counts.commons++;
      const targets = [...new Set(events.filter(e => e.type === 'priority').map(e => e.body?.target).filter(Boolean))].sort(() => crypto.randomInt(3) - 1).slice(0, 4);
      for (const t of targets) if (sign(id, 'priority', { target: t, value: int(1, 5) }).applied) counts.priorities++;
      const asOf = Date.parse(S.as_of || 0);
      for (const p of [...S.proposals.values()].filter(p => p.status === 'open' && Date.parse(p.closes_at) > asOf).slice(0, 4)) {
        if (sign(id, 'vote', { proposal: p.id, value: int(1, 5) }).applied) counts.votes++;
      }
    }
    await pause();

    step('more vouchers from the neighbours, to ≈ 5,000 gL');
    const c1 = g.count;
    await g.fill(new Set(pkgDefs));
    counts.gifts = g.count - c1;

    n.takeClaim({ as: id, handle, name, region, created: true, profile: prof });
    step('done');
    const S = n.state().S;
    return { mode: 'new', id, handle, region: S.persons.get(id)?.region || region, vouched: counts.vouches, vouchers: personView(S, id).holdings.length, value: g.worth(), package_value: pkgValue, counts };
  }

  // the waiting widget's job: one at a time, polled
  let job = null;
  const jobView = () => (job ? { running: job.running, steps: job.steps, result: job.result, error: job.error, status: job.status } : null);
  function start(f) {
    if (job?.running) return jobView();
    form(f);
    ready();
    job = { running: true, steps: [], result: null, error: null };
    const j = job;
    (async () => {
      try { j.result = await onboard(f, { step: (s) => j.steps.push(s) }); }
      catch (e) { j.error = e.message; j.status = e.status || 500; }
      finally { j.running = false; }
    })();
    return jobView();
  }
  return { needsOnboard, regions, people, regionAt, onboard, start, job: jobView };
}
