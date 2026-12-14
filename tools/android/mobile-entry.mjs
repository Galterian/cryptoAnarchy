// The phone's entry point, Android and iOS (user 2026-12-14: "make a fully working iOS app as well"): nodejs-mobile's
// Node 18 runs it — on Android godot/scripts/EmbeddedNode.gd starts it, on iOS ios/CryptoAnarchy/NodeService.swift
// (there the app bundle is read-only: CA_HOME, CA_TMP and CA_SANDBOX_FILE point into the app's own container).
// The staged project (tools/android/stage-node.sh) has the crypto-anarchy folder layout: cryptoAnarchy/ (bin, src, web,
// rules, demo) beside the data repos' def folders, so openNode's root and loadCatalog work unchanged.
// No static imports: they would be hoisted above the patches below.

// nodejs-mobile is built without ICU: `new TextDecoder('utf-8', { fatal: true })` throws ERR_NO_ICU. Retry without
// `fatal` (UTF-8 still decodes). Same shim as chaosD6's mobile-entry.mjs.
const NativeTextDecoder = globalThis.TextDecoder;
if (NativeTextDecoder) {
  globalThis.TextDecoder = class TextDecoder extends NativeTextDecoder {
    constructor(label, options) {
      try { super(label, options); } catch (e) {
        if (e?.code !== 'ERR_NO_ICU' || !options?.fatal) throw e;
        super(label, { ...options, fatal: false });
      }
    }
  };
}
if (!globalThis.crypto?.getRandomValues) {
  const { webcrypto } = await import('node:crypto');
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true, writable: true });
}

// iOS allows no JIT, so the node runs --jitless and V8 has no WebAssembly — and Node 18's fetch (undici) parses HTTP
// with WebAssembly: every fetch() failed there ("WebAssembly is not defined", the GitHub runner's log 2026-12-14).
// Then fetch is node:http / node:https: what the node asks of it (method, headers, a text body, signal, redirects;
// ok / status / headers.get / text / json / arrayBuffer, the body as a stream). Node 18 --jitless has no WebAssembly at
// all; a newer one keeps the object but cannot compile: so the test is compiling the empty module.
const wasmWorks = (() => { try { return !!new globalThis.WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); } catch { return false; } })();
if (!wasmWorks) {
  // required, not imported: a newer Node's ESM node:http has a WebSocket getter that loads undici (WebAssembly again)
  const { createRequire } = await import('node:module');
  const need = createRequire(import.meta.url), http = need('node:http'), https = need('node:https');
  const plainHeaders = (h) => (!h ? {} : typeof h.entries === 'function' ? Object.fromEntries(h.entries()) : Array.isArray(h) ? Object.fromEntries(h) : { ...h });
  const request = (url, init, hops) => new Promise((resolve, reject) => {
    const u = new URL(String(url?.url ?? url)), method = String(init.method || 'GET').toUpperCase();
    const body = init.body == null ? null : typeof init.body === 'string' || init.body instanceof Uint8Array ? init.body : String(init.body);
    const headers = plainHeaders(init.headers);
    if (body != null && !Object.keys(headers).some(k => k.toLowerCase() === 'content-length')) headers['content-length'] = Buffer.byteLength(body);
    const req = (u.protocol === 'https:' ? https : http).request(u, { method, headers, signal: init.signal }, (res) => {
      const loc = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && loc && init.redirect !== 'manual' && hops < 5) {
        res.resume();
        const keep = res.statusCode === 307 || res.statusCode === 308;
        return resolve(request(new URL(loc, u), keep ? init : { ...init, method: 'GET', body: null }, hops + 1));
      }
      let used = false;
      const bytes = async () => { if (used) throw new TypeError('body used already'); used = true; const parts = []; for await (const c of res) parts.push(c); return Buffer.concat(parts); };
      resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, statusText: res.statusMessage || '', url: u.href, redirected: hops > 0,
        headers: { get: (k) => { const v = res.headers[String(k).toLowerCase()]; return v == null ? null : Array.isArray(v) ? v.join(', ') : String(v); }, has: (k) => String(k).toLowerCase() in res.headers },
        body: res, text: async () => (await bytes()).toString('utf8'), json: async () => JSON.parse((await bytes()).toString('utf8')),
        arrayBuffer: async () => { const b = await bytes(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } });
    });
    req.on('error', (e) => reject(e?.name === 'AbortError' && init.signal?.reason ? init.signal.reason : e));
    req.end(body ?? undefined);
  });
  globalThis.fetch = (url, init = {}) => request(url, init, 0);
}

const fs = await import('node:fs');
const { default: os } = await import('node:os');
const { fileURLToPath } = await import('node:url');
const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));

// Android has no usable /tmp: <filesDir>/tmp, next to nodejs-project/, cleared each launch (iOS: CA_TMP, in its
// container's tmp). os.tmpdir is overridden too (it ignores TMPDIR in AT_SECURE app processes).
const tmp = process.env.CA_TMP || here('../tmp');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
process.env.TMPDIR = tmp;
os.tmpdir = () => tmp;

// The node's home (identity.pem, llm.json): user://ca-home from EmbeddedNode.gd, kept across APK updates.
process.env.CA_HOME ||= here('../ca-home');
process.env.HOME ||= process.env.CA_HOME;
fs.mkdirSync(process.env.CA_HOME, { recursive: true });

// `ca serve` on the demo HashGraph (and its sandbox: trade as yourself or as any demo person). The ready line
// "cryptoAnarchy … on http://127.0.0.1:N" is what the CaNode plugin watches for.
const port = process.env.CA_PORT || '7457';
const demo = process.env.CA_DEMO || here('./cryptoAnarchy/demo/demo-events.json');
// Demo peers (user 2026-12-09: the phone as its own account, a full peer of the desktop): peer.json { as, peer } —
// <ca-home>/peer.json (this phone's own choice) or the one staged with the demo — plays that demo person and syncs the
// sandbox with the desktop host (over USB: adb reverse tcp:7460 tcp:7460; on Wi-Fi: the desktop's address).
let pc = {};
for (const f of [process.env.CA_HOME + '/peer.json', here('./cryptoAnarchy/demo/peer.json')]) { try { pc = JSON.parse(fs.readFileSync(f, 'utf8')); break; } catch { /* next */ } }
const peerArgs = fs.existsSync(demo) ? [...(pc.as ? ['--as', String(pc.as)] : []), ...(pc.peer ? ['--peer', String(pc.peer)] : [])] : [];
process.argv = [process.argv[0], here('./cryptoAnarchy/bin/ca.mjs'), 'serve', '--port', port, ...(fs.existsSync(demo) ? ['--demo', demo] : []), ...peerArgs];
// The live tiers carry the phone's Door (where its Radicle node, RAD_HOME from EmbeddedNode.gd, can be dialled; in the
// demo only the Doors) and, without the demo, its events; any tier whose modules are not staged is skipped.
console.log(`[mobile] node ${process.version} on ${process.platform}, home ${process.env.CA_HOME}${process.env.RAD_HOME ? `, Radicle node ${process.env.RAD_HOME}` : ', no Radicle node'}`);
await import('./cryptoAnarchy/bin/ca.mjs');
