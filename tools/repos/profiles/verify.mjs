// cryptoAnarchy-Profiles: verify every persons/* and groups/* branch this clone (or a Radicle storage dir) carries.
//   node tools/verify.mjs [--dir <repo|rad storage>] [--json] [--list]
// Each branch's history is walked oldest → newest: every revision must be well formed, on its own branch, with a
// growing rev, signed by the person (or a device listed by the previous revision), or for a group by an admin of
// the previous revision. Two groups claiming one name: the earliest wins, the other is reported. Exit 1 on problems.
// --list prints the winning profile of each id (handle, region, rev, groups / members).
// Source: cryptoAnarchy/tools/repos/profiles/ (synced byte-for-byte by cryptoAnarchy/tools/repo-sync.mjs).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProfiles, GROUP_SCHEMA } from './lib/profiles.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(arg('dir', path.join(here, '..')));
const { profiles, problems } = loadProfiles(dir);
const persons = [...profiles.values()].filter(p => p.schema !== GROUP_SCHEMA), groups = [...profiles.values()].filter(p => p.schema === GROUP_SCHEMA);

// Consent: a group member counts only if the member's own profile names the group (no conscription).
const unconfirmed = [];
for (const g of groups) for (const m of g.members) if (profiles.has(m.id) && !(profiles.get(m.id).groups || []).includes(g.id)) unconfirmed.push(`${g.id}: ${m.id.slice(0, 16)}… has not confirmed membership`);

if (process.argv.includes('--json')) console.log(JSON.stringify({ dir, persons: persons.length, groups: groups.length, problems, unconfirmed, profiles: process.argv.includes('--list') ? [...profiles.values()] : undefined }, null, 1));
else {
  if (process.argv.includes('--list')) {
    for (const p of persons) console.log(`person ${p.id}  ${p.handle}  ${p.region || ''}  rev ${p.rev}${p.groups?.length ? '  groups ' + p.groups.join(',') : ''}`);
    for (const g of groups) console.log(`group  ${g.id}  ${g.kind}  ${g.region || ''}  rev ${g.rev}  ${g.members.length} members`);
  }
  for (const p of problems) console.log(`FAIL ${p.ns ? p.ns.slice(0, 12) + '…/' : ''}${p.branch}: ${p.why}`);
  for (const u of unconfirmed) console.log(`note ${u}`);
  console.log(problems.length ? `${problems.length} profile problems` : `Profiles ok: ${persons.length} persons, ${groups.length} groups`);
}
process.exit(problems.length ? 1 : 0);
