// The iOS download (user 2026-12-15: "prepare the iOS package so it could be downloaded from the web app"): the GitHub
// macOS runner's artifact (CryptoAnarchy-ios-<run>.zip: dist/ios/CryptoAnarchy-simulator.app, the simulator test's
// screenshots and logs, the xcodebuild log) becomes dist/ios/cryptoanarchy-ios-simulator.zip — only the .app, at the
// zip's root, as Xcode's simulator and appetize.io take it — and dist/ios/version.json. The entries are copied as they
// are (compressed bytes, unix modes: the app's binary stays executable), so it works the same on Windows.
// No Apple developer account yet: a simulator build, no signed .ipa for a phone.
//   node tools/ios/package-ios.mjs [CryptoAnarchy-ios-<run>.zip]     # default: the newest one beside the repo
// Then: bash tools/ios/publish-ios.sh --apply
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const APP = 'CryptoAnarchy-simulator.app';
export const FILE = 'cryptoanarchy-ios-simulator.zip';

// a zip's entries from its central directory (no zip64: the artifact is ~40 MB)
export function readZip(buf) {
  let eo = buf.length - 22;
  while (eo >= 0 && buf.readUInt32LE(eo) !== 0x06054b50) eo--;
  if (eo < 0) throw new Error('not a zip (no end of central directory)');
  const n = buf.readUInt16LE(eo + 10);
  let p = buf.readUInt32LE(eo + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central directory entry ${i}`);
    const e = { madeBy: buf.readUInt16LE(p + 4), flags: buf.readUInt16LE(p + 8), method: buf.readUInt16LE(p + 10), time: buf.readUInt16LE(p + 12), date: buf.readUInt16LE(p + 14),
      crc: buf.readUInt32LE(p + 16), csize: buf.readUInt32LE(p + 20), usize: buf.readUInt32LE(p + 24), extattr: buf.readUInt32LE(p + 38) };
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    if ([e.csize, e.usize, lo].includes(0xffffffff)) throw new Error('zip64 entries are not supported');
    e.name = buf.toString('utf8', p + 46, p + 46 + nl);
    const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    e.raw = buf.subarray(ds, ds + e.csize);
    out.push(e);
    p += 46 + nl + xl + cl;
  }
  return out;
}

export const inflate = (e) => e.method === 0 ? Buffer.from(e.raw) : e.method === 8 ? zlib.inflateRawSync(e.raw) : (() => { throw new Error(`${e.name}: compression method ${e.method}`); })();

// entries → a zip (each one's sizes and crc in its local header: no data descriptors, no extra fields)
export function writeZip(entries) {
  const parts = [], central = [];
  let off = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8'), flags = (e.flags || 0) & ~0x0008 | 0x0800;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(e.method, 8);
    lh.writeUInt16LE(e.time, 10); lh.writeUInt16LE(e.date, 12); lh.writeUInt32LE(e.crc, 14); lh.writeUInt32LE(e.raw.length, 18);
    lh.writeUInt32LE(e.usize, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(e.madeBy ?? 0x031e, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8);
    ch.writeUInt16LE(e.method, 10); ch.writeUInt16LE(e.time, 12); ch.writeUInt16LE(e.date, 14); ch.writeUInt32LE(e.crc, 16);
    ch.writeUInt32LE(e.raw.length, 20); ch.writeUInt32LE(e.usize, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(e.extattr >>> 0, 38); ch.writeUInt32LE(off, 42);
    parts.push(lh, name, e.raw); central.push(ch, name);
    off += 30 + name.length + e.raw.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

// a zip entry's DOS time, read as UTC (the macOS runner's clock)
const dosTime = (e) => new Date(Date.UTC(1980 + (e.date >> 9), ((e.date >> 5) & 15) - 1, e.date & 31, e.time >> 11, (e.time >> 5) & 63, (e.time & 31) * 2)).toISOString().replace('.000Z', 'Z');

// the artifact → { zip, version }: only the .app's entries, renamed to the zip's root
export function packageIos(artifact, { source = '' } = {}) {
  const all = readZip(artifact);
  const pre = all.find(e => e.name.endsWith(`${APP}/Info.plist`))?.name.slice(0, -`${APP}/Info.plist`.length);
  if (pre == null) throw new Error(`no ${APP} in the artifact`);
  const app = all.filter(e => e.name.startsWith(pre + APP + '/')).map(e => ({ ...e, name: e.name.slice(pre.length) }));
  const bj = app.find(e => e.name === `${APP}/nodejs-project/cryptoAnarchy/build.json`);
  if (!bj) throw new Error(`no build.json in ${APP}`);
  const b = JSON.parse(inflate(bj).toString('utf8'));
  if (b.platform !== 'ios') throw new Error(`build.json is not an iOS build (${b.platform})`);
  const bin = app.find(e => e.name === `${APP}/CryptoAnarchy`);
  if (!bin || !((bin.extattr >>> 16) & 0o111)) throw new Error(`${APP}/CryptoAnarchy is missing or not executable in the artifact`);
  const zip = writeZip(app);
  const tested = all.some(e => e.name.endsWith('sim-test/2-wallet.png'));
  // the demo it plays (tools/release.sh checks it is this checkout's demo/demo-events.json)
  const de = app.find(e => e.name === `${APP}/nodejs-project/cryptoAnarchy/demo/demo-events.json`);
  const demo = de ? crypto.createHash('sha256').update(inflate(de)).digest('hex') : null;
  return { zip, version: { code: b.code, name: b.name, mode: b.mode, platform: 'ios', kind: 'simulator', file: FILE, size: zip.length,
    sha256: crypto.createHash('sha256').update(zip).digest('hex'), built_at: dosTime(bj), tested, demo, ...(source ? { source } : {}) } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  let src = process.argv[2];
  if (!src) {
    const up = path.dirname(ROOT), c = fs.readdirSync(up).filter(f => /^CryptoAnarchy-ios-\d+\.zip$/.test(f)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    if (!c.length) { console.error(`no CryptoAnarchy-ios-<run>.zip in ${up}: download the iOS workflow's artifact`); process.exit(1); }
    src = path.join(up, c.at(-1));
  }
  const { zip, version } = packageIos(fs.readFileSync(src), { source: path.basename(src, '.zip') });
  const out = path.join(ROOT, 'dist', 'ios');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, FILE), zip);
  fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify(version, null, 2) + '\n');
  console.log(`[ios] ${path.basename(src)} → dist/ios/${FILE} (${(zip.length / 1048576).toFixed(1)} MB, v${version.name} code ${version.code}, ${version.mode}${version.tested ? ', simulator-tested' : ''})`);
  console.log('[ios] next: bash tools/ios/publish-ios.sh --apply; node tools/firebase/build.mjs');
}
