// The Resource Gateway's listener (user 2026-12-26: "a Resource Gateway that once an external system on the same PC wants
// to register some resource as cryptoAnarchy good …"; "this should work on the mobile as well"; "as generic as possible").
// Loopback only, on its own port (the node's + 1: 7457 → 7458), so a program on this device can never use the person
// API: every request is signed by the system's own key (src/gateway-request.mjs; the client: sdk/ca-gateway-client.mjs)
// and checked here (signature, ±10 min, a nonce once) before the node signs anything.
//   GET  /gw/api/hello?system=…   who this node is, whether that system is paired
//   POST /gw/api/<op> { req }     pair | register | unregister | status | deliver | inbox | received
// Pairing waits for the person: the wallet shows the request and its code (GET /api/gateway, POST /api/gateway/approve)
// and signs gateway_key. After that, a register / deliver / received request is signed at once as the person's event,
// carrying the system's request — the click in the system is the person's say-so (they paired it for that).
import http from 'node:http';
import crypto from 'node:crypto';
import { verifyRecord } from './identity.mjs';
import { GW_DOMAIN, GW_SCOPES, requestProblem, registerProblem, gwDefId } from './gateway-request.mjs';
import { gwRefStatus } from './economy.mjs';

const MAX_SKEW_MS = 10 * 60_000;
export const pairCode = (system) => String(parseInt(crypto.createHash('sha256').update(`${GW_DOMAIN}:${system}`).digest('hex').slice(0, 8), 16) % 1_000_000).padStart(6, '0');

export function startGateway(node, { port = 7458, host = '127.0.0.1', log = console } = {}) {
  const pending = new Map();   // system → the pair request waiting for the person
  const seen = new Map();      // nonce → when it may be forgotten
  const me = () => node.selfId?.() || node.identity.id;
  const S = () => node.state().S;
  const systemOf = (id) => { const g = S().gateways?.get(id); return g && !g.revoked && g.sponsor === me() ? g : null; };
  const nameOf = () => { const p = node.state().profiles.get(me()); return p?.display_name || p?.handle || null; };

  // the person's event, only if the ledger takes it (a refused one is never appended). other_parent: the event it
  // answers (a hand-over names the redeem / the delivery), so every peer orders it after that one
  function sign(type, body, opts = {}) {
    node.actAs?.(null);
    const p = node.preview(type, body, opts);
    if (!p.applied) return { ok: false, error: p.why };
    const r = node.act(type, body, opts);
    return r.applied ? { ok: true, event: r.event._hash } : { ok: false, error: r.why };
  }

  function check(req) {
    const bad = requestProblem(req);
    if (bad) return bad;
    if (!verifyRecord(GW_DOMAIN, req, req.system)) return 'bad signature';
    if (Math.abs(Date.parse(req.at) - Date.now()) > MAX_SKEW_MS) return 'the request’s time is more than 10 minutes off this device’s clock';
    const now = Date.now();
    for (const [n, t] of seen) if (t < now) seen.delete(n);
    if (seen.has(req.nonce)) return 'this request was sent already (its nonce)';
    seen.set(req.nonce, now + 2 * MAX_SKEW_MS);
    return '';
  }

  const ops = {
    pair(req) {
      const g = systemOf(req.system);
      if (g) return { paired: true, name: g.name, scopes: g.scopes, person: { id: me(), name: nameOf() } };
      const other = S().gateways?.get(req.system);
      if (other && !other.revoked) return { error: 'this system is paired with another person' };
      const scopes = Array.isArray(req.scopes) && req.scopes.every(s => GW_SCOPES.includes(s)) ? req.scopes : [...GW_SCOPES];
      const name = String(req.name || req.realm).replace(/\s+/g, ' ').trim().slice(0, 60);
      pending.set(req.system, { system: req.system, name, realm: req.realm, scopes, code: pairCode(req.system), at: new Date().toISOString() });
      log.log?.(`gateway: ${name} (${req.realm}, ${req.system.slice(0, 12)}…) asks to be paired — code ${pairCode(req.system)}: approve it in the wallet`);
      return { pending: true, code: pairCode(req.system), person: { id: me(), name: nameOf() } };
    },
    register(req) {
      const g = systemOf(req.system);
      if (!g) return { error: 'not paired: pair first (the person approves it in the cryptoAnarchy wallet)', unpaired: true };
      const bad = registerProblem(req);
      if (bad) return { error: bad };
      const r = sign('gsp_register', { def: { repo: 'goods', id: gwDefId(req.realm, req.def_key) }, units: req.units, gateway: { req } });
      if (!r.ok) return r;
      return { ...r, holding: r.event, ...gwRefStatus(S(), req.realm, [req.ref], me())[req.ref] };
    },
    unregister(req) {
      if (!systemOf(req.system)) return { error: 'not paired', unpaired: true };
      const st = gwRefStatus(S(), req.realm, [String(req.ref)], me())[String(req.ref)];
      if (!st || st.state !== 'registered') return { error: `${req.ref} is not registered (${st?.state || 'none'})`, ...st };
      if (st.held_by_me !== st.units) return { error: 'it is not all yours any more (traded): it cannot be turned off — whoever holds it may have it handed over', ...st };
      const r = sign('burn', { holding: st.holding, units: st.units });
      return r.ok ? { ...r, ...gwRefStatus(S(), req.realm, [req.ref], me())[req.ref] } : r;
    },
    status(req) {
      const refs = (Array.isArray(req.refs) ? req.refs : []).map(String).slice(0, 500);
      return { paired: !!systemOf(req.system), pending: pending.has(req.system), person: { id: me(), name: nameOf() }, refs: gwRefStatus(S(), req.realm, refs, me()) };
    },
    deliver(req) {
      if (!systemOf(req.system)) return { error: 'not paired', unpaired: true };
      return sign('gw_handover', { handover: String(req.handover), status: 'delivered', gateway: { req } }, { other_parent: String(req.handover) });
    },
    inbox(req) {
      if (!systemOf(req.system)) return { error: 'not paired', unpaired: true };
      const items = [...(S().gw_handovers?.values() || [])].filter(x => x.to === me() && x.realm === req.realm && x.status === 'delivered')
        .map(x => ({ handover: x.id, name: x.name, units: x.units, kind: x.kind, ref: x.ref, from: x.issuer, from_system: x.system_name, delivered_at: x.delivered_at, payload: x.payload }));
      return { items };
    },
    received(req) {
      if (!systemOf(req.system)) return { error: 'not paired', unpaired: true };
      const ho = S().gw_handovers?.get(String(req.handover));
      return sign('gw_handover', { handover: String(req.handover), status: 'received', gateway: { req } }, { other_parent: ho?.history?.at(-1)?.event || String(req.handover) });
    },
  };

  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try {
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET' && url.pathname === '/gw/api/hello') {
        const sys = url.searchParams.get('system'), g = sys ? systemOf(sys) : null;
        return send(200, { gateway: GW_DOMAIN, person: { id: me(), name: nameOf() }, demo: !!node.demo, ...(sys ? { paired: !!g, pending: pending.has(sys), ...(g ? { scopes: g.scopes, name: g.name } : {}) } : {}) });
      }
      const m = /^\/gw\/api\/([a-z]+)$/.exec(url.pathname);
      if (req.method !== 'POST' || !m || !ops[m[1]]) return send(404, { error: 'not found: GET /gw/api/hello, POST /gw/api/<op> { req }' });
      let s = '';
      for await (const ch of req) { s += ch; if (s.length > 64 * 1024) return send(413, { error: 'too big' }); }
      let b;
      try { b = JSON.parse(s || '{}'); } catch { return send(400, { error: 'JSON body { req }' }); }
      const r = b?.req;
      const why = check(r);
      if (why) return send(400, { error: why });
      if (r.op !== m[1]) return send(400, { error: `the request is a ${r.op}, posted to ${m[1]}` });
      return send(200, ops[m[1]](r));
    } catch (e) { return send(500, { error: String(e.message || e) }); }
  });
  server.on('error', (e) => log.warn?.(`gateway: not listening on ${host}:${port} (${e.code || e.message}) — external systems cannot register here`));
  server.listen(port, host, () => log.log?.(`gateway: external systems register at http://${host}:${port}/gw/api (Resource Gateway)`));

  return {
    port, server,
    pending: () => [...pending.values()],
    approve(system, { scopes } = {}) {
      const p = pending.get(system);
      if (!p) return { ok: false, error: 'no such pairing request (the system asks again)' };
      const r = sign('gateway_key', { system, name: p.name, realm: p.realm, scopes: scopes || p.scopes });
      if (r.ok) pending.delete(system);
      return r;
    },
    deny(system) { return { ok: pending.delete(system) }; },
    close: () => server.close(),
  };
}
