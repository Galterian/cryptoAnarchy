// Oracles for barter (atomic swap), the wish list and the matcher. → "all exchange checks passed".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger, balanceOf, invariant, personView } from '../src/economy.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { suggestions } from '../src/matcher.mjs';
import { whereIs } from '../src/stats.mjs';
import { createWorld } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };

const catalog = createCatalog();
catalog.add('goods', { id: 'good_tomatoes_kg', name: 'Tomatoes', gsp: 'good', ref_value: 400 });
catalog.add('goods', { id: 'good_bicycle', name: 'Bicycle', gsp: 'good', ref_value: 60000, lifespan: 'long' });
catalog.add('services', { id: 'svc_car_repair_h', name: 'Car repair (hour)', gsp: 'service', ref_value: 3000 });
catalog.add('projects', { id: 'prj_app', name: 'App (promise)', gsp: 'promise', ref_value: 10000 });
const G = (repo, id) => ({ repo, id });

const w = createWorld();
const [a, b, c] = ['ana', 'boris', 'cveta'].map(w.person);
const d = rules.versions.at(-1).data;
d.trade.settlement = 'lions';                          // the paper money layer (barter: tools/barter-check.mjs)
d.start_pack.genesis = [a.id, b.id, c.id];
d.goods.attest_required = 0;
const SOF = { lat: 42.69, lon: 23.32, region: 'BG-22' }, PLV = { lat: 42.14, lon: 24.75, region: 'BG-16' };
w.emit('ana', 'person_join', {}, { loc: SOF });
w.emit('boris', 'person_join', {}, { loc: PLV });
w.emit('cveta', 'person_join', {}, { loc: SOF });
const tom = w.emit('ana', 'gsp_register', { def: G('goods', 'good_tomatoes_kg'), units: 50 }, { loc: SOF });
const rep = w.emit('boris', 'gsp_register', { def: G('services', 'svc_car_repair_h'), units: 20 }, { loc: PLV });
// boris offers 1 hour of car repair for 8 kg tomatoes (pure barter, price 0)
const barter = w.emit('boris', 'offer', { holding: rep._h, units: 2, price: 0, want: [{ def: G('goods', 'good_tomatoes_kg'), units: 8 }] });
w.emit('ana', 'wish', { def: G('services', 'svc_car_repair_h'), units: 1, max_price: 5000 }, { loc: SOF });
let S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
const sug = suggestions(S, a.id, { where: whereIs(w.events) });
ok(sug.length === 1 && sug[0].pay_with === 'barter' && sug[0].affordable, `matcher suggests the barter offer: ${JSON.stringify(sug)}`);
ok(sug[0].distance_km > 100 && sug[0].distance_km < 200, `distance Sofia–Plovdiv ${sug[0]?.distance_km}`);

w.emit('ana', 'accept', { offer: barter._h, units: 1, give: [{ holding: tom._h, units: 5 }] }, { other_parent: barter._h });   // not enough
w.emit('ana', 'accept', { offer: barter._h, units: 1, give: [{ holding: tom._h, units: 8 }] }, { other_parent: barter._h });
S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
ok(S.rejected.some(r => /barter: missing 3/.test(r.why)), 'short barter rejected');
ok(personView(S, a.id).holdings.some(h => h.def === 'svc_car_repair_h' && h.units === 1), 'ana got 1 hour of repair');
ok(personView(S, b.id).holdings.some(h => h.def === 'good_tomatoes_kg' && h.units === 8), 'boris got 8 kg');
ok(balanceOf(S, a.id) === balanceOf(S, b.id), 'no golden Lions moved in a pure barter');
ok(!S.wishes.get(a.id)?.has('svc_car_repair_h'), 'wish fulfilled and removed');
ok(invariant(S).drift === 0, 'invariant');

// No promise for a promise (Prezi).
const pr = w.emit('cveta', 'gsp_register', { def: G('projects', 'prj_app'), units: 3 });
w.emit('cveta', 'offer', { holding: pr._h, units: 1, price: 0, want: [{ def: G('projects', 'prj_app'), units: 1 }] });
S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
ok(S.rejected.some(r => r.why === 'no promise for a promise'), 'promise-for-promise rejected');

console.log(fails ? `${fails}/${checks} exchange checks FAILED` : `all exchange checks passed (${checks})`);
process.exit(fails ? 1 : 0);
