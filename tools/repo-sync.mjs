// Copy the record libraries (src/*) and the repo tools (tools/repos/<repo>/*) byte-for-byte into the Profiles and
// HashGraph repos, and pin them in tools/pins.json (chaosD6 *-repo-sync.mjs + pins.json convention). Those repos
// then verify themselves with no checkout of cryptoAnarchy.   node tools/repo-sync.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(here, '..'), root = path.resolve(core, '..');
const LIB = ['canonical.mjs', 'identity.mjs', 'events.mjs', 'gitstore.mjs', 'hashgraph-store.mjs', 'profiles.mjs'];
const TARGETS = { 'cryptoAnarchy-HashGraph': 'hashgraph', 'cryptoAnarchy-Profiles': 'profiles' };
const sha = (txt) => crypto.createHash('sha256').update(txt.replace(/\r\n/g, '\n')).digest('hex');
const check = process.argv.includes('--check');
let drift = 0;
for (const [repo, tools] of Object.entries(TARGETS)) {
  const dst = path.join(root, repo, 'tools');
  if (!fs.existsSync(path.join(root, repo))) { console.log(`skip ${repo} (missing)`); continue; }
  const files = [...LIB.map(f => [path.join(core, 'src', f), `lib/${f}`]), ...fs.readdirSync(path.join(here, 'repos', tools)).map(f => [path.join(here, 'repos', tools, f), f])];
  const pins = { schema: 'ca.pins/1', source: `cryptoAnarchy/src + cryptoAnarchy/tools/repos/${tools}`, files: {} };
  for (const [src, rel] of files) {
    const txt = fs.readFileSync(src, 'utf8');
    pins.files[rel] = sha(txt);
    const out = path.join(dst, rel);
    if (check) { if (!fs.existsSync(out) || sha(fs.readFileSync(out, 'utf8')) !== pins.files[rel]) { drift++; console.log(`stale ${repo}/tools/${rel}`); } continue; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, txt);
  }
  if (!check) fs.writeFileSync(path.join(dst, 'pins.json'), JSON.stringify(pins, null, 1) + '\n');
  console.log(`${check ? 'checked' : 'synced'} ${repo}/tools (${files.length} files)`);
}
if (check && drift) { console.log(`${drift} stale files — run node tools/repo-sync.mjs`); process.exit(1); }
