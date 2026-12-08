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
//   GET  /api/network            ledger branches / namespaces the peer reads, profile problems
//   POST /api/act      { type, body, other_parent?, loc?, author? }   sign + append my next event
//   POST /api/profile  { handle, display_name, region, home, bio, offers_services, groups }
//   POST /api/assistant { text?, for? }   the 8B proposes barters (validated; the matcher answers when the 8B is away)
//   GET  /api/llm                where the 8B is (local / OCI gate) and whether it answers /health
//   GET  /api/voucher/:holding   my signed voucher card { card, uri, qr } (src/voucher-card.mjs) — the QR code's text
//   GET  /api/voucher/:holding/qr.svg   the card as a QR code (share it: print, screenshot, show on the phone)
//   POST /api/voucher/verify { uri }    a scanned card: signature + what my own HashGraph says now
//   POST /api/sync     { push?: true }                                  Radicle fetch + publish my branches
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { invariant, personView, poolsView, tally } from './economy.mjs';
import { points, flows, grid, histogram, whereIs, activity } from './stats.mjs';
import { suggestions } from './matcher.mjs';
import { toTmj } from './tmj.mjs';
import { findRings, ringBody } from './barter.mjs';
import { propose } from './assistant.mjs';
import { llmConfig, llmHealth } from './llm.mjs';
import { voucherQr, verifyCard } from './voucher-card.mjs';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

const plain = (x) => JSON.parse(JSON.stringify(x, (k, v) => (v instanceof Map ? Object.fromEntries(v) : v instanceof Set ? [...v] : v)));

export function views(node) {
  const st = () => node.state();
  return {
    me() {
      const { S, events, profiles } = st();
      return { id: node.identity.id, demo: !!node.demo, profile: node.myProfile(), wallet: plain(personView(S, node.identity.id)), suggestions: suggestions(S, node.identity.id, { where: whereIs(events, profiles) }), rules: S.rules };
    },
    state() {
      const { S, events, sources } = st();
      return plain({
        as_of: S.as_of, totals: S.totals, pools: poolsView(S), invariant: invariant(S),
        persons: S.persons.size, members: [...S.persons.values()].filter(p => p.start_paid && !p.left).length,
        holdings: S.holdings.size, open_offers: [...S.offers.values()].filter(o => o.open && o.expires_at >= S.as_of).length, trades: S.trades.size, events: events.length,
        market: [...S.market.values()].map(m => ({ id: m.id, gsp: m.gsp, value: m.value, history: m.history.slice(-12) })),
        rejected: S.rejected.slice(-50), forks: S.forks, gaps: S.gaps, sources: sources.length, mandates: S.mandates, officers: S.officers,
        currency: S.rules.currency,
      });
    },
    person(id) { return plain(personView(st().S, id)); },
    market() {
      const { S, profiles } = st();
      const name = (id) => profiles.get(id)?.handle || profiles.get(id)?.name || id.slice(0, 12);
      return plain({
        offers: [...S.offers.values()].filter(o => o.open && o.expires_at >= S.as_of).map(o => ({ ...o, seller_name: name(o.seller), title: S.holdings.get(o.holding)?.title, value: S.market.get(o.def)?.value })),
        values: [...S.market.values()].map(m => ({ id: m.id, gsp: m.gsp, value: m.value })),
        wishes: [...S.wishes].flatMap(([who, wl]) => [...wl.values()].map(w => ({ ...w, who, who_name: name(who) }))),
      });
    },
    catalog(repo) { return node.catalog().list(repo || undefined).map(d => ({ ...d, raw: d.raw })); },
    map() {
      const { S, events, profiles } = st();
      const pts = points(events, S);
      const where = whereIs(events, profiles);
      return plain({ points: pts, flows: flows(events, S, profiles), grid: grid(pts), persons: [...where].map(([id, w]) => ({ id, name: profiles.get(id)?.handle || id.slice(0, 12), ...w, balance: personView(S, id).balance })) });
    },
    tmj(q) { const { S, events, profiles } = st(); return toTmj({ S, events, profiles }, { ppd: Number(q.ppd) || 2000 }); },
    histogram(q) { const { S, events } = st(); return histogram(events, S, { by: q.by || 'day', author: q.author || undefined }); },
    barter(q) {
      const { S, events, profiles } = st();
      const where = whereIs(events, profiles);
      const name = (id) => profiles.get(id)?.handle || id.slice(0, 12);
      const rings = findRings(S, { focus: q.for || null, where, maxKm: Number(q.maxKm) || Infinity, limit: Math.min(Number(q.limit) || 20, 100) });
      return plain({ settlement: S.rules.trade?.settlement || 'lions', rings: rings.map(r => ({ ...r, names: r.parties.map(name), body: ringBody(r) })),
        open: [...(S.rings?.values() || [])].filter(r => r.status === 'open' && r.expires_at >= S.as_of).slice(-50) });
    },
    async assistant(b) {
      const { S, events, profiles, catalog } = st();
      return plain(await propose({ S, person: b.for || node.identity.id, catalog, profiles, events, text: String(b.text || '').slice(0, 600), cfg: b.no_llm ? null : llmConfig(node.home) }));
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
      return plain({ ...r, by_name: by ? profiles.get(by)?.handle || null : null, mine: by === node.identity.id });
    },
    async llm() { const c = llmConfig(node.home); const h = await llmHealth(c); return { url: c.url, fallback: c.fallback?.url || null, model: c.model, signer: c.signer?.id || null, key: !!c.key, health: h }; },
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

async function body(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > 256 * 1024) throw new Error('body too big'); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

export function startServer(node, { port = Number(process.env.CA_PORT) || 7457, host = process.env.CA_HOST || '127.0.0.1' } = {}) {
  const V = views(node);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try {
      const q = Object.fromEntries(url.searchParams);
      const p = url.pathname;
      if (req.method === 'GET') {
        if (p === '/api/me') return send(200, V.me());
        if (p === '/api/state') return send(200, V.state());
        if (p.startsWith('/api/person/')) return send(200, V.person(decodeURIComponent(p.slice(12))));
        if (p === '/api/market') return send(200, V.market());
        if (p === '/api/catalog') return send(200, V.catalog(q.repo));
        if (p === '/api/map') return send(200, V.map());
        if (p === '/api/map.tmj') { res.setHeader('content-disposition', 'attachment; filename="hashgraph-map.tmj"'); return send(200, V.tmj(q)); }
        if (p === '/api/histogram') return send(200, V.histogram(q));
        if (p === '/api/barter') return send(200, V.barter(q));
        if (p === '/api/proposals') return send(200, V.proposals());
        if (p === '/api/events') return send(200, V.events(q));
        if (p === '/api/network') return send(200, V.network());
        if (p === '/api/llm') return send(200, await V.llm());
        if (p.startsWith('/api/voucher/')) {
          const [hid, file] = p.slice(13).split('/').map(decodeURIComponent);
          const v = V.voucher(hid, q);
          if (file === 'qr.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }); return res.end(v.svg); }
          const { svg, ...rest } = v;
          return send(200, rest);
        }
        const file = path.join(WEB, p === '/' ? 'index.html' : path.normalize(p).replace(/^([/\\])+/, ''));
        if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, { error: 'not found' });
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }
      if (req.method === 'POST') {
        const b = await body(req);
        if (p === '/api/act') return send(200, node.act(String(b.type), b.body || {}, { other_parent: b.other_parent, loc: b.loc, author: b.author }));
        if (p === '/api/profile') return send(200, node.saveMyProfile(b));
        if (p === '/api/assistant') return send(200, await V.assistant(b));
        if (p === '/api/voucher/verify') return send(200, V.verifyVoucher(b));
        if (p === '/api/sync') return send(200, node.sync({ push: b.push !== false }));
      }
      return send(404, { error: 'not found' });
    } catch (e) {
      return send(e.status || 400, { error: String(e.message || e) });
    }
  });
  server.listen(port, host);
  return server;
}
