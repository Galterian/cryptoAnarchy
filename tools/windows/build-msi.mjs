// The Windows installer (user 2026-12-15: "prepare an MSI so we may add to the webpage the windows installation package
// of cryptoAnarchy"): a per-user MSI (no administrator) with the Node.js runtime, the cryptoAnarchy node (the phone's
// bundle: bin, src, web, rules, the demo, the data repos' defs), Radicle built for Windows and the start script
// tools/windows/desktop-entry.mjs, into %LOCALAPPDATA%\Programs\cryptoAnarchy, with Start menu and desktop shortcuts.
//
//   node tools/windows/build-msi.mjs [--radicle <dir with rad.exe, radicle-node.exe, git-remote-rad.exe>]
//        [--node <node.exe>] [--no-live] [--stage-only] [--build N]
//
//   --radicle     default \\wsl.localhost\Ubuntu\home\galt\build\heartwood-win\target\x86_64-pc-windows-gnu\release
//   --node        a node.exe to bundle; else the newest Node.js LTS for win-x64 from nodejs.org, its SHA-256 checked
//                 against SHASUMS256.txt (cached in dist/windows/cache)
//   --no-live     without the live tiers' npm packages (libp2p, Gun): the node then runs without them
//   --stage-only  stage and write the .wxs, no MSI
//   --build N     the build number (else the last one + 1): the MSI version is <major>.<minor>.N
// Needs WiX v5 (`dotnet tool install --global wix --version 5.0.2`) on Windows. Out: dist/windows/
// cryptoanarchy-windows-x64.msi and version.json (→ https://<CA_HOST>/apk/version-windows.json: tools/windows/publish-msi.sh).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rulesStamp } from '../../src/economy.mjs';   // the rules this build carries (version.json: an app behind them warns)

const CA = fileURLToPath(new URL('../..', import.meta.url));                 // cryptoAnarchy/
const ROOT = path.dirname(path.resolve(CA));                                 // crypto-anarchy/
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes(`--${k}`);
// started in WSL: the same script again with Windows' node (WiX, tar.exe and the Windows paths are there)
if (process.platform !== 'win32') {
  const wsl = (() => { try { return /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8')); } catch { return false; } })();
  if (!wsl) { console.error('build-msi runs on Windows (its node, WiX and tar): node tools/windows/build-msi.mjs'); process.exit(2); }
  const win = execFileSync('wslpath', ['-w', fileURLToPath(import.meta.url)], { encoding: 'utf8' }).trim();
  console.log(`[msi] in WSL: running it with Windows' node (${win})`);
  const r = spawnSync('cmd.exe', ['/d', '/c', 'node', win, ...argv], { stdio: 'inherit', cwd: '/mnt/c' });
  if (r.error) { console.error(`[msi] no Windows node (${r.error.message}): install Node.js on Windows, or run it from PowerShell`); process.exit(2); }
  process.exit(r.status ?? 1);
}

const OUT = path.join(CA, 'dist', 'windows'), CACHE = path.join(OUT, 'cache');
const STAGE = path.join(os.tmpdir(), 'ca-msi', 'stage');
const RAD = opt('radicle', '\\\\wsl.localhost\\Ubuntu\\home\\galt\\build\\heartwood-win\\target\\x86_64-pc-windows-gnu\\release');
const RAD_EXES = ['rad.exe', 'radicle-node.exe', 'git-remote-rad.exe'];
// the MSI's identity: the same UpgradeCode for every version, so a new MSI replaces the old one
const UPGRADE_CODE = '{6B1F3C1E-5A0D-4C7B-9E2F-CA0A7E5D1A01}';
fs.mkdirSync(CACHE, { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.join(CA, 'package.json'), 'utf8'));
const prev = (() => { try { return JSON.parse(fs.readFileSync(path.join(OUT, 'version.json'), 'utf8')); } catch { return null; } })();
const code = Number(opt('build', '')) || (prev?.code || 0) + 1;
const [maj, min] = pkg.version.split('.').map(Number);
const msiVersion = `${maj}.${min}.${code}`, file = 'cryptoanarchy-windows-x64.msi';
console.log(`[msi] cryptoAnarchy ${pkg.version} build ${code} → MSI ${msiVersion}`);

// ---- stage ----
fs.rmSync(STAGE, { recursive: true, force: true });
const copy = (from, to, filter = () => true) => fs.cpSync(from, to, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s) && filter(s) });
const app = path.join(STAGE, 'app'), ca = path.join(app, 'cryptoAnarchy');
for (const d of ['bin', 'src', 'web', 'rules']) copy(path.join(CA, d), path.join(ca, d));
fs.copyFileSync(path.join(CA, 'package.json'), path.join(ca, 'package.json'));
fs.mkdirSync(path.join(ca, 'demo'), { recursive: true });
fs.copyFileSync(path.join(CA, 'demo', 'demo-events.json'), path.join(ca, 'demo', 'demo-events.json'));
if (fs.existsSync(path.join(CA, 'tools', 'publish', 'rids.json'))) { fs.mkdirSync(path.join(ca, 'tools', 'publish'), { recursive: true }); fs.copyFileSync(path.join(CA, 'tools', 'publish', 'rids.json'), path.join(ca, 'tools', 'publish', 'rids.json')); }
// the app's own version: GET /api/version compares it with version-windows.json
fs.writeFileSync(path.join(ca, 'build.json'), JSON.stringify({ name: pkg.version, code, mode: 'release', platform: 'windows' }) + '\n');
fs.copyFileSync(path.join(CA, 'tools', 'windows', 'desktop-entry.mjs'), path.join(app, 'desktop-entry.mjs'));
// the data repos' defs only (as tools/android/stage-node.sh)
for (const r of ['Goods', 'Services', 'Projects', 'Industry', 'Infrastructure']) {
  const from = path.join(ROOT, `cryptoAnarchy-${r}`);
  if (!fs.existsSync(from)) { console.warn(`[msi] !! no ${from}: its defs are left out`); continue; }
  copy(from, path.join(app, `cryptoAnarchy-${r}`), (s) => !/[\\/]tools([\\/]|$)/.test(s.slice(from.length)) && (fs.statSync(s).isDirectory() || s.endsWith('.json')));
}

// Radicle for Windows
fs.mkdirSync(path.join(STAGE, 'radicle'), { recursive: true });
for (const x of RAD_EXES) {
  const p = path.join(RAD, x);
  if (!fs.existsSync(p)) { console.error(`[msi] no ${p} (--radicle <dir>)`); process.exit(1); }
  const b = fs.readFileSync(p);
  if (b[0] !== 0x4d || b[1] !== 0x5a) { console.error(`[msi] ${p} is not a Windows executable`); process.exit(1); }
  fs.writeFileSync(path.join(STAGE, 'radicle', x), b);
}
const radSrc = path.resolve(RAD, '..', '..', '..');                         // heartwood-win/
for (const l of ['LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE']) if (fs.existsSync(path.join(radSrc, l))) fs.copyFileSync(path.join(radSrc, l), path.join(STAGE, 'radicle', l));

// Node.js
fs.mkdirSync(path.join(STAGE, 'node'), { recursive: true });
let nodeV;
if (opt('node')) {
  fs.copyFileSync(opt('node'), path.join(STAGE, 'node', 'node.exe'));
  nodeV = execFileSync(opt('node'), ['--version'], { encoding: 'utf8' }).trim();
} else {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: http ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const rel = JSON.parse(await get('https://nodejs.org/dist/index.json')).find(v => v.lts && v.files.includes('win-x64-zip'));
  nodeV = rel.version;
  const zipName = `node-${nodeV}-win-x64.zip`, zip = path.join(CACHE, zipName);
  const sums = (await get(`https://nodejs.org/dist/${nodeV}/SHASUMS256.txt`)).toString();
  const want = sums.split('\n').find(l => l.endsWith(`  ${zipName}`))?.split(/\s+/)[0];
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  if (!fs.existsSync(zip) || sha(zip) !== want) { console.log(`[msi] downloading Node.js ${nodeV}`); fs.writeFileSync(zip, await get(`https://nodejs.org/dist/${nodeV}/${zipName}`)); }
  if (!want || sha(zip) !== want) { console.error(`[msi] ${zipName}: SHA-256 does not match SHASUMS256.txt`); process.exit(1); }
  const tmp = path.join(os.tmpdir(), 'ca-msi', 'node');
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  // Windows' own bsdtar (it reads zips); a Git for Windows GNU tar earlier on the PATH does not
  execFileSync(path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', tmp, `node-${nodeV}-win-x64/node.exe`, `node-${nodeV}-win-x64/LICENSE`]);
  for (const f of ['node.exe', 'LICENSE']) fs.copyFileSync(path.join(tmp, `node-${nodeV}-win-x64`, f), path.join(STAGE, 'node', f));
}
console.log(`[msi] Node.js ${nodeV}, Radicle from ${RAD}`);

// the live tiers (libp2p gossipsub, Gun): package.json's optionalDependencies
if (!has('no-live')) {
  const r = spawnSync('cmd.exe', ['/d', '/c', 'npm', 'install', '--omit=dev', '--no-audit', '--no-fund', '--no-save', '--no-package-lock'], { cwd: ca, stdio: 'inherit' });
  if (r.status !== 0) console.warn('[msi] !! npm install failed: the MSI runs without the live tiers (--no-live to skip it)');
}
const count = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).length;
console.log(`[msi] staged ${count(STAGE)} files in ${STAGE}`);

// ---- the WiX source ----
const icon = path.join(CA, 'tools', 'windows', 'cryptoanarchy.ico');
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const start = { Target: '[INSTALLFOLDER]node\\node.exe', Arguments: '"[INSTALLFOLDER]app\\desktop-entry.mjs"', WorkingDirectory: 'INSTALLFOLDER', Icon: 'ca.ico', Show: 'minimized' };
const shortcut = (id, name, desc, a) => `<Shortcut Id="${id}" Name="${x(name)}" Description="${x(desc)}" ${Object.entries(a).map(([k, v]) => `${k}="${x(v)}"`).join(' ')} />`;
const wxs = `<?xml version="1.0" encoding="utf-8"?>
<!-- generated by tools/windows/build-msi.mjs — do not edit -->
<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">
  <Package Name="cryptoAnarchy" Manufacturer="cryptoAnarchy" Version="${msiVersion}" UpgradeCode="${UPGRADE_CODE}" Scope="perUser" Compressed="yes">
    <SummaryInformation Description="cryptoAnarchy ${x(pkg.version)} (build ${code}): the barter economy node, with Node.js ${x(nodeV)} and Radicle" />
    <MajorUpgrade DowngradeErrorMessage="A newer cryptoAnarchy is already installed." />
    <MediaTemplate EmbedCab="yes" CompressionLevel="high" />
    <Icon Id="ca.ico" SourceFile="${x(icon)}" />
    <Property Id="ARPPRODUCTICON" Value="ca.ico" />
    <Property Id="ARPURLINFOABOUT" Value="https://dimensions-4e9ae.web.app/crypto-anarchy" />
    <Property Id="ARPNOMODIFY" Value="1" />

    <StandardDirectory Id="LocalAppDataFolder">
      <Directory Id="ProgramsDir" Name="Programs">
        <Directory Id="INSTALLFOLDER" Name="cryptoAnarchy" />
      </Directory>
    </StandardDirectory>
    <StandardDirectory Id="ProgramMenuFolder">
      <Directory Id="MenuDir" Name="cryptoAnarchy" />
    </StandardDirectory>

    <ComponentGroup Id="AppFiles" Directory="INSTALLFOLDER">
      <Files Include="$(var.Stage)\\**" />
    </ComponentGroup>
    <Component Id="MenuShortcuts" Directory="MenuDir" Guid="{6B1F3C1E-5A0D-4C7B-9E2F-CA0A7E5D1A02}">
      ${shortcut('StartMenu', 'cryptoAnarchy', 'Start the cryptoAnarchy node and open it in the browser', start)}
      ${shortcut('RadAuth', 'cryptoAnarchy - Radicle identity', 'Make your own Radicle identity (rad auth) and start the Radicle node', { ...start, Arguments: '"[INSTALLFOLDER]app\\desktop-entry.mjs" --rad-setup', Show: 'normal' })}
      <RemoveFolder Id="RemoveMenuDir" On="uninstall" />
      <RegistryValue Root="HKCU" Key="Software\\cryptoAnarchy" Name="menu" Type="integer" Value="1" KeyPath="yes" />
    </Component>
    <Component Id="DesktopShortcut" Directory="DesktopFolder" Guid="{6B1F3C1E-5A0D-4C7B-9E2F-CA0A7E5D1A03}">
      ${shortcut('StartDesktop', 'cryptoAnarchy', 'Start the cryptoAnarchy node and open it in the browser', start)}
      <RegistryValue Root="HKCU" Key="Software\\cryptoAnarchy" Name="desktop" Type="integer" Value="1" KeyPath="yes" />
    </Component>
    <StandardDirectory Id="DesktopFolder" />
    <!-- user 2026-12-17: "add the rad to PATH env" (the user's PATH; removed again on uninstall) -->
    <Component Id="RadPath" Directory="INSTALLFOLDER" Guid="{6B1F3C1E-5A0D-4C7B-9E2F-CA0A7E5D1A04}">
      <Environment Id="RadOnPath" Name="PATH" Value="[INSTALLFOLDER]radicle" Part="last" Action="set" System="no" Permanent="no" />
      <RegistryValue Root="HKCU" Key="Software\\cryptoAnarchy" Name="path" Type="integer" Value="1" KeyPath="yes" />
    </Component>

    <!-- user 2026-12-17: "once gathering the requirements is finished it does nothing": with no WixUI dialogs the
         install is silent, so it ends by starting cryptoAnarchy (the browser opens). Through explorer.exe and the
         Start menu shortcut: the node then runs in the person's own shell, not in msiexec's environment.
         Not on uninstall, not on a silent install (/qn: UILevel 2). -->
    <CustomAction Id="LaunchApp" Directory="INSTALLFOLDER" ExeCommand="${x('"[WindowsFolder]explorer.exe" "[MenuDir]cryptoAnarchy.lnk"')}" Execute="immediate" Impersonate="yes" Return="asyncNoWait" />
    <InstallExecuteSequence>
      <Custom Action="LaunchApp" After="InstallFinalize" Condition="${x('NOT (REMOVE~="ALL") AND UILevel > 2')}" />
    </InstallExecuteSequence>

    <Feature Id="Main" Title="cryptoAnarchy">
      <ComponentGroupRef Id="AppFiles" />
      <ComponentRef Id="MenuShortcuts" />
      <ComponentRef Id="DesktopShortcut" />
      <ComponentRef Id="RadPath" />
    </Feature>
  </Package>
</Wix>
`;
const wxsFile = path.join(os.tmpdir(), 'ca-msi', 'cryptoanarchy.wxs');
fs.writeFileSync(wxsFile, wxs);
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(wxsFile, path.join(OUT, 'cryptoanarchy.wxs'));
console.log(`[msi] ${wxsFile}`);
if (has('stage-only')) process.exit(0);

// ---- the MSI ----
const wix = [path.join(os.homedir(), '.dotnet', 'tools', 'wix.exe'), 'wix'].find(w => (w === 'wix' ? spawnSync('cmd.exe', ['/d', '/c', 'wix', '--version'], { encoding: 'utf8' }) : spawnSync(w, ['--version'], { encoding: 'utf8' })).status === 0);
if (!wix) {
  console.error('[msi] WiX v5 is missing — install it once (needs the .NET SDK):\n  dotnet tool install --global wix --version 5.0.2\nthen run this again (the stage and the .wxs are ready).');
  process.exit(3);
}
const msi = path.join(os.tmpdir(), 'ca-msi', file);
// (WiX v5's build does not run the ICE validation: that is `wix msi validate`)
const r = spawnSync(wix, ['build', wxsFile, '-arch', 'x64', '-d', `Stage=${STAGE}`, '-o', msi], { stdio: 'inherit' });
if (r.status !== 0) { console.error(`[msi] wix build failed (${r.status})`); process.exit(1); }
fs.copyFileSync(msi, path.join(OUT, file));
const size = fs.statSync(path.join(OUT, file)).size;
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(OUT, file))).digest('hex');
fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({ name: pkg.version, code, msi: msiVersion, mode: 'release', platform: 'windows', file, size, sha256, node: nodeV, rules: rulesStamp(JSON.parse(fs.readFileSync(path.join(ca, 'rules', 'economy.json'), 'utf8'))), demo: crypto.createHash('sha256').update(fs.readFileSync(path.join(ca, 'demo', 'demo-events.json'))).digest('hex') }, null, 1) + '\n');
console.log(`[msi] ${path.join(OUT, file)} (${(size / 1048576).toFixed(1)} MB, sha256 ${sha256.slice(0, 16)}…)\n      next: bash tools/windows/publish-msi.sh (dry run), then --apply`);
