#!/usr/bin/env node
// Writes the Infrastructure and Industry direction branches (src/directions.mjs) into the two data repos:
//   cryptoAnarchy-Infrastructure/<Group>/<Direction>   from state_infrastructure.json
//   cryptoAnarchy-Industry/<Group>/<Direction>         from provisioned_industry.json
// each with direction.json: its generic GSPs, the known GSPs of the catalog placed there (placement.mjs) and the
// categories new definitions land by. Committed straight into the branch (no checkout); the same sources give the same
// commits, so running it again changes nothing.
//
//   node tools/directions/build.mjs [--root ..] [--infra <file>] [--industry <file>] [--dry-run]
//   Publishing is a separate step: git push rad refs/heads/<branch> in each repo (inside WSL), then rad sync --announce.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../../src/catalog.mjs';
import { commitFiles, revParse } from '../../src/gitstore.mjs';
import { DATA_REPOS } from '../../src/radicle-links.mjs';
import { buildDirectionDocs, DIRECTION_FILE } from '../../src/directions.mjs';
import { placeOf, CATEGORY } from './placement.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), flag = (f) => args.includes(f), opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
const root = path.resolve(opt('--root', path.join(HERE, '..', '..', '..')));
const read = (f) => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8'));
const infra = read(opt('--infra', path.join(root, 'state_infrastructure.json')));
const industry = read(opt('--industry', path.join(root, 'provisioned_industry.json')));
const catalog = loadCatalog(root);
const { docs, unplaced } = buildDirectionDocs({ infra, industry, catalog, place: placeOf, categories: CATEGORY });
if (unplaced.length) { console.error(`not placed: ${unplaced.join(', ')}`); process.exit(1); }
const AT = '2026-12-13T12:00:00Z';   // fixed: the same sources make the same commits
let changed = 0, total = 0;
for (const [repo, list] of docs) {
  const dir = path.join(root, DATA_REPOS[repo]);
  for (const doc of list) {
    total++;
    if (flag('--dry-run')) { console.log(`${doc.branch}: ${(doc.built || doc.machines).length} ${doc.built ? 'built' : 'machines'}, ${doc.generic.length} generic, ${doc.gsps.length} GSPs`); continue; }
    const before = revParse(dir, `refs/heads/${doc.branch}`);
    const after = commitFiles(dir, doc.branch, { [DIRECTION_FILE]: JSON.stringify(doc, null, 1) + '\n' },
      { message: `${doc.group} / ${doc.direction}: ${doc.generic.length} generic GSPs, ${doc.gsps.length} known`, name: 'cryptoanarchy directions', email: 'directions@cryptoanarchy.local', date: AT });
    if (after !== before) changed++;
  }
}
console.log(`${total} direction branches${flag('--dry-run') ? ' (dry run)' : `, ${changed} changed`}`);
