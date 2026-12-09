// cryptoAnarchy-Profiles (template: chaosD6 profile.mjs + profile-radicle.mjs + profile-auth.mjs).
//
//   branch persons/<z6Mk…>   orphan, one file: profile.json   (ca.profile/1)  — one person
//   branch groups/<slug>     orphan, one file: profile.json   (ca.group/1)    — a group / syndicate / cooperative
//
// chaosD6 kept a team on teams/<Team> and approved devices into `owners`; here the person key IS the branch name,
// so there is nothing to squat. Every profile is signed (domain cryptoanarchy-profile/1) by the person key or by a
// device listed in the previous revision; a group by one of its admins. Higher `rev` wins; equal rev → later
// updated_at → hash (chaosD6 mergeProfiles: higher rev wins, then updated_at).
import { signRecord, verifyRecord, ID_RE, slug, slugKey } from './identity.mjs';
import { hashOf } from './canonical.mjs';
import { commitFiles, listRefs, readTree, historyOf } from './gitstore.mjs';

export const DOMAIN = 'cryptoanarchy-profile/1';
export const PERSON_SCHEMA = 'ca.profile/1', GROUP_SCHEMA = 'ca.group/1';
export const GROUP_KINDS = ['syndicate', 'cooperative', 'family', 'project', 'community', 'company'];
export const MAX_PROFILE_BYTES = 64 * 1024;

export const personBranch = (id) => `persons/${id}`;
export const groupBranch = (s) => `groups/${slugKey(s)}`;
export const groupId = (name) => `group:${slugKey(name)}`;

export function personProblem(p) {
  if (!p || p.schema !== PERSON_SCHEMA) return `schema must be ${PERSON_SCHEMA}`;
  if (!ID_RE.test(String(p.id))) return 'bad id';
  if (!Number.isInteger(p.rev) || p.rev < 1) return 'bad rev';
  if (typeof p.handle !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{1,31}$/.test(p.handle)) return 'handle: 2–32 letters, digits, _ . -';
  if (p.region !== undefined && !/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(String(p.region))) return 'bad region (ISO 3166-2, e.g. BG-22)';
  if (p.home !== undefined && !(Number.isFinite(p.home?.lat) && Number.isFinite(p.home?.lon))) return 'bad home';
  if (!Array.isArray(p.devices) || !p.devices.every(d => ID_RE.test(String(d?.id)))) return 'bad devices';
  if (p.offers_services !== undefined && !Array.isArray(p.offers_services)) return 'bad offers_services';
  if (p.groups !== undefined && !Array.isArray(p.groups)) return 'bad groups';
  // about me, all optional (user 2026-12-09: "include in your profile: age, gender, interests, strong expertise"): the
  // birth year (an age goes stale), free-text gender, and short tag lists that match the community obligations
  if (p.birth_year !== undefined && !(Number.isInteger(p.birth_year) && p.birth_year >= 1900 && p.birth_year <= 2100)) return 'birth_year: 1900..2100';
  if (p.gender !== undefined && !(typeof p.gender === 'string' && p.gender.length <= 32)) return 'gender: text up to 32';
  for (const k of ['interests', 'expertise']) if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].length <= 20 && p[k].every(x => typeof x === 'string' && x.length >= 1 && x.length <= 40))) return `${k}: up to 20 words of 1..40`;
  if (Buffer.byteLength(JSON.stringify(p)) > MAX_PROFILE_BYTES) return 'profile too big';
  return '';
}

export function groupProblem(g) {
  if (!g || g.schema !== GROUP_SCHEMA) return `schema must be ${GROUP_SCHEMA}`;
  if (!/^group:[a-z0-9][a-z0-9-]{0,39}$/.test(String(g.id))) return 'bad id';
  if (g.id !== groupId(g.name)) return 'id must be group:<slug of name>';
  if (!GROUP_KINDS.includes(g.kind)) return `kind must be one of ${GROUP_KINDS.join(', ')}`;
  if (!Number.isInteger(g.rev) || g.rev < 1) return 'bad rev';
  if (!Array.isArray(g.members) || !g.members.length) return 'a group needs members';
  if (!g.members.every(m => ID_RE.test(String(m?.id)) && ['admin', 'member'].includes(m.role) && (m.weight === undefined || (Number.isFinite(m.weight) && m.weight > 0)))) return 'bad members';
  if (!g.members.some(m => m.role === 'admin')) return 'a group needs an admin';
  if (Buffer.byteLength(JSON.stringify(g)) > MAX_PROFILE_BYTES) return 'profile too big';
  return '';
}

/** A new person profile, signed. */
export function newPerson(identity, { handle, display_name = '', region, home, bio = '', offers_services = [], birth_year, gender, interests, expertise, at = new Date().toISOString() }) {
  const p = { schema: PERSON_SCHEMA, id: identity.id, rev: 1, handle, display_name, ...(region ? { region } : {}), ...(home ? { home } : {}), bio, offers_services,
    ...(birth_year !== undefined ? { birth_year } : {}), ...(gender !== undefined ? { gender } : {}), ...(interests ? { interests } : {}), ...(expertise ? { expertise } : {}), groups: [], devices: [], created_at: at, updated_at: at };
  const why = personProblem(p);
  if (why) throw new Error(why);
  return signRecord(DOMAIN, { ...p, signer: identity.id }, identity.privateKeyPem);
}

/** Next revision of `prev` with `patch`, signed by `identity` (the person or one of its devices). */
export function updatePerson(prev, patch, identity, at = new Date().toISOString()) {
  const { sig, signer, ...base } = prev;
  const p = { ...base, ...patch, id: prev.id, schema: PERSON_SCHEMA, rev: prev.rev + 1, created_at: prev.created_at, updated_at: at };
  const why = personProblem(p);
  if (why) throw new Error(why);
  return signRecord(DOMAIN, { ...p, signer: identity.id }, identity.privateKeyPem);
}

export function newGroup(identity, { name, kind = 'cooperative', region, purpose = '', members = [], decision = 'rating-weighted', at = new Date().toISOString() }) {
  const g = { schema: GROUP_SCHEMA, id: groupId(name), name: slug(name) || name, kind, rev: 1, ...(region ? { region } : {}), purpose, decision,
    members: [{ id: identity.id, role: 'admin', weight: 1 }, ...members.filter(m => m.id !== identity.id)], created_at: at, updated_at: at };
  const why = groupProblem(g);
  if (why) throw new Error(why);
  return signRecord(DOMAIN, { ...g, signer: identity.id }, identity.privateKeyPem);
}

export function updateGroup(prev, patch, identity, at = new Date().toISOString()) {
  const { sig, signer, ...base } = prev;
  const g = { ...base, ...patch, id: prev.id, name: prev.name, schema: GROUP_SCHEMA, rev: prev.rev + 1, created_at: prev.created_at, updated_at: at };
  const why = groupProblem(g);
  if (why) throw new Error(why);
  return signRecord(DOMAIN, { ...g, signer: identity.id }, identity.privateKeyPem);
}

/**
 * '' when `next` is a valid successor of `prev` (null for rev 1).
 * person: signed by the person, or a device listed in prev.   group: signed by an admin of prev (rev 1: the founder).
 */
export function verifyProfile(next, prev = null) {
  const isGroup = next?.schema === GROUP_SCHEMA;
  const why = isGroup ? groupProblem(next) : personProblem(next);
  if (why) return why;
  if (prev && prev.id !== next.id) return 'id changed';
  if (prev && next.rev <= prev.rev) return 'rev must grow';
  const signer = next.signer;
  if (!ID_RE.test(String(signer))) return 'missing signer';
  // Without a verified predecessor only the key itself may sign (a self-declared device list proves nothing).
  let allowed;
  if (isGroup) allowed = (prev || next).members.filter(m => m.role === 'admin').map(m => m.id);
  else allowed = [next.id, ...(prev ? (prev.devices || []).map(d => d.id) : [])];
  if (!allowed.includes(signer)) return isGroup ? 'signer is not an admin of the group' : 'signer is not the person or one of its devices';
  if (!verifyRecord(DOMAIN, next, signer)) return 'bad signature';
  return '';
}

/** Pick the winner of two copies of one profile (both already verified). */
export function newerProfile(a, b) {
  if (!a) return b;
  if (!b) return a;
  const d = (b.rev - a.rev) || (b.updated_at > a.updated_at ? 1 : b.updated_at < a.updated_at ? -1 : 0) || (hashOf(b) > hashOf(a) ? 1 : -1);
  return d > 0 ? b : a;
}

// ---- git store --------------------------------------------------------------------------------------------
export function saveProfile(dir, profile) {
  const branch = profile.schema === GROUP_SCHEMA ? groupBranch(profile.name) : personBranch(profile.id);
  return commitFiles(dir, branch, { 'profile.json': JSON.stringify(profile, null, 1) + '\n' }, {
    message: `profile ${profile.id} rev ${profile.rev}`, name: String(profile.signer).slice(0, 16), email: `${profile.signer}@profiles.cryptoanarchy`, date: profile.updated_at,
  });
}

/**
 * All profiles from every persons/* and groups/* branch (heads, remotes, Radicle namespaces), verified.
 * Each branch's history is walked oldest → newest and every revision is checked against its predecessor, so a
 * device signature only counts once a revision signed by the person listed that device.
 * Two different groups claiming one name (two namespaces): the earliest rev 1 (created_at, then hash) wins.
 * → { profiles: Map id → profile, problems: [{ branch, ns, why }] }
 */
export function loadProfiles(dir) {
  const profiles = new Map(), founders = new Map(), problems = [];
  for (const prefix of ['persons/', 'groups/']) {
    for (const r of listRefs(dir, prefix)) {
      let prev = null, bad = '';
      for (const commit of historyOf(dir, r.oid, 'profile.json')) {
        const buf = readTree(dir, commit, 'profile.json').get('profile.json');
        let prof;
        try { prof = JSON.parse(buf.toString('utf8')); } catch { bad = `bad JSON in ${commit.slice(0, 8)}`; break; }
        const expect = prefix === 'persons/' ? personBranch(prof.id) : groupBranch(prof.name || '');
        if (r.branch !== expect) { bad = `profile ${prof.id} on the wrong branch`; break; }
        const why = verifyProfile(prof, prev);
        if (why) { bad = `rev ${prof.rev}: ${why}`; break; }
        prev = prof;
      }
      if (bad) problems.push({ branch: r.branch, ns: r.namespace, why: bad });
      if (!prev) continue;
      if (prev.schema === GROUP_SCHEMA) {
        const first = readFirst(dir, r.oid);
        const f = founders.get(prev.id);
        const key = `${first?.created_at}|${hashOf(first || {})}`;
        if (f && f.key !== key) {
          if (f.key < key) { problems.push({ branch: r.branch, ns: r.namespace, why: `group name ${prev.id} already claimed` }); continue; }
          problems.push({ branch: f.branch, ns: f.ns, why: `group name ${prev.id} already claimed` });
          profiles.delete(prev.id);
        }
        founders.set(prev.id, { key, branch: r.branch, ns: r.namespace });
      }
      profiles.set(prev.id, newerProfile(profiles.get(prev.id) || null, prev));
    }
  }
  return { profiles, problems };
}

function readFirst(dir, oid) {
  const [c] = historyOf(dir, oid, 'profile.json');
  const b = c && readTree(dir, c, 'profile.json').get('profile.json');
  return b ? JSON.parse(b.toString('utf8')) : null;
}
