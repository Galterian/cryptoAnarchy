// Every oracle in one run: core checks, a seeded simulation (invariant drift 0), the TMJ export shape, and the
// check of each data repo found next to this one.   node tools/check-all.mjs   → "all checks passed"
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulate } from './simulate.mjs';
import { toTmj, tmjToLatLon, TMJ_SCHEMA } from '../src/tmj.mjs';
import { eventHash } from '../src/events.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(here, '..');
const root = path.resolve(core, '..');
let failed = 0;
const run = (label, file, cwd = core, args = []) => {
  const r = spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8' });
  const last = (r.stdout || '').trim().split('\n').at(-1);
  if (r.status) { failed++; console.log(`FAIL ${label}\n${r.stdout}${r.stderr}`); } else console.log(`ok   ${label}: ${last}`);
};

// every script parses (user 2026-12-09: bin/ca.mjs broke on a lost backslash that no oracle loads)
{
  const files = ['bin', 'src', 'tools', 'tools/android', 'web'].flatMap(d => fs.readdirSync(path.join(core, d)).filter(f => /\.(mjs|js)$/.test(f)).map(f => path.join(core, d, f)));
  const bad = files.filter(f => spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' }).status);
  if (bad.length) { failed++; console.log(`FAIL syntax: ${bad.map(f => path.relative(core, f)).join(', ')}`); } else console.log(`ok   syntax: ${files.length} scripts parse`);
}
// the page's click actions fire on any element inside a [data-<action>] (web/app.js onData): a container attribute of
// the same name hijacks every click in it (user 2026-12-09: the act form's select collapsed — its host had data-home)
{
  const app = fs.readFileSync(path.join(core, 'web', 'app.js'), 'utf8'), html = fs.readFileSync(path.join(core, 'web', 'index.html'), 'utf8');
  const actions = new Set([...app.matchAll(/onData\('([a-z]+)'/g), ...app.matchAll(/ACTIONS\.([a-z]+) =/g)].map(m => m[1]));
  const clash = [...new Set([...html.matchAll(/ data-([a-z]+)=/g)].map(m => m[1]))].filter(a => actions.has(a));
  if (clash.length) { failed++; console.log(`FAIL web: index.html data-${clash.join(', data-')} is also a click action`); } else console.log(`ok   web: no page attribute is a click action (${actions.size} actions)`);
}
// no act field asks to type an id or a hash: they are dropdowns filtered by typing (user 2026-12-09: "never put an edit
// like voucher (hash) … anything that is hard to type")
{
  const app = fs.readFileSync(path.join(core, 'web', 'app.js'), 'utf8');
  const typed = [...app.matchAll(/\[\s*'[a-z_]+',\s*'([^']*(?:\(hash\)|hash\)|person id|delivery id|\(id[ ,)][^']*))'/g)].map(m => m[1]);
  if (typed.length) { failed++; console.log(`FAIL web: act fields ask to type an id or hash: ${typed.join(' · ')}`); } else console.log('ok   web: no act field asks to type an id or a hash');
}
for (const f of ['ios-check', 'economy-check', 'exchange-check', 'barter-check', 'governance-check', 'gateway-check', 'assistant-check', 'gate-check', 'qr-check', 'swap-check', 'station-check', 'chain-check', 'peer-check', 'hashgraph-check', 'piece-sync-check', 'radicle-node-check', 'store-check', 'live-check', 'repos-check', 'static-check']) run(f, path.join(here, `${f}.mjs`));
run('defs-sync --check (data repo tools pinned)', path.join(here, 'defs-sync.mjs'), core, ['--check']);
run('repo-sync --check (Profiles/HashGraph tools pinned)', path.join(here, 'repo-sync.mjs'), core, ['--check']);

for (const settlement of ['lions']) {
  const r = simulate({ persons: 20, days: 70, seed: 5, settlement });
  if (r.drift !== 0 || r.S.trades.size < 30) { failed++; console.log(`FAIL simulate (${settlement}): drift ${r.drift}, ${r.S.trades.size} trades`); }
  else console.log(`ok   simulate (${settlement}): ${r.events.length} events, ${r.S.trades.size} trades, drift 0`);
}
{
  const r = simulate({ persons: 24, days: 90, seed: 11 });   // barter, the default
  const m = toTmj({ S: r.S, events: r.events.map(e => ({ ...e, _hash: eventHash(e) })), profiles: new Map(r.profiles.map(p => [p.id, p])) });
  const names = m.layers.map(l => l.name).join(',');
  const flat = m.layers.every(l => l.objects.every(o => (o.properties || []).every(p => typeof p.value !== 'object')));
  const ana = m.layers.find(l => l.name === 'persons').objects[0];
  const back = ana && tmjToLatLon(m, ana.x, ana.y);
  const home = ana && r.profiles.find(p => p.handle === ana.name);
  const problems = [
    r.drift !== 0 && `simulation drift ${r.drift}`,
    r.S.trades.size < 30 && `only ${r.S.trades.size} trades`,
    ![...(r.S.rings?.values() || [])].some(x => x.status === 'done') && 'no barter ring executed',
    r.S.lots.size !== 0 && 'barter world has money lots',
    names !== 'heat,flows,events,pools,persons' && `tmj layers ${names}`,
    m.properties.find(p => p.name === 'schema_version')?.value !== TMJ_SCHEMA && 'tmj schema',
    !flat && 'tmj properties not flat',
    !back && 'tmj has no persons',
    home && back && Math.hypot(back.lat - home.home.lat, back.lon - home.home.lon) > 0.05 && 'tmj → lat/lon does not round-trip near the home',
  ].filter(Boolean);
  if (problems.length) { failed++; console.log(`FAIL simulate+tmj: ${problems.join('; ')}`); }
  else console.log(`ok   simulate+tmj (barter): ${r.events.length} events, ${r.S.trades.size} trades, ${[...r.S.rings.values()].filter(x => x.status === 'done').length} rings, drift 0, ${m.layers.reduce((a, l) => a + l.objects.length, 0)} map objects`);
}

for (const repo of fs.readdirSync(root).filter(d => /^cryptoAnarchy-/.test(d)).sort()) {
  const check = path.join(root, repo, 'tools', 'check.mjs');
  if (fs.existsSync(check)) run(repo, check, path.join(root, repo));
}
console.log(failed ? `${failed} check groups FAILED` : 'all checks passed');
process.exit(failed ? 1 : 0);
