#!/usr/bin/env node
// cryptoAnarchy command line.
//   ca whoami                                   my id (creates ~/.local/share/cryptoanarchy/identity.pem once)
//   ca profile --handle ana --region BG-22 --home 42.69,23.32 [--bio …] [--name …] [--born 1985] [--gender …] [--interests a,b] [--expertise a,b]
//   ca act <type> '<json body>' [--other <hash>] [--loc lat,lon,REGION] [--as group:slug]
//   ca state | ca person [<id>] | ca market | ca proposals
//   ca serve [--port 7457] [--demo <events.json> [--as <handle>] [--peer <url>] [--answers]] [--no-live]   API + web UI; live tiers libp2p/Nostr/Gun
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
//   ca simulate [--persons 40] [--days 120] [--out file] [--me --me-handle galt]   a demo HashGraph for the viewer (--me: this node joins it)
import fs from 'node:fs';
import { openNode, defaultHome } from '../src/node.mjs';
import { startServer, views } from '../src/server.mjs';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name, dflt) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : dflt; };
const has = (name) => rest.includes(`--${name}`);
const out = (x) => console.log(JSON.stringify(x, null, 2));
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
    node = openNode({ events: d.events, profiles: d.profiles, rules: d.rules, keySeed: d.key_seed || null, players: d.players || (d.me ? [d.me] : []),
      as: flag('as') || null, answers: has('answers') || !flag('peer') });
  } else node = openNode();
  const V = views(node);
  switch (cmd) {
    case 'whoami': return console.log(node.identity.id);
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
      startServer(node, { port });
      if (!demo && !has('no-live')) {
        const { startLive } = await import('../src/live.mjs');
        const live = await startLive(node);
        node.attachLive(live);
        console.log(`live tiers: ${JSON.stringify(live.stats().tiers)}`);
      }
      // demo peers: every 3 s, my new sandbox events to the peer, then the peer's new ones to me (signatures checked;
      // a restarted peer gets the whole shared sandbox again)
      const peer = demo && flag('peer') ? String(flag('peer')).replace(/\/+$/, '') : null;
      if (peer) {
        let from = 0, sent = 0, up = null;
        const tick = async () => {
          try {
            const mine = node.peerEvents(sent);
            for (let i = 0; i < mine.events.length; i += 150) {
              const r = await fetch(`${peer}/api/peer/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: mine.events.slice(i, i + 150) }), signal: AbortSignal.timeout(20_000) });
              if (!r.ok) throw new Error(`http ${r.status}`);
            }
            sent = mine.total;
            const g = await (await fetch(`${peer}/api/peer/events?from=${from}`, { signal: AbortSignal.timeout(20_000) })).json();
            if (g.total < from) { from = 0; sent = 0; }               // the peer restarted: share everything again
            else { const r = node.peerReceive(g.events || []); from = g.total; if (r.refused.length) console.warn(`peer: refused ${r.refused.length} (${r.refused[0].why})`); }
            if (up !== true) console.log(`peer ${peer}: in sync`); up = true;
          } catch (e) { if (up !== false) console.warn(`peer ${peer}: not reachable (${e.cause?.code || e.message})`); up = false; }
          setTimeout(tick, 3000);
        };
        tick();
      }
      if (demo) console.log(`demo: playing ${node.selfId()}${node.answers ? '; hosting the demo people (answers offers, acks the stations)' : ''}${peer ? `; peer ${peer}` : ''}`);
      console.log(`cryptoAnarchy ${demo ? (node.canPlay ? '(demo sandbox: acts kept in memory until restart) ' : '(demo, read-only) ') : ''}on http://127.0.0.1:${port}  as ${node.identity.id}`);
      // the demo was made for another node's person: say so, else the wallet is silently empty (user 2026-12-09)
      if (demoMe && demoMe !== node.identity.id && !flag('as')) console.warn(`!! this node (${node.identity.id}, home ${defaultHome()}) is not in the demo: the demo's own person is ${demoMe}. Start with CA_HOME=<the node home holding that identity.pem> to be them.`);
      return;
    }
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  }
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
