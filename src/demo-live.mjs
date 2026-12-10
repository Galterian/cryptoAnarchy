// The demo sandbox on Radicle (user 2026-12-10: "Each state change, transaction, event … should have a corresponding
// commit in radicle" — chosen: commit + push each act). The sandbox's acts are kept in demo/sandbox-events.json (so a
// restart keeps what Radicle already has), and a few seconds after an act the people it touched are republished:
// tools/publish/demo-publish.mjs --only <them> --push, then `rad sync` to the seed. Only demo-<name> branches are ever
// written (never ledger/… or persons/…, never the core repo).
//   makeDemoPublisher({ root, file, log }) → async publish({ events, profiles, rules, key_seed, me, players }, handles) → { ok, out }
// The rad remote lives in WSL: on Windows the publisher runs there through wsl.exe (the repos are WSL folders).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const SEED = 'z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT';
const REPOS = ['HashGraph', 'Profiles', 'Goods', 'Services', 'Projects', 'Infrastructure', 'Industry'];

/** \\wsl.localhost\Ubuntu\home\x or //wsl$/Ubuntu/home/x → /home/x (null: not a WSL folder) */
export function wslPath(p) {
  const m = /^[\\/]{2}wsl(?:\.localhost|\$)[\\/][^\\/]+([\\/].*)?$/i.exec(String(p));
  return m ? (m[1] || '/').replace(/\\/g, '/') : null;
}

/** Can this node publish the demo? (the data repos are git clones with a rad remote) */
export function canPublishDemo(root) {
  try { return fs.readFileSync(path.join(root, 'cryptoAnarchy-HashGraph', '.git', 'config'), 'utf8').includes('[remote "rad"]'); } catch { return false; }
}

export function makeDemoPublisher({ root, file = path.join(root, 'cryptoAnarchy', 'demo', '.live-demo.json'), log = console.log, timeoutMs = 600_000 } = {}) {
  const onWindows = process.platform === 'win32';
  const linuxRoot = onWindows ? wslPath(root) : root;
  if (!linuxRoot) throw new Error(`the demo repos are not in WSL (${root}): cannot reach the rad remote`);
  const rel = path.relative(root, file).split(path.sep).join('/');
  return async function publish(demo, handles) {
    fs.writeFileSync(file, JSON.stringify(demo));
    const only = [...new Set(handles)].filter(h => /^[\w.-]+$/.test(h)).join(',');
    if (!only) return { ok: true, out: 'nothing to publish' };
    const script = [
      'set -e',
      'export PATH="$HOME/.radicle/bin:$PATH"',
      'export SSH_AUTH_SOCK="${SSH_AUTH_SOCK:-$HOME/.ssh/agent.sock}"',
      'NODE="$(command -v node || echo "$(ls -d "$HOME"/.nvm/versions/node/*/bin | tail -1)/node")"',
      `cd '${linuxRoot}/cryptoAnarchy'`,
      `"$NODE" tools/publish/demo-publish.mjs --demo '${rel.replace(/^cryptoAnarchy\//, '')}' --only '${only}' --push 2>&1 | tail -3`,
      ...REPOS.map(r => `(cd '${linuxRoot}/cryptoAnarchy-${r}' && rad sync --seed ${SEED} --replicas 1 >/dev/null 2>&1 || echo "rad sync ${r}: not synced")`),
    ].join('\n');
    const [cmd, args] = onWindows ? ['wsl.exe', ['-d', 'Ubuntu', '--', 'bash', '-c', script]] : ['bash', ['-c', script]];
    return new Promise((resolve) => {
      execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 << 20, windowsHide: true }, (err, stdout, stderr) => {
        const out = `${stdout || ''}${stderr || ''}`.trim();
        if (err) { log(`demo publish (${only}): FAILED ${err.message.split('\n')[0]}${out ? ` — ${out.slice(-300)}` : ''}`); resolve({ ok: false, out }); }
        else { log(`demo publish (${only}): ${out.split('\n').filter(l => /demo branches|not synced/.test(l)).join(' · ') || 'done'}`); resolve({ ok: true, out }); }
      });
    });
  };
}
