// One cryptoAnarchy peer (template: chaosD6 peer.mjs + profile-radicle.mjs, without the game).
// Owns: the local person identity, the person's own HashGraph branch (appends), the Profiles branch, the catalog,
// and the folded ledger. Reads union everything the HashGraph/Profiles clones and Radicle storage hold.
//
//   const node = openNode({ home, root })    home = ~/.local/share/cryptoanarchy (identity.pem, config.json)
//   node.act(type, body, { other_parent, loc })  → { event, result }   sign + append + refold
//   node.state()                                 → folded ledger (cached until the next append/sync)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { loadOrCreateIdentity, identityFromSeed } from './identity.mjs';
import { makeEvent, eventHash } from './events.mjs';
import { foldLedger } from './economy.mjs';
import { loadCatalog } from './catalog.mjs';
import { appendEvents, readAllEvents, lastEventOf, branchFor } from './hashgraph-store.mjs';
import { loadProfiles, saveProfile, newPerson, updatePerson, personBranch } from './profiles.mjs';
import { ensureRepo } from './gitstore.mjs';
import * as rad from './radicle.mjs';

const ENV = globalThis.__caEnv ?? process.env;
export const defaultHome = () => ENV.CA_HOME || path.join(ENV.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'cryptoanarchy');

// Demo mode (`ca serve --demo file`): events + profiles + rules come from a file, nothing is written. Acts there go to
// an in-memory sandbox, signed as this node or — with the demo's key seed — as any demo person (`as`), until restart.
export function openNode({ home = defaultHome(), root, rulesFile, events: fixedEvents = null, profiles: fixedProfiles = null, rules: fixedRules = null, keySeed = null } = {}) {
  root = root || ENV.CA_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const repos = {
    hashgraph: ENV.CA_HASHGRAPH_DIR || path.join(root, 'cryptoAnarchy-HashGraph'),
    profiles: ENV.CA_PROFILES_DIR || path.join(root, 'cryptoAnarchy-Profiles'),
  };
  // The published repos (tools/publish/rids.json): read their Radicle storage too, so other people's branches count.
  let RIDS = {};
  try { RIDS = JSON.parse(fs.readFileSync(path.join(root, 'cryptoAnarchy', 'tools', 'publish', 'rids.json'), 'utf8')); } catch { /* not published */ }
  const identity = loadOrCreateIdentity(home);
  const rules = fixedRules || JSON.parse(fs.readFileSync(rulesFile || path.join(root, 'cryptoAnarchy', 'rules', 'economy.json'), 'utf8'));
  let cache = null, live = null, actor = null;
  const sandbox = [];
  // Events received live (gossip / Nostr / pulls) that Radicle has not brought yet. Pure cache: deleting it loses
  // nothing once the authors have pushed their ledger branches.
  const inbox = path.join(home, 'inbox');

  const catalog = () => loadCatalog(root);
  function readAll() {
    if (fixedEvents) return { events: [...fixedEvents, ...sandbox], sources: [{ branch: 'demo', namespace: null, new_events: fixedEvents.length }, ...(sandbox.length ? [{ branch: 'demo sandbox (memory)', namespace: null, new_events: sandbox.length }] : [])] };
    const out = readAllEvents(repos.hashgraph);
    const st = rad.storageDir(ENV.CA_HASHGRAPH_RID || (fixedEvents ? '' : RIDS['cryptoAnarchy-HashGraph']) || '');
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
    if (fixedProfiles) return { profiles: new Map(fixedProfiles.map(x => [x.id, x])), problems: [] };
    const p = fs.existsSync(path.join(repos.profiles, '.git')) ? loadProfiles(repos.profiles) : { profiles: new Map(), problems: [] };
    const st = rad.storageDir(ENV.CA_PROFILES_RID || (fixedEvents ? '' : RIDS['cryptoAnarchy-Profiles']) || '');
    if (st) { const q = loadProfiles(st); for (const [k, v] of q.profiles) if (!p.profiles.has(k) || p.profiles.get(k).rev < v.rev) p.profiles.set(k, v); p.problems.push(...q.problems); }
    return p;
  }

  function state({ asOf } = {}) {
    if (cache && !asOf) return cache;
    const { events, sources } = readAll();
    const P = profiles();
    const cat = catalog();
    const S = foldLedger(events, { rules, catalog: cat, profiles: P.profiles, asOf: asOf || (fixedEvents ? events.reduce((m, e) => (e.at > m ? e.at : m), '') : new Date().toISOString()) });
    const withHash = events.map(e => ({ ...e, _hash: eventHash(e) }));
    const out = { S, events: withHash, sources, profiles: P.profiles, profileProblems: P.problems, catalog: cat };
    if (!asOf) cache = out;
    return out;
  }
  const invalidate = () => { cache = null; };

  /** The demo key of a demo person (sha256 of keySeed:handle, as the simulation made it), or this node's own. */
  function demoIdentity(id) {
    if (!id || id === identity.id) return identity;
    const p = fixedProfiles?.find(x => x.id === id);
    if (!p || !keySeed) return null;
    const ident = identityFromSeed(crypto.createHash('sha256').update(`${keySeed}:${p.handle}`).digest());
    return ident.id === id ? ident : null;
  }
  /** Demo: who the next acts are signed as (null = this node). */
  function actAs(id) {
    if (!fixedEvents) return;
    if (id && !demoIdentity(id)) throw Object.assign(new Error('demo: no key for that person'), { status: 400 });
    actor = id || null;
  }
  function sandboxAct(type, body, { other_parent, loc }) {
    const who = actor || identity.id, signer = demoIdentity(who), cur = state();
    const strip = ({ _hash, ...e }) => e;
    const mine = cur.events.filter(e => e.author === who).sort((a, b) => a.seq - b.seq);
    const prof = cur.profiles.get(who);
    const where = loc || (prof?.home ? { lat: prof.home.lat, lon: prof.home.lon, ...(prof.region ? { region: prof.region } : {}) } : undefined);
    const last = cur.events.reduce((m, e) => (e.at > m ? e.at : m), '');
    const event = makeEvent({ type, body, author: who, signerIdentity: signer, prev: mine.length ? strip(mine.at(-1)) : null, other_parent, loc: where, at: new Date(Date.parse(last) + 60_000).toISOString() });
    sandbox.push(event);
    invalidate();
    const h = eventHash(event), rej = state().S.rejected.find(r => r.hash === h);
    return { event: { ...event, _hash: h }, applied: !rej, why: rej?.why || '', sandbox: true };
  }

  function act(type, body = {}, { other_parent, loc, author } = {}) {
    if (fixedEvents) return sandboxAct(type, body, { other_parent, loc });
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
    const at = new Date(Math.max(Date.now(), ...cur.events.map(e => Date.parse(e.at)))).toISOString();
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
    ensureRepo(repos.profiles);
    const cur = myProfile();
    const p = cur ? updatePerson(cur, patch, identity) : newPerson(identity, patch);
    saveProfile(repos.profiles, p);
    invalidate();
    return p;
  }

  function sync({ push = true } = {}) {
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

  return { identity, home, root, repos, rules, demo: !!fixedEvents, actAs, actor: () => actor, canPlay: !!keySeed, state, act, preview, ingest, invalidate, myProfile, saveMyProfile, sync, catalog, attachLive: (l) => { live = l; }, live: () => live };
}
