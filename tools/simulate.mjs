// A seeded demo world for the viewer and the Godot client. People in eight Bulgarian cities join, vouch, register
// vouchers from the real catalog (Goods, Services, industry Products, infrastructure participation), attest, wish,
// barter (offer.want ↔ accept.give), close multi-party barter rings found by the matcher, give things away, give
// road-work hours to the common pool, back a project promise with vouchers, and vote a pool_spend of the pooled
// vouchers. Nothing is paid in any currency; the golden Lion only measures (settlement 'barter', the default).
// `--settlement lions` runs the paper money layer instead (prices paid in gL, speculation fee, pools).
//   node tools/simulate.mjs [--persons 40] [--days 120] [--seed 7] [--settlement barter|lions] [--out demo-events.json]
//                           [--me <node home with identity.pem> --me-handle galt]   this node's own person joins in Sofia
//                           [--player phone[,…]]   more people humans play (demo keys; another node runs them with --as phone)
//   ca serve --demo demo-events.json      (read-only node over the result)
// Keys are fresh each run; the behaviour is fixed by --seed. The report ends with the ledger invariant (drift 0).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, invariant, poolsView, poolPriorities } from '../src/economy.mjs';
import { loadCatalog } from '../src/catalog.mjs';
import { loadDirections, partOf } from '../src/directions.mjs';
import { normDefine } from '../src/gsp-define.mjs';
import { newPerson } from '../src/profiles.mjs';
import { loadOrCreateIdentity } from '../src/identity.mjs';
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

export function simulate({ persons = 40, days = 120, seed = 7, root = ROOT, settlement = 'barter', me = null, players = [] } = {}) {
  const rnd = mulberry32(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const chance = (p) => rnd() < p;
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const B = settlement === 'barter';
  const catalog = loadCatalog(root);
  let dirDocs = null;   // the Infrastructure / Industry directions (their branches), read once
  const defs = catalog.list();
  const sellable = defs.filter(d => (d.gsp === 'good' || d.gsp === 'service') && d.ref_value && d.ref_value <= 80000 && d.repo !== 'infrastructure' && d.raw?.schema !== 'ca.factory/1');
  if (!sellable.length) throw new Error(`no catalog definitions under ${root} (run from a checkout with the data repos)`);
  const roadWork = defs.find(d => d.id === 'infra_road_work_hour');
  const compound = (d) => Array.isArray(d?.raw?.inputs) && d.raw.inputs.length > 0;
  const effort = (d) => (['project_effort', 'industry_effort'].includes(d.voucher || d.raw?.voucher) ? (d.voucher || d.raw?.voucher) : null);
  // registered directly: only what is not made from parts (a made good comes out of its supply chain), no effort hours
  const makeable = sellable.filter(d => !compound(d) && !effort(d)), wantable = sellable.filter(d => !effort(d));
  const ref = (d) => ({ repo: d.repo, id: d.id });
  // the monthly package Sofia votes (user 2026-12-09: a month of goods and services — food, care, clothing, a flat,
  // utilities, telecom, transport, health, eating out, the gym, cleaning — plus the infrastructure hours each owes)
  const BASKET = [['good_beef_kg', 2], ['good_chicken_kg', 2], ['good_cheese_kg', 2], ['good_milk_l', 12], ['good_eggs_dozen', 3], ['good_vegetables_kg', 8], ['good_fruit_kg', 6],
    ['good_coffee_250g', 2], ['good_wine_bottle', 2], ['good_cleaning_kit', 1], ['good_personal_care_kit', 1], ['good_vitamins_month', 1], ['good_otc_medicine_pack', 1], ['good_tshirt', 1], ['good_household_kit', 1],
    ['svc_apartment_rent_month', 1], ['svc_utilities_month', 1], ['svc_broadband_month', 1], ['svc_mobile_plan_month', 1], ['svc_streaming_month', 1], ['svc_transit_pass_month', 1], ['svc_taxi_ride', 12],
    ['svc_health_plan_month', 1], ['svc_casual_lunch', 8], ['svc_dinner_out', 2], ['svc_cappuccino', 8], ['svc_gym_month', 1], ['svc_house_cleaning_hour', 8],
    ['infra_road_work_hour', 2, true], ['infra_food_bank_hour', 2, true]];
  const basket = BASKET.map(([id, units, obligation]) => ({ d: defs.find(d => d.id === id), units, obligation: !!obligation })).filter(x => x.d).map(x => ({ ...x, def: ref(x.d) }));

  const w = createWorld({ keySeed: `cryptoanarchy-demo:${seed}` });   // stable keys: the published demo-<name> branches stay the same people
  const cityWeights = CITIES.flatMap(c => Array(c.w).fill(c));
  const people = [];
  for (let i = 0; i < persons; i++) {
    const name = i < NAMES.length ? NAMES[i] : `${NAMES[i % NAMES.length]}${Math.floor(i / NAMES.length) + 1}`;
    const city = pick(cityWeights);
    const home = { lat: +(city.lat + (rnd() - 0.5) * 0.08).toFixed(5), lon: +(city.lon + (rnd() - 0.5) * 0.11).toFixed(5) };
    // each person makes a few things and wishes for a few others: the barter structure the matcher works on
    const makes = Array.from({ length: 2 }, () => pick(makeable));
    const wants = Array.from({ length: 3 }, () => pick(wantable)).filter(d => !makes.includes(d));
    people.push({ name, id: w.person(name), city, home, member: false, joined: false, makes, wants });
  }
  // this node's own person (its real key): a member in Sofia from the first days, like everyone else — vouched in,
  // the monthly package, vouchers, barters, votes; never a station or a factory hand (so the demo stays theirs)
  if (me) {
    const city = CITIES[0];
    w.people.set(me.handle, me.identity);
    people.splice(4, 0, { name: me.handle, id: me.identity, city, home: { lat: +(city.lat + 0.006).toFixed(5), lon: +(city.lon - 0.004).toFixed(5) }, member: false, joined: false, isMe: true,
      makes: [pick(makeable), pick(makeable)], wants: [pick(wantable), pick(wantable)] });
  }
  // more people humans play (user 2026-12-09: the phone as its own account next to the desktop): demo keys from the
  // seed (the phone's node derives the same key from the demo file — no key is copied), treated like this node's person
  for (const [i, handle] of players.entries()) {
    const city = CITIES[0];
    people.splice(5 + i, 0, { name: handle, id: w.person(handle), city, home: { lat: +(city.lat - 0.005 - 0.003 * i).toFixed(5), lon: +(city.lon + 0.006).toFixed(5) }, member: false, joined: false, isMe: true,
      makes: [pick(makeable), pick(makeable)], wants: [pick(wantable), pick(wantable)] });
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
  let pooled = null, today = 0;

  // ---- supply chains (user 2026-12-09: "the supply chain for all goods and projects … done by parts and labor"):
  // every made good follows its catalog recipe all the way down. The raw materials come from the towns that have them
  // and are bartered to the line's workshop for hours; the parts are made level by level (the deepest by the first
  // hand, the sub-assemblies by the second), and the product is finished there or carried to a workshop in another
  // town. Labour is the makers' own hours of the right kind. Every step is a signed event.
  const D = (id) => defs.find(d => d.id === id);
  const LABOUR = (d) => D(d.raw?.industry === 'ind_bicycles' ? 'prod_bicycle_assembly_hour' : d.raw?.industry === 'ind_electronics' ? 'prod_electronics_assembly_hour' : 'svc_craft_work_hour') || null;
  const LINES = {
    bikes: { region: 'BG-16', site: 'bicycle parts factory', assemble: 'BG-22', shop: 'bicycle workshop' },
    electronics: { region: 'BG-03', site: 'electronics workshop' },
    food: { region: 'BG-22', site: 'mill, bakery and dairy' },
    textile: { region: 'BG-04', site: 'wool workshop', assemble: 'BG-22', shop: 'knitting room' },
  };
  const RAW_FROM = { good_steel_kg: ['BG-24', 'BG-04'], good_aluminium_kg: ['BG-01', 'BG-02'], good_rubber_kg: ['BG-18', 'BG-03'], good_copper_kg: ['BG-01', 'BG-24'],
    good_silicon_kg: ['BG-02', 'BG-18'], good_lithium_kg: ['BG-18', 'BG-24'], good_plastic_kg: ['BG-16', 'BG-22'], good_wheat_kg: ['BG-18', 'BG-04'], good_milk_l: ['BG-01', 'BG-24'],
    good_wool_kg: ['BG-04', 'BG-01'], good_compost_kg: ['BG-22'], good_seed_pack: ['BG-16'], good_tomatoes_kg: ['BG-16', 'BG-02'] };
  // day → batches [line, product, units, 'shop' = finished in the line's workshop in the other town]
  const PLAN = {
    9: [['food', 'good_bread_loaf', 8]], 16: [['food', 'good_cheese_kg', 3]], 18: [['bikes', 'good_bicycle', 1, 'shop'], ['bikes', 'prod_city_bicycle', 3]],
    23: [['food', 'good_bread_loaf', 8]], 25: [['electronics', 'prod_solar_charger', 4]], 28: [['textile', 'good_wool_sweater', 2, 'shop']],
    32: [['bikes', 'good_bicycle', 1, 'shop'], ['bikes', 'prod_city_bicycle', 3]], 37: [['food', 'good_bread_loaf', 8]], 40: [['food', 'prod_tomatoes_box', 2]],
    46: [['food', 'good_cheese_kg', 3]], 51: [['food', 'good_bread_loaf', 8]], 53: [['electronics', 'prod_solar_charger', 3]], 60: [['bikes', 'good_bicycle', 1, 'shop']],
    65: [['food', 'good_bread_loaf', 8]], 68: [['textile', 'good_wool_sweater', 2, 'shop']], 76: [['food', 'good_cheese_kg', 3]], 79: [['food', 'good_bread_loaf', 8]],
    80: [['food', 'prod_tomatoes_box', 2]], 81: [['bikes', 'good_bicycle', 1, 'shop'], ['bikes', 'prod_city_bicycle', 1]], 88: [['electronics', 'prod_solar_charger', 3]], 93: [['food', 'good_bread_loaf', 8]],
  };
  const later = new Map();
  const at = (d, fn) => (later.get(d) || later.set(d, []).get(d)).push(fn);
  const chainHeld = new Set();      // holdings inside a chain: the generic loops leave them alone
  const spot = (c, dlat, dlon) => ({ lat: +(c.lat + dlat).toFixed(5), lon: +(c.lon + dlon).toFixed(5), region: c.region });
  const mid = (a, b, region) => ({ lat: +((a.lat + b.lat) / 2).toFixed(5), lon: +((a.lon + b.lon) / 2).toFixed(5), region });
  const busy = new Set();           // crews and raw suppliers: one job each
  const pickIn = (M, regions, ...not) => {
    const ok = (m) => !m.station && !m.isMe && !not.includes(m) && !busy.has(m);
    const m = regions.map(r => M.find(x => x.city.region === r && ok(x))).find(Boolean) || M.find(ok);
    if (m) busy.add(m);
    return m;
  };
  const crews = new Map(), suppliers = new Map();
  function crewOf(line, M) {
    if (crews.has(line)) return crews.get(line);
    const L = LINES[line], f1 = pickIn(M, [L.region]), f2 = pickIn(M, [L.region], f1), asm = L.assemble ? pickIn(M, [L.assemble], f1, f2) : null;
    if (!f1 || !f2) return null;
    const c = { line, f1, f2, asm, site: spot(f1.city, 0.0236, 0.0277), shop: asm ? spot(asm.city, 0.004, -0.012) : null, stock: new Map(), hours: new Map() };
    crews.set(line, c);
    return c;
  }
  const supplierOf = (id) => suppliers.get(id) || (suppliers.set(id, pickIn(members(), RAW_FROM[id] || [])), suppliers.get(id));
  const attest = (h, by) => { for (const a of by.filter(Boolean).slice(0, 2)) emit(a, 'attest', { holding: h }, { loc: loc(a) }); };
  const others = (...not) => members().filter(m => !not.includes(m) && !m.station).slice(0, 6);
  const stockOf = (c, p) => c.stock.get(p.name) || (c.stock.set(p.name, new Map()), c.stock.get(p.name));
  // a stock entry lasts until its voucher would expire (unused raw material goes to the pool then)
  const put = (c, p, def, h, n) => { const s = stockOf(c, p); (s.get(def.id) || s.set(def.id, []).get(def.id)).push({ h, left: n, day: today, life: def.lifespan === 'long' ? 85 : 25 }); };
  const fresh = (s) => today - s.day <= s.life;
  // a maker's hours of one labour kind (registered as needed)
  function hoursOf(c, p, labourDef, need, where) {
    const k = `${p.name}|${labourDef.id}`;
    let x = c.hours.get(k);
    if (!x || x.left < need || today - x.day > 24) {   // hours not used within the month expire into the pool
      const n = Math.max(need, 12);
      const e = emit(p, 'gsp_register', { def: ref(labourDef), units: n, title: `${labourDef.name.replace(/ \(hour\)/, '')} hours (${p.name})` }, { loc: where });
      chainHeld.add(e._h);
      x = { h: e._h, left: n, day: today };
      c.hours.set(k, x);
    }
    return x;
  }
  // k units of def for maker p: from p's stock, the rest handed over by a crew mate (a give at the site). consume:
  // the legs for a produce; else they are only handed over (p's stock grows)
  function take(c, p, def, k, where, consume = true) {
    const legs = [];
    for (const owner of [p, c.f1, c.f2, c.asm, ...(c.extra || [])].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i)) {
      if (!consume && owner === p) continue;
      for (const s of (stockOf(c, owner).get(def.id) || []).filter(fresh)) {
        if (k <= 0) break;
        const n = Math.min(k, s.left);
        if (n <= 0) continue;
        s.left -= n; k -= n;
        if (owner !== p) emit(owner, 'give', { holding: s.h, units: n, to: p.id.id }, { loc: where });
        if (consume) legs.push({ holding: s.h, units: n }); else { put(c, p, def, s.h, n); legs.push({ holding: s.h, units: n }); }
      }
    }
    return k > 0 && consume ? null : legs;
  }
  function make(c, p, def, n, where, labour = null) {
    const inputs = [], lab = (typeof labour === 'function' ? labour() : labour) || [];
    for (const r of def.raw.inputs) { const legs = take(c, p, D(r.def.id), Math.ceil(r.units * n - 1e-9), where); if (!legs) return null; inputs.push(...legs); }
    const lh = Math.ceil((def.raw.labour_hours || 0) * n - 1e-9);
    if (lh) {
      // the labour: hours handed in (a project's work hours), the rest the maker's own
      let need = lh;
      for (const l of lab) { const k = Math.min(need, l.left); if (k > 0) { inputs.push({ holding: l.h, units: k }); l.left -= k; need -= k; } }
      const L = LABOUR(def);
      if (need > 0 && L) { const x = hoursOf(c, p, L, need, where); inputs.push({ holding: x.h, units: need }); x.left -= need; }
    }
    const merged = [...inputs.reduce((m, l) => m.set(l.holding, (m.get(l.holding) || 0) + l.units), new Map())].map(([holding, units]) => ({ holding, units }));
    const e = emit(p, 'produce', { def: ref(def), units: n, inputs: merged }, { loc: where });
    chainHeld.add(e._h);
    if (def.gsp === 'good') attest(e._h, others(p));
    put(c, p, def, e._h, n);
    return e._h;
  }
  // Parts are made in production runs (enough that no input is a sliver of a kilo: 20 cells from 1 kg of silicon) and
  // kept in stock; a batch uses the crew's stock first and buys only the raw materials still missing. The plan runs
  // on the day's expected stock (shared by the batches planned that day).
  const runOf = (def) => Math.min(100, Math.max(1, ...def.raw.inputs.map(r => (r.units < 1 ? Math.ceil(1 / r.units - 1e-9) : 1)),
    def.raw.labour_hours && def.raw.labour_hours < 1 ? Math.ceil(1 / def.raw.labour_hours - 1e-9) : 1));
  function virtOf(c) {
    if (c.virtDay !== today) {
      c.virtDay = today; c.virt = new Map();
      for (const [, st] of c.stock) for (const [id, xs] of st) c.virt.set(id, (c.virt.get(id) || 0) + xs.filter(fresh).reduce((a, x) => a + x.left, 0));
    }
    return c.virt;
  }
  function plan(c, def, n) {
    const V = virtOf(c), raws = new Map(), makes = [];
    const use = (id, k) => { const g = Math.min(V.get(id) || 0, k); V.set(id, (V.get(id) || 0) - g); return g; };
    const need = (d, k, depth) => {
      const rest = depth === 0 ? k : k - use(d.id, k);
      if (rest <= 0) return;
      if (!compound(d)) { raws.set(d.id, (raws.get(d.id) || 0) + rest); return; }
      const run = depth === 0 ? rest : Math.max(rest, runOf(d));
      for (const r of d.raw.inputs) need(D(r.def.id), Math.ceil(r.units * run - 1e-9), depth + 1);
      makes.push({ def: d, n: run, depth });
      if (run > rest) V.set(d.id, (V.get(d.id) || 0) + run - rest);
    };
    need(def, n, 0);
    return { raws, makes };
  }
  // one batch: raws registered on d0, bartered + trucked d0+1, parts d0+2, finished d0+3 — or carried to the
  // workshop / the site on d0+3 and finished there on d0+5. done(h, maker) gets the product.
  function batch(d0, c, def, n, { where = 'site', final = null, labour = null, finalLoc = null, done = null } = {}) {
    const { raws: acc, makes: steps } = plan(c, def, n), V = virtOf(c);
    const pay = LABOUR(def) || D('svc_craft_work_hour');
    const buys = [];
    for (const [id, q0] of acc) {
      const rd = D(id), who = supplierOf(id);
      if (!rd || !who) return;
      let q = q0, hrs = Math.max(1, Math.round((q * rd.ref_value) / pay.ref_value));
      while (Math.abs(hrs * pay.ref_value - q * rd.ref_value) > 0.1 * q * rd.ref_value) { q++; hrs = Math.max(1, Math.round((q * rd.ref_value) / pay.ref_value)); }
      if (q > q0) V.set(id, (V.get(id) || 0) + q - q0);   // the rest stays in stock
      const e = emit(who, 'gsp_register', { def: ref(rd), units: q, title: `${rd.name.replace(/ \((kg|litre|pack)\)/, '')} from ${who.city.name}` }, { loc: loc(who) });
      chainHeld.add(e._h);
      attest(e._h, others(who, c.f1));
      buys.push({ rd, who, h: e._h, q, hrs });
    }
    at(d0 + 1, () => {
      for (const b of buys) {
        const x = hoursOf(c, c.f1, pay, b.hrs, c.site);
        const o = emit(b.who, 'offer', { holding: b.h, units: b.q, per: b.q, want: [{ def: ref(pay), units: b.hrs }], days: 5 }, { loc: loc(b.who) });
        emit(c.f1, 'accept', { offer: o._h, units: b.q, give: [{ holding: x.h, units: b.hrs }] }, { other_parent: o._h, loc: c.site });
        x.left -= b.hrs;
        if (b.who.city !== c.f1.city) emit(c.f1, 'move', { holding: b.h, note: `truck from ${b.who.city.name}` }, { loc: mid(b.who.home, c.site, b.who.city.region) });
        emit(c.f1, 'move', { holding: b.h, note: `unloaded at the ${LINES[c.line].site}` }, { loc: c.site });
        put(c, c.f1, b.rd, b.h, b.q);
      }
    });
    at(d0 + 2, () => { for (const s of steps.filter(s => s.depth > 0).sort((a, b) => b.depth - a.depth)) make(c, s.depth > 1 ? c.f1 : c.f2, s.def, s.n, c.site); });
    const fin = final || (where === 'shop' ? c.asm : c.f2);
    if (final && !(c.extra ||= []).includes(final)) c.extra.push(final);
    const top = steps.find(s => s.depth === 0);
    const finish = (place) => { const h = make(c, fin, top.def, top.n, place, labour); if (h) done?.(h, fin); };
    if (where === 'shop' || finalLoc) {
      const place = finalLoc || c.shop;
      at(d0 + 3, () => {
        // the parts are handed to the finisher at the site and carried to where it is finished
        const got = [];
        for (const r of top.def.raw.inputs) got.push(...take(c, fin, D(r.def.id), Math.ceil(r.units * top.n - 1e-9), c.site, false));
        for (const hid of new Set(got.map(g => g.holding))) {
          emit(fin, 'move', { holding: hid, note: 'on the road' }, { loc: mid(c.site, place, c.site.region) });
          emit(fin, 'move', { holding: hid, note: `arrived at the ${finalLoc ? 'site' : LINES[c.line].shop}` }, { loc: place });
        }
      });
      at(d0 + 5, () => finish(place));
    } else at(d0 + 3, () => finish(c.site));
  }
  // tradeable from here on: the generic loops offer and barter it
  const release = (h, p, def, n) => { chainHeld.delete(h); units.set(h, new Map([[p.name, n]])); holdings.push({ h, def, author: p, attests: new Set(['a', 'b']), born: 0 }); };

  // ---- projects (Kickstarter-like, §5): backers pay with what the project needs — materials and project work
  // hours (project effort vouchers) — the project makes what it promised from them and delivers it to the backers
  const projects = [];
  function startProject(day, defId, lead, title, wants, maxBackers, until) {
    const def = catalog.resolve({ repo: 'projects', id: defId });
    const W = wants.map(([id, u]) => [D(id), u]).filter(([d]) => d);
    if (!def || !lead || W.length !== wants.length) return null;
    const e = emit(lead, 'gsp_register', { def: ref(def), units: maxBackers + 2, title });
    const o = emit(lead, 'offer', B ? { holding: e._h, units: maxBackers, want: W.map(([d, u]) => ({ def: ref(d), units: u })), days: until } : { holding: e._h, units: maxBackers, price: def.ref_value, days: until });
    const pr = { def, lead, h: e._h, o, W, backers: [], maxBackers, start: day, until, goods: [], paid: [], hours: [] };
    projects.push(pr);
    return pr;
  }
  function backProjects(day) {
    for (const pr of projects) {
      if (pr.fulfilled || day > pr.start + pr.until - 2 || pr.backers.length >= pr.maxBackers || !chance(0.45)) continue;
      const b = pick(members().filter(m => m !== pr.lead && !pr.backers.includes(m) && !m.station && !busy.has(m)));
      if (!b) continue;
      const give = [];
      if (B) for (const [d, u] of pr.W) {
        // a backer brings what the project needs: their own work hours, materials they have
        const reg = emit(b, 'gsp_register', { def: ref(d), units: u, ...(effort(d) === 'project_effort' ? { title: `${b.name}'s work on ${pr.def.name}` } : {}) });
        chainHeld.add(reg._h);
        if (d.gsp === 'good') attest(reg._h, others(b));
        give.push({ holding: reg._h, units: u });
        (effort(d) === 'project_effort' ? pr.hours : pr.paid).push({ h: reg._h, def: d, left: u });
      }
      emit(b, 'accept', { offer: pr.o._h, units: 1, ...(give.length ? { give } : {}) }, { other_parent: pr.o._h });
      pr.backers.push(b);
    }
  }
  function fulfil(pr, where) {
    const S = fold(), P = S.holdings.get(pr.h), me = pr.lead.id.id, per = pr.def.raw?.promise?.units_per_share || 1;
    const owed = P ? [...P.owners].filter(([o]) => o !== me && !String(o).startsWith('pool:')).reduce((a, [, u]) => a + u * per, 0) : 0;
    const deliver = []; let left = owed;
    for (const g of pr.goods) { const k = Math.min(left, S.holdings.get(g.h)?.owners.get(me) || 0); if (k > 0) { deliver.push({ holding: g.h, units: k }); left -= k; } }
    emit(pr.lead, 'promise_fulfil', { holding: pr.h, ...(B && owed && !left ? { deliver } : {}) }, where ? { loc: where } : {});
    pr.fulfilled = true;
    const S2 = fold();
    for (const g of pr.goods) release(g.h, pr.lead, g.def, S2.holdings.get(g.h)?.owners.get(me) || 0);
    // what the backers brought and the project did not use goes back to the market
    for (const x of [...pr.paid, ...pr.hours]) { const n = S2.holdings.get(x.h)?.owners.get(me) || 0; if (n > 0) release(x.h, pr.lead, x.def, n); }
  }
  const onMade = (id, n) => (h, p) => {
    const pr = projects.find(x => !x.fulfilled && x.def.raw?.promise?.delivers?.id === id && x.lead === p);
    if (pr) pr.goods.push({ h, def: D(id) }); else release(h, p, D(id), n);
  };
  // the local mirror of who holds what, from the ledger (expired vouchers left, offers reserve units)
  const freshen = (S) => {
    const res = new Map();
    for (const o of S.offers.values()) if (o.open) res.set(`${o.holding}|${o.seller}`, (res.get(`${o.holding}|${o.seller}`) || 0) + o.units_left);
    for (const x of S.pending_swaps?.values() || []) if (x.status === 'pending') for (const g of x.give || []) res.set(`${g.holding}|${x.by}`, (res.get(`${g.holding}|${x.by}`) || 0) + g.units);
    for (const H of holdings) { const h = S.holdings.get(H.h); if (h) units.set(H.h, new Map([...h.owners].filter(([o]) => byId.has(o)).map(([o, n]) => [byId.get(o).name, n - (res.get(`${H.h}|${o}`) || 0)]))); }
    for (const o of offers) if (o.open && !S.offers.get(o.e._h)?.open) o.open = false;
    return (h, pid) => (h.owners.get(pid) || 0) - (res.get(`${h.id}|${pid}`) || 0);
  };

  const gspStarts = [];   // the GSPs made together that start later
  const shortlists = new Map();   // per region: the kinds its members argue about for the pool (so their priorities meet)
  for (let day = 0; day < days; day++) {
    w.days(1);
    today = day;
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
    if (B && day % 4 === 1) freshen(fold());

    // ---- supply chains and projects (helpers above): the day's batches, then the projects' steps
    for (const fn of later.get(day) || []) fn();
    if (B) for (const [line, id, n, where] of PLAN[day] || []) {
      const c = crewOf(line, M), d = D(id);
      if (!c || !d || !compound(d)) continue;
      // the city bicycles are the community-bicycles project's: its lead (the factory hand) assembles them with the
      // backers' project work hours
      const city = id === 'prod_city_bicycle';
      batch(day, c, d, n, { where: where || 'site', ...(city ? { final: c.f1, labour: () => projects.find(x => x.def.id === 'prj_community_bikes' && !x.fulfilled)?.hours || [] } : {}), done: onMade(id, n) });
    }
    if (M.length > 8) {
      // a school garden: parents bring seeds, compost and their hours; the tomatoes go 10 kg to each share
      if (day === 8) startProject(day, 'prj_school_garden', pickIn(M, ['BG-22']), 'A school garden in Sofia', [['svc_project_work_hour', 12], ['good_seed_pack', 2], ['good_compost_kg', 30]], 6, 20);
      // community bicycles: the backers' steel and work hours; the factory's city bicycles go to them
      if (day === 20) startProject(day, 'prj_community_bikes', crewOf('bikes', M)?.f1 || pickIn(M, ['BG-16']), 'Community bicycles for Sofia', [['svc_project_work_hour', 20], ['good_steel_kg', 50]], 6, 25);
      // a solar roof in Varna: the electronics workshop makes the panels and inverters, the backers install it
      if (day === 30) startProject(day, 'prj_solar_roof', pickIn(M, ['BG-03']), 'A solar roof on the Varna school', [['svc_project_work_hour', 24], ['good_silicon_kg', 70], ['good_aluminium_kg', 210]], 4, 20);
      backProjects(day);
      const P = (id) => projects.find(x => x.def.id === id);
      const garden = P('prj_school_garden'), bikes = P('prj_community_bikes'), roof = P('prj_solar_roof');
      if (B && garden && day === 36 && garden.backers.length) {
        const site = spot(garden.lead.city, -0.012, 0.018), tom = D('good_tomatoes_kg');
        const n = garden.backers.length * (garden.def.raw?.promise?.units_per_share || 1) + 10;
        const inputs = [...garden.paid, ...garden.hours].filter(x => x.left > 0).map(x => ({ holding: x.h, units: x.left }));
        const e = emit(garden.lead, 'produce', { def: ref(tom), units: n, inputs }, { loc: site });
        chainHeld.add(e._h);
        attest(e._h, others(garden.lead));
        for (const x of [...garden.paid, ...garden.hours]) x.left = 0;
        garden.goods.push({ h: e._h, def: tom });
        garden.site = site;
      }
      if (garden && !garden.fulfilled && day === 44) fulfil(garden, garden.site);
      if (bikes && !bikes.fulfilled && day === 50) fulfil(bikes, crews.get('bikes')?.site);
      if (B && roof && day === 49 && roof.backers.length && crewOf('electronics', M)) {
        roof.site = spot(roof.lead.city, 0.009, 0.014);
        batch(day, crews.get('electronics'), D('prod_solar_roof_kw'), roof.backers.length, { final: roof.lead, finalLoc: roof.site, labour: () => roof.hours, done: (h) => roof.goods.push({ h, def: D('prod_solar_roof_kw') }) });
      }
      if (roof && !roof.fulfilled && day === 62) fulfil(roof, roof.site);
    }

    // producers register vouchers for what they make (a Good still needs attests before it can change hands)
    for (const p of M) {
      if (!chance(0.12)) continue;
      const d = chance(0.8) ? pick(p.makes) : pick(makeable);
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
        let u = Math.min(n, int(1, Math.max(1, Math.ceil(n / 3))));
        let body, want = null;
        if (B) {
          if (chance(0.08)) body = { holding: H.h, units: u, price: 0, days: 20 };                 // give-away
          else {
            // per bundle of `per` units ask m units of a wish, both worth about the same (within ±12 %)
            const Hv = H.def.ref_value;
            const opts = (p.wants.length ? p.wants : wantable).map(wd => {
              const per = Hv >= wd.ref_value ? 1 : Math.ceil(wd.ref_value / Hv), m = Math.max(1, Math.round((per * Hv) / wd.ref_value));
              return { wd, per, m, off: Math.abs(per * Hv - m * wd.ref_value) / Math.max(per * Hv, m * wd.ref_value) };
            }).filter(x => x.per <= n && x.off <= 0.12 && x.wd.id !== H.def.id);
            if (!opts.length) continue;
            const o = pick(opts);
            const mu = chance(0.1) ? Math.ceil(o.m * 1.6) : o.m;                                    // a few ask too much
            u = Math.max(1, Math.min(Math.floor(n / o.per), int(1, 3))) * o.per;
            want = { def: o.wd, units: mu, per: o.per };
            body = { holding: H.h, units: u, ...(o.per > 1 ? { per: o.per } : {}), want: [{ def: ref(o.wd), units: mu }], days: 20 };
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
      const k = o.want?.per || 1;
      const e = emit(p, 'accept', { offer: o.e._h, units: k, ...(give ? { give } : {}) }, { other_parent: o.e._h });
      o.units -= k; if (o.units < k) o.open = false;
      const fm = units.get(o.H.h); fm.set(p.name, (fm.get(p.name) || 0) + k);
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
      for (const r of findRings(S, { limit: 12, maxLen: 4 }).filter(r => r.fair && !r.legs.some(l => chainHeld.has(l.holding)))) {   // not what a chain or project holds
        if (r.parties.some(x => taken.has(x))) continue;
        r.parties.forEach(x => taken.add(x));
        const poster = byId.get(r.parties[0]);
        if (!poster) continue;
        const ring = emit(poster, 'ring', ringBody(r));
        for (const party of r.parties) if (byId.get(party)) emit(byId.get(party), 'ring_sign', { ring: ring._h }, { other_parent: ring._h });
        for (const l of r.legs) { const H = holdings.find(x => x.h === l.holding); if (H) move(H, byId.get(l.from), byId.get(l.to), l.units); }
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
    if (B && day === 6) for (const region of ['BG-22', 'BG-16']) { const st = M.find(m => m.city.region === region && !m.station && !m.isMe); if (st) st.station = true; }
    const stations = M.filter(m => m.station);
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
        const goodsOf = (p) => [...S.holdings.values()].filter(h => h.gsp === 'good' && h.minted && !h.revoked && !h.obligation && !chainHeld.has(h.id) && held(p, h) > 0);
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
            const uh = Math.ceil((val(G) * ug) / val(H));   // the station gives at most +5 %: round what I give up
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
      for (const r of findPacks(S, { limit: 6 }).filter(r => r.fair && !r.legs.some(l => chainHeld.has(l.holding)))) {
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
        const mine = [...S.holdings.values()].filter(h => h.gsp === 'good' && h.minted && !h.obligation && !chainHeld.has(h.id) && (h.owners.get(p.id.id) || 0) > 0);
        // food is eaten (burned); a good on a shelf is taken home (kept)
        const food = mine.find(h => ((h.def.category || h.def.raw?.category) === 'food' || h.lifespan === 'short') && free(h, p.id.id) > 0);
        if (food && chance(0.25)) emit(p, 'redeem', { holding: food.id, units: Math.min(free(food, p.id.id), int(1, 3)) });
        const st = stations.find(s => mine.some(h => (S.stock?.get(h.id)?.get(s.id.id) || 0) > 0));
        const onShelf = st && mine.find(h => (S.stock?.get(h.id)?.get(st.id.id) || 0) > 0 && free(h, p.id.id) > 0);   // the station re-issues it: free units only
        if (onShelf && st !== p && chance(0.4)) {
          const n = Math.min(free(onShelf, p.id.id), S.stock.get(onShelf.id).get(st.id.id));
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
    const vote = (pr, lean, share = 0.85) => { for (const v of M) { if (v.name === pr.by || (!v.isMe && !chance(share))) continue; const value = chance(lean) ? int(1, 6) : -int(1, 5); emit(v, 'vote', { proposal: pr.e._h, value, ...(value < 0 ? { comment: pick(['not now', 'too expensive', 'the bus stop first', 'needs more detail']) } : {}) }, { other_parent: pr.e._h }); } };
    const propose = (p, body, lean, share) => { const e = emit(p, 'proposal', { vote_days: 6, ...body }); vote({ e, by: p.name }, lean, share); };
    if (B && day === 30 && stations[0]) propose(M[1], { kind: 'officer_election', role: 'district_officer', person: stations[0].id.id, region: 'BG-22', title: `${stations[0].name} as district officer for Sofia` }, 0.85);
    if (B && day === 40 && roadWork) {
      const items = basket.length >= 3 ? basket.map(x => ({ def: x.def, units: x.units, ...(x.obligation ? { obligation: true } : {}) }))
        : [...(defs.find(d => d.id === 'good_bread_loaf') ? [{ def: ref(defs.find(d => d.id === 'good_bread_loaf')), units: 2 }] : []), { def: ref(roadWork), units: 2, obligation: true }];
      propose(M[2], { kind: 'monthly_package', region: 'BG-22', title: 'Monthly package for Sofia', items }, 0.8);
    }
    if (B && day === 70) propose(M[3], { kind: 'rule_change', path: 'trade.barter_tolerance_pct', value: 30, title: 'Allow ±30 % in barters' }, 0.25);
    // still open when the demo ends: something to vote on, half-way through its tally
    if (B && day === days - 3) {
      propose(M[5], { kind: 'rule_change', path: 'trade.delivery_days', value: 2, vote_days: 12, title: 'Two days to deliver after an online barter' }, 0.6, 0.3);
      propose(M[6], { kind: 'text', vote_days: 10, title: 'A Saturday market day at the Sofia station', text: 'Every Saturday the station keeps fresh food on the shelf and members bring their goods in person.' }, 0.85, 0.2);
    }
    if (B && day === 85) propose(M[4], { kind: 'text', title: 'Open a second station in Plovdiv', text: 'A second barter market near the central square.' }, 0.9);

    // the package's suppliers: Sofia's members make what the voted package hands out and give it to the pool, three
    // times a month — about what everyone gets, so some months run a little short
    if (B && day > 40 && day % 10 === 9 && basket.length >= 3) {
      const locals = M.filter(m => m.city.region === 'BG-22' && !m.isMe);
      for (const it of basket.filter(x => !x.obligation)) {
        const p = pick(locals);
        if (!p || locals.length < 3) break;
        const n = Math.max(1, Math.round(it.units * locals.length * (0.25 + rnd() * 0.2)));
        const e = emit(p, 'gsp_register', { def: it.def, units: n });
        if (it.d.gsp === 'good') attest(e._h, locals.filter(x => x !== p).sort(() => rnd() - 0.5));
        emit(p, 'give', { holding: e._h, units: n, to: 'pool:BG-22' });
      }
    }
    // the common pool's priorities and many kinds of goods and services made for it (user 2026-12-12: "Make in the pool a
    // lot of kinds of goods and services"; "a priority of the pool's services and goods that should be produced by the
    // common pool … calculated by all people's priority sets"): members set their priorities (pool wishes) and change some
    // later; every week each region's members make kinds for their pool — its top priorities first, then others at random —
    // and the goods go on the region's station shelf
    const poolKinds = makeable.filter(d => (d.repo === 'goods' || d.repo === 'services') && d.ref_value <= 40000);
    const some = (a, n) => [...a].sort(() => rnd() - 0.5).slice(0, n);
    const machines = defs.filter(d => d.raw?.schema === 'ca.factory/1' && d.industry === 'ind_community_workshop' && d.ref_value <= 600000);
    const machineHours = defs.filter(d => d.raw?.schema === 'ca.product/1' && d.industry === 'ind_community_workshop');
    const duties = defs.filter(d => d.repo === 'infrastructure' && (d.voucher || d.raw?.voucher) === 'infrastructure_participation' && d.unit === 'hour');
    if (B && (day === 8 || day === 50)) for (const p of M) {
      if (p.isMe || !chance(day === 8 ? 0.6 : 0.25)) continue;
      const list = shortlists.get(p.city.region) || shortlists.set(p.city.region, some(poolKinds, 14)).get(p.city.region);
      for (const [i, d] of some(list, int(3, 6)).entries()) emit(p, 'wish', { def: ref(d), units: int(1, 12), pool: `pool:${p.city.region}`, priority: Math.min(5, 1 + Math.floor(rnd() * 3) + (i > 2 ? 2 : 0)) });
    }
    if (B && day > 10 && day % 7 === 3) {
      const S = fold();
      for (const region of [...new Set(M.map(m => m.city.region))]) {
        const locals = M.filter(m => m.city.region === region && !m.isMe && !m.station), pool = `pool:${region}`;
        if (locals.length < 3) continue;
        const st = stations.find(x => x.city.region === region);
        const top = poolPriorities(S, catalog, pool).filter(x => x.short > 0).slice(0, 6).map(x => poolKinds.find(d => d.id === x.def)).filter(Boolean);
        for (const d of [...new Set([...top, ...some(poolKinds, region === 'BG-22' ? 10 : 6)])]) {
          const p = pick(locals), n = d.gsp === 'service' ? int(2, 6) : d.ref_value > 8000 ? int(1, 2) : int(3, 15);
          const e = emit(p, 'gsp_register', { def: ref(d), units: n }, { loc: st ? atStation(st) : loc(p) });
          if (d.gsp === 'good') attest(e._h, locals.filter(x => x !== p).sort(() => rnd() - 0.5));
          emit(p, 'give', { holding: e._h, units: n, to: pool }, { loc: st ? atStation(st) : loc(p) });
          if (d.gsp === 'good' && st) emit(st, 'station_stock', { holding: e._h, units: n }, { loc: atStation(st) });
        }
        // the obligations the pool needs most: hours done and given to it
        for (const x of poolPriorities(S, catalog, pool).filter(x => x.kind === 'obligation' && x.short > 0).slice(0, 2)) {
          const d = duties.find(y => y.id === x.def);
          if (!d) continue;
          const p = pick(locals), n = int(2, 6), e = emit(p, 'gsp_register', { def: ref(d), units: n }, { loc: loc(p) });
          emit(p, 'give', { holding: e._h, units: n, to: pool }, { loc: loc(p) });
        }
      }
    }
    // the pool's Industry and obligations (user 2026-12-12: "Provisioned Industry (machines that any person may use to
    // create new goods/services/projects)"; "a priority value for each obligation as well"): members set priorities on the
    // machines' hours and on obligations; each region provisions a few machines (the global pool sponsors them) with hours
    if (B && (day === 9 || day === 51) && machineHours.length && duties.length) for (const p of M) {
      if (p.isMe || !chance(day === 9 ? 0.45 : 0.3)) continue;
      const key = `${p.city.region}|duties`, list = shortlists.get(key) || shortlists.set(key, [...some(duties, 6), ...some(machineHours, 4)]).get(key);
      for (const d of some(list, int(2, 3))) emit(p, 'wish', { def: ref(d), units: int(2, 20), pool: `pool:${p.city.region}`, priority: int(1, 5) });
    }
    // the priority symbols (user 2026-12-13: "a rating to all any of the Groups and Directions and specific GSP into the
    // Industry and Infrastructure list"): members rate groups, directions, their generic GSPs and some known GSPs
    if (B && (day === 10 || day === 52)) {
      dirDocs = dirDocs || ['infrastructure', 'industry'].flatMap(r => loadDirections(root, r).docs).sort((a, b) => (a.branch < b.branch ? -1 : 1));
      if (dirDocs.length) for (const p of M) {
        if (p.isMe || !chance(day === 10 ? 0.5 : 0.25)) continue;
        for (const d of some(dirDocs, int(1, 3))) {
          const gp = partOf(d.group), dp = partOf(d.direction);
          if (chance(0.5)) emit(p, 'priority', { target: `group:${d.repo}/${gp}`, value: int(2, 5) });
          emit(p, 'priority', { target: `direction:${d.repo}/${gp}/${dp}`, value: int(1, 5) });
          for (const x of some([...(d.built || d.machines || []), ...d.generic], int(1, 3))) emit(p, 'priority', { target: x.id, value: int(1, 5) });
          for (const x of some(d.gsps || [], int(0, 2))) emit(p, 'priority', { target: `def:${x.repo}/${x.id}`, value: int(1, 5) });
        }
      }
    }
    // GSPs made together (user 2026-12-12/13: "the creator should be able to add other people as pending. Then push the GSP
    // in the preparation phase … a chat option"; "put them to the real branch path /<group>/<direction>/demo-<GSP>"): a few
    // members start one each in its Industry direction, add people (this node's person too, left pending: theirs to
    // accept), who join and talk; preparation, then one is started. Their branches: tools/publish/demo-publish.mjs
    if (B && day === 14) {
      const free = M.filter(m => !m.isMe && !m.station), meP = M.find(m => m.isMe);
      const SPECS = [
        { direction: 'Agro-Food/Preservation', define: { gsp: 'good', name: 'Rosehip syrup', category: 'drink', text: 'Syrup from wild rosehips, cooked slowly and bottled in glass.', unit: 'bottle', ref_value: 900, labour_hours: 0.5 }, start: true },
        { direction: 'Manufacturing/Textiles', define: { gsp: 'good', name: 'Wool socks', category: 'clothing', text: 'Hand-knitted socks from local sheep wool.', unit: 'pair', ref_value: 1200, labour_hours: 3 }, me: true },
        { direction: 'Manufacturing/Salvage', define: { gsp: 'service', name: 'Phone screen swap', category: 'repair', text: 'A cracked phone screen replaced with a salvaged one.', unit: 'hour', ref_value: 1500, labour_hours: 1 } },
        { direction: 'Energy-Utilities/Power Grid', project: { gsp: 'prj_village_hall_solar_roof', title: 'A solar roof for the village hall', text: 'Panels on the village hall roof, the hall lit and heated from them.' }, me: true },
      ];
      for (const sp of SPECS) {
        const [by, ...rest] = some(free, 4), dirName = sp.direction.split('/')[1];
        let body;
        if (sp.define) {
          const { define, problems } = normDefine(sp.define, { catalog, by: by.name });
          if (!define || problems.length) continue;
          body = { gsp: define.id, kind: sp.define.gsp, title: define.name, group: define.category, text: sp.define.text, direction: sp.direction, define };
        } else body = { gsp: sp.project.gsp, kind: 'project', title: sp.project.title, group: dirName, text: sp.project.text, direction: sp.direction };
        emit(by, 'gsp_create', body);
        for (const p of rest) emit(by, 'gsp_invite', { gsp: body.gsp, person: p.id.id });
        if (sp.me && meP) emit(by, 'gsp_invite', { gsp: body.gsp, person: meP.id.id });
        for (const p of rest.slice(0, 2)) emit(p, 'gsp_join', { gsp: body.gsp });
        if (rest[2] && chance(0.5)) emit(rest[2], 'gsp_join', { gsp: body.gsp, decline: true });
        emit(by, 'gsp_phase', { gsp: body.gsp, phase: 'preparation' });
        emit(by, 'gsp_note', { gsp: body.gsp, text: pick(['I put the first draft on our branch: add what is missing.', 'Who has the tools for this? Write below.', 'Let us meet at the station on Saturday.']) });
        for (const p of rest.slice(0, 2)) emit(p, 'gsp_note', { gsp: body.gsp, text: pick(['I can bring the materials.', 'I have two free evenings a week.', 'Count me in for the first batch.', 'I know someone with a workshop.']) });
        if (sp.start) gspStarts.push({ by, gsp: body.gsp });
      }
    }
    if (B && day === 22) for (const x of gspStarts) emit(x.by, 'gsp_phase', { gsp: x.gsp, phase: 'started' });
    if (B && (day === 12 || day === 54) && machines.length) for (const region of [...new Set(M.map(m => m.city.region))]) {
      const locals = M.filter(m => m.city.region === region && !m.isMe && !m.station), pool = `pool:${region}`;
      if (locals.length < 3) continue;
      const st = stations.find(x => x.city.region === region);
      for (const d of some(machines, region === 'BG-22' ? 5 : 3)) {
        const p = pick(locals), at = { loc: st ? atStation(st) : loc(p) };
        const m = emit(p, 'gsp_register', { def: ref(d), units: 1 }, at);
        attest(m._h, locals.filter(x => x !== p).sort(() => rnd() - 0.5));
        emit(p, 'give', { holding: m._h, units: 1, to: pool }, at);
        const hour = machineHours.find(x => x.id === d.raw?.produces?.[0]?.product);
        if (hour) { const n = int(10, 40), hh = emit(p, 'gsp_register', { def: ref(hour), units: n }, at); emit(p, 'give', { holding: hh._h, units: n, to: pool }, at); }
      }
    }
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

  // about each demo person (age, interests, expertise: what the obligations are matched to); this node's own person fills its own
  const EXPERTISE = ['software', 'accounting', 'carpentry', 'nursing', 'teaching', 'cooking', 'law', 'engineering', 'gardening', 'design', 'logistics', 'painting'];
  const INTERESTS = ['gardening', 'music', 'outdoors', 'reading', 'children', 'elderly', 'environment', 'games', 'languages', 'social', 'sport', 'cooking'];
  const some = (a, n) => [...a].sort(() => rnd() - 0.5).slice(0, n);
  // the two stations go by their station's name (user 2026-12-14: "Philip must be Plovdiv Station And Anna should be Sofia Station")
  const SHOWN = { ana: 'Sofia Station', filip: 'Plovdiv Station' };
  const profiles = people.filter(p => p.joined).map(p => newPerson(p.id, { handle: p.name, display_name: SHOWN[p.name] || p.name[0].toUpperCase() + p.name.slice(1), region: p.city.region, home: p.home, bio: `lives in ${p.city.name}`,
    ...(p.isMe ? {} : { birth_year: int(1948, 2006), interests: some(INTERESTS, 2), expertise: some(EXPERTISE, 1) }), at: w.events[0].at }));
  const S = foldLedger(w.events, { rules, catalog, profiles: new Map(profiles.map(x => [x.id, x])), asOf: w.now() });
  const inv = invariant(S);
  return { events: w.events, profiles, rules, S, drift: inv.drift, invariant: inv, pools: poolsView(S), key_seed: `cryptoanarchy-demo:${seed}`, me: me?.identity.id || null, players: people.filter(p => p.isMe).map(p => p.id.id) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
  const meDir = arg('me', null);
  const me = meDir ? { identity: loadOrCreateIdentity(meDir), handle: arg('me-handle', 'me') } : null;
  const players = String(arg('player', '') || '').split(',').map(x => x.trim()).filter(Boolean);
  const r = simulate({ persons: Number(arg('persons', 40)), days: Number(arg('days', 120)), seed: Number(arg('seed', 7)), settlement: arg('settlement', 'barter'), me, players });
  const out = arg('out', null);
  if (out) fs.writeFileSync(out, JSON.stringify({ events: r.events, profiles: r.profiles, rules: r.rules, key_seed: r.key_seed, me: r.me, players: r.players }));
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
