// My piece of the regional HashGraph, kept on this node's drive (user 2026-12-10: "Does this mean that I have stored
// locally the transactions, events and my vouchers …?" — "(and update it occasionally)"). The piece is what
// src/hashgraph-share.mjs says I hold: my own events, the other side of my trades, the history of the vouchers I hold,
// the voucher info of my trade partners.
// It is written as the signed events themselves to <home>/hashgraph-piece.json, checked again (signatures) every time
// it is read, and brought up to date at the start and every `everyMs` (10 min), only written when it changed.
// With `radicle` (src/piece-sync.mjs) the piece is also fetched from Radicle — only the branches of its authors, each
// single-branch at depth 1 — and the status says how much of it came from there (the rest: my acts not pushed yet).
//   makePieceStore({ home, node, everyMs, radicle }) → { start, stop, update, syncRadicle, status, load }
//   radicle: async ({ me, seedAuthors, only }) → pieceSync's result
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { eventHash, verifyEvent } from './events.mjs';
import { pieceOf } from './hashgraph-share.mjs';

export function makePieceStore({ home, node, everyMs = 10 * 60_000, radicle = null, log = console.log } = {}) {
  const file = path.join(home, 'hashgraph-piece.json');
  let stored = null, verified = 0, storedHashes = [], timer = null, rad = null, radRunning = false, radError = null;

  function load() {
    try { stored = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { stored = null; verified = 0; storedHashes = []; return; }
    storedHashes = (stored.events || []).map(e => eventHash(e));
    rad = stored.radicle || rad;
    // group and device signers are the fold's to check; here: the signature is the author's (or its signer's)
    verified = (stored.events || []).filter(e => verifyEvent(e, { isMember: () => true, isDevice: () => true }) === '').length;
  }
  function save() {
    try { fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...stored, radicle: rad })); } catch (e) { log(`hashgraph piece: not saved (${e.message})`); }
  }
  const pieceNow = () => {
    const ctx = node.state(), id = node.selfId?.() || node.identity.id, p = pieceOf(ctx, id);
    return { id, p, hashes: [...p.own, ...p.linked, ...p.vouchers, ...p.partners] };
  };

  function update({ force = false } = {}) {
    const { id, p, hashes } = pieceNow();
    const events = hashes.map(h => p.byHash.get(h)).filter(Boolean).map(({ _hash, ...e }) => e)
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const sig = crypto.createHash('sha256').update([id, ...[...hashes].sort()].join('\n')).digest('hex');
    if (!force && stored && stored.for === id && stored.sig === sig && stored.events?.length === events.length) return status();
    stored = { for: id, region: p.region, updated_at: new Date().toISOString(), sig, counts: { own: p.own.size, linked: p.linked.size, vouchers: p.vouchers.size, partners: p.partners.size }, events };
    save();
    load();
    return status();
  }

  /** fetch the piece's branches from Radicle (single-branch, depth 1) and count how much of the piece came from there */
  async function syncRadicle() {
    if (!radicle || radRunning) return status();
    radRunning = true;
    try {
      const { id, p, hashes } = pieceNow();
      const seedAuthors = [...new Set(hashes.map(h => p.byHash.get(h)?.author).filter(Boolean))];
      const r = await radicle({ me: id, seedAuthors, only: new Set(hashes) });
      const got = new Set(r.events.map(e => eventHash(e)));
      const covered = hashes.filter(h => got.has(h)).length;
      rad = { at: new Date().toISOString(), url: r.url, branches: r.branches.length, remote_branches: r.remote_branches, fetched: r.fetched, bytes: r.bytes, ms: r.ms,
        covered, of: hashes.length, local_only: hashes.length - covered, missing_people: r.missing.length, depth: 1, via: r.via || 'git', followed: r.followed ?? null };
      radError = null;
      if (stored) save();
      log(`hashgraph piece: ${covered} of ${hashes.length} events fetched from Radicle — ${r.branches.length} of ${r.remote_branches} branches, single-branch depth 1, ${(r.bytes / 1024 / 1024).toFixed(1)} MB, ${r.fetched} changed, ${r.ms} ms`);
    } catch (e) { radError = e.message; log(`hashgraph piece: Radicle not reached (${e.message})`); }
    finally { radRunning = false; }
    return status();
  }

  /** what is on the drive: events stored and verified, and how much of my region's HashGraph that is */
  function status() {
    if (!stored) return { file, stored: 0, verified: 0, updated_at: null, radicle: rad, radicle_running: radRunning, radicle_error: radError };
    const { S, events, profiles } = node.state(), id = stored.for;
    const region = S.persons.get(id)?.region || profiles.get(id)?.region || stored.region || 'global';
    const inRegion = new Set();
    for (const e of events) if ((S.persons.get(e.author)?.region || profiles.get(e.author)?.region || 'global') === region) inRegion.add(e._hash || eventHash(e));
    const mine = storedHashes.filter(h => inRegion.has(h)).length;
    return { file, for: id, region, stored: stored.events?.length || 0, verified, updated_at: stored.updated_at, counts: stored.counts,
      regional: mine, total: inRegion.size, pct: inRegion.size ? Math.round((mine / inRegion.size) * 1000) / 10 : 0,
      radicle: rad, radicle_running: radRunning, radicle_error: radError, radicle_on: !!radicle };
  }

  return {
    status, update, load, syncRadicle,
    start() {
      load();
      try { const s = update(); log(`hashgraph piece: ${s.stored} events (${s.pct} % of ${s.region}) in ${file}, updated every ${Math.round(everyMs / 60_000)} min${radicle ? ', fetched from Radicle single-branch at depth 1' : ''}`); } catch (e) { log(`hashgraph piece: ${e.message}`); }
      if (radicle) setTimeout(() => { (globalThis.__caTrace?.job ?? ((_, f) => f()))('piece sync', syncRadicle); }, 2000).unref?.();
      timer = setInterval(() => { (globalThis.__caTrace?.job ?? ((_, f) => f()))('piece update', () => { try { update(); } catch { /* next time */ } }); (globalThis.__caTrace?.job ?? ((_, f) => f()))('piece sync', syncRadicle); }, everyMs);
      timer.unref?.();
    },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
