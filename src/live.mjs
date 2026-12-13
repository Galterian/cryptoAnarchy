// Live propagation of HashGraph events — the chaosD6 transport tiers (peer.mjs), without the game:
//   1. libp2p gossipsub   topic /cryptoanarchy/<network>/events          LAN / direct, fastest
//   2. Nostr bus          kind 29518, tag cryptoanarchy:<network>          crosses NAT and corporate proxies (OCI fast relay first)
//   3. Gun                cryptoanarchy/<network>/heads/<author> = { seq, hash, at, root }   slim heads, survive reconnects
//   4. Radicle            ledger/<…> branches (hashgraph-store.mjs)      durable; pushed by `ca sync` / node.sync(), or by the
//                         device's own Radicle node (src/radicle-node.mjs)
// Door records ride the same tiers (kind 'door', and cryptoanarchy/<network>/doors/<id> in Gun so they outlive a
// reconnect): where a person's Radicle node can be dialled. Discovery only — the sync itself is then Radicle's.
// Every carrier moves the same signed events; a receiver verifies each one before it touches the ledger, so a relay,
// a gossip peer or a Gun node can drop or delay events but never forge them.
// Catch-up after being offline is compare-then-pull over the event-hash set (set-sync.mjs = chaosD6 map-sync):
// peers advertise a digest root; when roots differ the missing events are pulled over the bus RPC.
//
// Optional dependencies (package.json): libp2p + @chainsafe/libp2p-noise/yamux + @libp2p/gossipsub/tcp/identify,
// @noble/curves + @noble/hashes (Nostr), gun. Any tier whose modules are missing is skipped and reported in stats().
import { createDigest, createMapSync, createBusRpc } from './set-sync.mjs';
import { eventHash, eventProblem } from './events.mjs';
import { verifyRecord } from './identity.mjs';
import { DOMAIN } from './events.mjs';

const ENV = globalThis.__caEnv ?? process.env;
const TICK_MS = 3_000, ROOT_EVERY_MS = 15_000, DOOR_EVERY_MS = 5 * 60_000;

/** A signature-valid event (membership / economic validity is the ledger's job). */
export function liveValid(e) {
  if (eventProblem(e)) return false;
  return verifyRecord(DOMAIN, e, e.signer || e.author);
}

// opts.bus = { attach(onMessage) → publish(kind, payload) } adds an extra carrier (tests: an in-memory bus;
// opts.tiers = false skips libp2p / Nostr / Gun entirely). opts.door() → my signed Door record (or null), opts.onDoor(d)
// gets every Door that arrives (src/radicle-node.mjs checks the signature). opts.doorsOnly: carry only the Doors (the
// demo: its events never enter the live tiers).
export async function startLive(node, { network = ENV.CA_NETWORK || 'global', label = node.identity.id.slice(0, 12), log = console.log, bus: extraBus = null, tiers: useTiers = true, door = () => null, onDoor = () => {}, doorsOnly = false, onChat = () => {}, chatSince = null } = {}) {
  const selfId = node.identity.id;
  const digest = createDigest();
  const byHash = new Map();
  for (const e of node.state().events) { const h = e._hash || eventHash(e); if (digest.add(h)) byHash.set(h, stripHash(e)); }
  const tiers = { libp2p: 'off', nostr: 'off', gun: 'off' };
  const sinks = [];               // (kind, payload) → bool   kinds: 'ev' | 'root' | 'rpc'
  const stats = { received: 0, accepted: 0, rejected: 0, published: 0 };

  const store = {
    digest,
    has: (h) => digest.has(h),
    get: (h) => byHash.get(h) || null,
    add(e, why = 'live') {
      if (!liveValid(e)) { stats.rejected++; return false; }
      const h = eventHash(e);
      if (digest.has(h)) return false;
      digest.add(h); byHash.set(h, stripHash(e));
      node.ingest(e, why);
      stats.accepted++;
      return true;
    },
  };
  const broadcast = (kind, payload) => { let n = 0; for (const s of sinks) { try { if (s(kind, payload)) n++; } catch { /* a tier hiccup */ } } return n > 0; };
  const rpc = createBusRpc({ selfId, publish: (obj) => broadcast('rpc', obj), handle: (m, o) => sync.handle(m, o) });
  const sync = createMapSync({ selfId, store, request: (peer, m) => rpc.request(peer, m), log });

  function onMessage(kind, payload) {
    stats.received++;
    if (doorsOnly && kind !== 'door') return;
    if (kind === 'ev' && payload && typeof payload === 'object') store.add(payload, 'gossip');
    else if (kind === 'root' && payload?.from && payload.from !== selfId) sync.noteRemote(payload.from, payload.root);
    else if (kind === 'rpc') rpc.deliver(payload);
    else if (kind === 'door' && payload?.id && payload.id !== selfId) onDoor(payload);
    else if (kind === 'chat' && payload && typeof payload === 'object') onChat(payload);   // GSP chats, direct messages (signed; the store verifies)
    else if (kind === 'chatq' && payload?.from !== selfId && chatSince) for (const m of chatSince(String(payload?.since || '')).slice(-200)) broadcast('chat', m);
  }

  if (extraBus) { const pub = extraBus.attach((k, p) => onMessage(k, p)); sinks.push((k, p) => { pub(k, p); return true; }); tiers.extra = 'on'; }
  if (!useTiers) { tiers.libp2p = tiers.nostr = tiers.gun = 'skipped'; }

  // ---- tier 1: libp2p gossipsub -------------------------------------------------------------------------------
  if (useTiers) try {
    const [{ createLibp2p }, { tcp }, { noise }, { yamux }, { gossipsub }, { identify }] = await Promise.all([
      import('libp2p'), import('@libp2p/tcp'), import('@chainsafe/libp2p-noise'), import('@chainsafe/libp2p-yamux'), import('@libp2p/gossipsub'), import('@libp2p/identify')]);
    const topic = `/cryptoanarchy/${network}/events`;
    const p2p = await createLibp2p({
      addresses: { listen: [`/ip4/0.0.0.0/tcp/${Number(ENV.CA_P2P_PORT) || 0}`] },
      transports: [tcp()], connectionEncrypters: [noise()], streamMuxers: [yamux()],
      services: { identify: identify({ agentVersion: 'cryptoanarchy/0.1.0' }), pubsub: gossipsub({ allowPublishToZeroTopicPeers: true, emitSelf: false }) },
    });
    p2p.services.pubsub.subscribe(topic);
    p2p.services.pubsub.addEventListener('message', (evt) => {
      if (evt.detail.topic !== topic) return;
      try { const { k, p } = JSON.parse(new TextDecoder().decode(evt.detail.data)); onMessage(k, p); } catch { /* not ours */ }
    });
    for (const addr of String(ENV.CA_P2P_BOOTSTRAP || '').split(',').map(s => s.trim()).filter(Boolean)) {
      const { multiaddr } = await import('@multiformats/multiaddr');
      p2p.dial(multiaddr(addr)).catch(e => log(`[live] dial ${addr}: ${e.message}`));
    }
    sinks.push((k, p) => { p2p.services.pubsub.publish(topic, new TextEncoder().encode(JSON.stringify({ k, p }))).catch(() => {}); return true; });
    tiers.libp2p = `on ${p2p.getMultiaddrs().map(String).join(' ')}`;
    tiers._p2p = p2p;
  } catch (e) { tiers.libp2p = `unavailable (${e.code === 'ERR_MODULE_NOT_FOUND' ? 'npm install libp2p' : e.message})`; }

  // ---- tier 2: Nostr bus --------------------------------------------------------------------------------------
  if (useTiers) try {
    const { createNostrBus } = await import('./nostr-bus.mjs');
    const bus = createNostrBus({ dimId: network, label, onEvent: (type, payload) => onMessage(type, payload), log: () => {}, warn: () => {} });
    sinks.push((k, p) => bus.publish(k, p) > 0);
    tiers.nostr = `on (${bus.relays.length} relays)`;
    tiers._bus = bus;
  } catch (e) { tiers.nostr = `unavailable (${e.code === 'ERR_MODULE_NOT_FOUND' ? 'npm install @noble/curves @noble/hashes' : e.message})`; }

  // ---- tier 3: Gun heads --------------------------------------------------------------------------------------
  const gunPeers = String(ENV.CA_GUN_PEERS || '').split(',').map(s => s.trim()).filter(Boolean);
  let heads = null, doors = null;
  if (useTiers && gunPeers.length) {
    try {
      const Gun = (await import('gun')).default;
      const gun = Gun({ peers: gunPeers, file: `${node.home}/gun-data`, localStorage: false, axe: false, multicast: false, stats: false });
      heads = gun.get('cryptoanarchy').get(network).get('heads');
      heads.map().on((h, author) => { if (author !== selfId && h?.root) sync.noteRemote(author, String(h.root)); });
      doors = gun.get('cryptoanarchy').get(network).get('doors');
      doors.map().on((d, id) => { if (id !== selfId && typeof d?.json === 'string') { try { onDoor(JSON.parse(d.json)); } catch { /* not a Door */ } } });
      tiers.gun = `on (${gunPeers.length} peers)`;
    } catch (e) { tiers.gun = `unavailable (${e.code === 'ERR_MODULE_NOT_FOUND' ? 'npm install gun' : e.message})`; }
  } else if (useTiers) tiers.gun = 'off (set CA_GUN_PEERS)';

  let doorAt = 0;
  const advertise = () => {
    if (!doorsOnly) {
      const root = sync.myRoot();
      broadcast('root', { from: selfId, root });
      heads?.get(selfId).put({ root, at: new Date().toISOString() });
    }
    const d = Date.now() - doorAt > DOOR_EVERY_MS ? door() : null;
    if (d) { doorAt = Date.now(); broadcast('door', d); doors?.get(selfId).put({ json: JSON.stringify(d) }); }
  };
  const timers = [setInterval(() => sync.tick(), TICK_MS), setInterval(advertise, ROOT_EVERY_MS)];
  for (const t of timers) t.unref?.();
  advertise();

  return {
    tiers,
    /** A chat message everywhere at once; ask the others what I missed since `since`. */
    sendChat(m) { return broadcast('chat', m); },
    askChat(since) { return broadcast('chatq', { from: selfId, since }); },
    /** Send one of my new events everywhere at once. */
    publish(e) { const h = eventHash(e); if (!digest.has(h)) { digest.add(h); byHash.set(h, stripHash(e)); } stats.published++; broadcast('ev', stripHash(e)); advertise(); },
    stats: () => ({ ...stats, events: digest.size(), root: sync.myRoot(), sync: sync.stats(), tiers: Object.fromEntries(Object.entries(tiers).filter(([k]) => !k.startsWith('_'))) }),
    async stop() { timers.forEach(clearInterval); tiers._bus?.close(); await tiers._p2p?.stop(); },
  };
}

function stripHash(e) { const { _hash, ...rest } = e; return rest; }
