// Oracles for the git stores: HashGraph ledger branches (hashgraph-store.mjs) and Profiles branches (profiles.mjs).
// Builds throw-away repos in the temp dir, including a fake Radicle storage layout (refs/namespaces/<nid>/…).
// → "all store checks passed".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { appendEvents, readAllEvents, lastEventOf, branchFor } from '../src/hashgraph-store.mjs';
import { newPerson, updatePerson, newGroup, saveProfile, loadProfiles } from '../src/profiles.mjs';
import { generateIdentity, signRecord } from '../src/identity.mjs';
import { makeEvent, eventHash } from '../src/events.mjs';
import { ensureRepo } from '../src/gitstore.mjs';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-store-'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

// ---- HashGraph ---------------------------------------------------------------------------------------------
const hg = ensureRepo(path.join(tmp, 'hg'));
const ana = generateIdentity(), boris = generateIdentity();
const e1 = makeEvent({ type: 'person_join', signerIdentity: ana, at: '2027-01-04T09:00:00.000Z', loc: { lat: 42.69, lon: 23.32, region: 'BG-22' } });
const e2 = makeEvent({ type: 'transfer', body: { to: boris.id, amount: 5 }, signerIdentity: ana, prev: e1, at: '2027-01-04T09:01:00.000Z' });
appendEvents(hg, [e1]);
appendEvents(hg, [e2]);
const f1 = makeEvent({ type: 'person_join', signerIdentity: boris, at: '2027-01-04T09:02:00.000Z' });
appendEvents(hg, [f1]);
ok(git(hg, 'branch', '--list', 'ledger/*').includes(`ledger/persons/${ana.id}`), 'person ledger branch');
ok(git(hg, 'log', '--format=%s', branchFor(ana.id)).split('\n').length === 2, 'one commit per append');
ok(eventHash(lastEventOf(hg, ana.id)) === eventHash(e2), 'last event found through head.json');
let r = readAllEvents(hg);
ok(r.events.length === 3, `read all events (${r.events.length})`);
ok(git(hg, 'status', '--porcelain') === '', 'no worktree changes (plumbing only)');
// a forged file in the ledger is rejected on append
let threw = false;
try { appendEvents(hg, [{ ...e2, body: { to: boris.id, amount: 9999 } }]); } catch (e) { threw = /bad signature/.test(e.message); }
ok(threw, 'append verifies signatures');

// Radicle storage layout: the same events carried under two namespaces are deduped.
const store = path.join(tmp, 'storage');
execFileSync('git', ['init', '--bare', '-q', store]);
const oidA = git(hg, 'rev-parse', branchFor(ana.id));
git(hg, 'push', '-q', store, `${branchFor(ana.id)}:refs/namespaces/z6MkNodeOne/refs/heads/${branchFor(ana.id)}`);
git(hg, 'push', '-q', store, `${branchFor(ana.id)}:refs/namespaces/z6MkNodeTwo/refs/heads/${branchFor(ana.id)}`);
r = readAllEvents(store);
ok(r.events.length === 2 && r.sources.length === 2, `namespaces unioned + deduped (${r.events.length} events, ${r.sources.length} sources)`);
ok(r.sources.every(s => s.namespace), 'namespace recorded per source');
ok(oidA.length === 40, 'oid');

// ---- Profiles ----------------------------------------------------------------------------------------------
const pr = ensureRepo(path.join(tmp, 'profiles'));
const phone = generateIdentity();
let pa = newPerson(ana, { handle: 'ana', region: 'BG-22', home: { lat: 42.69, lon: 23.32 }, at: '2027-01-04T09:00:00.000Z' });
saveProfile(pr, pa);
pa = updatePerson(pa, { devices: [{ id: phone.id, label: 'phone', added_at: '2027-01-05T00:00:00.000Z' }] }, ana, '2027-01-05T00:00:00.000Z');
saveProfile(pr, pa);
pa = updatePerson(pa, { bio: 'farmer' }, phone, '2027-01-06T00:00:00.000Z');     // a listed device signs rev 3
saveProfile(pr, pa);
let L = loadProfiles(pr);
ok(L.problems.length === 0, `profiles valid: ${JSON.stringify(L.problems)}`);
ok(L.profiles.get(ana.id)?.rev === 3 && L.profiles.get(ana.id).bio === 'farmer', 'device-signed rev 3 accepted');

// Squatting: someone else's key writes a "profile" for boris → rejected (rev 1 must be signed by the key itself).
const mallory = generateIdentity();
const fake = signRecord('cryptoanarchy-profile/1', { schema: 'ca.profile/1', id: boris.id, rev: 1, handle: 'boris', devices: [{ id: mallory.id }], created_at: '2027-01-04T00:00:00.000Z', updated_at: '2027-01-04T00:00:00.000Z', signer: mallory.id }, mallory.privateKeyPem);
saveProfile(pr, fake);
L = loadProfiles(pr);
ok(!L.profiles.has(boris.id) && L.problems.some(p => /signer is not the person/.test(p.why)), 'self-declared device cannot sign rev 1');

// Groups: first claim wins.
const g1 = newGroup(ana, { name: 'Sofia Bikes', kind: 'cooperative', members: [{ id: boris.id, role: 'member', weight: 2 }], at: '2027-01-04T10:00:00.000Z' });
saveProfile(pr, g1);
L = loadProfiles(pr);
ok(L.profiles.get('group:sofia-bikes')?.members.length === 2, 'group saved on groups/sofia-bikes');
ok(git(pr, 'branch', '--list', 'groups/*').includes('groups/sofia-bikes'), 'group branch name');

console.log(fails ? `${fails}/${checks} store checks FAILED` : `all store checks passed (${checks})`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
