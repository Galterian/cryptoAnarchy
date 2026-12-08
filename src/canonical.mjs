// Canonical JSON + content hashes (same rule as chaosD6 defs-repo.mjs / dragon-stash.mjs canon):
// keys sorted, no whitespace, undefined dropped. Reformatting a file keeps its hash; changing a value makes a new one.
import crypto from 'node:crypto';

export function canonicalJson(x) {
  if (Array.isArray(x)) return `[${x.map(v => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  if (x && typeof x === 'object') {
    return `{${Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson(x[k])}`).join(',')}}`;
  }
  if (typeof x === 'number' && !Number.isFinite(x)) throw new Error('non-finite number in canonical JSON');
  return JSON.stringify(x);
}

export const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
export const hashOf = (obj) => sha256Hex(canonicalJson(obj));

/** Deep copy for plain JSON data (Node 16 has no structuredClone on every build we target). */
export const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
