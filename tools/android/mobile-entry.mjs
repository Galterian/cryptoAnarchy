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
