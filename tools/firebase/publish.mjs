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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = path.join(ROOT, 'dist', 'firebase');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PROJECT = arg('--project', 'dimensions-4e9ae'), SITE = arg('--site', PROJECT), DRY = process.argv.includes('--dry-run');

const FT = process.env.FIREBASE_TOOLS || path.join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'firebase-tools');
const req = createRequire(path.join(FT, 'package.json'));
const { requireAuth } = req('./lib/requireAuth');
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
  const gz = zlib.gzipSync(fs.readFileSync(p), { level: 9 });
  const hash = crypto.createHash('sha256').update(gz).digest('hex');
  files[url] = hash; body[hash] = gz;
}
console.log(`${Object.keys(files).length} files:`); for (const u of Object.keys(files)) console.log(`  ${u}`);

await requireAuth({ project: PROJECT });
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
  for (const h of need) {
    const res = await up.request({ method: 'POST', path: `/${h}`, body: body[h], resolveOnHTTPError: true, responseType: 'stream' });
    if (res.status !== 200) throw new Error(`upload ${h}: HTTP ${res.status}`);
  }
}

// 3. finalize and release
await hosting.updateVersion(PROJECT, SITE, versionId, { status: 'FINALIZED' });
const rel = await hosting.createRelease(PROJECT, SITE, 'live', version, { message: 'cryptoAnarchy pages (/crypto-anarchy), on top of the live version' });
console.log(`released ${rel.name}\n  https://${SITE}.web.app/crypto-anarchy`);
