#!/usr/bin/env node
// Publish the demo people to Radicle as real records: one `demo-<name>` branch per person in each of the 7 data repos
// (never the core repo, never `ledger/…` or `persons/…` — real nodes read only those, so the demo stays out of the
// real economy). Each branch is an orphan holding only that person's records, so
//   git clone --single-branch --depth 1 --branch demo-<name> https://92-5-138-121.sslip.io/<rid>.git
// fetches just what one is concerned with, never the whole HashGraph.
//
//   HashGraph        events/<YYYY-MM>/<seq:8>-<hash16>.json (the person's signed events) + head.json
//   Profiles         profile.json (signed)
//   Goods, Services, Projects, Infrastructure, Industry
//                    vouchers/<holding>.json  each voucher the person issued or made, with its provenance tree
//                    wallet.json              what the person holds of that repo's kinds now
//
//   node tools/publish/demo-publish.mjs [--demo demo/demo-events.json] [--root ..] [--dry-run] [--push] [--only ana,boris]
//   --push runs `git push rad <the demo branches>` in each repo (run it inside WSL, the rad remote lives there), the
//   demo's GSP branches (cryptoAnarchy-<Repo>/<Group>/<Direction>/demo-<id>) too: a demo GSP past its draft that has no
//   branch yet gets its first preparation document (rev 1, by its creator, dated when it went into preparation); later
//   revisions are the demo node's own saves.
// Content is deterministic (stable keys, dates from the events), so re-publishing the same demo changes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { foldLedger, provenanceTree } from '../../src/economy.mjs';
import { loadCatalog } from '../../src/catalog.mjs';
import { eventHash } from '../../src/events.mjs';
import { eventPath } from '../../src/hashgraph-store.mjs';
import { commitFiles, revParse } from '../../src/gitstore.mjs';
import { DEMO_PREFIX, DATA_REPOS, demoBranch, repoKind } from '../../src/radicle-links.mjs';
import { gspBranch } from '../../src/gsp.mjs';
import { saveGsp, newestOf } from '../../src/gsp-branch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const json = (x) => JSON.stringify(x, null, 1) + '\n';
const mapObj = (m) => Object.fromEntries(m || []);

/** Every file of every demo branch. → Map repoDir → Map branch → { files, date, message } (pure, no git). */
export function demoRecords({ events, profiles, rules }, catalog) {
  const S = foldLedger(events, { rules, catalog, asOf: events.at(-1)?.at });
  const out = new Map([['cryptoAnarchy-HashGraph', new Map()], ['cryptoAnarchy-Profiles', new Map()], ...Object.values(DATA_REPOS).map(r => [r, new Map()])]);
  const branchOf = new Map(profiles.map(p => [p.id, demoBranch(p.handle)]));
  if (new Set(branchOf.values()).size !== branchOf.size) throw new Error('two demo people share a branch name');
  for (const p of profiles) {
    const branch = branchOf.get(p.id), mine = events.filter(e => e.author === p.id).sort((a, b) => a.seq - b.seq);
    const readme = (what) => `# ${p.display_name || p.handle} (demo)\n\nSimulated person \`${p.id}\` of the cryptoAnarchy demo. ${what}\n\n` +
      `Only this branch: \`git clone --single-branch --depth 1 --branch ${branch} <repo>.git\`\n\nDemo records live only on \`${DEMO_PREFIX}*\` branches; real nodes read \`ledger/…\` and \`persons/…\`, so nothing here counts in the real economy.\n`;
    if (mine.length) {
      const files = { 'README.md': readme(`Their ${mine.length} signed HashGraph events, one file each.`) };
      for (const e of mine) files[eventPath(e, eventHash(e))] = json(e);
      const last = mine.at(-1);
      files['head.json'] = json({ author: p.id, seq: last.seq, hash: eventHash(last), at: last.at, count: mine.length });
      out.get('cryptoAnarchy-HashGraph').set(branch, { files, date: last.at, message: `[demo ${p.handle}] #1..#${last.seq} (${mine.length} events)` });
    }
    out.get('cryptoAnarchy-Profiles').set(branch, { files: { 'README.md': readme('Their signed profile.'), 'profile.json': json(p) }, date: p.updated_at, message: `[demo ${p.handle}] profile rev ${p.rev}` });
    for (const [kind, repo] of Object.entries(DATA_REPOS)) {
      const files = {};
      let date = p.created_at;
      for (const h of S.holdings.values()) {
        if (repoKind(h) !== kind) continue;
        if (h.author === p.id) {
          const t = provenanceTree(S, h.id, { depth: 4 });
          files[`vouchers/${h.id}.json`] = json({ schema: 'ca.demo-voucher/1', holding: h.id, def: h.def.id, title: h.title, gsp: h.gsp, issuer: p.id, units: h.units,
            registered_at: h.at, owners: mapObj(h.owners), ...(h.made_from ? { made_from: h.made_from } : {}), ...(h.used_in ? { used_in: h.used_in } : {}), provenance: t });
          if (h.at > date) date = h.at;
        }
      }
      const wallet = [...S.holdings.values()].filter(h => repoKind(h) === kind && (h.owners.get(p.id) || 0) > 0)
        .map(h => ({ holding: h.id, def: h.def.id, title: h.title, units: h.owners.get(p.id), issuer: h.author }));
      if (!Object.keys(files).length && !wallet.length) continue;
      files['wallet.json'] = json({ person: p.id, as_of: events.at(-1).at, holdings: wallet });
      files['README.md'] = readme(`The ${kind} vouchers they issued or made (${Object.keys(files).length - 1}), each with its provenance tree, and what they hold now.`);
      out.get(repo).set(branch, { files, date, message: `[demo ${p.handle}] ${kind}: ${Object.keys(files).length - 2} vouchers, ${wallet.length} held` });
    }
  }
  return out;
}

/** The first preparation document of each demo GSP past its draft (pure, no git). → [{ repo, branch, doc, by, at }] */
export function demoGspDocs({ events, profiles, rules }, catalog) {
  const S = foldLedger(events, { rules, catalog, asOf: events.at(-1)?.at });
  const handle = new Map(profiles.map(p => [p.id, p.handle]));
  return [...(S.gsps?.values() || [])].filter(g => g.phase !== 'draft').map(g => {
    const def = g.def_id ? S.new_defs?.get(`${g.repo}/${g.def_id}`)?.raw : null;
    return { repo: DATA_REPOS[g.repo], branch: gspBranch(g, DEMO_PREFIX).name, by: handle.get(g.by) || 'demo', at: g.phases.find(p => p.phase === 'preparation')?.at || g.at,
      doc: { id: g.id, kind: g.kind, group: g.group, title: g.title, description: g.text || '',
        supply_chain: (def?.inputs || []).map(x => ({ what: x.def?.id || String(x.def), units: x.units })),
        prerequisites: (def?.infrastructure || []).map(m => m.name),
        participants: [...g.people].map(([id, p]) => ({ id, status: p.status, ...(p.role ? { role: p.role } : {}) })) } };
  });
}

function main() {
  const args = process.argv.slice(2), flag = (f) => args.includes(f), opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
  const root = path.resolve(opt('--root', path.join(HERE, '..', '..', '..')));
  const demo = JSON.parse(fs.readFileSync(path.resolve(opt('--demo', path.join(HERE, '..', '..', 'demo', 'demo-events.json'))), 'utf8'));
  const only = opt('--only', '') ? new Set(opt('--only').split(',').map(demoBranch)) : null;
  const recs = demoRecords(demo, loadCatalog(root));
  let changed = 0, total = 0;
  // the demo GSPs' branches that are not there yet: their first document
  for (const x of only ? [] : demoGspDocs(demo, loadCatalog(root))) {
    const dir = path.join(root, x.repo);
    if (newestOf(dir, x.branch)) continue;
    if (flag('--dry-run')) { console.log(`${x.repo} ${x.branch}: the first document of ${x.doc.title}`); continue; }
    saveGsp(dir, x.branch, x.doc, { by: x.by, at: x.at });
    changed++;
  }
  for (const [repo, branches] of recs) {
    const dir = path.join(root, repo), pushed = [];
    // a demo branch published before but empty in this run keeps only a note, not stale records
    const demoRefs = execFileSync('git', ['for-each-ref', '--format=%(refname:short)', `refs/heads/${DEMO_PREFIX}*`], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean);
    // the demo's GSP branches (cryptoAnarchy-<Repo>/<Group>/<Direction>/demo-<id>, written by the demo node itself): pushed as they are
    const gspBranches = execFileSync('git', ['for-each-ref', '--format=%(refname:short)', `refs/heads/${repo}/`], { cwd: dir, encoding: 'utf8' }).split('\n').filter(b => b && b.split('/').pop().startsWith(DEMO_PREFIX));
    if (!only) for (const b of demoRefs.filter(b => !b.includes('/')))
      if (!branches.has(b)) branches.set(b, { files: { 'README.md': `# ${b} (demo)\n\nNo records of this kind in the current demo run.\n` }, date: demo.events.at(-1).at, message: `[demo ${b.slice(DEMO_PREFIX.length)}] no records in this run` });
    for (const [branch, r] of branches) {
      if (only && !only.has(branch)) continue;
      total++;
      if (flag('--dry-run')) { console.log(`${repo} ${branch}: ${Object.keys(r.files).length} files — ${r.message}`); continue; }
      const before = revParse(dir, `refs/heads/${branch}`);
      // the branch holds exactly these files: drop any that are gone since the last publish
      const old = before ? execFileSync('git', ['ls-tree', '-r', '--name-only', before], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean) : [];
      const after = commitFiles(dir, branch, r.files, { message: r.message, name: `demo ${branch.slice(DEMO_PREFIX.length)}`, email: `${branch}@demo.cryptoanarchy`, date: r.date, remove: old.filter(f => !(f in r.files)) });
      if (after !== before) changed++;
      pushed.push(branch);
    }
    if (!only && !flag('--dry-run')) pushed.push(...gspBranches);
    else if (flag('--dry-run') && gspBranches.length) console.log(`${repo}: ${gspBranches.length} demo GSP branches`);
    if (flag('--push') && pushed.length) {
      // to the remote's rad:// URL only: a `rad` remote may carry more push URLs (a GitHub mirror), and the demo people
      // go to Radicle only (user 2026-12-10: "why after each sign & append I am asked to github push?")
      const url = execFileSync('git', ['remote', 'get-url', '--push', '--all', 'rad'], { cwd: dir, encoding: 'utf8' }).split('\n').map(s => s.trim()).find(u => u.startsWith('rad://'));
      if (!url) throw new Error(`${repo}: the rad remote has no rad:// URL`);
      console.log(`== ${repo}: git push ${url.slice(0, 40)}… ${pushed.length} demo branches`);
      execFileSync('git', ['push', url, ...pushed.map(b => `refs/heads/${b}:refs/heads/${b}`)], { cwd: dir, stdio: 'inherit', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    }
  }
  console.log(`${total} demo branches in ${recs.size} repos${flag('--dry-run') ? ' (dry run)' : `, ${changed} changed`}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
