// HashGraph events: every activity of a person (or a group, signed by one of its members) is one signed event.
// Events are self-authenticating, so any Radicle namespace / any peer may carry copies — every reader re-verifies.
//
//   { schema: 'ca.event/1', type, author, signer?, seq, self_parent, other_parent?, at, loc?, body, sig }
//   author       z6Mk… person id, or 'group:<slug>' for a group ledger (then signer must be a member)
//   seq          1, 2, 3 … per author;  self_parent = hash of the author's previous event (null for seq 1)
//   other_parent hash of the event this one answers (an accept answers an offer, a vote a proposal …)
//   at           ISO-8601 UTC with milliseconds;  loc = { lat, lon, region } (region = ISO 3166-2 like "BG-22")
//   hash         sha256(canonicalJson(event without sig)) — the event id
//
// Two different events with the same (author, seq) are an equivocation (a fork of the author's own history = a
// double-spend attempt): the ledger drops both and everything after them, and the author's rating is hit.
import { canonicalJson, sha256Hex } from './canonical.mjs';
import { signRecord, verifyRecord, ID_RE } from './identity.mjs';

export const SCHEMA = 'ca.event/1';
export const DOMAIN = 'cryptoanarchy-event/1';
export const GROUP_RE = /^group:[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_EVENT_BYTES = 16 * 1024;

// type → required body fields (types the ledger understands; anything else is rejected, not ignored).
export const EVENT_TYPES = {
  person_join: [],                       // ask for the start pack (paid once vouches_required vouches arrived)
  vouch: ['person'],                     // "I know this is a real, single person" — voucher's rating is at stake
  gsp_register: ['def', 'units'],        // a holding of a Good / Service / Promise / Infrastructure / Industry / Project def
  attest: ['holding'],                   // "this new Good really exists" — needed before the pool mints its value
  offer: ['holding', 'units'],           // offer `units` of my holding; barter: want [{ def, units }] per unit, or price 0 = give away;
                                         // per = bundle size the want is asked for (default 1);
                                         // price = reference value in gL (paid only under settlement 'lions'), optional
                                         // want: [{ def, units }] per unit = barter (paid in other GSP, Prezi "atomic swap")
  accept: ['offer', 'units'],            // buy from an offer (other_parent = the offer hash); give: [{ holding, units }] for barter
  offer_withdraw: ['offer'],             // the seller closes an open offer: its units are free again
  wish: ['def', 'units'],                // wish list entry (Prezi): what I want, max_price; units 0 removes it
  transfer: ['to', 'amount'],            // gift / plain payment in Lions (settlement 'lions' only)
  give: ['holding', 'units', 'to'],      // give vouchers away: to a person, a group or a pool (infrastructure participation …)
  ring: ['legs'],                        // multi-party barter: legs [{ from, to, holding, units }], everyone gives and receives
  ring_sign: ['ring'],
  swap: ['give', 'want'],
  station_ack: [],                        // body.swap or body.redeem: a station runs a waiting swap / hands out a pick-up
  redeem: ['holding', 'units'],
  pickup: ['holding', 'units', 'station'],
  produce: ['def', 'units', 'inputs'],     // make a new good / project / compound out of vouchers I hold: the inputs are burned into it, traced
  move: ['holding'],                       // I carry a good from one place to another (the event's loc is where it is now) // take a Good home from a station's shelf and keep it: the voucher stays mine (re-trade it later)
  courier: ['delivery', 'status'],         // a courier (or the receiver) updates a delivery owed after an online swap: picked_up | delivered            // the good is taken out (pick-up at a station) or consumed, the service received: burned
  station_stock: ['holding', 'units'],     // a station: units of a Good physically put in (+) or taken out (−) of it                   // a giver of a ring agrees (other_parent = the ring); the last signature executes it
  burn: ['holding', 'units'],            // consume / destroy a GSP
  exit: ['amount'],                      // move value out of the system (counts as burning a long-lifespan GSP)
  promise_fulfil: ['holding'],           // the promised Good/Service was delivered to every holder
  rate: ['trade', 'stars'],              // counterparty feedback after a trade (1..5), once per trade per side
  proposal: ['kind'],                    // pool spend / rule change / project funding / militia mandate …
  project_plan: ['project', 'steps'],     // a project's lead signs its plan: steps [text], needs [{ what, kind, why }], goal (again = revised)
  project_step: ['project', 'step', 'status'], // the lead marks a step of the plan: todo | in_progress | done, with a note
  gsp_create: ['gsp', 'kind', 'title'],  // a new GSP (Goods / Service / Project) its creator starts: draft → preparation → started → finished
  gsp_invite: ['gsp', 'person'],         // the creator adds a person as pending
  gsp_join: ['gsp'],                     // a pending person accepts (decline: true = no); or one who meets an open GSP's requirements joins
  gsp_phase: ['gsp', 'phase'],           // the creator moves it on: preparation (its branch; open: requirements) | started | finished
  priority: ['target', 'value'],         // my priority symbols (0..5; 5 = first) on a group, a direction, a generic GSP, a definition or a GSP
  gsp_note: ['text'],                    // a permanent chat note, public on the ledger: to a GSP's people (gsp) or to a person (to)
  vote: ['proposal', 'value'],           // −6..+6, weighted by voting power
  dispute: ['about', 'claim'],           // open a dispute about an event (resolved by elected dispute officers)
  resolve: ['dispute', 'verdict'],       // a dispute officer's verdict
  gateway_key: ['system'],               // pair an external system's key (Resource Gateway): name, realm, scopes; revoke: true unpairs it
  gw_handover: ['handover', 'status'],   // a redeemed gateway resource: delivered (its issuer's system) | received (the redeemer's system)
  person_leave: [],                      // delete the user (debts are charged back to direct sellers)
};

export const eventHash = (e) => { const { sig, ...rest } = e; return sha256Hex(canonicalJson(rest)); };

const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(s) && !Number.isNaN(Date.parse(s));

/** Structural problems of an event ('' when fine). Does not check the signature. */
export function eventProblem(e) {
  if (!e || typeof e !== 'object') return 'not an object';
  if (e.schema !== SCHEMA) return `schema must be ${SCHEMA}`;
  if (!Object.prototype.hasOwnProperty.call(EVENT_TYPES, e.type)) return `unknown type ${e.type}`;
  if (!ID_RE.test(String(e.author)) && !GROUP_RE.test(String(e.author))) return 'bad author';
  if (GROUP_RE.test(String(e.author)) && !ID_RE.test(String(e.signer))) return 'group events need a member signer';
  if (e.signer !== undefined && !ID_RE.test(String(e.signer))) return 'bad signer';
  if (!Number.isInteger(e.seq) || e.seq < 1) return 'bad seq';
  if (e.seq === 1 ? e.self_parent !== null : !/^[a-f0-9]{64}$/.test(String(e.self_parent))) return 'bad self_parent';
  if (e.other_parent !== undefined && e.other_parent !== null && !/^[a-f0-9]{64}$/.test(String(e.other_parent))) return 'bad other_parent';
  if (!isIso(e.at)) return 'bad at';
  if (e.loc !== undefined) {
    const { lat, lon, region } = e.loc || {};
    if (!(Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180)) return 'bad loc';
    if (region !== undefined && !/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(String(region))) return 'bad loc.region';
  }
  if (!e.body || typeof e.body !== 'object' || Array.isArray(e.body)) return 'bad body';
  for (const k of EVENT_TYPES[e.type]) if (e.body[k] === undefined) return `body.${k} missing`;
  if (Buffer.byteLength(canonicalJson(e)) > MAX_EVENT_BYTES) return 'event too big';
  return '';
}

/** Build + sign the next event of `author`. prev = the author's previous event (or null). */
export function makeEvent({ type, body = {}, author, signerIdentity, prev = null, other_parent, at = new Date().toISOString(), loc }) {
  const e = {
    schema: SCHEMA, type, author: author || signerIdentity.id,
    ...(author && author !== signerIdentity.id ? { signer: signerIdentity.id } : {}),
    seq: prev ? prev.seq + 1 : 1, self_parent: prev ? eventHash(prev) : null,
    ...(other_parent ? { other_parent } : {}), at, ...(loc ? { loc } : {}), body,
  };
  const p = eventProblem({ ...e, sig: 'x' });
  if (p) throw new Error(`makeEvent: ${p}`);
  return signRecord(DOMAIN, e, signerIdentity.privateKeyPem);
}

/** '' when the event is well formed and signed by its author (or, for a group, by `isMember(group, signer)`). */
export function verifyEvent(e, { isMember = () => false, isDevice = () => false } = {}) {
  const p = eventProblem(e);
  if (p) return p;
  const signer = e.signer || e.author;
  if (GROUP_RE.test(e.author) && !isMember(e.author, signer, e)) return 'signer is not a member of the group';
  if (ID_RE.test(e.author) && e.signer && e.signer !== e.author && !isDevice(e.author, e.signer, e)) return 'signer is not a device of the author';
  if (!verifyRecord(DOMAIN, e, signer)) return 'bad signature';
  return '';
}

/** The deterministic total order every peer uses: time, then author, then hash. */
export const compareEvents = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
  || (a.author < b.author ? -1 : a.author > b.author ? 1 : 0)
  || (a.seq - b.seq)
  || (a._hash < b._hash ? -1 : a._hash > b._hash ? 1 : 0);
