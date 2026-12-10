// Radicle transport for the data repos (Profiles, HashGraph, data repos). Rules carried over from chaosD6
// (memory project_radicle_p2p_fix.md / project_oci_seed.md):
//   * every `rad sync` names the seed: --seed <OCI NID> --replicas 1 (else rad dials public routing-table seeds,
//     which then fetch our repos — the 2026-11-18 privacy leak);
//   * git-remote-rad needs the Radicle key in an ssh-agent: SSH_AUTH_SOCK=~/.ssh/agent.sock;
//   * pushes are fast-forward only; a non-fast-forward means someone else moved the branch → fetch and retry.
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const ENV = globalThis.__caEnv ?? process.env;
export const OCI_SEED = ENV.CA_SEED_NID || 'z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT';
export const OCI_ADDR = ENV.CA_SEED_ADDR || '92-5-138-121.sslip.io:8776';
export const OCI_HTTPD = ENV.CA_SEED_HTTPD || 'https://92-5-138-121.sslip.io';

function radEnv() {
  const home = os.homedir();
  const sock = ENV.SSH_AUTH_SOCK || path.join(home, '.ssh', 'agent.sock');
  return { ...process.env, PATH: `${path.join(home, '.radicle', 'bin')}${path.delimiter}${process.env.PATH}`, ...(fs.existsSync(sock) ? { SSH_AUTH_SOCK: sock } : {}) };
}
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, env: radEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();
const tryRun = (cmd, args, cwd) => { try { return { ok: true, out: run(cmd, args, cwd) }; } catch (e) { return { ok: false, out: String(e.stderr || e.message).trim() }; } };

export const radAvailable = () => tryRun('rad', ['--version']).ok;
export const ridOf = (dir) => { const r = tryRun('rad', ['inspect', '--rid'], dir); return r.ok ? r.out.split('\n').pop().trim() : ''; };
const seedArgs = () => ['--seed', OCI_SEED, '--replicas', '1'];

/** Pull everyone's branches the seed has for this repo (into refs/remotes/<peer>/… and Radicle storage). */
export function fetch(dir) {
  const r = tryRun('rad', ['sync', '--fetch', ...seedArgs()], dir);
  tryRun('git', ['fetch', '--all', '--quiet'], dir);
  return r;
}

/** Push branches (own namespace) and announce to the seed. */
export function publish(dir, branches) {
  const results = [];
  // to the rad:// URL itself: a `rad` remote may carry more push URLs (a GitHub mirror), which would ask for GitHub logins
  const got = tryRun('git', ['remote', 'get-url', '--push', '--all', 'rad'], dir);
  const url = got.ok ? got.out.split('\n').map(s => s.trim()).find(u => u.startsWith('rad://')) : null;
  if (!url) return { results: branches.map(b => ({ branch: b, ok: false, out: 'no rad:// URL on the rad remote' })), announce: { ok: false, out: 'not pushed' } };
  for (const b of branches) results.push({ branch: b, ...tryRun('git', ['push', url, `refs/heads/${b}:refs/heads/${b}`], dir) });
  const ann = tryRun('rad', ['sync', '--announce', ...seedArgs()], dir);
  return { results, announce: ann };
}

/** Radicle storage dir of a repo (holds every peer namespace: refs/namespaces/<nid>/…), or ''. RAD_HOME: the phone's
 *  own node (<filesDir>/.radicle), whose storage holds only the namespaces it follows. */
export function storageDir(rid) {
  const id = String(rid).replace(/^rad:/, '');
  const d = path.join(ENV.RAD_HOME || path.join(os.homedir(), '.radicle'), 'storage', id);
  return fs.existsSync(d) ? d : '';
}
