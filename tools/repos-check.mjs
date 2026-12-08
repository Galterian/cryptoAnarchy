// Oracles for the Profiles + HashGraph repo tools (tools/repos/*, as synced by repo-sync.mjs): a small simulated
// ledger is written to throw-away git repos, the repos' own verify/export must accept it, then reject tampering
// (equivocation, a gap, a forged profile revision).   node tools/repos-check.mjs → "all repo-tool checks passed"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { simulate } from './simulate.mjs';
import { appendEvents, branchFor, eventPath } from '../src/hashgraph-store.mjs';
import { saveProfile, updatePerson } from '../src/profiles.mjs';
import { commitFiles, ensureRepo } from '../src/gitstore.mjs';
import { makeEvent } from '../src/events.mjs';
import { generateIdentity } from '../src/identity.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-repos-'));
const tool = (repo, file, args) => spawnSync(process.execPath, [path.join(root, repo, 'tools', file), ...args], { encoding: 'utf8' });

const r = simulate({ persons: 8, days: 15, seed: 3 });
const hg = path.join(tmp, 'hg'), pr = path.join(tmp, 'pr');
const byAuthor = new Map();
for (const e of r.events) (byAuthor.get(e.author) || byAuthor.set(e.author, []).get(e.author)).push(e);
for (const evs of byAuthor.values()) { appendEvents(hg, evs.slice(0, 3)); if (evs.length > 3) appendEvents(hg, evs.slice(3)); }
ensureRepo(pr);
for (const p of r.profiles) saveProfile(pr, p);

let v = tool('cryptoAnarchy-HashGraph', 'verify.mjs', ['--dir', hg, '--profiles', pr, '--json']);
let rep = JSON.parse(v.stdout || '{}');
ok(v.status === 0 && rep.events === r.events.length && rep.authors === byAuthor.size, `clean HashGraph verifies (${rep.events}/${r.events.length}) ${v.stderr}`);
const ex = tool('cryptoAnarchy-HashGraph', 'export.mjs', ['--dir', hg, '--format', 'csv']);
ok(ex.status === 0 && ex.stdout.trim().split('\n').length === r.events.length + 1, 'csv export has every event');
const first = [...byAuthor.keys()][0];
const one = tool('cryptoAnarchy-HashGraph', 'export.mjs', ['--dir', hg, '--author', first]);
ok(one.stdout.trim().split('\n').length === byAuthor.get(first).length, 'export --author filters');

const p = tool('cryptoAnarchy-Profiles', 'verify.mjs', ['--dir', pr, '--json']);
ok(p.status === 0 && JSON.parse(p.stdout).persons === r.profiles.length, 'clean Profiles verify');

// equivocation: a second, different event at an existing seq, committed on the author's branch
const [a0] = byAuthor.get(first);
const mallory = generateIdentity();
const evil = makeEvent({ type: 'wish', body: { def: { repo: 'goods', id: 'good_flour_kg' }, units: 1 }, signerIdentity: mallory, at: a0.at });
const forkEv = { ...evil };
const hg2 = path.join(tmp, 'hg2');
const ma = makeEvent({ type: 'person_join', signerIdentity: mallory, at: '2027-01-05T10:00:00.000Z' });
const mb = makeEvent({ type: 'wish', body: { def: { repo: 'goods', id: 'good_flour_kg' }, units: 1 }, signerIdentity: mallory, prev: ma, at: '2027-01-05T10:01:00.000Z' });
const mb2 = makeEvent({ type: 'wish', body: { def: { repo: 'goods', id: 'good_flour_kg' }, units: 2 }, signerIdentity: mallory, prev: ma, at: '2027-01-05T10:01:00.000Z' });
appendEvents(hg2, [ma, mb]);
commitFiles(hg2, branchFor(mallory.id), { [eventPath(mb2)]: JSON.stringify(mb2) }, { message: 'fork' });
v = tool('cryptoAnarchy-HashGraph', 'verify.mjs', ['--dir', hg2, '--json']);
rep = JSON.parse(v.stdout || '{}');
ok(v.status === 1 && rep.problems.some(x => x.includes('EQUIVOCATION')), 'equivocation detected');

// gap: seq 3 without seq 2
const hg3 = path.join(tmp, 'hg3');
const mc = makeEvent({ type: 'wish', body: { def: { repo: 'goods', id: 'good_flour_kg' }, units: 3 }, signerIdentity: mallory, prev: mb, at: '2027-01-05T10:02:00.000Z' });
appendEvents(hg3, [ma]);
commitFiles(hg3, branchFor(mallory.id), { [eventPath(mc)]: JSON.stringify(mc) }, { message: 'gap' });
v = tool('cryptoAnarchy-HashGraph', 'verify.mjs', ['--dir', hg3, '--json']);
ok(v.status === 1 && JSON.parse(v.stdout).problems.some(x => x.includes('gap at seq 2')), 'gap detected');

// someone else's event on my branch, and a forged signature
const hg4 = path.join(tmp, 'hg4');
appendEvents(hg4, [ma]);
commitFiles(hg4, branchFor(mallory.id), { [eventPath(r.events[0])]: JSON.stringify(r.events[0]), [eventPath(forkEv)]: JSON.stringify({ ...forkEv, body: { units: 9, def: forkEv.body.def } }) }, { message: 'foreign + forged' });
v = tool('cryptoAnarchy-HashGraph', 'verify.mjs', ['--dir', hg4, '--json']);
rep = JSON.parse(v.stdout || '{}');
ok(rep.problems?.some(x => x.includes('wrong branch')), 'foreign event on a branch detected');
ok(rep.problems?.some(x => x.includes('bad signature')), 'forged event detected');

// a profile revision signed by a stranger is refused
const victim = r.profiles[0];
const forged = updatePerson(victim, { bio: 'hacked' }, mallory);
commitFiles(pr, `persons/${victim.id}`, { 'profile.json': JSON.stringify(forged, null, 1) + '\n' }, { message: 'forged rev' });
const p2 = tool('cryptoAnarchy-Profiles', 'verify.mjs', ['--dir', pr, '--json']);
ok(p2.status === 1 && JSON.parse(p2.stdout).problems.some(x => x.why.includes('signer is not the person')), 'forged profile revision refused');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails}/${checks} repo-tool checks FAILED` : `all repo-tool checks passed (${checks})`);
process.exit(fails ? 1 : 0);
