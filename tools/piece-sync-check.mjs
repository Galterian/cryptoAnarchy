#!/usr/bin/env node
// Selective sync (src/piece-sync.mjs, user 2026-12-10 "use the radicle git clone with --single-branch --depth 1 as much
// as you can"): only the branches of my piece, each fetched alone at depth 1, from a remote that has everyone's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { simulate } from './simulate.mjs';
import { appendEvents, branchFor } from '../src/hashgraph-store.mjs';
import { eventHash, makeEvent } from '../src/events.mjs';
import { identityFromSeed } from '../src/identity.mjs';
import { pieceSync, lsRemote, readPieceRepo, ledgerBranch } from '../src/piece-sync.mjs';
import { openNode } from '../src/node.mjs';
import { pieceOf } from '../src/hashgraph-share.mjs';
import { makePieceStore } from '../src/hashgraph-piece.mjs';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `ca-ps-${n}-`));

// a "seed" holding everyone's ledger branch (what Radicle storage has)
const d = simulate({ persons: 12, days: 30, seed: 5, players: ['phone'] });
const seed = tmp('seed');
const byAuthor = new Map();
for (const e of d.events) (byAuthor.get(e.author) || byAuthor.set(e.author, []).get(e.author)).push(e);
for (const evs of byAuthor.values()) appendEvents(seed, evs.sort((a, b) => a.seq - b.seq), { verify: false });
const url = pathToFileURL(seed).href;
const remote = await lsRemote(url);
ok(remote.filter(r => r.branch.startsWith('ledger/')).length === byAuthor.size, `the seed has one branch per author (${byAuthor.size})`);

// my piece's authors, as a full node knows them
const node = openNode({ events: d.events, profiles: d.profiles, rules: d.rules, keySeed: d.key_seed, players: d.players, home: tmp('n'), as: 'phone', answers: false });
const me = node.selfId(), ctx = node.state(), p = pieceOf(ctx, me);
const hashes = [...p.own, ...p.linked, ...p.vouchers, ...p.partners];
const authors = [...new Set(hashes.map(h => p.byHash.get(h)?.author).filter(Boolean))];

const home = tmp('home');
const r1 = await pieceSync({ home, url, me, seedAuthors: authors, only: new Set(hashes) });
const got = new Set(r1.events.map(e => eventHash(e)));
ok(r1.branches.length === authors.length && r1.fetched === authors.length && r1.branches.length < byAuthor.size, `only my piece's branches (${r1.branches.length} of ${byAuthor.size})`);
ok(hashes.every(h => got.has(h)), `every event of my piece came from the seed (${hashes.length})`);
ok(fs.existsSync(path.join(r1.dir, 'shallow')), 'fetched at depth 1 (a shallow repo)');
const commits = execFileSync('git', ['rev-list', '--all', '--count'], { cwd: r1.dir, encoding: 'utf8' }).trim();
ok(Number(commits) === r1.branches.length, `one commit per branch, no history (${commits})`);
const othersRead = r1.events.filter(e => e.author !== me && !hashes.includes(eventHash(e))).length;
ok(othersRead === 0 && r1.events.filter(e => e.author === me).length === byAuthor.get(me).length, 'of the others only the files of my piece are read; my own branch whole');

const r2 = await pieceSync({ home, url, me, seedAuthors: authors, only: new Set(hashes) });
ok(r2.fetched === 0 && r2.events.length === r1.events.length, 'nothing changed: nothing fetched');

// someone of my piece acts: only their branch is fetched again
const other = authors.find(a => a !== me && d.profiles.find(x => x.id === a));
const prof = d.profiles.find(x => x.id === other), idn = identityFromSeed(crypto.createHash('sha256').update(`${d.key_seed}:${prof.handle}`).digest());
const last = byAuthor.get(other).sort((a, b) => a.seq - b.seq).at(-1);
const e2 = makeEvent({ type: 'wish', body: { def: { repo: 'goods', id: 'good_honey_jar' }, units: 1 }, signerIdentity: idn, prev: last, at: new Date(Date.parse(last.at) + 60_000).toISOString() });
appendEvents(seed, [e2], { verify: false });
const r3 = await pieceSync({ home, url, me, seedAuthors: authors, only: new Set([...hashes, eventHash(e2)]) });
ok(r3.fetched === 1 && r3.events.some(e => eventHash(e) === eventHash(e2)), 'a moved branch is fetched again, alone');

// discovery: from my own branch alone, the people my events name are fetched in the next round
const home2 = tmp('home2');
const r4 = await pieceSync({ home: home2, url, me, rounds: 2 });
const named = new Set(byAuthor.get(me).flatMap(e => [e.body?.to, e.body?.station].filter(x => typeof x === 'string' && byAuthor.has(x))));
ok(r4.branches.length >= 1 + Math.min(1, named.size) && [...named].every(a => r4.branches.some(b => b.author === a)), `the people my events name are found (${named.size})`);

// Radicle namespaces: a copy of a branch in someone's namespace is found the same way
execFileSync('git', ['update-ref', `refs/namespaces/z6MkTest/refs/heads/${ledgerBranch(me)}`, `refs/heads/${branchFor(me)}`], { cwd: seed });
const ns = (await lsRemote(url)).find(r => r.namespace === 'z6MkTest');
ok(ns && ns.branch === ledgerBranch(me), 'namespaced branches are listed');

// a node that keeps only its piece reads the fetched branches
const rp = readPieceRepo(home);
ok(rp.events.length >= hashes.length && rp.sources.length === r3.branches.length, `readPieceRepo: the fetched branches (${rp.sources.length})`);

// the piece store says how much came from Radicle
const store = makePieceStore({ home: tmp('st'), node, radicle: (o) => pieceSync({ home: tmp('st2'), url, ...o }), log: () => {} });
store.update();
const st = await store.syncRadicle();
ok(st.radicle && st.radicle.covered === st.radicle.of && st.radicle.of === hashes.length && st.radicle.depth === 1, `the store: ${st.radicle?.covered} of ${st.radicle?.of} from Radicle`);

console.log(fails ? `${fails}/${checks} piece-sync checks FAILED` : `all piece-sync checks passed (${checks})`);
process.exit(fails ? 1 : 0);
