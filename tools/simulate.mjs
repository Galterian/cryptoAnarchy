// A seeded demo world for the viewer and the Godot client. People in eight Bulgarian cities join, vouch, register
// vouchers from the real catalog (Goods, Services, industry Products, infrastructure participation), attest, wish,
// barter (offer.want ↔ accept.give), close multi-party barter rings found by the matcher, give things away, give
// road-work hours to the common pool, back a project promise with vouchers, and vote a pool_spend of the pooled
// vouchers. Nothing is paid in any currency; the golden Lion only measures (settlement 'barter', the default).
// `--settlement lions` runs the paper money layer instead (prices paid in gL, speculation fee, pools).
//   node tools/simulate.mjs [--persons 40] [--days 120] [--seed 7] [--settlement barter|lions] [--out demo-events.json]
//   ca serve --demo demo-events.json      (read-only node over the result)
// Keys are fresh each run; the behaviour is fixed by --seed. The report ends with the ledger invariant (drift 0).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, invariant, poolsView } from '../src/economy.mjs';
import { loadCatalog } from '../src/catalog.mjs';
import { newPerson } from '../src/profiles.mjs';
import { findRings, findPacks, ringBody } from '../src/barter.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');

export const CITIES = [
  { name: 'Sofia', lat: 42.6977, lon: 23.3219, region: 'BG-22', w: 5 },
  { name: 'Plovdiv', lat: 42.1354, lon: 24.7453, region: 'BG-16', w: 3 },
  { name: 'Varna', lat: 43.2141, lon: 27.9147, region: 'BG-03', w: 3 },
  { name: 'Burgas', lat: 42.5048, lon: 27.4626, region: 'BG-02', w: 2 },
  { name: 'Ruse', lat: 43.8356, lon: 25.9657, region: 'BG-18', w: 1 },
  { name: 'Stara Zagora', lat: 42.4258, lon: 25.6345, region: 'BG-24', w: 1 },
  { name: 'Veliko Tarnovo', lat: 43.0757, lon: 25.6172, region: 'BG-04', w: 1 },
  { name: 'Blagoevgrad', lat: 42.0209, lon: 23.0943, region: 'BG-01', w: 1 },
];
const NAMES = ['ana', 'boris', 'cveta', 'dimitar', 'elena', 'filip', 'galya', 'hristo', 'ivana', 'yordan', 'kalina', 'lyubo', 'maria', 'nikola', 'olga',
  'petar', 'radka', 'stoyan', 'teodora', 'ulyana', 'vasil', 'zlatka', 'angel', 'bilyana', 'daniel', 'emil', 'gergana', 'ivo', 'krasi', 'lora'];

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function simulate({ persons = 40, days = 120, seed = 7, root = ROOT, settlement = 'barter' } = {}) {
  const rnd = mulberry32(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const chance = (p) => rnd() < p;
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const B = settlement === 'barter';
  const catalog = loadCatalog(root);
  const defs = catalog.list();
  const sellable = defs.filter(d => (d.gsp === 'good' || d.gsp === 'service') && d.ref_value && d.ref_value <= 80000 && d.repo !== 'infrastructure' && d.kind !== 'factories');
  if (!sellable.length) throw new Error(`no catalog definitions under ${root} (run from a checkout with the data repos)`);
  const roadWork = defs.find(d => d.id === 'infra_road_work_hour');
  const ref = (d) => ({ repo: d.repo, id: d.id });

  const w = createWorld({ keySeed: `cryptoanarchy-demo:${seed}` });   // stable keys: the published demo-<name> branches stay the same people
  const cityWeights = CITIES.flatMap(c => Array(c.w).fill(c));
  const people = [];
  for (let i = 0; i < persons; i++) {
    const name = i < NAMES.length ? NAMES[i] : `${NAMES[i % NAMES.length]}${Math.floor(i / NAMES.length) + 1}`;
    const city = pick(cityWeights);
    const home = { lat: +(city.lat + (rnd() - 0.5) * 0.08).toFixed(5), lon: +(city.lon + (rnd() - 0.5) * 0.11).toFixed(5) };
    // each person makes a few things and wishes for a few others: the barter structure the matcher works on
    const makes = Array.from({ length: 2 }, () => pick(sellable));
    const wants = Array.from({ length: 3 }, () => pick(sellable)).filter(d => !makes.includes(d));
    people.push({ name, id: w.person(name), city, home, member: false, joined: false, makes, wants });
  }
  const genesis = people.slice(0, 4);
  const rules = JSON.parse(fs.readFileSync(path.join(root, 'cryptoAnarchy', 'rules', 'economy.json'), 'utf8'));
  const R = rules.versions.at(-1).data;
  R.trade.settlement = settlement;
  R.start_pack.genesis = genesis.map(p => p.id.id);
  R.governance.genesis_officers = [genesis[0].id.id];
  const fold = () => foldLedger(w.events, { rules, catalog, asOf: w.now() });

  const loc = (p) => ({ lat: +(p.home.lat + (rnd() - 0.5) * 0.02).toFixed(5), lon: +(p.home.lon + (rnd() - 0.5) * 0.02).toFixed(5), region: p.city.region });
  const emit = (p, type, body, o = {}) => w.emit(p.name, type, body, { loc: loc(p), ...o });
  const members = () => people.filter(p => p.member);
  const byId = new Map(people.map(p => [p.id.id, p]));
  const units = new Map();        // holding hash → Map(person name → free units)   (local mirror, to make plausible acts)
  const holdings = [];            // { h, def, author, attests:Set, born }
  const offers = [];
  const trades = [];
  const freeOf = (p, defId, n = 1) => holdings.find(H => H.def.id === defId && (H.def.gsp !== 'good' || H.attests.size >= 2) && (units.get(H.h).get(p.name) || 0) >= n);
  const move = (H, from, to, n) => { const m = units.get(H.h); m.set(from.name, (m.get(from.name) || 0) - n); m.set(to.name, (m.get(to.name) || 0) + n); };

  const join = (p) => { emit(p, 'person_join', {}); p.joined = true; if (genesis.includes(p)) p.member = true; };
  genesis.forEach(join);
  const queue = people.slice(4);
  let promise = null, pooled = null;

  for (let day = 0; day < days; day++) {
    w.days(1);
    // newcomers: a few join each day and two members vouch for them (§1 anti-Sybil; in barter that is all it takes)
    for (let k = 0; k < 2 && queue.length; k++) {
      if (!chance(0.7)) continue;
      const p = queue.shift();
      join(p);
      const vs = members().filter(m => m !== p).sort((a, b) => (a.city === p.city ? -1 : 0) - (b.city === p.city ? -1 : 0) || rnd() - 0.5).slice(0, 2);
      if (vs.length === 2) {
        for (const v of vs) emit(v, 'vouch', { person: p.id.id });
        p.member = true;
        for (const d of p.wants) emit(p, 'wish', { def: ref(d), units: d.ref_value > 20000 ? 1 : int(2, 6) });
      } else queue.push(p);
    }
    const M = members();
    if (M.length < 3) continue;
    if (day === 1) for (const p of genesis) for (const d of p.wants) emit(p, 'wish', { def: ref(d), units: d.ref_value > 20000 ? 1 : int(2, 6) });

    // producers register vouchers for what they make (a Good still needs attests before it can change hands)
    for (const p of M) {
      if (!chance(0.12)) continue;
      const d = chance(0.8) ? pick(p.makes) : pick(sellable);
      const n = d.gsp === 'service' ? int(2, 8) : d.ref_value > 20000 ? int(1, 2) : int(5, 40);
      const e = emit(p, 'gsp_register', { def: ref(d), units: n });
      units.set(e._h, new Map([[p.name, n]]));
      holdings.push({ h: e._h, def: d, author: p, attests: new Set(), born: day });
    }
    for (const H of holdings.filter(x => x.def.gsp === 'good' && x.attests.size < 2 && day - x.born < 5)) {
      const cand = M.filter(m => m !== H.author && !H.attests.has(m) && (m.city === H.author.city || chance(0.3)));
      if (cand.length && chance(0.8)) { const a = pick(cand); emit(a, 'attest', { holding: H.h }); H.attests.add(a); }
    }
    // offers: barter for something on my wish list, in a quantity worth about the same in gL; some give away
    for (const H of holdings) {
      const free = units.get(H.h);
      for (const [owner, n] of free) {
        if (n < 1 || !chance(0.2)) continue;
        if (H.def.gsp === 'good' && H.attests.size < 2) continue;
        const p = people.find(x => x.name === owner);
        const u = Math.min(n, int(1, Math.max(1, Math.ceil(n / 3))));
        let body, want = null;
        if (B) {
          if (chance(0.08)) body = { holding: H.h, units: u, price: 0, days: 20 };                 // give-away
          else {
            const wd = pick(p.wants.length ? p.wants : sellable);
            const greedy = chance(0.1) ? 1.6 : 1;                                                 // a few ask too much
            want = { def: wd, units: Math.max(1, Math.round(greedy * H.def.ref_value / wd.ref_value)) };
            body = { holding: H.h, units: u, want: [{ def: ref(wd), units: want.units }], days: 20 };
          }
        } else {
          const spec = chance(0.15);
          body = { holding: H.h, units: u, price: Math.max(1, Math.round(H.def.ref_value * (spec ? 1.25 + rnd() * 0.35 : 0.92 + rnd() * 0.14))), days: 20 };
        }
        const e = emit(p, 'offer', body);
        free.set(owner, n - u);
        offers.push({ e, seller: p, H, units: u, want, open: true, day, gift: body.price === 0 });
      }
    }
    // takers: an offer I can answer — a gift, or one that wants what I have (barter); in 'lions' anyone pays
    for (const p of M) {
      if (!chance(0.35)) continue;
      const open = offers.filter(o => o.open && o.seller !== p && day - o.day < 18 && (o.seller.city === p.city || chance(0.25)));
      if (!open.length) continue;
      const o = pick(open);
      if (B && o.gift && !p.wants.some(d => d.id === o.H.def.id) && !chance(0.3)) continue;
      let give;
      if (o.want) {
        const mine = freeOf(p, o.want.def.id, o.want.units);
        if (!mine) continue;
        give = [{ holding: mine.h, units: o.want.units }];
        move(mine, p, o.seller, o.want.units);
      }
      const e = emit(p, 'accept', { offer: o.e._h, units: 1, ...(give ? { give } : {}) }, { other_parent: o.e._h });
      o.units -= 1; if (!o.units) o.open = false;
      const fm = units.get(o.H.h); fm.set(p.name, (fm.get(p.name) || 0) + 1);
      trades.push({ e, buyer: p, seller: o.seller, day });
    }
    for (const t of trades.filter(t => t.day === day - 2)) {
      if (chance(0.8)) emit(t.buyer, 'rate', { trade: t.e._h, stars: chance(0.85) ? int(4, 5) : int(1, 3) });
      if (chance(0.6)) emit(t.seller, 'rate', { trade: t.e._h, stars: int(4, 5) });
    }

    // every week the matcher closes barter rings among wishes no single offer could meet; all givers sign
    if (B && day % 7 === 3) {
      const S = fold();
      const taken = new Set();
      for (const r of findRings(S, { limit: 12, maxLen: 4 }).filter(r => r.fair)) {
        if (r.parties.some(x => taken.has(x))) continue;
        r.parties.forEach(x => taken.add(x));
        const poster = byId.get(r.parties[0]);
        if (!poster) continue;
        const ring = emit(poster, 'ring', ringBody(r));
        for (const party of r.parties) if (byId.get(party)) emit(byId.get(party), 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
        for (const l of r.legs) { const H = holdings.find(x => x.h === l.holding); if (H) move(H, byId.get(l.from), byId.get(l.to), l.units); }
      }
    }

    // production (supply chains): a member who holds a recipe's inputs makes the product — flour → bread, steel → bicycles
    // and chargers; a service hour they hold counts as the labour. The inputs are burned into it (provenance tree).
    if (B && day % 7 === 5) {
      for (const p of M) {
        if (!chance(0.35)) continue;
        const recipes = defs.filter(d => Array.isArray(d.raw?.inputs) && d.raw.inputs.length && d.gsp === 'good');
        for (const d of recipes.sort(() => rnd() - 0.5)) {
          const n = d.ref_value > 20000 ? 1 : int(2, 6);
          const need = d.raw.inputs.map(r => ({ id: r.def?.id || r.def, units: Math.ceil((Number(r.units) || 0) * n - 1e-9) })).filter(x => x.units > 0);
          const got = need.map(x => ({ x, H: freeOf(p, x.id, x.units) }));
          if (got.some(g => !g.H)) continue;
          const labour = holdings.find(H => H.def.gsp === 'service' && (units.get(H.h).get(p.name) || 0) >= 1);
          const inputs = got.map(g => ({ holding: g.H.h, units: g.x.units }));
          if (labour) inputs.push({ holding: labour.h, units: Math.min(units.get(labour.h).get(p.name), Math.ceil((d.raw.labour_hours || 1) * n)) });
          const e = emit(p, 'produce', { def: ref(d), units: n, inputs });
          for (const i of inputs) { const m = units.get(i.holding); m.set(p.name, m.get(p.name) - i.units); }
          units.set(e._h, new Map([[p.name, n]]));
          holdings.push({ h: e._h, def: d, author: p, attests: new Set(), born: day });
          break;
        }
      }
    }
    // goods travel: now and then a holder carries a Good to the city centre (a move step on its trace)
    for (const p of M) {
      if (!chance(0.04)) continue;
      const H = holdings.find(x => x.def.gsp === 'good' && x.attests.size >= 2 && (units.get(x.h).get(p.name) || 0) > 0);
      if (H) emit(p, 'move', { holding: H.h, note: 'to the market' }, { loc: { lat: +(p.city.lat + (rnd() - 0.5) * 0.01).toFixed(5), lon: +(p.city.lon + (rnd() - 0.5) * 0.01).toFixed(5), region: p.city.region } });
    }

    // ---- stations (barter markets without people): one member in Sofia and one in Plovdiv run a station. Members bring
    // goods (given to the pool, put on the shelf); shoppers hand theirs in or barter online and deliver later; couriers
    // carry the deliveries; people take goods home or eat them (redeem).
    if (B && day === 6) for (const region of ['BG-22', 'BG-16']) { const st = M.find(m => m.city.region === region && !m.station); if (st) st.station = true; }
    const stations = M.filter(m => m.station);
    const freshen = (S) => {
      const res = new Map();
      for (const o of S.offers.values()) if (o.open) res.set(`${o.holding}|${o.seller}`, (res.get(`${o.holding}|${o.seller}`) || 0) + o.units_left);
      for (const x of S.pending_swaps?.values() || []) if (x.status === 'pending') for (const g of x.give || []) res.set(`${g.holding}|${x.by}`, (res.get(`${g.holding}|${x.by}`) || 0) + g.units);
      for (const H of holdings) { const h = S.holdings.get(H.h); if (h) units.set(H.h, new Map([...h.owners].filter(([o]) => byId.has(o)).map(([o, n]) => [byId.get(o).name, n - (res.get(`${H.h}|${o}`) || 0)]))); }
      return (h, pid) => (h.owners.get(pid) || 0) - (res.get(`${h.id}|${pid}`) || 0);
    };
    // couriers: a delivery is picked up at the sender's, passes a checkpoint and reaches the receiver; some never leave
    const couriers = (S, statuses, share) => {
      for (const d of [...(S.deliveries?.values() || [])].filter(x => statuses.includes(x.status))) {
        const sender = byId.get(d.from), to = byId.get(d.to);
        if (!sender || !chance(share)) continue;
        const courier = pick(M.filter(m => m !== sender && m !== to && m.city === sender.city));
        if (!courier) continue;
        emit(courier, 'courier', { delivery: d.id, status: 'picked_up' }, { loc: loc(sender) });
        const mid = to ? (to.station ? atStation(to) : loc(to)) : loc(sender);
        emit(courier, 'courier', { delivery: d.id, status: 'checkpoint', note: 'on the way' }, { loc: { lat: +((sender.home.lat + mid.lat) / 2).toFixed(5), lon: +((sender.home.lon + mid.lon) / 2).toFixed(5), region: sender.city.region } });
        if (to && chance(0.9)) emit(to.station ? to : courier, 'courier', { delivery: d.id, status: 'delivered' }, { loc: mid });
      }
    };
    const atStation = (st) => ({ lat: +(st.city.lat + 0.001).toFixed(5), lon: +(st.city.lon + 0.001).toFixed(5), region: st.city.region });
    if (B && stations.length && day % 7 === 2) {
      for (const st of stations) {
        const pool = `pool:${st.city.region}`;
        let S = fold();
        let free = freshen(S);
        const held = (p, h) => free(h, p.id.id);
        const goodsOf = (p) => [...S.holdings.values()].filter(h => h.gsp === 'good' && h.minted && !h.revoked && !h.obligation && held(p, h) > 0);
        const locals = M.filter(m => m.city.region === st.city.region && m !== st);
        for (const p of locals) {
          if (!chance(0.18)) continue;
          const H = goodsOf(p).find(h => held(p, h) >= 2);
          if (!H) continue;
          const room = H.units - [...(S.stock?.get(H.id)?.values() || [])].reduce((a, x) => a + x, 0);
          const n = Math.min(held(p, H), int(1, 4), room);
          if (n < 1) continue;
          emit(p, 'give', { holding: H.id, units: n, to: pool }, { loc: atStation(st) });
          emit(st, 'station_stock', { holding: H.id, units: n }, { loc: atStation(st) });
        }
        S = fold();
        free = freshen(S);
        const shelf = new Map([...S.holdings.values()].filter(h => (S.stock?.get(h.id)?.get(st.id.id) || 0) > 0 && (h.owners.get(pool) || 0) > 0).map(h => [h.id, Math.min(S.stock.get(h.id).get(st.id.id), h.owners.get(pool))]));
        const val = (h) => S.market.get(h.def.id)?.value || h.def.ref_value || 1;
        for (const p of locals) {
          if (!shelf.size || !chance(0.5)) continue;
          const gid = pick([...shelf.keys()]), G = S.holdings.get(gid);
          const ug = Math.min(int(1, 3), shelf.get(gid));
          for (const H of goodsOf(p).filter(h => h.def.id !== G.def.id).sort(() => rnd() - 0.5)) {
            const uh = Math.round((val(G) * ug) / val(H));
            if (uh < 1 || uh > held(p, H) || Math.abs(uh * val(H) - ug * val(G)) > 0.1 * Math.max(uh * val(H), ug * val(G))) continue;
            const take = chance(0.7), deliver = chance(0.45);
            const sw = emit(p, 'swap', { give: [{ holding: H.id, units: uh }], want: [{ def: ref(G.def), units: ug }], station: st.id.id, ...(take ? { take: true } : {}), ...(deliver ? { deliver: true } : {}) }, { loc: atStation(st) });
            emit(st, 'station_ack', { swap: sw._h }, { other_parent: sw._h, loc: atStation(st) });
            shelf.set(gid, shelf.get(gid) - ug); if (shelf.get(gid) <= 0) shelf.delete(gid);
            break;
          }
        }
      }
      couriers(fold(), ['owed'], 0.75);          // the same day: on time
    }
    if (B && stations.length && day % 7 === 3) {
      const S = fold();
      freshen(S);
      couriers(S, ['owed', 'late'], 0.6);        // the next day: late
      // packed deals among wishes, like the rings
      const taken = new Set();
      for (const r of findPacks(S, { limit: 6 }).filter(r => r.fair)) {
        if (r.parties.some(x => taken.has(x) || !byId.get(x))) continue;
        r.parties.forEach(x => taken.add(x));
        const ring = emit(byId.get(r.parties[0]), 'ring', ringBody(r));
        for (const party of r.parties) emit(byId.get(party), 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
      }
    }
    if (B && stations.length && day % 7 === 4) {
      const S = fold();
      const free = freshen(S);
      for (const p of M) {
        const mine = [...S.holdings.values()].filter(h => h.gsp === 'good' && h.minted && !h.obligation && (h.owners.get(p.id.id) || 0) > 0);
        // food is eaten (burned); a good on a shelf is taken home (kept)
        const food = mine.find(h => ((h.def.category || h.def.raw?.category) === 'food' || h.lifespan === 'short') && free(h, p.id.id) > 0);
        if (food && chance(0.25)) emit(p, 'redeem', { holding: food.id, units: Math.min(free(food, p.id.id), int(1, 3)) });
        const st = stations.find(s => mine.some(h => (S.stock?.get(h.id)?.get(s.id.id) || 0) > 0));
        const onShelf = st && mine.find(h => (S.stock?.get(h.id)?.get(st.id.id) || 0) > 0 && h.owners.get(p.id.id) > 0);
        if (onShelf && st !== p && chance(0.4)) {
          const n = Math.min(onShelf.owners.get(p.id.id), S.stock.get(onShelf.id).get(st.id.id));
          const pu = emit(p, 'pickup', { holding: onShelf.id, units: n, station: st.id.id }, { loc: atStation(st) });
          emit(st, 'station_ack', { pickup: pu._h }, { other_parent: pu._h, loc: atStation(st) });
          S.stock.get(onShelf.id).set(st.id.id, S.stock.get(onShelf.id).get(st.id.id) - n);   // the shelf empties for the next shopper
        }
      }
    }
    // infrastructure obligations from the monthly package: most members do their hours, a station confirms
    if (B && stations.length && day % 7 === 6) {
      const S = fold();
      freshen(S);
      for (const h of [...S.holdings.values()].filter(x => x.obligation && !x.closed)) {
        const p = byId.get(h.obligated), n = h.owners.get(h.obligated) || 0;
        if (!p || !n || !chance(0.6)) continue;
        const conf = pick(stations.filter(s => s !== p)) || pick(M.filter(m => m !== p));
        const r = emit(p, 'redeem', { holding: h.id, units: Math.min(n, int(1, 2)), station: 'any' });
        emit(conf, 'station_ack', { redeem: r._h }, { other_parent: r._h, loc: loc(p) });
      }
    }
    // governance: proposals with many votes — some pass, one is rejected
    const vote = (pr, lean, share = 0.85) => { for (const v of M) { if (v.name === pr.by || !chance(share)) continue; const value = chance(lean) ? int(1, 6) : -int(1, 5); emit(v, 'vote', { proposal: pr.e._h, value, ...(value < 0 ? { comment: pick(['not now', 'too expensive', 'the bus stop first', 'needs more detail']) } : {}) }, { other_parent: pr.e._h }); } };
    const propose = (p, body, lean, share) => { const e = emit(p, 'proposal', { vote_days: 6, ...body }); vote({ e, by: p.name }, lean, share); };
    if (B && day === 30 && stations[0]) propose(M[1], { kind: 'officer_election', role: 'district_officer', person: stations[0].id.id, region: 'BG-22', title: `${stations[0].name} as district officer for Sofia` }, 0.85);
    if (B && day === 40 && roadWork) {
      const bread = defs.find(d => d.id === 'good_bread_loaf');
      propose(M[2], { kind: 'monthly_package', region: 'BG-22', title: 'Monthly package for Sofia', items: [...(bread ? [{ def: ref(bread), units: 2 }] : []), { def: ref(roadWork), units: 2, obligation: true }] }, 0.8);
    }
    if (B && day === 70) propose(M[3], { kind: 'rule_change', path: 'trade.barter_tolerance_pct', value: 30, title: 'Allow ±30 % in barters' }, 0.25);
    // still open when the demo ends: something to vote on, half-way through its tally
    if (B && day === days - 3) {
      propose(M[5], { kind: 'rule_change', path: 'trade.delivery_days', value: 2, vote_days: 12, title: 'Two days to deliver after an online barter' }, 0.6, 0.3);
      propose(M[6], { kind: 'text', vote_days: 10, title: 'A Saturday market day at the Sofia station', text: 'Every Saturday the station keeps fresh food on the shelf and members bring their goods in person.' }, 0.85, 0.2);
    }
    if (B && day === 85) propose(M[4], { kind: 'text', title: 'Open a second station in Plovdiv', text: 'A second barter market near the central square.' }, 0.9);

    // common good: road-work hours given to the regional pool (infrastructure participation), or Lions in 'lions'
    for (const p of M) {
      if (!chance(0.02)) continue;
      if (B && roadWork) {
        const e = emit(p, 'gsp_register', { def: ref(roadWork), units: int(2, 6) });
        const n = w.events.at(-1).body.units;
        emit(p, 'give', { holding: e._h, units: n, to: `pool:${p.city.region}` });
        if (!pooled && p.city.region === 'BG-22') pooled = { h: e._h, units: n };
      } else if (!B) emit(p, 'transfer', { to: `pool:${p.city.region}`, amount: int(5, 40) * 100, memo: 'for the district' });
    }

    // a project promise (Kickstarter-like, §5): backers pay with vouchers, the promiser delivers at day 50
    const bikes = catalog.resolve({ repo: 'projects', id: 'prj_community_bikes' });
    if (bikes && day === 20 && M.length > 8) {
      const p = M[1];
      const e = emit(p, 'gsp_register', { def: ref(bikes), units: 10, title: 'Community bicycles for Sofia' });
      const wantDef = catalog.resolve({ repo: 'goods', id: 'good_steel_kg' }) || pick(sellable);
      const o = emit(p, 'offer', B ? { holding: e._h, units: 10, want: [{ def: ref(wantDef), units: Math.round(bikes.ref_value / wantDef.ref_value) }], days: 25 } : { holding: e._h, units: 10, price: bikes.ref_value, days: 25 });
      promise = { p, h: e._h, o, backers: [], wantDef, wantUnits: Math.round(bikes.ref_value / wantDef.ref_value) };
    }
    if (promise && day > 20 && day < 40 && promise.backers.length < 6) {
      const b = pick(M.filter(m => m !== promise.p && !promise.backers.includes(m)));
      if (b && chance(0.5)) {
        let give;
        if (B) {
          const reg = emit(b, 'gsp_register', { def: ref(promise.wantDef), units: promise.wantUnits });   // a backer brings the steel
          for (const a of M.filter(m => m !== b).slice(0, 2)) emit(a, 'attest', { holding: reg._h });
          give = [{ holding: reg._h, units: promise.wantUnits }];
        }
        emit(b, 'accept', { offer: promise.o._h, units: 1, ...(give ? { give } : {}) }, { other_parent: promise.o._h });
        promise.backers.push(b);
      }
    }
    if (promise && day === 50) emit(promise.p, 'promise_fulfil', { holding: promise.h });

    // governance (§6): the pool hands the pooled road-work hours to the person who organises the repair
    if (day === 60 && M.length >= 12) {
      const body = B ? (pooled ? { kind: 'pool_spend', holding: pooled.h, units: pooled.units, to: M[2].id.id, region: 'BG-22' } : null)
        : { kind: 'pool_spend', amount: 50000, to: M[2].id.id, region: M[0].city.region };
      if (body) {
        const pr = emit(M[0], 'proposal', { ...body, title: 'Fix the potholes on the school street', vote_days: 10 });
        for (const v of M.slice(1)) {
          if (!chance(0.85)) continue;
          const value = chance(0.8) ? int(1, 6) : -int(1, 4);
          emit(v, 'vote', { proposal: pr._h, value, ...(value < 0 ? { comment: 'the bus stop first' } : {}) });
        }
      }
    }
  }

  const profiles = people.filter(p => p.joined).map(p => newPerson(p.id, { handle: p.name, display_name: p.name[0].toUpperCase() + p.name.slice(1), region: p.city.region, home: p.home, bio: `lives in ${p.city.name}`, at: w.events[0].at }));
  const S = foldLedger(w.events, { rules, catalog, profiles: new Map(profiles.map(x => [x.id, x])), asOf: w.now() });
  const inv = invariant(S);
  return { events: w.events, profiles, rules, S, drift: inv.drift, invariant: inv, pools: poolsView(S) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
  const r = simulate({ persons: Number(arg('persons', 40)), days: Number(arg('days', 120)), seed: Number(arg('seed', 7)), settlement: arg('settlement', 'barter') });
  const out = arg('out', null);
  if (out) fs.writeFileSync(out, JSON.stringify({ events: r.events, profiles: r.profiles, rules: r.rules }));
  const why = {};
  for (const x of r.S.rejected) why[x.why] = (why[x.why] || 0) + 1;
  const rings = {};
  for (const x of r.S.rings?.values() || []) rings[x.status] = (rings[x.status] || 0) + 1;
  console.log(JSON.stringify({ settlement: r.rules.versions.at(-1).data.trade.settlement, events: r.events.length, persons: r.profiles.length, members: [...r.S.persons.values()].filter(p => p.start_paid).length,
    trades: r.S.trades.size, barter_trades: [...r.S.trades.values()].filter(t => t.barter?.length).length, gifts: [...r.S.trades.values()].filter(t => t.gift).length + (r.S.gifts?.length || 0),
    rings, totals: r.S.totals, pools: r.pools, rejected: why, invariant: r.invariant }, null, 1));
  console.log(r.drift === 0 ? 'invariant holds (drift 0)' : `INVARIANT DRIFT ${r.drift}`);
  process.exit(r.drift === 0 ? 0 : 1);
}
