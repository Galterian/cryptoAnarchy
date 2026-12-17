// The Windows app's entry point (user 2026-12-15: "prepare an MSI so we may add to the webpage the windows installation
// package of cryptoAnarchy"). The MSI (tools/windows/build-msi.mjs) installs, per user, into
// %LOCALAPPDATA%\Programs\cryptoAnarchy:
//   node\node.exe                          the Node.js runtime
//   radicle\{rad,radicle-node,git-remote-rad}.exe   Radicle, built for Windows (heartwood, x86_64-pc-windows-gnu)
//   app\desktop-entry.mjs                  this file; the Start menu shortcut runs `node\node.exe app\desktop-entry.mjs`
//   app\cryptoAnarchy\{bin,src,web,rules,demo,node_modules?,build.json}  and app\cryptoAnarchy-<kind>\ (the defs)
// It is the phone's start (tools/android/mobile-entry.mjs) on a desktop: the node's home — identity.pem, the sandbox —
// is %LOCALAPPDATA%\cryptoAnarchy\home (kept across updates and uninstalls), `ca serve` runs the demo HashGraph on
// http://127.0.0.1:7457 and the browser opens it; the first start's profile screen onboards the person. With a Radicle
// identity the local radicle-node is started too and the node drives it with the bundled rad.exe (CA_RAD_BIN), not
// through WSL; without one the start asks (Yes → `desktop-entry.mjs --rad-setup` in its own window: `rad auth`, the
// person's own key, kept by Radicle, then the node; the Start menu "cryptoAnarchy - Radicle identity" runs the same).
// Started again while it runs: only the browser opens. Closing its (minimized) window stops the node.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const install = here('..');
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
process.env.CA_HOME ||= path.join(local, 'cryptoAnarchy', 'home');
fs.mkdirSync(process.env.CA_HOME, { recursive: true });
// the demo's sandbox (my acts in the demo) lives in the home, not in the install folder an update replaces
process.env.CA_SANDBOX_FILE ||= path.join(process.env.CA_HOME, 'sandbox-events.json');
const radBin = path.join(install, 'radicle');
if (fs.existsSync(path.join(radBin, 'rad.exe'))) {
  process.env.CA_RAD_BIN ||= radBin;
  process.env.PATH = `${radBin}${path.delimiter}${process.env.PATH || ''}`;
}
const port = process.env.CA_PORT || '7457', url = `http://127.0.0.1:${port}/`;
// CA_NO_BROWSER=1: no browser and no Radicle question (a test run)
const open = () => process.env.CA_NO_BROWSER || spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
const up = async () => { try { return (await fetch(`${url}api/version`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };

// ---- the local Radicle node (user 2026-12-17: "I want the start to ask me to start the rad node") ----
const rad = path.join(radBin, 'rad.exe');
const radHome = process.env.RAD_HOME || path.join(os.homedir(), '.radicle');
const hasIdentity = () => fs.existsSync(path.join(radHome, 'keys', 'radicle.pub'));
const radNid = () => new Promise(r => execFile(rad, ['node', 'status', '--only', 'nid'], { windowsHide: true, timeout: 20_000, encoding: 'utf8' },
  (err, out) => r(!err && /^z6Mk\w+$/.test(String(out).trim()) ? String(out).trim() : null)));
// `rad node start` detached, its output ignored: radicle-node inherits rad's handles, so whoever reads rad's output
// waits for ever (rad itself is done in ~2 s). The node keeps running when this window closes (a Radicle peer).
async function startRad(log) {
  if (await radNid()) return log('[windows] radicle-node already runs');
  spawn(rad, ['node', 'start'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const nid = await radNid();
    if (nid) return log(`[windows] radicle-node runs: ${nid} — cryptoAnarchy uses it within a minute`);
  }
  log(`[windows] !! radicle-node did not start (${path.join(radHome, 'node', 'node.log')}); with a passphrase on the key set RAD_PASSPHRASE, or run: rad node start`);
}
// a Yes/No box (the start window is minimized, so no console question)
const ask = (text) => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  'Add-Type -AssemblyName System.Windows.Forms; $o = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; ' +
  "exit [int]([System.Windows.Forms.MessageBox]::Show($o, $env:CA_ASK, 'cryptoAnarchy', 'YesNo', 'Question') -eq 'Yes')"],
  { windowsHide: true, env: { ...process.env, CA_ASK: text } }, (err) => r(err?.code === 1)));
// the setup in its own (visible) console: desktop-entry.mjs --rad-setup — the Start menu "cryptoAnarchy - Radicle
// identity" too. `rad auth` (the person's own key, kept by Radicle in %USERPROFILE%\.radicle) and the node started
const setupWindow = () => spawn('cmd.exe', ['/d', '/s', '/c', `"start "cryptoAnarchy - Radicle" "${process.execPath}" "${here('./desktop-entry.mjs')}" --rad-setup"`],
  { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();

if (process.argv.includes('--rad-setup')) {
  const { createInterface } = await import('node:readline/promises');
  // after rad auth: a readline open while it runs would take its keystrokes
  const enter = (q) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); return rl.question(q).finally(() => rl.close()); };
  if (!hasIdentity()) {
    console.log('cryptoAnarchy - Radicle identity\n\n`rad auth` makes your own Radicle key on this computer (in %USERPROFILE%\\.radicle).\n' +
      'It asks for an alias (your name on Radicle) and a passphrase. Leave the passphrase empty and the Radicle node\n' +
      'starts with cryptoAnarchy by itself; with a passphrase it must be given each start (RAD_PASSPHRASE).\n');
    const r = spawnSync(rad, ['auth'], { stdio: 'inherit' });
    if (r.status !== 0 || !hasIdentity()) { await enter('\nNo Radicle identity was made. Enter closes this window.'); process.exit(1); }
  }
  console.log(`\nRadicle identity: ${fs.readFileSync(path.join(radHome, 'keys', 'radicle.pub'), 'utf8').trim()}\nstarting the Radicle node…`);
  await startRad(console.log);
  await enter('\n`rad` is on your PATH (a new terminal) for your own use. Enter closes this window.');
  process.exit(0);
}

if (await up()) { console.log(`[windows] cryptoAnarchy already runs on ${url}: opening it`); open(); process.exit(0); }

if (fs.existsSync(rad) && hasIdentity()) startRad(console.log);
else if (fs.existsSync(rad)) {
  console.log('[windows] no Radicle identity yet: until one is made (rad auth) the node runs without Radicle');
  if (!process.env.CA_NO_BROWSER) ask('cryptoAnarchy runs without Radicle: this computer has no Radicle identity yet.\n\n' +
    'Make your own Radicle identity now (rad auth) and start the Radicle node?\n\n(Later: Start menu → "cryptoAnarchy - Radicle identity")')
    .then(yes => { if (yes) { console.log('[windows] the Radicle setup opens in its own window'); setupWindow(); } });
}

const demo = here('./cryptoAnarchy/demo/demo-events.json');
process.argv = [process.argv[0], here('./cryptoAnarchy/bin/ca.mjs'), 'serve', '--port', port, ...(fs.existsSync(demo) ? ['--demo', demo] : [])];
console.log(`[windows] node ${process.version}, home ${process.env.CA_HOME}${process.env.CA_RAD_BIN ? `, Radicle ${radBin}` : ', no Radicle'} — close this window to stop cryptoAnarchy`);
(async () => { for (let i = 0; i < 120; i++) { if (await up()) { open(); return; } await new Promise(r => setTimeout(r, 1000)); } })();
await import('./cryptoAnarchy/bin/ca.mjs');
