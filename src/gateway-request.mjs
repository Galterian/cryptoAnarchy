// The Resource Gateway's requests (src/gateway.mjs serves them, the ledger checks them inside the events that carry
// them). A request is a record an external system signs with its own ed25519 key under GW_DOMAIN — never a person's key
// (identity.mjs signRecord / verifyRecord: sign(domain + '\n' + canonicalJson(record without sig))):
//   { v: 1, op, system: 'z6Mk…' (its key), realm: 'chaosd6' (the kind of system), at, nonce, …the op's fields, sig }
//   pair       name, scopes?                     the person approves it once in their wallet → gateway_key
//   register   ref, kind, def_key, name, units, text?, category?, unit?, def_name?, anchor?: { hours, inputs?, evidence? },
//              holders?: 'realm'                → gsp_register { def, units, gateway: { req } }: a Good of that person
//                                               (holders 'realm': only people who paired a system of this realm hold it)
//   unregister ref                               → burn (while the person still holds all of it)
//   status     refs[]                            what the ledger says of each (registered, traded, owed, handed over …)
//   deliver    handover, payload                 the resource for whoever redeemed it → gw_handover delivered
//   inbox      —                                 the resources handed over to my person, not taken in yet
//   received   handover                          taken in → gw_handover received
// The ref is the system's own id of the resource (unique in its realm: one voucher per resource at a time); def_key
// names its kind of resource — every registration with the same key shares one definition and one gL value.
export const GW_DOMAIN = 'cryptoanarchy-gateway/1';
export const GW_SCOPES = ['register', 'trade', 'deliver'];
export const GW_OPS = ['pair', 'register', 'unregister', 'status', 'deliver', 'inbox', 'received'];
export const REALM_RE = /^[a-z][a-z0-9]{1,19}$/;      // no '_' or '-': it is part of the definition's id
export const DEF_KEY_RE = /^[a-z0-9][a-z0-9_]{1,35}$/;
export const REF_RE = /^[\x21-\x7e]{3,200}$/;          // printable, no spaces
export const GW_PAYLOAD_MAX = 12 * 1024;
const ID_RE = /^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$/;
const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(s) && !Number.isNaN(Date.parse(s));

/** The definition every registration of (realm, def_key) shares: good_gw_<realm>_<def_key> (≤ 60 after good_). */
export const gwDefId = (realm, key) => `good_gw_${realm}_${key}`;

/** '' or what is wrong with the envelope of a request (not its signature). */
export function requestProblem(req) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) return 'a signed request object';
  if (req.v !== 1) return 'v: 1';
  if (!GW_OPS.includes(req.op)) return `op: one of ${GW_OPS.join(', ')}`;
  if (!ID_RE.test(String(req.system))) return 'system: the system key’s id (z6Mk…)';
  if (!REALM_RE.test(String(req.realm))) return 'realm: a-z0-9, 2..20, a letter first (the kind of system, e.g. chaosd6)';
  if (!isIso(req.at)) return 'at: ISO time';
  if (typeof req.nonce !== 'string' || !/^[a-f0-9]{8,64}$/.test(req.nonce)) return 'nonce: hex';
  if (typeof req.sig !== 'string') return 'sig: the system’s signature';
  return '';
}

/** '' or what is wrong with a register request (the ledger's normal form). */
export function registerProblem(req) {
  const p = requestProblem(req);
  if (p) return p;
  if (req.op !== 'register') return 'op must be register';
  if (!REF_RE.test(String(req.ref))) return 'ref: the system’s id of the resource (3..200 printable, no spaces)';
  if (!DEF_KEY_RE.test(String(req.def_key))) return 'def_key: a-z0-9_ (2..36) — the kind of resource';
  if (!/^[a-z][a-z0-9_]{1,23}$/.test(String(req.kind))) return 'kind: a-z0-9_ (2..24), e.g. card, character';
  const name = String(req.name ?? '').trim();
  if (name.length < 2 || name.length > 120) return 'name: 2..120 characters';
  if (!Number.isInteger(req.units) || req.units < 1 || req.units > 100000) return 'units: 1 … 100000';
  if (req.text !== undefined && (typeof req.text !== 'string' || req.text.length > 2000)) return 'text: ≤ 2000 characters';
  for (const k of ['category', 'unit', 'def_name']) if (req[k] !== undefined && (typeof req[k] !== 'string' || req[k].length > 80)) return `${k}: ≤ 80 characters`;
  if (req.anchor !== undefined && (!req.anchor || typeof req.anchor !== 'object')) return 'anchor: { hours, inputs?, evidence? }';
  if (req.holders !== undefined && req.holders !== 'realm') return "holders: 'realm' (only people who paired a system of this realm hold it) or absent";
  return '';
}
