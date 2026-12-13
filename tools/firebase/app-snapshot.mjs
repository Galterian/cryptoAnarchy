// The web app on the Firebase site, read-only (user 2026-12-09: "I want in the web app to see the demo-* users as readonly
// menus"): the demo node (demo/demo-events.json, no key seed: nothing can be signed) answers every GET the app asks —
// the wallets of all demo people, the market, the station's rings, projects, governance, stats, each voucher's supply
// chain and QR card (drawn from its text form) — and the answers go into shards api/<n>.json keyed by cyrb53(path) (web/app.js pathHash), next to a
// copy of web/ whose index.html sets window.CA_STATIC. Run by tools/firebase/build.mjs; nothing is written but OUT.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openNode, demoRules } from '../../src/node.mjs';
import { startServer } from '../../src/server.mjs';

export const SHARDS = 96;
/** cyrb53 — the same as web/app.js pathHash */
export function pathHash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** → { files, paths, bytes } — writes OUT/{index.html, app.js, …, api/<n>.json} */
export async function buildAppSnapshot({ root, out, demoFile = path.join(root, 'cryptoAnarchy', 'demo', 'demo-events.json'), log = () => {} }) {
  const d = JSON.parse(fs.readFileSync(demoFile, 'utf8'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-snapshot-'));
  const node = openNode({ home, root, events: d.events, profiles: d.profiles, rules: demoRules(d.rules, () => JSON.parse(fs.readFileSync(path.join(root, 'cryptoAnarchy', 'rules', 'economy.json'), 'utf8'))), keySeed: null, players: [], answers: false });
  const server = await startServer(node, { port: 0, host: '127.0.0.1' });
  if (!server.listening) await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const saved = new Map();
  const get = async (p, { text = false } = {}) => {
    if (saved.has(p)) return saved.get(p);
    const r = await fetch(base + p);
    if (!r.ok) return null;
    const v = text ? await r.text() : await r.json();
    saved.set(p, v);
    return v;
  };
  try {
    const me = await get('me');
    for (const p of ['state', 'map', 'catalog', 'market', 'network', 'project-templates', 'projects', 'proposals', 'events?limit=2000', 'barter?limit=20']) await get(p);
    await get(`choices?as=${encodeURIComponent(me.id)}`);
    await get(`hashgraph?for=${encodeURIComponent(me.id)}`);
    const persons = saved.get('map').persons.map(p => p.id);
    for (const by of ['day', 'week', 'month']) await get(`histogram?by=${by}`);
    log(`snapshot: ${persons.length} people`);
    for (const id of persons) {
      const e = encodeURIComponent(id);
      await get(`person/${e}`);
      await get(`hashgraph?for=${e}`);
      await get(`barter?limit=20&for=${e}`);
      for (const by of ['day', 'week', 'month']) await get(`histogram?by=${by}&author=${e}`);
    }
    // the Infrastructure / Industry directions (their branches, with each one's priority symbols) and the GSPs, as each
    // person sees them (the app asks with ?as=<the person shown>); a GSP itself for its people
    for (const id of [me.id, ...persons]) {
      const e = encodeURIComponent(id);
      for (const repo of ['infrastructure', 'industry']) await get(`directions?repo=${repo}&as=${e}`);
      await get(`gsps?as=${e}`);
    }
    for (const g of node.state().S.gsps?.values() || []) for (const id of new Set([me.id, ...g.people.keys()])) await get(`gsp/${encodeURIComponent(g.id)}?as=${encodeURIComponent(id)}`);
    // every voucher's supply chain; the QR card and trace of those someone holds
    const S = node.state().S;
    const live = new Set([...S.holdings.values()].filter(h => !h.revoked && [...h.owners.values()].some(u => u > 0)).map(h => h.id));
    log(`snapshot: ${S.holdings.size} vouchers (${live.size} held)`);
    for (const h of S.holdings.values()) {
      const e = encodeURIComponent(h.id);
      await get(`voucher/${e}/tree`);
      if (!live.has(h.id)) continue;
      await get(`voucher/${e}`);
      await get(`voucher/${e}/trace`);   // (its QR is drawn in the page from the card's text form: no SVGs kept)
    }
  } finally {
    server.closeAllConnections?.(); server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  // the shards and the app
  fs.mkdirSync(path.join(out, 'api'), { recursive: true });
  const shards = Array.from({ length: SHARDS }, () => ({}));
  for (const [p, v] of saved) shards[pathHash(p) % SHARDS][p] = v;
  let bytes = 0;
  shards.forEach((s, i) => { const txt = JSON.stringify(s); bytes += txt.length; fs.writeFileSync(path.join(out, 'api', `${i}.json`), txt); });
  const web = path.join(root, 'cryptoAnarchy', 'web');
  for (const f of fs.readdirSync(web)) {
    let s = fs.readFileSync(path.join(web, f));
    if (f === 'index.html') s = String(s).replace('<script src="ui.js" type="module"></script>',
      `<script>window.CA_STATIC = ${JSON.stringify({ shards: SHARDS, built: new Date().toISOString(), as_of: saved.get('state')?.as_of || null })};</script>\n<script src="ui.js" type="module"></script>`)
      .replace('<title>cryptoAnarchy — barter of vouchers</title>', '<title>cryptoAnarchy — the demo, read-only</title>\n<base href="/crypto-anarchy/app/">');   // /crypto-anarchy/app without the slash too
    fs.writeFileSync(path.join(out, f), s);
  }
  return { paths: saved.size, bytes, shards: SHARDS };
}
