#!/usr/bin/env node
// cryptoAnarchy command line.
//   ca whoami                                   my id (creates ~/.local/share/cryptoanarchy/identity.pem once)
//   ca profile --handle ana --region BG-22 --home 42.69,23.32 [--bio …]
//   ca act <type> '<json body>' [--other <hash>] [--loc lat,lon,REGION] [--as group:slug]
//   ca state | ca person [<id>] | ca market | ca proposals
//   ca serve [--port 7457] [--demo <events.json>] [--no-live]   API + web UI; live tiers libp2p/Nostr/Gun
//   ca sync [--no-push]                         Radicle fetch + publish my ledger and profile branches
//   ca tmj [--out hashgraph-map.tmj] [--ppd 2000]   the HashGraph map as a Tiled JSON map
//   ca barter [--for <id>] [--limit 10]             barter rings the matcher finds
//   ca ask "I need my bike fixed, I bake bread" [--for <id>] [--no-llm]   the 8B proposes barters
//   ca voucher <holding> [--svg f.svg] [--json]   my signed voucher card as a QR code (terminal)   ca voucher --verify <uri>
//   ca llm                                           where the 8B is and whether it answers
//   ca simulate [--persons 40] [--days 120] [--out file]   write a demo HashGraph (events.json) for the viewer
import fs from 'node:fs';
import { openNode } from '../src/node.mjs';
import { startServer, views } from '../src/server.mjs';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name, dflt) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : dflt; };
const has = (name) => rest.includes(`--${name}`);
const out = (x) => console.log(JSON.stringify(x, null, 2));
const parseLoc = (s) => { if (!s) return undefined; const [lat, lon, region] = s.split(','); return { lat: Number(lat), lon: Number(lon), ...(region ? { region } : {}) }; };

async function main() {
  if (cmd === 'simulate') {
    const { simulate } = await import('../tools/simulate.mjs');
    const r = simulate({ persons: Number(flag('persons', 40)), days: Number(flag('days', 120)), seed: Number(flag('seed', 7)) });
    const file = flag('out', 'demo-events.json');
    fs.writeFileSync(file, JSON.stringify({ events: r.events, profiles: r.profiles, rules: r.rules }, null, 0));
    console.log(`wrote ${r.events.length} events for ${r.profiles.length} persons to ${file}; invariant drift ${r.drift}`);
    return;
  }
  const demo = flag('demo');
  let node;
  if (demo) {
    const d = JSON.parse(fs.readFileSync(demo, 'utf8'));
    node = openNode({ events: d.events, profiles: d.profiles, rules: d.rules });
  } else node = openNode();
  const V = views(node);
  switch (cmd) {
    case 'whoami': return console.log(node.identity.id);
    case 'profile': {
      const home = parseLoc(flag('home'));
      return out(node.saveMyProfile({ handle: flag('handle', node.myProfile()?.handle), ...(flag('region') ? { region: flag('region') } : {}), ...(home ? { home: { lat: home.lat, lon: home.lon } } : {}), ...(flag('bio') ? { bio: flag('bio') } : {}), ...(flag('name') ? { display_name: flag('name') } : {}) }));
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
      return console.log(`cryptoAnarchy ${demo ? '(demo, read-only) ' : ''}on http://127.0.0.1:${port}  as ${node.identity.id}`);
    }
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  }
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
