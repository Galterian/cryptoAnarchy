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
// identity (Start menu → "cryptoAnarchy - Radicle identity": `rad auth`, the person's own key, kept by Radicle) the
// local radicle-node is started too and the node drives it with the bundled rad.exe (CA_RAD_BIN), not through WSL.
// Started again while it runs: only the browser opens. Closing its (minimized) window stops the node.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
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
// CA_NO_BROWSER=1: no browser (a test run)
const open = () => process.env.CA_NO_BROWSER || spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
const up = async () => { try { return (await fetch(`${url}api/version`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };

if (await up()) { console.log(`[windows] cryptoAnarchy already runs on ${url}: opening it`); open(); process.exit(0); }

// the local Radicle node, when this person has a Radicle identity (never made here: `rad auth` is theirs to run)
const radHome = process.env.RAD_HOME || path.join(os.homedir(), '.radicle');
if (process.env.CA_RAD_BIN && fs.existsSync(path.join(radHome, 'keys', 'radicle.pub'))) {
  execFile(path.join(radBin, 'rad.exe'), ['node', 'start'], { windowsHide: true, timeout: 60_000 }, (err, out, errOut) =>
    console.log(`[windows] radicle-node: ${err ? `not started (${String(errOut || err.message).trim().split('\n').pop()})` : String(out).trim().split('\n').pop() || 'started'}`));
} else if (process.env.CA_RAD_BIN) {
  console.log('[windows] no Radicle identity yet: Start menu → "cryptoAnarchy - Radicle identity" makes one (rad auth); until then the node runs without Radicle');
}

const demo = here('./cryptoAnarchy/demo/demo-events.json');
process.argv = [process.argv[0], here('./cryptoAnarchy/bin/ca.mjs'), 'serve', '--port', port, ...(fs.existsSync(demo) ? ['--demo', demo] : [])];
console.log(`[windows] node ${process.version}, home ${process.env.CA_HOME}${process.env.CA_RAD_BIN ? `, Radicle ${radBin}` : ', no Radicle'} — close this window to stop cryptoAnarchy`);
(async () => { for (let i = 0; i < 120; i++) { if (await up()) { open(); return; } await new Promise(r => setTimeout(r, 1000)); } })();
await import('./cryptoAnarchy/bin/ca.mjs');
