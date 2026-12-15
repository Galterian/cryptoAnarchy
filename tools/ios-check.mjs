// The iOS app's oracles (user 2026-12-14: "make a fully working iOS app as well"). This machine builds no Xcode
// project, so: what ties the Swift shell, the project and the node together, and what iOS needs of the node.
//   node tools/ios-check.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log(`ok ${msg}`); else { fails++; console.log(`FAIL ${msg}`); } };
const read = (f) => fs.readFileSync(path.join(core, f), 'utf8');
const yml = read('ios/project.yml'), swift = Object.fromEntries(['AppDelegate', 'NodeService', 'WebViewController', 'QRScanner'].map(n => [n, read(`ios/CryptoAnarchy/${n}.swift`)]));
const app = read('web/app.js'), entry = read('tools/android/mobile-entry.mjs'), ca = read('bin/ca.mjs'), stage = read('tools/android/stage-node.sh');

// 1. the project: the sources, the node's folder, the framework, the Info.plist texts the app asks with
ok(/- path: CryptoAnarchy\b/.test(yml) && /- path: nodejs-project\s+type: folder\s+buildPhase: resources/.test(yml) && /framework: Frameworks\/NodeMobile\.xcframework\s+embed: true/.test(yml),
  'project.yml: the Swift sources, the staged node as a folder resource, NodeMobile.xcframework embedded');
ok(['NSCameraUsageDescription', 'NSLocationWhenInUseUsageDescription', 'NSAllowsLocalNetworking: true', 'PRODUCT_BUNDLE_IDENTIFIER: net.cryptoanarchy.app', 'ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon', 'UIColorName: LaunchBackground'].every(k => yml.includes(k)),
  'project.yml: camera and location texts, local networking (127.0.0.1), the bundle id, the icon, the launch colour');
// 2. the shell starts the node as the Android app does, with everything written outside the read-only bundle
ok(/node_start\(/.test(swift.NodeService) && /import NodeMobile/.test(swift.NodeService) && ['CA_HOME', 'CA_TMP', 'CA_SANDBOX_FILE', 'CA_PORT'].every(k => swift.NodeService.includes(`"${k}"`))
  && swift.NodeService.includes('"nodejs-project"') && swift.NodeService.includes('mobile-entry.mjs') && /api\/version/.test(swift.NodeService),
  'NodeService: node_start on mobile-entry.mjs, the home / tmp / sandbox in the container, ready when /api/version answers');
ok(/process\.env\.CA_TMP/.test(entry) && /process\.env\.CA_SANDBOX_FILE/.test(ca) && /process\.env\.CA_HOME/.test(entry),
  'the node honours them: mobile-entry CA_TMP / CA_HOME, ca serve CA_SANDBOX_FILE');
ok(/CA_STAGE/.test(stage) && /platform: "ios"/.test(stage) && /"\$\{CA_PHONE_PEER-\}"/.test(stage),
  'stage-node.sh: the iOS place and build.json (platform ios); a standalone phone by default (it onboards its person)');
// 3. the page and the shell agree on the native QR scanner, and the page's dialogs are native
const handler = /add\(WeakHandler\(self\), name: "(\w+)"\)/.exec(swift.WebViewController)?.[1];
ok(handler === 'caScan' && app.includes('window.webkit?.messageHandlers?.caScan') && swift.WebViewController.includes('window.caNativeScan') && app.includes('window.caNativeScan ='),
  `the QR bridge: messageHandlers.${handler} ↔ window.caNativeScan`);
ok(['runJavaScriptConfirmPanelWithMessage', 'runJavaScriptAlertPanelWithMessage', 'runJavaScriptTextInputPanelWithPrompt', 'webViewWebContentProcessDidTerminate', 'requestMediaCapturePermissionFor', 'UIApplication.shared.open'].every(k => swift.WebViewController.includes(k)),
  'WebViewController: confirm / alert / prompt, a crashed page reloaded, the camera granted, other sites in Safari');
ok(/@main/.test(swift.AppDelegate) && /NodeService\.shared\.start\(\)/.test(swift.AppDelegate) && /metadataObjectTypes = \[\.qr\]/.test(swift.QRScanner), 'the app delegate starts the node; the scanner reads QR codes');
ok(/NSURLErrorCannotConnectToHost/.test(swift.WebViewController) && /guard e\.domain == NSURLErrorDomain, unreachable\.contains\(e\.code\) else \{ return \}/.test(swift.WebViewController),
  'a failed navigation is retried only when the node is unreachable (a cancelled one, fast taps or a link to Safari, is not a restart)');
// 4. the icon: 1024 × 1024, opaque (the App Store refuses an alpha channel)
{
  const png = fs.readFileSync(path.join(core, 'ios/CryptoAnarchy/Assets.xcassets/AppIcon.appiconset/icon-1024.png'));
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20), colour = png[25];
  const json = JSON.parse(read('ios/CryptoAnarchy/Assets.xcassets/AppIcon.appiconset/Contents.json'));
  ok(w === 1024 && h === 1024 && (colour === 2 || colour === 0) && json.images.some(i => i.filename === 'icon-1024.png' && i.size === '1024x1024'), `the app icon: ${w}×${h}, colour type ${colour} (no alpha)`);
}
// 5. a GSP's document without git (iOS runs no child processes): saved, read back, a stale base is a conflict
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-iosgsp-'));
  const script = `
    import { saveGsp, loadGsp } from ${JSON.stringify(new URL('../src/gsp-branch.mjs', import.meta.url).href)};
    const d = ${JSON.stringify(dir)}, b = 'cryptoAnarchy-Goods/Agro-Food/gsp-x';
    const a = saveGsp(d, b, { id: 'x', title: 'Rosehip syrup', description: 'one' });
    const l = loadGsp(d, b);
    const c = saveGsp(d, b, { id: 'x', title: 'Rosehip syrup', description: 'two' }, { base: null });
    const n = saveGsp(d, b, { id: 'x', title: 'Rosehip syrup', description: 'two' }, { base: l.head });
    console.log(JSON.stringify({ a: !!a.head && a.local, l: l.doc?.description, rev: l.doc?.rev, conflict: !!c.conflict, theirs: c.theirs?.description, next: loadGsp(d, b).doc?.rev }));`;
  fs.writeFileSync(path.join(dir, 't.mjs'), script);
  const r = spawnSync(process.execPath, [path.join(dir, 't.mjs')], { encoding: 'utf8', env: { ...process.env, PATH: dir, Path: dir } });
  let o = {};
  try { o = JSON.parse((r.stdout || '').trim().split('\n').at(-1)); } catch { /* below */ }
  ok(o.a === true && o.l === 'one' && o.rev === 1 && o.conflict && o.theirs === 'one' && o.next === 2, `a GSP document without git: kept on the device, the same conflict rule (${r.stdout?.trim() || r.stderr?.trim().slice(0, 200)})`);
  fs.rmSync(dir, { recursive: true, force: true });
}
// 5b. fetch without WebAssembly (iOS runs the node --jitless: undici's fetch needs WebAssembly; the runner's log
// 2026-12-14): mobile-entry's fetch on node:http, in a --jitless child, against a local server
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-iosfetch-'));
  const block = entry.slice(entry.indexOf("const wasmWorks = "), entry.indexOf("const fs = await import('node:fs');"));
  fs.writeFileSync(path.join(dir, 'f.mjs'), `${block}
    const srv = (await import('node:module')).createRequire(import.meta.url)('node:http').createServer((q, s) => { if (q.url === '/go') { s.writeHead(302, { location: '/j' }); return s.end(); } let b = ''; q.on('data', c => b += c); q.on('end', () => { s.writeHead(200, { 'x-a': '1' }); s.end(JSON.stringify({ m: q.method, b, u: q.url })); }); }).listen(0);
    const B = 'http://127.0.0.1:' + srv.address().port;
    const p = await (await fetch(B + '/j', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' })).json();
    const r = await fetch(B + '/go');
    console.log(JSON.stringify({ wasm: wasmWorks, post: p.m === 'POST' && p.b === '{"a":1}', redirect: r.redirected && (await r.json()).u === '/j', header: r.headers.get('X-A') }));
    srv.close();`);
  const r = spawnSync(process.execPath, ['--jitless', path.join(dir, 'f.mjs')], { encoding: 'utf8' });
  let o = {};
  try { o = JSON.parse((r.stdout || '').trim().split('\n').at(-1)); } catch { /* below */ }
  ok(o.wasm === false && o.post && o.redirect && o.header === '1', `fetch without WebAssembly (--jitless, as on iOS): POST, a redirect, headers (${r.stdout?.trim() || r.stderr?.trim().slice(0, 200)})`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// 6. the GitHub macOS runner (.github/workflows/ios.yml): the definition repos are the published ones, then build and simulator
{
  const wf = read('.github/workflows/ios.yml'), rids = JSON.parse(read('tools/publish/rids.json'));
  const pairs = [...wf.matchAll(/\b(Goods|Services|Projects|Infrastructure|Industry):(z\w+)/g)];
  ok(pairs.length === 5 && pairs.every(([, r, id]) => rids[`cryptoAnarchy-${r}`] === `rad:${id}`) && /bash tools\/ios\/build\.sh/.test(wf) && /bash tools\/ios\/sim-test\.sh/.test(wf),
    `the macOS runner: the 5 definition repos' RIDs as published (${pairs.length}), build.sh, then sim-test.sh`);
  // GitHub forces Node 20 actions onto Node 24 with a warning (2026-12-15): the first majors that run on node24
  const NODE24 = { checkout: 5, 'setup-node': 5, 'upload-artifact': 6 }, uses = [...wf.matchAll(/uses: actions\/([\w-]+)@v(\d+)/g)];
  ok(uses.length === 3 && uses.every(([, a, v]) => NODE24[a] && Number(v) >= NODE24[a]), `the macOS runner's actions run on Node 24 (${uses.map(u => u[0].slice(6)).join(', ')})`);
}

// 7. the download (tools/ios/package-ios.mjs): an artifact shaped like the runner's becomes a zip of only the .app, at
// its root, with the bytes and unix modes kept; version.json describes that zip; the site links it beside the APK
{
  const { readZip, writeZip, inflate, packageIos, APP, FILE } = await import('./ios/package-ios.mjs');
  const zlib = await import('node:zlib'), crypto = await import('node:crypto');
  const ent = (name, s, mode = 0o644, store = false) => { const d = Buffer.from(s); const raw = store ? d : zlib.deflateRawSync(d);
    return { name, method: store ? 0 : 8, time: (12 << 11) | (30 << 5), date: ((2026 - 1980) << 9) | (12 << 5) | 14, crc: zlib.crc32(d), usize: d.length, raw, extattr: ((0o100000 | mode) << 16) >>> 0, flags: 0x0008 }; };
  const pre = `dist/ios/${APP}`;
  const art = writeZip([ent(`${pre}/Info.plist`, '<plist/>'), ent(`${pre}/CryptoAnarchy`, 'MACHO', 0o755, true),
    ent(`${pre}/nodejs-project/cryptoAnarchy/build.json`, JSON.stringify({ name: '9.9.9', code: 7, mode: 'debug', platform: 'ios' })),
    ent('dist/ios/sim-test/2-wallet.png', 'png'), ent('ios/build/xcodebuild.log', 'log')]);
  const { zip, version: v } = packageIos(art, { source: 'CryptoAnarchy-ios-7' });
  const got = readZip(zip), bin = got.find(e => e.name === `${APP}/CryptoAnarchy`);
  ok(got.length === 3 && got.every(e => e.name.startsWith(`${APP}/`)) && bin && ((bin.extattr >>> 16) & 0o777) === 0o755 && inflate(bin).toString() === 'MACHO'
    && JSON.parse(inflate(got.find(e => e.name.endsWith('build.json')))).code === 7 && zlib.crc32(inflate(got[0])) === got[0].crc,
    `package-ios: only the .app at the zip's root (${got.map(e => e.name).join(', ')}), the binary still 755, the bytes intact`);
  ok(v.file === FILE && v.platform === 'ios' && v.kind === 'simulator' && v.code === 7 && v.name === '9.9.9' && v.size === zip.length && v.tested === true
    && v.sha256 === crypto.createHash('sha256').update(zip).digest('hex') && v.built_at === '2026-12-14T12:30:00Z' && v.source === 'CryptoAnarchy-ios-7',
    `package-ios: version.json is the zip's (size, sha256), the build's version, the build time, simulator-tested (${JSON.stringify(v).slice(0, 120)}…)`);
  let thrown = '';
  try { packageIos(writeZip([ent(`${pre}/Info.plist`, '<plist/>'), ent(`${pre}/CryptoAnarchy`, 'MACHO', 0o644), ent(`${pre}/nodejs-project/cryptoAnarchy/build.json`, JSON.stringify({ platform: 'ios' }))])); } catch (e) { thrown = e.message; }
  ok(/not executable/.test(thrown), `package-ios refuses an app whose binary lost its executable mode (${thrown})`);
  const fb = read('tools/firebase/build.mjs'), pub = read('tools/ios/publish-ios.sh');
  ok(fb.includes(`/apk/${FILE}`) && /dist', 'ios', 'version\.json/.test(fb) && /href="\$\{IOS_URL\}" download/.test(fb)
    && pub.includes('/srv/cryptoanarchy/apk/version-ios.json') && /sha256sum "\$ZIP"/.test(pub) && !/chaosd6|\/srv\/chaos/i.test(pub.replace(/nothing of chaosD6/, '')),
    'the site links the iOS zip on cryptoAnarchy\'s own server; publish-ios.sh puts the zip and version-ios.json beside the APK, checked against its sha256, nothing of chaosD6');
}

if (fails) { console.log(`${fails}/${checks} iOS checks FAILED`); process.exit(1); }
console.log(`all iOS checks passed (${checks})`);
