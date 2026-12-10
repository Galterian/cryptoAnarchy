// The read-only web app on the Firebase site (tools/firebase/app-snapshot.mjs + web/app.js STATIC):
//   the page finds a path's shard with the same hash as the build; the voucher QR the page draws from the card's text
//   form is the very code (every module); every path the wallet asks for a demo person is in the snapshot.
//   node tools/static-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathHash, SHARDS } from './firebase/app-snapshot.mjs';
import { qrEncode, qrText } from '../src/qr.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const app = fs.readFileSync(path.join(here, '..', 'web', 'app.js'), 'utf8');
const fnOf = (name) => { const i = app.indexOf(`function ${name}(`), j = app.indexOf('\n}\n', i); if (i < 0 || j < 0) throw new Error(`no ${name} in web/app.js`); return new Function(`${app.slice(i, j + 2)}; return ${name};`)(); };

const pageHash = fnOf('pathHash');
const samples = ['me', 'state', 'events?limit=2000', 'person/z6MkwQ1jvUAUqtomPqNKQPdw45HKegDn6c85mnFXSG2bVRhr', 'voucher/ab%3A0/tree', 'histogram?by=week&author=x', 'Жълто ⚠ 🔔', ''];
for (let i = 0; i < 200; i++) samples.push(Math.random().toString(36).repeat(1 + (i % 7)));
ok(samples.every(s => pageHash(s) === pathHash(s) && Number.isSafeInteger(pathHash(s))), 'the page and the build hash every path the same (cyrb53)');

const modules = fnOf('qrTextModules');
for (const [text, ecl] of [['cryptoanarchy:voucher:{"h":"abc","u":3}', 'M'], ['x'.repeat(400), 'L'], ['https://ca.92-5-138-121.sslip.io/', 'H']]) {
  const q = qrEncode(text, { ecl }), rows = modules(qrText(q)), b = 2;
  let same = true;
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (rows[y + b]?.[x + b] !== q.modules[y][x]) same = false;
  ok(same, `the QR drawn from its text form is the code itself (version ${q.version}, ${ecl})`);
}

// the snapshot, when built: every answer a demo person's wallet and its tabs ask for
const dir = path.join(here, '..', 'dist', 'firebase', 'crypto-anarchy', 'app', 'api');
if (fs.existsSync(dir)) {
  const all = {};
  for (let i = 0; i < SHARDS; i++) Object.assign(all, JSON.parse(fs.readFileSync(path.join(dir, `${i}.json`), 'utf8')));
  const persons = all.map?.persons || [];
  const need = ['me', 'state', 'map', 'catalog', 'market', 'network', 'projects', 'proposals', 'project-templates', 'barter?limit=20', 'histogram?by=week', `choices?as=${encodeURIComponent(all.me?.id || '')}`];
  ok(need.every(p => p in all), `the tabs' answers are there (${need.filter(p => !(p in all)).join(', ') || 'all'})`);
  const missing = persons.flatMap(p => [`person/${encodeURIComponent(p.id)}`, `barter?limit=20&for=${encodeURIComponent(p.id)}`].filter(x => !(x in all)));
  ok(persons.length > 10 && !missing.length, `every demo person's wallet and rings (${persons.length} people${missing.length ? `; missing ${missing.slice(0, 3)}` : ''})`);
  const held = persons.flatMap(p => (all[`person/${encodeURIComponent(p.id)}`]?.holdings || []).filter(h => h.units > 0).map(h => h.id));
  const noTree = held.filter(h => !(`voucher/${encodeURIComponent(h)}/tree` in all) || !(`voucher/${encodeURIComponent(h)}` in all));
  ok(held.length > 100 && !noTree.length, `every voucher they hold opens its supply chain and QR card (${held.length}${noTree.length ? `; missing ${noTree.length}` : ''})`);
  for (let i = 0; i < SHARDS; i++) { const s = JSON.parse(fs.readFileSync(path.join(dir, `${i}.json`), 'utf8')); if (Object.keys(s).some(k => pathHash(k) % SHARDS !== i)) { ok(false, `shard ${i} holds a path that hashes elsewhere`); break; } }
} else console.log('(no dist/firebase snapshot: node tools/firebase/build.mjs builds it)');

if (fails) { console.log(`${fails}/${checks} static checks FAILED`); process.exit(1); }
console.log(`all static checks passed (${checks})`);
