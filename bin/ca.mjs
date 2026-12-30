#!/usr/bin/env node
// cryptoAnarchy command line.
//   ca whoami                                   my id (creates ~/.local/share/cryptoanarchy/identity.pem once)
//   ca profile --handle ana --region BG-22 --home 42.69,23.32 [--bio …] [--name …] [--born 1985] [--gender …] [--interests a,b] [--expertise a,b]
//   ca act <type> '<json body>' [--other <hash>] [--loc lat,lon,REGION] [--as group:slug]
//   ca state | ca person [<id>] | ca market | ca proposals
//   ca serve [--port 7457] [--demo <events.json> [--as <handle>] [--peer <url>] [--answers]] [--listen <addr>] [--no-live]   API + web UI; live tiers libp2p/Nostr/Gun
//            my piece of the HashGraph is kept in the home and fetched from Radicle single-branch at depth 1 (--no-piece-sync: not);
//            --piece-only: a real node reads only those branches (and its own), not the full clone
//            with this device's own Radicle node running (RAD_HOME/bridge.json, the phone's CaRadicle plugin): my events go
//            onto my branch through it, it follows only my piece's carriers, and dials the Doors of my piece's people
//            (--no-radicle-node: not used)
//            demo peers: the host (no --peer) answers for the demo people; a peer (--peer http://host:port) shares the sandbox with it
//   ca sync [--no-push]                         Radicle fetch + publish my ledger and profile branches
//   ca tmj [--out hashgraph-map.tmj] [--ppd 2000]   the HashGraph map as a Tiled JSON map
//   ca barter [--for <id>] [--limit 10]             barter rings the matcher finds
//   ca ask "I need my bike fixed, I bake bread" [--for <id>] [--no-llm]   the 8B proposes barters
//   ca swap --give <holding>:<n>,… --want <repo>/<id>:<n>,… [--station <id>|any] [--preview]   people first, then the pool
//   ca station "cryptoanarchy:swap:…|pickup:…" [--ack]   be the station: preview a scanned swap / pick-up, --ack exchanges / hands out
//   ca redeem <holding> [units] [--station <id>|any] [--provider <issuer>]   use a voucher (eaten, picked up, service received): burned
//   ca trace <holding>                            where a voucher has been, from register to burn
//   ca tree <holding>                             its provenance tree: inputs (produce) and their timelines, places, km
//   ca produce --def <repo>/<id> --units <n> --inputs <holding>:<n>,… [--title …]   make a product of vouchers I hold
//   ca move <holding> --loc <lat>,<lon> [--note …]   I carried a good here
//   ca pickup <holding> [units] --station <id>|any   take a Good home from a station and keep its voucher (pick-up QR)
//   ca delivery <id> [--svg f.svg]                a delivery I owe as a QR code (show it to the courier)
//   ca courier "cryptoanarchy:delivery:…" [--status picked_up|delivered]   be the courier / receiver
//   ca voucher <holding> [--svg f.svg] [--json]   my signed voucher card as a QR code (terminal)   ca voucher --verify <uri>
//   ca llm                                           where the 8B is and whether it answers
//   ca onboard --demo <events.json> --name "…" [--region BG-22] [--loc lat,lon] [--born 1985] [--bio …]   the first start
//            (src/onboard.mjs): a member of my region taken over, or a new one with its whole history ≈ 5,000 gL; this
//            home plays it from then on. --take <@handle|id>: that demo member (--people [--region BG-22] lists the ones
//            free, with their vouchers, trades, rings, packed deals); --new: a new member even where one is free.
//            --regions: the demo's regions (members, free to take over, stations); --status
//   ca simulate [--persons 40] [--days 120] [--out file] [--me --me-handle galt]   a demo HashGraph for the viewer (--me: this node joins it)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openNode, defaultHome, demoRules } from '../src/node.mjs';
import { idFromPrivateKeyPem } from '../src/identity.mjs';
import { startServer, views } from '../src/server.mjs';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name, dflt) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : dflt; };
const has = (name) => rest.includes(`--${name}`);
const out = (x) => console.log(JSON.stringify(x, null, 2));
// the demo's own person may live in the other system's home (user 2026-12-10 "I have no vouchers": the node ran in WSL,
// galt's identity is in the Windows home): without CA_HOME, a demo node whose own home is not that person looks there
// too — WSL sees the Windows homes under /mnt/c/Users, Windows sees the WSL homes under \\wsl.localhost\Ubuntu\home
function demoHome(demoMe) {
  const idIn = (h) => { try { return idFromPrivateKeyPem(fs.readFileSync(path.join(h, 'identity.pem'), 'utf8')); } catch { return null; } };
  if (!demoMe || process.env.CA_HOME || idIn(defaultHome()) === demoMe) return undefined;
  const bases = process.platform === 'win32' ? ['\\\\wsl.localhost\\Ubuntu\\home', '\\\\wsl$\\Ubuntu\\home'] : ['/mnt/c/Users'];
  for (const b of bases) {
    let users = [];
    try { users = fs.readdirSync(b); } catch { continue; }
    for (const u of users) { const h = path.join(b, u, '.local', 'share', 'cryptoanarchy'); if (idIn(h) === demoMe) return h; }
  }
  return undefined;
}
const parseLoc = (s) => { if (!s) return undefined; const [lat, lon, region] = s.split(','); return { lat: Number(lat), lon: Number(lon), ...(region ? { region } : {}) }; };

async function main() {
  if (cmd === 'simulate') {
    const { simulate } = await import('../tools/simulate.mjs');
    // --me: this node's own person joins the demo (its identity.pem from the node home); --me-handle names it
    const me = has('me') ? { identity: openNode().identity, handle: flag('me-handle', 'me') } : null;
    const r = simulate({ persons: Number(flag('persons', 40)), days: Number(flag('days', 120)), seed: Number(flag('seed', 7)), me });
    const file = flag('out', 'demo-events.json');
    fs.writeFileSync(file, JSON.stringify({ events: r.events, profiles: r.profiles, rules: r.rules, key_seed: r.key_seed, me: r.me, players: r.players }, null, 0));
    console.log(`wrote ${r.events.length} events for ${r.profiles.length} persons to ${file}; invariant drift ${r.drift}`);
    return;
  }
  const demo = flag('demo');
  let node, demoMe = null;
  if (demo) {
    const d = JSON.parse(fs.readFileSync(demo, 'utf8'));
    demoMe = d.me?.id || d.me || null;
    // demo peers: --as <handle> plays that demo person; --peer <url> syncs the sandbox with a host; a node with a peer
    // does not answer for the demo people (--answers forces it; the host is the one without a peer)
    // the sandbox: kept in demo/sandbox-events.json and published to the demo-<name> branches (user 2026-12-10)
    //   --no-publish: keep it local; --fresh-sandbox: start over (the branches go back to the file with demo-publish --push)
    // CA_SANDBOX_FILE: somewhere writable when the demo sits in a read-only place (the iOS app's bundle)
    const sandboxFile = has('no-sandbox-file') ? null : process.env.CA_SANDBOX_FILE || path.join(path.dirname(path.resolve(demo)), 'sandbox-events.json');
    if (sandboxFile && has('fresh-sandbox')) fs.rmSync(sandboxFile, { force: true });
    const caRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const { makeDemoPublisher, canPublishDemo } = await import('../src/demo-live.mjs');
    let publishDemo = null;
    if (cmd === 'serve' && !has('no-publish') && canPublishDemo(caRoot)) { try { publishDemo = makeDemoPublisher({ root: caRoot }); } catch (e) { console.warn(`demo publish off: ${e.message}`); } }
    const home = demoHome(demoMe);
    if (home) console.log(`demo: this node's own person (${demoMe.slice(0, 14)}…) is in ${home}: playing it from there`);
    node = openNode({ ...(home ? { home } : {}), sandboxFile, publishDemo, events: d.events, profiles: d.profiles, rules: demoRules(d.rules, () => JSON.parse(fs.readFileSync(new URL('../rules/economy.json', import.meta.url), 'utf8'))), keySeed: d.key_seed || null, players: d.players || (d.me ? [d.me] : []),
      as: flag('as') || null, answers: has('answers') || !flag('peer') });
  } else node = openNode({ pieceOnly: has('piece-only') });
  const V = views(node);
  switch (cmd) {
    case 'whoami': return console.log(node.identity.id);
    case 'onboard': {
      if (has('regions')) return out(node.demo ? node.regions() : []);
      if (has('people')) return out(node.demo ? node.people(flag('region') || null) : []);
      const me = node.selfId?.() || node.identity.id, prof = node.state().profiles.get(me);
      if (has('status')) return out({ needed: node.needsOnboard(), id: me, name: prof?.display_name || prof?.handle || null, home: node.home });
      const loc = parseLoc(flag('loc'));
      const r = await node.onboard({ name: flag('name'), region: flag('region'), ...(flag('take') ? { take: flag('take') } : has('new') ? { take: 'new' } : {}), ...(loc ? { lat: loc.lat, lon: loc.lon } : {}),
        ...(flag('born') ? { birth_year: Number(flag('born')) } : {}), ...(flag('bio') ? { bio: flag('bio') } : {}) }, { step: (t) => console.error(`  … ${t}`) });
      node.flush?.();
      return out(r);
    }
    case 'profile': {
      const home = parseLoc(flag('home'));
      return out(node.saveMyProfile({ handle: flag('handle', node.myProfile()?.handle), ...(flag('region') ? { region: flag('region') } : {}), ...(home ? { home: { lat: home.lat, lon: home.lon } } : {}), ...(flag('bio') ? { bio: flag('bio') } : {}), ...(flag('name') ? { display_name: flag('name') } : {}),
        ...(flag('born') ? { birth_year: Number(flag('born')) } : {}), ...(flag('gender') ? { gender: flag('gender') } : {}),
        ...(flag('interests') ? { interests: flag('interests').split(',').map(x => x.trim()).filter(Boolean) } : {}), ...(flag('expertise') ? { expertise: flag('expertise').split(',').map(x => x.trim()).filter(Boolean) } : {}) }));
    }
    case 'act': {
      const [type, json = '{}'] = rest.filter(a => !a.startsWith('--') && ![flag('other'), flag('loc'), flag('as')].includes(a));
      return out(node.act(type, JSON.parse(json), { other_parent: flag('other'), loc: parseLoc(flag('loc')), author: flag('as') }));
    }
    case 'state': return out(V.state());
    case 'person': return out(V.person(rest[0] || node.identity.id));
    case 'market': return out(V.market());
    case 'proposals': return out(V.proposals());
    case 'barter': return out(V.barter({ for: flag('for', node.identity.id), limit: flag('limit', 10) }));
    case 'ask': return out(await V.assistant({ text: rest.filter(a => !a.startsWith('--') && a !== flag('for')).join(' '), for: flag('for'), no_llm: has('no-llm') }));
    case 'llm': return out(await V.llm());
    case 'swap': {     // ca swap --give <holding>:<units>[,…] --want <repo>/<id>:<units>[,…] [--station <id>|any] [--preview]
      const pairs = (x) => String(x || '').split(',').filter(Boolean).map(p => { const i = p.lastIndexOf(':'); return [p.slice(0, i), Number(p.slice(i + 1))]; });
      const b = { give: pairs(flag('give')).map(([holding, units]) => ({ holding, units })), want: pairs(flag('want')).map(([d, units]) => { const [repo, ...id] = d.split('/'); return { def: { repo, id: id.join('/') }, units }; }),
        ...(flag('station') ? { station: flag('station') } : {}), ...(flag('pool') ? { pool: flag('pool') } : {}) };
      if (has('preview')) return out(V.swapPreview(b));
      const r = V.swap(b);
      if (r.uri) { const { swapQr } = await import('../src/voucher-card.mjs'); console.log(swapQr(node.state().events.find(e => e._hash === r.hash)).text); console.log('show this at the station:', r.uri); }
      return out({ applied: r.applied, why: r.why, hash: r.hash, swap: r.swap, pending: r.pending });
    }
    case 'station': return out(V.stationScan({ uri: rest.find(x => !x.startsWith('--')), ack: has('ack') }));   // ca station "<swap|pickup uri>" [--ack]
    case 'redeem': {   // ca redeem <holding> [units] [--station <id>|any] [--provider <id>]
      const [holding, units = '1'] = rest.filter(a => !a.startsWith('--') && ![flag('station'), flag('provider')].includes(a));
      const r = V.redeem({ holding, units: Number(units), station: flag('station'), provider: flag('provider') });
      if (r.uri) { const { swapQr } = await import('../src/voucher-card.mjs'); console.log(swapQr(node.state().events.find(e => e._hash === r.hash)).text); console.log('show this at the station:', r.uri); }
      return out({ applied: r.applied, why: r.why, hash: r.hash, redemption: r.redemption, pending: r.pending });
    }
    case 'trace': return out(V.trace(rest[0] || ''));
    case 'tree': {
      if (has('json')) return out(V.tree(rest[0] || ''));
      const t = V.tree(rest[0] || '');
      const place = (l) => (l ? `${l.lat.toFixed(3)},${l.lon.toFixed(3)}${l.region ? ` ${l.region}` : ''}` : '—');
      const show = (n, pre = '') => {
        console.log(`${pre}${pre ? '└─ ' : ''}${n.name} ×${n.used_units ?? n.units} [${n.voucher}] by ${n.issuer_name} · ${place(n.loc)} · ${n.km} km`);
        for (const s of n.steps) console.log(`${pre}  │ ${s.at.slice(0, 16).replace('T', ' ')}  ${s.what}${s.names?.from ? ` ${s.names.from}` : ''}${s.names?.to ? ` → ${s.names.to}` : ''}${s.names?.by && !s.names.from ? ` by ${s.names.by}` : ''}  @ ${place(s.loc)}${s.radicle ? `  ${s.radicle.branch}/${s.radicle.path}` : ''}`);
        n.inputs.forEach(x => show(x, `${pre}    `));
      };
      show(t);
      return console.log(`
${t.parts} parts · ${t.total_km} km in the whole chain · ${t.radicle_repo || ''}`);
    }
    case 'produce': {
      const pairs = (x) => String(x || '').split(',').filter(Boolean).map(p => { const i = p.lastIndexOf(':'); return { holding: p.slice(0, i), units: Number(p.slice(i + 1)) }; });
      const [repo, ...id] = String(flag('def') || '').split('/');
      return out(node.act('produce', { def: { repo, id: id.join('/') }, units: Number(flag('units', 1)), inputs: pairs(flag('inputs')), ...(flag('title') ? { title: flag('title') } : {}) }, { loc: parseLoc(flag('loc')) }));
    }
    case 'move': return out(node.act('move', { holding: rest[0], ...(flag('note') ? { note: flag('note') } : {}) }, { loc: parseLoc(flag('loc')) }));
    case 'pickup': {
      const [holding, units = '1'] = rest.filter(a => !a.startsWith('--') && a !== flag('station'));
      const r = V.pickup({ holding, units: Number(units), station: flag('station') });
      if (r.uri) { const { swapQr } = await import('../src/voucher-card.mjs'); console.log(swapQr(node.state().events.find(e => e._hash === r.hash)).text); console.log('show this at the station:', r.uri); }
      return out({ applied: r.applied, why: r.why, hash: r.hash, pending: r.pending });
    }
    case 'delivery': {
      const v = V.delivery(rest[0] || '');
      if (flag('svg')) { fs.writeFileSync(flag('svg'), v.svg); console.log(`wrote ${flag('svg')}`); }
      return console.log(`${v.text}
${v.card.name} ×${v.card.units} due ${v.card.due_by} (${v.delivery.status})
${v.uri}`);
    }
    case 'courier': return out(V.courierScan({ uri: rest.find(x => !x.startsWith('--') && x !== flag('status')), status: flag('status') }));
    case 'voucher': {   // ca voucher <holding> [--svg file.svg] [--json]   |   ca voucher --verify <uri>
      if (has('verify')) return out(V.verifyVoucher({ uri: flag('verify') }));
      const v = V.voucher(rest[0] || '', { ecl: flag('ecl') });
      if (flag('svg')) { fs.writeFileSync(flag('svg'), v.svg); console.log(`wrote ${flag('svg')}`); }
      if (has('json')) return out({ card: v.card, uri: v.uri, qr: v.qr });
      return console.log(`${v.text}\n${v.card.name} ×${v.card.units} (≈ ${((v.card.value || 0) * v.card.units / 100).toFixed(2)} gL)\n${v.uri}`);
    }
    case 'tmj': { const file = flag('out', 'hashgraph-map.tmj'); fs.writeFileSync(file, JSON.stringify(V.tmj({ ppd: flag('ppd') }))); return console.log(`wrote ${file} (open it in Tiled)`); }
    case 'sync': return out(node.sync({ push: !has('no-push') }));
    case 'serve': {
      const port = Number(flag('port', process.env.CA_PORT || 7457));
      // a long-running node: an error escaping one of its optional parts (live tiers, the Radicle loop, the piece sync)
      // is logged with its stack, and the node keeps serving (user 2026-12-10: the node died under a Sign & append)
      for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { console.error(`!! ${ev} — the node keeps running:\n${e?.stack || e}`); node.trace?.note(`!! ${ev}: ${e?.stack || e}`); });
      // stopped from outside (user 2026-12-11: "Terminated", no indication): say by what, when, and how much memory was left
      for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => {
        const mem = (b) => `${Math.round(b / 1048576)} MB`, used = process.memoryUsage();
        const msg = `!! stopped by ${sig}${sig === 'SIGINT' ? ' (Ctrl+C)' : sig === 'SIGHUP' ? ' (the terminal closed)' : ' (from outside: the system, WSL or a kill)'} at ${new Date().toISOString()} — this node used ${mem(used.rss)}`;
        console.error(msg); node.trace?.note(msg); node.trace?.stop?.();
        process.exit(sig === 'SIGINT' ? 130 : 143);
      });
      // the desktop's trace (src/trace.mjs): requests, slow ones, a blocked event loop → <home>/serve-trace.log; --no-trace: off
      if (process.env.CA_DEVICE !== 'phone' && !has('no-trace')) {
        const { makeTrace } = await import('../src/trace.mjs');
        node.trace = globalThis.__caTrace = makeTrace({ file: path.join(node.home, 'serve-trace.log') });
        console.log(`trace: ${node.trace.file}`);
      }
      startServer(node, { port, ...(flag('listen') ? { host: String(flag('listen')) } : {}) });   // --listen 0.0.0.0: demo peers on other machines (only /api/peer/ for them)
      // the Resource Gateway (src/gateway.mjs): programs on this device register their resources as my Goods — loopback,
      // on the next port (7457 → 7458); --gateway-port N, --no-gateway: off
      if (!has('no-gateway')) {
        const { startGateway } = await import('../src/gateway.mjs');
        node.gateway = startGateway(node, { port: Number(flag('gateway-port', process.env.CA_GATEWAY_PORT || port + 1)) });
      }
      // my piece of the regional HashGraph on this drive, kept up to date (src/hashgraph-piece.mjs)
      // and fetched from Radicle: only the branches of its authors, single-branch at depth 1 (src/piece-sync.mjs);
      // --no-piece-sync: not fetched; --piece-only (a real node): read only those branches, not the full clone
      {
        const { makePieceStore } = await import('../src/hashgraph-piece.mjs');
        const { pieceOf: pieceOfFn } = await import('../src/hashgraph-share.mjs');
        let radicle = null;
        const rids = (() => { try { return JSON.parse(fs.readFileSync(new URL('../tools/publish/rids.json', import.meta.url), 'utf8')); } catch { return {}; } })();
        const rid = rids['cryptoAnarchy-HashGraph'] || null;
        // this device's own Radicle node (src/radicle-node.mjs): the phone's CaRadicle plugin (RAD_HOME/bridge.json) or a
        // desktop's stock `rad` node. Doors that arrive are connected, followed, fetched from and announced to; on the
        // phone my events go onto my branch through it. --no-radicle-node: not used
        if (!has('no-radicle-node')) {
          const { makeRadicleNode, openBridge, radCli } = await import('../src/radicle-node.mjs');
          node.radicle = makeRadicleNode({ node, rids, demo: !!demo, bridge: async () => openBridge() || (process.env.RAD_HOME ? null : await radCli()) });
          node.radicle.start();
        }
        if (rid && !has('no-piece-sync')) {
          const { pieceSync, seedGitUrl, ledgerBranch } = await import('../src/piece-sync.mjs');
          const handleOf = (id) => node.state().profiles.get(id)?.handle;
          // the demo people are published as demo-<handle> branches (tools/publish/demo-publish.mjs)
          const branchOf = demo ? (id) => (handleOf(id) ? `demo-${handleOf(id)}` : null) : ledgerBranch;
          let piece = null;
          if (!demo) {   // a node that keeps only its piece learns its authors from what it fetched
            const { foldLedger } = await import('../src/economy.mjs');
            const { pieceOf } = await import('../src/hashgraph-share.mjs');
            const { eventHash } = await import('../src/events.mjs');
            piece = (evs) => { const withHash = evs.map(e => ({ ...e, _hash: eventHash(e) })); const S = foldLedger(evs, { rules: node.rules, catalog: node.catalog(), asOf: new Date().toISOString() }); const p = pieceOf({ S, events: withHash, profiles: node.state().profiles }, node.selfId()); return [...new Set([...p.own, ...p.linked, ...p.vouchers, ...p.partners].map(h => p.byHash.get(h)?.author)), ...p.partnerList.map(x => x.id)].filter(Boolean); };
          }
          const viaGit = (o) => pieceSync({ home: node.home, url: seedGitUrl(rid), branchOf, piece, ...o, ...(demo ? {} : { only: null }), log: console.log });
          // with my own node running: follow the carriers of my piece and read its storage; else the seed's HTTPS git
          radicle = async (o) => {
            const bridge = node.radicle?.bridge;
            if (!bridge || bridge.rad) return viaGit(o);   // a desktop's rad node holds everything: fetch the piece as before
            const { storageSync } = await import('../src/radicle-node.mjs');
            return storageSync({ bridge, rid, branchOf, piece, ...o, ...(demo ? {} : { only: null }), log: console.log });
          };
        }
        node.piece = makePieceStore({ home: node.home, node, radicle });
        // the people of my piece: the only ones whose Doors my Radicle node dials
        node.piecePeople = () => { const st = node.state(), p = pieceOfFn(st, node.selfId()); return [...new Set([...[...p.own, ...p.linked, ...p.vouchers, ...p.partners].map(h => p.byHash.get(h)?.author), ...p.partnerList.map(x => x.id)])].filter(Boolean); };
        node.piece.start();
      }
      // the live tiers; in the demo only for the Doors (my nodes find each other; the demo's events stay out of them)
      if (!has('no-live') && (!demo || node.radicle)) {
        const { startLive } = await import('../src/live.mjs');
        const live = await startLive(node, { doorsOnly: !!demo, door: () => node.radicle?.door() || null, onDoor: (d) => node.radicle?.onDoor(d), onChat: (m) => node.chat.add(m), chatSince: (since) => node.chat.since(since) });
        if (!demo) setTimeout(() => live.askChat(node.chat.last()), 5000).unref?.();   // what arrived while I was offline
        if (!demo) node.attachLive(live);
        console.log(`live tiers: ${JSON.stringify(live.stats().tiers)}`);
      }
      // demo peers: every 3 s, my new sandbox events to the peer, then the peer's new ones to me (signatures checked;
      // a restarted peer gets the whole shared sandbox again)
      const peer = demo && flag('peer') ? String(flag('peer')).replace(/\/+$/, '') : null;
      if (peer) {
        let from = 0, sent = 0, up = null, told = false;   // told: the host knows whom I play (it never signs for them)
        const tick = async () => {
          try {
            const mine = node.peerEvents(sent);
            for (let i = 0; i < Math.max(mine.events.length, told ? 0 : 1); i += 150) {
              const r = await fetch(`${peer}/api/peer/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: mine.events.slice(i, i + 150), player: node.selfId() }), signal: AbortSignal.timeout(20_000) });
              if (!r.ok) throw new Error(`http ${r.status}`);
            }
            sent = mine.total; told = true;
            const g = await (await fetch(`${peer}/api/peer/events?from=${from}`, { signal: AbortSignal.timeout(20_000) })).json();
            if (g.total < from) { from = 0; sent = 0; told = false; }               // the peer restarted: share everything again
            else { const r = node.peerReceive(g.events || []); from = g.total; if (r.refused.length) console.warn(`peer: refused ${r.refused.length} (${r.refused[0].why})`); }
            if (up !== true) console.log(`peer ${peer}: in sync`); up = true;
          } catch (e) { if (up !== false) console.warn(`peer ${peer}: not reachable (${e.cause?.code || e.message})`); up = false; }
          setTimeout(tick, 3000);
        };
        tick();
      }
      if (demo) console.log(`demo sandbox: ${node.publishState().sandbox} saved acts; ${node.publishState().on ? 'each act is committed + pushed to the demo-<name> branches (start with --no-publish to keep them local)' : 'not published (no rad remote here, or --no-publish)'}`);
      if (demo) console.log(`demo: playing ${node.selfId()}${node.answers ? '; hosting the demo people (answers offers, acks the stations)' : ''}${peer ? `; peer ${peer}` : ''}`);
      console.log(`cryptoAnarchy ${demo ? (node.canPlay ? '(demo sandbox: acts saved on top of the demo) ' : '(demo, read-only) ') : ''}on http://127.0.0.1:${port}  as ${node.identity.id}`);
      // the demo was made for another node's person: say so, else the wallet is silently empty (user 2026-12-09)
      if (demoMe && demoMe !== node.identity.id && !flag('as') && node.selfId() === node.identity.id) console.warn(`!! this node (${node.identity.id}, home ${defaultHome()}) is not in the demo: the demo's own person is ${demoMe}. Start with CA_HOME=<the node home holding that identity.pem> to be them.`);
      return;
    }
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  }
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
