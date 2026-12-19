// Adds the cryptoAnarchy pages (dist/firebase/, from tools/firebase/build.mjs) to the live Firebase Hosting site WITHOUT
// redeploying the rest of it: clone the live version, add only the /crypto-anarchy* files, finalize, release.
// The rest of the site (chaosD6's) stays exactly as it is. A later full `firebase deploy` from chaosD6 replaces the
// whole site and so drops these pages; run this again afterwards.
//
// Run it yourself (it uses your firebase-tools login):   node tools/firebase/publish.mjs [--dry-run] [--site dimensions-4e9ae]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

if (+process.versions.node.split('.')[0] < 20) { console.error(`node ${process.version} is too old (firebase-tools needs 20+): use the nvm node, e.g. ~/.nvm/versions/node/v22.23.4/bin/node`); process.exit(1); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = path.join(ROOT, 'dist', 'firebase');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PROJECT = arg('--project', 'dimensions-4e9ae'), SITE = arg('--site', PROJECT), DRY = process.argv.includes('--dry-run');

// firebase-tools: FIREBASE_TOOLS, else this node's global install, else any nvm node's (it may sit under another version)
const nvm = path.join(process.env.HOME || '', '.nvm', 'versions', 'node');
const FT = [process.env.FIREBASE_TOOLS, (() => { try { return path.join(execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'firebase-tools'); } catch { return null; } })(),
  ...(fs.existsSync(nvm) ? fs.readdirSync(nvm).sort().reverse().map(v => path.join(nvm, v, 'lib', 'node_modules', 'firebase-tools')) : [])]
  .find(d => d && fs.existsSync(path.join(d, 'lib', 'requireAuth.js'))) || 'firebase-tools';
if (!fs.existsSync(path.join(FT, 'lib', 'requireAuth.js'))) {
  console.error(`firebase-tools is not installed here (${FT}). Run this where you ran 'firebase login' (Windows: npm i -g firebase-tools), or set FIREBASE_TOOLS.`);
  process.exit(1);
}
const req = createRequire(path.join(FT, 'package.json'));
const { requireAuth } = req('./lib/requireAuth');
const { selectAccount, setActiveAccount } = req('./lib/auth');
const { Client } = req('./lib/apiv2');
const { hostingApiOrigin } = req('./lib/api');
const hosting = req('./lib/hosting/api');

// the files: only /crypto-anarchy and below
if (!fs.existsSync(DIST)) throw new Error('no dist/firebase: run node tools/firebase/build.mjs first');
const files = {}, body = {};
for (const f of fs.readdirSync(DIST, { recursive: true })) {
  const p = path.join(DIST, f);
  if (!fs.statSync(p).isFile()) continue;
  const url = '/' + f.replace(/\\/g, '/');
  if (!url.startsWith('/crypto-anarchy')) throw new Error(`refusing to publish ${url}: only /crypto-anarchy* paths`);
  if (/\.(apk|exe|msi|dmg|bat|sh|jar)$/i.test(url)) throw new Error(`refusing to publish ${url}: the Spark plan refuses executables (link to them instead)`);
  const gz = zlib.gzipSync(fs.readFileSync(p), { level: 9 });
  const hash = crypto.createHash('sha256').update(gz).digest('hex');
  files[url] = hash; body[hash] = gz;
}
console.log(`${Object.keys(files).length} files:`); for (const u of Object.keys(files)) console.log(`  ${u}`);

// the account of `firebase login`, as the CLI picks it
const opts = { project: PROJECT };
const account = selectAccount(undefined, undefined);
if (!account) throw new Error('not signed in: run firebase login');
setActiveAccount(opts, account);
await requireAuth(opts);
console.log(`as ${account.user?.email}`);
const live = await hosting.getChannel(PROJECT, SITE, 'live');
const source = live?.release?.version?.name;
if (!source) throw new Error(`no live release on ${SITE}`);
console.log(`live version: ${source} (${live.release.version.fileCount ?? '?'} files)`);
if (DRY) { console.log('--dry-run: nothing changed'); process.exit(0); }

// 1. a copy of the live version, not yet finalized
const clone = await hosting.cloneVersion(PROJECT, SITE, source, false);
const version = clone.name || clone.response?.name;
if (!version) throw new Error(`clone gave no version: ${JSON.stringify(clone)}`);
const versionId = version.split('/').pop();
console.log(`cloned → ${version}`);
// the clone keeps firebase.json's config (rewrites, cleanUrls…); if not, copy it over
if (JSON.stringify(clone.config || null) !== JSON.stringify(live.release.version.config || null)) {
  await hosting.updateVersion(PROJECT, SITE, versionId, { config: live.release.version.config });
  console.log('config copied from the live version');
}

// 2. add the files, upload the ones Hosting does not have yet
const api = new Client({ urlPrefix: hostingApiOrigin(), apiVersion: 'v1beta1', auth: true });
const pop = (await api.post(`/${version}:populateFiles`, { files })).body;
const need = pop.uploadRequiredHashes || [];
console.log(`upload ${need.length} of ${Object.keys(files).length}`);
if (need.length) {
  const up = new Client({ urlPrefix: pop.uploadUrl, auth: true });
  // a dropped connection (ETIMEDOUT, ECONNRESET …) or a 5xx: the same file again, up to 5 times, waiting longer each time
  // (nothing is live before step 3; a rerun of this script uploads only what Hosting still lacks)
  let n = 0;
  for (const h of need) {
    for (let a = 1; ; a++) {
      try {
        const res = await up.request({ method: 'POST', path: `/${h}`, body: body[h], resolveOnHTTPError: true, responseType: 'stream' });
        if (res.status === 200) break;
        if (res.status < 500 || a >= 5) throw new Error(`upload ${h}: HTTP ${res.status}`);
      } catch (e) {
        if (a >= 5 || /HTTP [1-4]\d\d/.test(e.message)) throw e;
        console.log(`  upload ${h.slice(0, 12)}…: ${e.original?.code || e.code || e.message} — again (${a}/5)`);
      }
      await new Promise(r => setTimeout(r, 2000 * a * a));
    }
    if (++n % 20 === 0) console.log(`  ${n}/${need.length}`);
  }
}

// 3. finalize and release
await hosting.updateVersion(PROJECT, SITE, versionId, { status: 'FINALIZED' });
const rel = await hosting.createRelease(PROJECT, SITE, 'live', version, { message: 'cryptoAnarchy pages (/crypto-anarchy), on top of the live version' });
console.log(`released ${rel.name}\n  https://${SITE}.web.app/crypto-anarchy`);
