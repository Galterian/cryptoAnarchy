// One cryptoAnarchy peer (template: chaosD6 peer.mjs + profile-radicle.mjs, without the game).
// Owns: the local person identity, the person's own HashGraph branch (appends), the Profiles branch, the catalog,
// and the folded ledger. Reads union everything the HashGraph/Profiles clones and Radicle storage hold.
//
//   const node = openNode({ home, root })    home = ~/.local/share/cryptoanarchy (identity.pem, config.json)
//   node.act(type, body, { other_parent, loc })  → { event, result }   sign + append + refold
//   node.state()                                 → folded ledger (cached until the next append/sync)
import { createChatStore, makeChat } from './gsp-chat.mjs';
import { gspBranch } from './gsp.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { loadOrCreateIdentity, identityFromSeed } from './identity.mjs';
import { makeEvent, eventHash } from './events.mjs';
import { liveValid } from './live.mjs';
import { foldLedger, verifiedKeys, rememberVerified, shelfCan, foldMore, rulesStamp } from './economy.mjs';
import { makeOnboarding } from './onboard.mjs';
import { readPieceRepo } from './piece-sync.mjs';
import { loadCatalog } from './catalog.mjs';
import { appendEvents, readAllEvents, lastEventOf, branchFor } from './hashgraph-store.mjs';
import { loadProfiles, saveProfile, newPerson, updatePerson, personBranch } from './profiles.mjs';
import { ensureRepo } from './gitstore.mjs';
import * as rad from './radicle.mjs';

const ENV = globalThis.__caEnv ?? process.env;
const shown = (p) => p?.display_name || p?.handle;   // the name shown for a person
export const defaultHome = () => ENV.CA_HOME || path.join(ENV.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'cryptoanarchy');

// Demo mode (`ca serve --demo file`): events + profiles + rules come from a file, nothing is written. Acts there go to
// an in-memory sandbox, signed as this node or — with the demo's key seed — as any demo person (`as`), until restart.
// Demo peers (user 2026-12-09: "make trades between my phone and my desktop as different accounts … fully participant
// peers"): the sandbox is shared — peerEvents / peerReceive move its signed events between nodes (verified, a fork of
// anyone's chain refused). One node hosts the demo people (answers = true): only it signs for them (offers answered,
// station swaps, redeems and pick-ups acknowledged), so no demo person's chain forks. players: the people humans play
// (galt, the phone's person) — the host never signs for them. as: the person this node plays by default (the phone).
/** A demo's rules, brought up to the rules file (same versions only): the simulator's own fields are kept. */
export function demoRules(demo, read) {
  let cur;
  try { cur = read(); } catch { return demo; }
  const ids = (r) => (r.versions || []).map(v => v.version).join(',');
  if (!cur?.versions?.length || ids(cur) !== ids(demo)) return demo;
  const out = JSON.parse(JSON.stringify(cur)), a = out.versions.at(-1).data, b = demo.versions.at(-1).data;
  a.trade.settlement = b.trade?.settlement ?? a.trade.settlement;
  a.start_pack.genesis = b.start_pack?.genesis ?? a.start_pack.genesis;
  a.governance.genesis_officers = b.governance?.genesis_officers ?? a.governance.genesis_officers;
  return out;
}
export function openNode({ home = defaultHome(), root, rulesFile, events: fixedEvents = null, profiles: fixedProfiles = null, rules: fixedRules = null, keySeed = null, players = [], answers = true, sandboxFile = null, publishDemo = null, pieceOnly = false, as: defaultAs = null } = {}) {
  root = root || ENV.CA_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const repos = {
    hashgraph: ENV.CA_HASHGRAPH_DIR || path.join(root, 'cryptoAnarchy-HashGraph'),
    profiles: ENV.CA_PROFILES_DIR || path.join(root, 'cryptoAnarchy-Profiles'),
  };
  // The published repos (tools/publish/rids.json): read their Radicle storage too, so other people's branches count.
  let RIDS = {};
  try { RIDS = JSON.parse(fs.readFileSync(path.join(root, 'cryptoAnarchy', 'tools', 'publish', 'rids.json'), 'utf8')); } catch { /* not published */ }
  const identity = loadOrCreateIdentity(home);
  const fileRules = () => JSON.parse(fs.readFileSync(rulesFile || path.join(root, 'cryptoAnarchy', 'rules', 'economy.json'), 'utf8'));
  const rules = fixedRules || fileRules();
  let cache = null, live = null, actor = null;
  // the rules this node folds with, those on disk now (newer: restart to use them), and the stop: the network's rules
  // (the published version.json) are newer than mine and in force — what I would sign, the others may refuse
  let behind = null;
  const rulesInfo = () => { let disk = null; if (!fixedRules) { try { disk = rulesStamp(fileRules()); } catch { /* unreadable: no restart hint */ } } return { loaded: rulesStamp(rules), disk, behind }; };
  const setRulesBehind = (b) => { behind = b && typeof b.version === 'string' ? { version: b.version, from: b.from || null } : null; };
  const sandbox = [];
  const sandboxProfiles = new Map();   // demo: profiles edited in the sandbox (memory, like its events)
  // the sandbox kept on disk and published (src/demo-live.mjs): a restart loads it back; published = on Radicle
  const published = new Set(), savedFromPeer = [];   // savedFromPeer: the events a peer sent (a restart keeps whom they play)
  if (fixedEvents && sandboxFile) {
    try {
      const saved = JSON.parse(fs.readFileSync(sandboxFile, 'utf8'));
      // only what continues the demo's chains: a sandbox of an older demo (the demo regenerated since; user 2026-12-13:
      // "the priority set is reseted") would wait forever for the seqs between, and every new act of theirs with it
      const tip = new Map();   // author → { seq, hash } of the demo's last event, then of the sandbox's kept ones
      for (const e of fixedEvents) if (!tip.has(e.author) || e.seq > tip.get(e.author).seq) tip.set(e.author, { seq: e.seq, e });
      for (const t of tip.values()) { t.hash = eventHash(t.e); delete t.e; }
      const stale = [];
      for (const e of [...(saved.events || [])].sort((x, y) => x.seq - y.seq)) {
        const t = tip.get(e.author) || { seq: 0, hash: null };
        if (e.seq !== t.seq + 1 || (e.seq > 1 && e.self_parent !== t.hash)) { stale.push(e); continue; }
        const h = eventHash(e);
        tip.set(e.author, { seq: e.seq, hash: h });
        sandbox.push(e); if ((saved.published || []).includes(h)) published.add(h);
        if ((saved.from_peer || []).includes(h)) savedFromPeer.push(e);
      }
      if (stale.length) {
        const keep = `${sandboxFile}.stale-${new Date().toISOString().slice(0, 10)}`;
        try { fs.copyFileSync(sandboxFile, keep); } catch { /* not kept */ }
        console.warn(`sandbox: ${stale.length} of its ${(saved.events || []).length} events do not follow the demo's chains (an older demo's): left out — the file as it was: ${keep}`);
      }
      for (const p of saved.profiles || []) sandboxProfiles.set(p.id, p);
    } catch { /* a fresh sandbox */ }
  }
  const reserved = new Set(players), fromPeer = new Set(savedFromPeer.map(e => eventHash(e)));
  if (answers) for (const e of savedFromPeer) if (e.author !== identity.id) reserved.add(e.author);
  // The onboarding's claim (user 2026-12-14): the demo person this node took over, or the new member made for it —
  // kept in the home (it outlives an APK update), with its signed profile
  const claimFile = path.join(home, 'demo-claim.json');
  let claim = null;
  if (fixedEvents) {
    try { claim = JSON.parse(fs.readFileSync(claimFile, 'utf8')); } catch { /* not onboarded */ }
    const p = claim?.profile;
    if (p?.id && !(sandboxProfiles.get(p.id)?.rev >= p.rev)) sandboxProfiles.set(p.id, p);
  }
  const findDemo = (k) => fixedProfiles?.find(x => x.handle === k || x.id === k) || [...sandboxProfiles.values()].find(x => x.handle === k || x.id === k) || null;
  const defaultActor = () => { const k = defaultAs || claim?.as; return (k && findDemo(k)?.id) || null; };
  const selfId = () => defaultActor() || identity.id;
  // Events received live (gossip / Nostr / pulls) that Radicle has not brought yet. Pure cache: deleting it loses
  // nothing once the authors have pushed their ledger branches.
  const inbox = path.join(home, 'inbox');
  // GSP chats and direct messages: kept here, carried by the live tiers (src/gsp-chat.mjs)
  const chat = createChatStore(path.join(home, 'chat'));

  // read once (some hundred files, slow over \\wsl.localhost); a sync reads them again
  let catalogMemo = null;
  const catalog = () => catalogMemo || (catalogMemo = loadCatalog(root));
  function readAll() {
    if (fixedEvents) return { events: [...fixedEvents, ...sandbox], sources: [{ branch: 'demo', namespace: null, new_events: fixedEvents.length }, ...(sandbox.length ? [{ branch: 'demo sandbox (memory)', namespace: null, new_events: sandbox.length }] : [])] };
    // --piece-only (src/piece-sync.mjs): my own branch, the branches of my piece fetched single-branch at depth 1, the
    // live inbox — not the full clone nor the whole Radicle storage
    const out = readAllEvents(repos.hashgraph);
    if (pieceOnly) { const mine = branchFor(identity.id); out.events = out.events.filter(e => e.author === identity.id); out.sources = out.sources.filter(s => s.branch === mine); const pc = readPieceRepo(home); const seen = new Set(out.events.map(eventHash)); for (const e of pc.events) if (!seen.has(eventHash(e))) out.events.push(e); out.sources.push(...pc.sources); }
    const st = pieceOnly ? '' : rad.storageDir(ENV.CA_HASHGRAPH_RID || (fixedEvents ? '' : RIDS['cryptoAnarchy-HashGraph']) || '');
    if (fs.existsSync(inbox)) {
      const seen = new Set(out.events.map(eventHash));
      let n = 0;
      for (const f of fs.readdirSync(inbox).filter(f => f.endsWith('.json'))) {
        try { const e = JSON.parse(fs.readFileSync(path.join(inbox, f), 'utf8')); if (!seen.has(eventHash(e))) { out.events.push(e); n++; } } catch { /* partial write */ }
      }
      out.sources.push({ branch: 'inbox (live)', namespace: null, new_events: n });
    }
    if (st) {
      const more = readAllEvents(st);
      const seen = new Set(out.events.map(eventHash));
      for (const e of more.events) if (!seen.has(eventHash(e))) out.events.push(e);
      out.sources.push(...more.sources);
    }
    return out;
  }
  function profiles() {
    if (fixedProfiles) return { profiles: new Map([...fixedProfiles.map(x => [x.id, x]), ...sandboxProfiles]), problems: [] };
    const p = fs.existsSync(path.join(repos.profiles, '.git')) ? loadProfiles(repos.profiles) : { profiles: new Map(), problems: [] };
    const st = rad.storageDir(ENV.CA_PROFILES_RID || (fixedEvents ? '' : RIDS['cryptoAnarchy-Profiles']) || '');
    if (st) { const q = loadProfiles(st); for (const [k, v] of q.profiles) if (!p.profiles.has(k) || p.profiles.get(k).rev < v.rev) p.profiles.set(k, v); p.problems.push(...q.problems); }
    return p;
  }

  // the signatures already checked, kept in the home: a restart checks only the new ones
  const verifiedFile = path.join(home, 'verified-events.json');
  let verifiedSaved = 0;
  try { const k = JSON.parse(fs.readFileSync(verifiedFile, 'utf8')); rememberVerified(k); verifiedSaved = k.length; } catch { /* none yet */ }
  function saveVerified() {
    const k = verifiedKeys();
    if (k.length <= verifiedSaved) return;
    try { fs.writeFileSync(verifiedFile, JSON.stringify(k)); verifiedSaved = k.length; } catch { /* a read-only home: check them again next time */ }
  }
  function state({ asOf } = {}) {
    if (cache && !asOf) return cache;
    const { events, sources } = readAll();
    const P = profiles();
    const cat = catalog();
    const S = foldLedger(events, { rules, catalog: cat, profiles: P.profiles, asOf: asOf || (fixedEvents ? events.reduce((m, e) => (e.at > m ? e.at : m), '') : new Date().toISOString()) });
    if (!asOf) saveVerified();
    const withHash = events.map(e => ({ ...e, _hash: eventHash(e) }));
    const out = { S, events: withHash, sources, profiles: P.profiles, profileProblems: P.problems, catalog: cat };
    if (!asOf) cache = out;
    return out;
  }
  const invalidate = () => { cache = null; };
  // the demo's state folded on with one new sandbox event, not the whole demo again (user 2026-12-13: 2 s a click);
  // anything foldMore cannot continue (an older event, a broken chain): false, the caller folds it all again
  function foldOn(event, h) {
    if (!cache || !fixedEvents) return false;
    const asOf = event.at > cache.S.as_of ? event.at : cache.S.as_of;
    try { if (!foldMore(cache.S, [event], { asOf })) return false; } catch { return false; }
    cache = { ...cache, events: [...cache.events, { ...event, _hash: h }] };
    return true;
  }

  /** The demo key of a demo person (sha256 of keySeed:handle, as the simulation made it), or this node's own. */
  function demoIdentity(id) {
    if (!id || id === identity.id) return identity;
    const p = fixedProfiles?.find(x => x.id === id) || sandboxProfiles.get(id);
    if (!p || !keySeed) return null;
    const ident = identityFromSeed(crypto.createHash('sha256').update(`${keySeed}:${p.handle}`).digest());
    return ident.id === id ? ident : null;
  }
  /** A chat message signed by whoever acts now (the demo person being played, or this node). */
  function signChat(fields) {
    const who = fixedEvents ? (actor || selfId()) : identity.id, signer = fixedEvents ? demoIdentity(who) : identity;
    if (!signer) throw Object.assign(new Error(`cannot sign for ${String(who).slice(0, 12)} in this demo`), { status: 400 });
    if (fixedEvents && !fields.at) {   // the demo runs on its own clock: a message comes after the sandbox's last event
      const last = state().events.reduce((m, e) => (e.at > m ? e.at : m), '');
      const t = Math.max(Date.now(), Date.parse(last || 0) + 1000, Date.parse(chat.last() || 0) + 1000);
      fields = { ...fields, at: new Date(t).toISOString() };
    }
    return makeChat(signer, fields);
  }
  /** Demo: who the next acts are signed as (null = this node). */
  function actAs(id) {
    if (!fixedEvents) return;
    if (id && !demoIdentity(id)) throw Object.assign(new Error('demo: no key for that person'), { status: 400 });
    // a peer plays only its own person; the host signs for the demo people (so no demo person's chain forks)
    if (id && !answers && id !== defaultActor() && id !== identity.id) throw Object.assign(new Error('this peer plays only its own person: act as the demo people on the host (the desktop)'), { status: 400 });
    actor = id || defaultActor();
  }
  function sandboxSign(who, type, body, { other_parent, loc, gapMs = 60_000 } = {}) {
    const signer = demoIdentity(who), cur = state();
    const strip = ({ _hash, ...e }) => e;
    const mine = cur.events.filter(e => e.author === who).sort((a, b) => a.seq - b.seq);
    const prof = cur.profiles.get(who);
    const where = loc || (prof?.home ? { lat: prof.home.lat, lon: prof.home.lon, ...(prof.region ? { region: prof.region } : {}) } : undefined);
    const last = cur.events.reduce((m, e) => (e.at > m ? e.at : m), '');
    const event = makeEvent({ type, body, author: who, signerIdentity: signer, prev: mine.length ? strip(mine.at(-1)) : null, other_parent, loc: where, at: new Date(Date.parse(last) + gapMs).toISOString() });
    sandbox.push(event);
    const h = eventHash(event);
    if (!foldOn(event, h)) invalidate();
    const rej = state().S.rejected.find(r => r.hash === h);
    return { event: { ...event, _hash: h }, applied: !rej, why: rej?.why || '' };
  }
  // The demo people answer a sandbox offer: the nearest member who holds what it wants (for all its units; a gift:
  // the nearest member, one bundle) takes it, signed with their demo key — if it is fair for them: what they hand over
  // is worth at most the barter tolerance more than what they get (market values). A rejected try is dropped.
  function demoAnswer(offerHash) {
    const { S, profiles: P } = state(), o = S.offers.get(offerHash);
    if (!o?.open || !keySeed || !answers) return null;
    const me = P.get(o.seller), dist = (p) => (me?.home && p?.home ? Math.hypot(p.home.lat - me.home.lat, p.home.lon - me.home.lon) : 9);
    const per = o.per || 1, bundles = o.want ? o.units_left : per;
    const val = (def) => S.market.get(def)?.value || 0, tol = 1 + (Number(S.rules?.trade?.barter_tolerance_pct) || 15) / 100;
    if (o.want && o.want.reduce((a, w) => a + val(w.def) * (w.units * bundles) / per, 0) > tol * val(o.def) * bundles) return { unfair: true };
    // free units: what is not already promised in the person's own open offers
    const offered = new Map();
    for (const x of S.offers.values()) if (x.open) offered.set(`${x.seller}|${x.holding}`, (offered.get(`${x.seller}|${x.holding}`) || 0) + x.units_left);
    const held = (id, def) => [...S.holdings.values()].filter(h => !h.revoked && h.def.id === def).map(h => ({ holding: h.id, units: (h.owners.get(id) || 0) - (offered.get(`${id}|${h.id}`) || 0) })).filter(x => x.units > 0);
    const cands = [...S.persons.values()].filter(p => p.start_paid && !p.left).map(p => p.id).filter(id => id !== o.seller && id !== identity.id && !reserved.has(id) && id !== selfId() && (!o.to || o.to === id) && demoIdentity(id))
      .map(id => {
        if (!o.want) return { id, give: [] };
        const give = [];
        for (const w of o.want) { let need = (w.units * bundles) / per; for (const h of held(id, w.def)) { if (need <= 0) break; const n = Math.min(need, h.units); give.push({ holding: h.holding, units: n }); need -= n; } if (need > 0) return null; }
        return { id, give };
      }).filter(Boolean).sort((a, b) => dist(P.get(a.id)) - dist(P.get(b.id)));
    for (const c of cands.slice(0, 4)) {
      const r = sandboxSign(c.id, 'accept', { offer: offerHash, units: bundles, ...(c.give.length ? { give: c.give } : {}) }, { other_parent: offerHash });
      if (r.applied) return { by: c.id, name: shown(P.get(c.id)) || c.id, units: bundles, event: r.event._hash };
      if (process.env.CA_DEBUG) console.error('demoAnswer', c.id.slice(0, 10), r.why);
      sandbox.pop();
      invalidate();
    }
    return null;
  }
  // A public Barter station is always open (user 2026-12-09: "I should always be able to barter my stuff on the public
  // barter Stations"): the host acknowledges a swap, redeem or pick-up at a demo station (the one named, or for 'any'
  // the nearest station) with that station's demo key.
  // A demo station acks a swap / pick-up only when it is scanned — never by itself at signing (user 2026-12-10: "Sign and
  // append does not automatically change the status. It is changed once scanned from other person or scanner at the
  // Station. Put a test button to simulate that: Test: Scan Done"). scanDone(hash) is that scan, signed with a demo
  // station's seeded key (the nearest, or the one the swap names).
  function stationAnswer(e) {
    if (!keySeed || !['swap', 'redeem', 'pickup'].includes(e.type) || !e.body?.station) return null;
    const { events, profiles: P, S } = state();
    if (S.pending_swaps?.get(e._hash || eventHash(e))?.status !== 'pending') return null;
    // the stations: who acked before, and every shelf that holds stock (user 2026-12-11: the eggs sat at stations that never acked)
    const stations = [...new Set([...events.filter(x => x.type === 'station_ack' || x.type === 'station_stock').map(x => x.author), ...[...(S.stock?.values() || [])].flatMap(m => [...m.keys()])])].filter(id => id !== e.author && !reserved.has(id) && id !== selfId() && demoIdentity(id));
    const me = P.get(e.author), dist = (id) => { const h = P.get(id)?.home; return me?.home && h ? Math.hypot(h.lat - me.home.lat, h.lon - me.home.lon) : 9; };
    // 'any': the stations whose shelf holds the goods (or the same goods) first, then the nearest (user 2026-12-11)
    const items = e.type === 'swap' ? [] : Array.isArray(e.body.items) ? e.body.items : [{ holding: e.body.holding, units: e.body.units }];
    const serves = (id) => items.every(it => S.holdings.get(it.holding)?.obligation || shelfCan(S, it.holding, id, it.units));
    const pick = e.body.station === 'any' ? stations.sort((a, b) => serves(b) - serves(a) || dist(a) - dist(b)) : stations.filter(id => id === e.body.station);
    const h = e._hash || eventHash(e);
    const who = (id) => shown(P.get(id)) || id.slice(0, 10);
    let why = pick.length ? '' : !stations.length ? 'no demo station has acked anything yet'
      : e.body.station === e.author ? "a station acks someone else's pack"
      : `the station ${who(e.body.station)} is not a demo station (it is ${e.body.station === selfId() || e.body.station === identity.id ? 'me' : reserved.has(e.body.station) ? 'a played person' : 'not one that acks'}): it scans the QR itself — pick another station or any`;
    const mine = items.every(it => (S.holdings.get(it.holding)?.owners.get(e.author) || 0) >= it.units);   // else the ack says: not enough units
    if (e.body.station === 'any' && items.length && mine && pick.length && !serves(pick[0])) {   // no one shelf holds the whole pack: say where each is
      const at = (it) => { const h = S.holdings.get(it.holding); const ids = stations.filter(id => shelfCan(S, it.holding, id, it.units)); return `${h?.title || 'a voucher'} ×${it.units}: ${ids.length ? ids.slice(0, 4).map(who).join(', ') : 'no station'}`; };
      return { why: `no one station holds the whole pack — ${items.map(at).join(' · ')}. A pack is taken at one station: split it` };
    }
    for (const st of pick.slice(0, 3)) {
      const r = sandboxSign(st, 'station_ack', { [e.type]: h }, { other_parent: h });
      if (r.applied) return { by: st, name: shown(P.get(st)) || st, event: r.event._hash };
      why = why || r.why;
      sandbox.pop();
      invalidate();
    }
    return { why };   // it stays pending (the station could not do it now) until it expires
  }
  function sandboxAct(type, body, { other_parent, loc }) {
    const r = sandboxSign(actor || selfId(), type, body, { other_parent, loc });
    const answered = type === 'offer' && r.applied ? demoAnswer(r.event._hash) : null;
    const waits = r.applied && ['swap', 'redeem', 'pickup'].includes(type) && body.station ? { waits_for_scan: true } : {};
    return { ...r, sandbox: true, ...(answered?.by ? { answered } : answered?.unfair ? { unanswered: 'unfair' } : {}), ...waits };
  }
  /** Demo: the station scans this pending swap / pick-up ("Test: Scan Done") → { by, name, event } or { why } */
  function scanDone(hash) {
    const e = state().events.find(x => x._hash === hash && ['swap', 'redeem', 'pickup'].includes(x.type));
    if (!e) return { why: 'no such swap or pick-up' };
    return stationAnswer(e) || { why: 'it does not wait for a station' };
  }
  /** Demo: its receiver accepts a delivery ("Test: Accept Delivery as <To>", user 2026-12-14): "delivered" signed with the
   *  receiver's demo key — via a station, the station's (it confirms the good is on its shelf) → { by, name, event } | { why } */
  function acceptDelivery(id) {
    const { S, profiles: P } = state(), d = S.deliveries?.get(id);
    if (!d) return { why: 'no such delivery' };
    const by = d.drop || d.to;
    if (!by) return { why: 'to any station: the station that receives it confirms' };
    if (!demoIdentity(by)) return { why: `${shown(P.get(by)) || by.slice(0, 12)} is not a demo person this sandbox can sign for` };
    const r = sandboxSign(by, 'courier', { delivery: id, status: 'delivered' });
    if (!r.applied) { sandbox.pop(); invalidate(); return { why: r.why }; }
    return { by, name: shown(P.get(by)) || by.slice(0, 12), event: r.event._hash };
  }
  /** Demo peers: my sandbox events from index `from` (not the ones a peer sent me, unless all — the host relays them: with
   *  a phone and another desktop, each peer sees the other's offers; a peer drops its own echo by hash). */
  function peerEvents(from = 0, { all = false } = {}) {
    const f = Math.max(0, Math.min(Number(from) || 0, sandbox.length));
    return { total: sandbox.length, events: sandbox.slice(f).filter(e => all || !fromPeer.has(eventHash(e))) };
  }
  /** Demo peers: signed events from a peer → my sandbox (signature checked, a fork refused); the host answers them.
   *  player: the person that peer plays — a human now, so the host never signs for them again (it would fork their chain). */
  function peerReceive(events = [], { player = null } = {}) {
    if (!fixedEvents) throw Object.assign(new Error('peer sync is for the demo sandbox'), { status: 400 });
    if (typeof player === 'string' && /^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$/.test(player) && player !== identity.id) reserved.add(player);
    const cur = state(), have = new Set(cur.events.map(e => e._hash)), seq = new Map(cur.events.map(e => [`${e.author}|${e.seq}`, e._hash]));
    let added = 0; const refused = [];
    const fresh = [];
    for (const e of (Array.isArray(events) ? events : []).slice(0, 5000)) {
      const h = eventHash(e);
      if (have.has(h)) continue;
      if (!liveValid(e)) { refused.push({ hash: h, why: 'bad signature' }); continue; }
      const k = `${e.author}|${e.seq}`;
      if (seq.has(k) && seq.get(k) !== h) { refused.push({ hash: h, why: `fork of ${e.author.slice(0, 12)}… at seq ${e.seq}` }); continue; }
      sandbox.push(e); fromPeer.add(h); have.add(h); seq.set(k, h); fresh.push({ ...e, _hash: h }); added++;
      // a peer signs only as the person it plays (it never answers for the demo people): that person is a human's now —
      // also for a peer of an older build that does not say whom it plays
      if (answers && e.author !== identity.id) reserved.add(e.author);
    }
    if (added) invalidate();
    let answered = 0;
    const waits = [];
    for (const e of fresh) {
      if (e.type === 'offer' && demoAnswer(e._hash)?.by) answered++;
      if (['swap', 'redeem', 'pickup'].includes(e.type) && e.body?.station) waits.push({ hash: e._hash, why: 'waits for the station to scan it' });
    }
    return { added, answered, refused, waits };
  }
  /** Demo: let time pass (to the next month close, or some days) — one harmless signed event carries the new time. */
  function advance({ days, to } = {}) {
    if (!fixedEvents) throw Object.assign(new Error('only the demo clock can be moved'), { status: 400 });
    const { S, events } = state();
    const last = Date.parse(events.reduce((m, e) => (e.at > m ? e.at : m), ''));
    const target = to === 'next_month' && S.clock?.next_month ? S.clock.next_month + 60_000 : last + Math.max(1, Math.min(Number(days) || 1, 120)) * 86_400_000;
    const d = catalog().list()[0];
    const r = sandboxSign(actor || selfId(), 'wish', { def: { repo: d.repo, id: d.id }, units: 0 }, { gapMs: Math.max(60_000, target - last) });
    return { ...r, at: r.event.at };
  }

  // ---- the first start (src/onboard.mjs): the name, the region; the demo: a member of my region taken over, or a new
  // one with a whole history, every act signed in the sandbox
  function takeClaim(c) {
    claim = { ...c, at: new Date().toISOString() };
    try { fs.writeFileSync(claimFile, JSON.stringify(claim)); } catch (e) { console.warn(`onboarding: the claim is not kept (${e.message})`); }
    actor = c.as;
    invalidate();
  }
  const ob = makeOnboarding({
    demo: !!fixedEvents, keySeed, answers, identity, fixedProfiles, sandboxProfiles, reserved, state, invalidate, demoIdentity, demoAnswer, selfId,
    profiles: () => (fixedEvents ? state().profiles : profiles().profiles), catalog, myProfile: () => myProfile(), saveMyProfile: (p) => saveMyProfile(p), takeClaim,
    sign: (who, type, body, o) => { const r = sandboxSign(who, type, body, o); if (!r.applied) { sandbox.pop(); invalidate(); } return r; },
  });

  function act(type, body = {}, { other_parent, loc, author } = {}) {
    if (fixedEvents) return sandboxAct(type, body, { other_parent, loc });
    if (behind && (!behind.from || Date.now() >= Date.parse(behind.from))) return { event: null, applied: false, why: `this app folds the ledger with rules ${rulesStamp(rules)?.version}, the network with ${behind.version} since ${String(behind.from || '').slice(0, 10) || 'now'} — update the app first (what it signs now, the others may refuse)` };
    ensureRepo(repos.hashgraph);
    const who = author || identity.id;
    const prev = lastEventOf(repos.hashgraph, who);
    const me = myProfile();
    const where = loc || (me?.home ? { lat: me.home.lat, lon: me.home.lon, ...(me.region ? { region: me.region } : {}) } : undefined);
    const event = makeEvent({ type, body, author: who, signerIdentity: identity, prev, other_parent, loc: where });
    appendEvents(repos.hashgraph, [event]);
    invalidate();
    live?.publish(event);
    const { S } = state();
    const h = eventHash(event);
    const rej = S.rejected.find(r => r.hash === h);
    return { event: { ...event, _hash: h }, applied: !rej, why: rej?.why || '' };
  }

  /**
   * What act() would do, without appending anything: the next event of mine folded on top of the current state
   * (plus `extra` foreign events, e.g. a scanned swap). → { event, applied, why, S }
   */
  function preview(type, body = {}, { other_parent, loc, extra = [] } = {}) {
    const cur = state();
    const strip = ({ _hash, ...e }) => e;
    const who = (fixedEvents && actor) || identity.id, signer = fixedEvents ? demoIdentity(who) : identity;
    const mine = cur.events.filter(e => e.author === who).sort((a, b) => a.seq - b.seq);
    const me = (cache?.profiles || profiles().profiles).get(who) || null;
    const where = loc || (me?.home ? { lat: me.home.lat, lon: me.home.lon, ...(me.region ? { region: me.region } : {}) } : undefined);
    // the time act will give it: after the newest event (the demo clock: + 1 min, as sandboxSign) — never a tie with the
    // event it answers (a hand-over right after the redeem would fold before it)
    const last = Math.max(0, ...cur.events.map(e => Date.parse(e.at)));
    const at = new Date(fixedEvents ? last + 60_000 : Math.max(Date.now(), last + 1)).toISOString();
    const event = makeEvent({ type, body, author: who, signerIdentity: signer, prev: mine.length ? strip(mine.at(-1)) : null, other_parent, loc: where, at });
    const seen = new Set(cur.events.map(e => e._hash));
    const all = [...cur.events.map(strip), ...extra.filter(e => !seen.has(eventHash(e))), event];
    const S = foldLedger(all, { rules, catalog: cur.catalog, profiles: cur.profiles, asOf: at });
    const h = eventHash(event);
    const rej = S.rejected.find(r => r.hash === h);
    return { event: { ...event, _hash: h }, applied: !rej, why: rej?.why || '', S };
  }

  /** A verified foreign event from a live tier → inbox (the ledger re-checks it on the next fold). */
  function ingest(e) {
    fs.mkdirSync(inbox, { recursive: true });
    const f = path.join(inbox, `${eventHash(e)}.json`);
    if (fs.existsSync(f)) return false;
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(e));
    fs.renameSync(`${f}.tmp`, f);
    invalidate();
    return true;
  }

  function myProfile() { return (cache?.profiles || profiles().profiles).get(identity.id) || null; }
  function saveMyProfile(patch) {
    // demo: the person being played edits their profile in memory, never the real Profiles clone (user 2026-12-09:
    // "Save & sign profile — revision 1 is done but I see no changes": it was written to disk for this node's key
    // while the page showed the demo person's)
    if (fixedEvents) {
      const who = actor || selfId(), signer = demoIdentity(who);
      if (!signer) throw new Error(`cannot sign for ${who.slice(0, 12)} in this demo`);
      const cur = profiles().profiles.get(who);
      const p = cur ? updatePerson(cur, patch, signer) : newPerson(signer, patch);
      sandboxProfiles.set(who, p);
      invalidate();
      return { ...p, sandbox: true };
    }
    ensureRepo(repos.profiles);
    const cur = myProfile();
    const p = cur ? updatePerson(cur, patch, identity) : newPerson(identity, patch);
    saveProfile(repos.profiles, p);
    invalidate();
    return p;
  }

  function sync({ push = true } = {}) {
    catalogMemo = null;
    const res = {};
    for (const [name, dir] of Object.entries(repos)) {
      if (!fs.existsSync(path.join(dir, '.git'))) { res[name] = { skipped: 'no clone' }; continue; }
      const f = rad.fetch(dir);
      const branches = name === 'hashgraph' ? [branchFor(identity.id)] : [personBranch(identity.id)];
      res[name] = { fetch: f, ...(push ? rad.publish(dir, branches) : {}) };
    }
    invalidate();
    return res;
  }

  if (fixedEvents) actor = defaultActor();
  /** Demo: is this event only in the sandbox (memory), never published to Radicle? */
  const isSandbox = (hash) => { const h = String(hash || '').split(':')[0]; return !!h && !published.has(h) && sandbox.some(e => (e._hash || eventHash(e)) === h); };
  // every few seconds: a changed sandbox is saved; its new events are published for the people they touched (their
  // own events, the other side of a trade, whose vouchers moved) — one run at a time, retried after a failure
  let savedSig = '', running = false, retryAt = 0;
  const ownersSig = (S) => { const m = new Map(); for (const h of S.holdings.values()) for (const [o, u] of h.owners) if (u > 0) m.set(o, (m.get(o) || '') + `${h.id}:${u};`); return m; };
  let lastOwners = null;
  function saveSandbox() {
    if (!sandboxFile) return;
    try { fs.writeFileSync(sandboxFile, JSON.stringify({ events: sandbox.map(({ _hash, ...e }) => e), profiles: [...sandboxProfiles.values()], published: [...published], from_peer: [...fromPeer] })); } catch (e) { console.warn(`sandbox: not saved (${e.message})`); }
  }
  async function tick() {
    const sig = `${sandbox.length}:${sandbox.length ? eventHash(sandbox.at(-1)) : ''}:${sandboxProfiles.size}:${published.size}`;
    if (sig !== savedSig) { saveSandbox(); savedSig = sig; }
    if (!publishDemo || running || Date.now() < retryAt) return;
    const fresh = sandbox.filter(e => !published.has(eventHash(e)));
    if (!fresh.length) return;
    running = true;
    try {
      const { events, profiles: P, S } = state();
      const handle = (id) => P.get(id)?.handle;
      const byHash = new Map(events.map(e => [e._hash || eventHash(e), e]));
      const who = new Set(fresh.map(e => e.author));
      for (const e of fresh) {
        if (e.other_parent && byHash.get(e.other_parent)) who.add(byHash.get(e.other_parent).author);
        const ref = e.body?.offer || e.body?.swap || e.body?.pickup || e.body?.redeem || e.body?.ring;
        if (ref && byHash.get(ref)) who.add(byHash.get(ref).author);
      }
      const now = ownersSig(S);
      if (lastOwners) for (const [o, s] of now) if (lastOwners.get(o) !== s) who.add(o);
      const handles = [...who].filter(id => fixedProfiles?.some(p => p.id === id)).map(handle).filter(Boolean);   // the demo's people only: no new demo-<name> branch
      const r = await publishDemo({ events: events.map(({ _hash, ...e }) => e), profiles: [...P.values()], rules, key_seed: keySeed, players }, handles);
      if (r.ok) { for (const e of fresh) published.add(eventHash(e)); lastOwners = now; saveSandbox(); }
      else retryAt = Date.now() + 60_000;
    } catch (e) { console.warn(`demo publish: ${e.message}`); retryAt = Date.now() + 60_000; }
    finally { running = false; }
  }
  if (fixedEvents && (sandboxFile || publishDemo)) { const t = setInterval(() => { (globalThis.__caTrace?.job ?? ((_, f) => f()))('demo save/publish', tick); }, 4000); t.unref?.(); }
  const publishState = () => ({ on: !!publishDemo, sandbox: sandbox.length, published: sandbox.filter(e => published.has(eventHash(e))).length, running });
  /** the branches of the GSPs I am in (the Radicle node fetches them: their carriers followed) */
  const gspBranches = () => { const me = selfId(); return [...(state().S.gsps?.values() || [])].filter(g => g.people.has(me)).map(g => gspBranch(g).name); };
  return { rulesInfo, setRulesBehind, identity, home, root, repos, rules, demo: !!fixedEvents, gspBranches, actAs, actor: () => actor, selfId, isSandbox, publishState, scanDone, acceptDelivery, peerEvents, peerReceive, advance, onboard: ob.onboard, startOnboard: ob.start, onboardJob: ob.job, needsOnboard: ob.needsOnboard, regions: ob.regions, people: ob.people, claim: () => claim, flush: () => saveSandbox(), answers, get players() { return [...reserved]; }, canPlay: !!keySeed, state, act, preview, ingest, invalidate, myProfile, saveMyProfile, sync, catalog, chat, signChat, attachLive: (l) => { live = l; }, live: () => live };
}
