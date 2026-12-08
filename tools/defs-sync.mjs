// Copy the definition tooling (tools/defs/*) byte-for-byte into every data repo's tools/ and write tools/pins.json
// + tools/policy.json (chaosD6 *-repo-sync.mjs + pins.json convention). Run after changing tools/defs/.
//   node tools/defs-sync.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SIBLING_DIR } from './defs/defs-check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const rules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8')).versions.at(-1).data;
const FILES = ['defs-check.mjs', 'check.mjs'];
const fileSha = (txt) => crypto.createHash('sha256').update(txt.replace(/\r\n/g, '\n')).digest('hex');
// One labour hour = the start pack (an average month) / 168 working hours, in minor units.
const policy = { schema: 'ca.policy/1', hour_value: Math.round(rules.start_pack.amount / 168), fair_line: { tolerance: 0.3, hard_cap: 3, hard_floor: 0.25 }, note: 'hour_value = start_pack.amount / 168 h; fair_line = band around inputs + labour (chaosD6 rebalancing-check)' };
const check = process.argv.includes('--check');
let drift = 0;
for (const dir of Object.values(SIBLING_DIR)) {
  const repo = path.join(root, dir);
  if (!fs.existsSync(repo)) continue;
  const tools = path.join(repo, 'tools');
  fs.mkdirSync(tools, { recursive: true });
  const pins = { schema: 'ca.pins/1', source: 'cryptoAnarchy/tools/defs', files: {} };
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(here, 'defs', f), 'utf8');
    pins.files[f] = fileSha(src);
    const dst = path.join(tools, f);
    if (check) { if (!fs.existsSync(dst) || fileSha(fs.readFileSync(dst, 'utf8')) !== pins.files[f]) { drift++; console.log(`stale ${dir}/tools/${f}`); } }
    else fs.writeFileSync(dst, src);
  }
  if (!check) {
    fs.writeFileSync(path.join(tools, 'pins.json'), JSON.stringify(pins, null, 1) + '\n');
    fs.writeFileSync(path.join(tools, 'policy.json'), JSON.stringify(policy, null, 1) + '\n');
    console.log(`synced ${dir}/tools`);
  }
}
if (check) { console.log(drift ? `${drift} stale tool files` : 'data repo tools in sync'); process.exit(drift ? 1 : 0); }
