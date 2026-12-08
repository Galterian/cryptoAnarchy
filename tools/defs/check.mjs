// Data repo check entry point (copied into <repo>/tools/check.mjs by cryptoAnarchy/tools/defs-sync.mjs — do not edit
// in the data repo). Steps, first failure stops (chaosD6 classes tools/check.mjs): pins → schema/ranges/refs →
// fair line → index.json fresh.
//   node tools/check.mjs            → "all <repo> checks passed (N definitions)"
//   node tools/check.mjs --write-index   regenerate index.json
//   node tools/check.mjs --json     machine-readable report
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkRepo, buildIndex, loadRepo, canonicalJson, SIBLING_DIR } from './defs-check.mjs';

const tools = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(tools, '..');
const args = process.argv.slice(2);
const fileSha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).digest('hex');

const errs = [];
const pins = JSON.parse(fs.readFileSync(path.join(tools, 'pins.json'), 'utf8'));
for (const [f, want] of Object.entries(pins.files)) if (fileSha(path.join(tools, f)) !== want) errs.push(`tools/${f} differs from its pin — tools/ is synced from cryptoAnarchy, do not edit it here`);

const siblings = new Map();
for (const [name, dir] of Object.entries(SIBLING_DIR)) {
  const d = path.join(repo, '..', dir);
  if (fs.existsSync(d) && path.resolve(d) !== repo) siblings.set(name, loadRepo(d).defs);
}
const policy = JSON.parse(fs.readFileSync(path.join(tools, 'policy.json'), 'utf8'));
const r = checkRepo(repo, { siblings, hourValue: policy.hour_value, policy: policy.fair_line });
errs.push(...r.errs);

const idxFile = path.join(repo, 'index.json');
const idx = buildIndex(repo);
if (args.includes('--write-index')) fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1) + '\n');
else if (!fs.existsSync(idxFile) || canonicalJson(JSON.parse(fs.readFileSync(idxFile, 'utf8'))) !== canonicalJson(idx)) errs.push('index.json is stale — run node tools/check.mjs --write-index');

const name = path.basename(repo);
if (args.includes('--json')) console.log(JSON.stringify({ repo: name, count: r.count, errs, warns: r.warns, verdicts: r.verdicts }, null, 1));
else {
  for (const w of r.warns) console.log(`warn ${w}`);
  for (const v of r.verdicts.filter(v => v.verdict !== 'ok')) console.log(`price ${v.id}: ${v.verdict} (${v.ratio}× inputs+labour)`);
  for (const e of errs) console.log(`FAIL ${e}`);
  console.log(errs.length ? `${errs.length} ${name} checks FAILED` : `all ${name} checks passed (${r.count} definitions)`);
}
process.exit(errs.length ? 1 : 0);
