// A tiny test/simulation driver: persons with keys, a clock, and helpers that append signed events to each person's
// chain. Used by the oracles (tools/*-check.mjs) and tools/simulate.mjs. Not used by the running platform.
import crypto from 'node:crypto';
import { generateIdentity, identityFromSeed } from '../src/identity.mjs';
import { makeEvent, eventHash } from '../src/events.mjs';

// keySeed: people get stable keys (sha256 of keySeed:name) — the published demo keeps its branches across re-runs
export function createWorld({ start = '2027-01-04T09:00:00.000Z', keySeed = null } = {}) {
  let now = Date.parse(start);
  const events = [];
  const heads = new Map();      // author → last event
  const people = new Map();     // name → identity

  const person = (name) => {
    if (!people.has(name)) people.set(name, keySeed === null ? generateIdentity() : identityFromSeed(crypto.createHash('sha256').update(`${keySeed}:${name}`).digest()));
    return people.get(name);
  };
  const tick = (ms = 60_000) => { now += ms; return new Date(now).toISOString(); };
  const days = (d) => tick(d * 86_400_000);

  /** emit(name | identity, type, body, { other_parent, loc, author }) → the event (also its hash in ._h). */
  function emit(who, type, body = {}, { other_parent, loc, author, at } = {}) {
    const id = typeof who === 'string' ? person(who) : who;
    const a = author || id.id;
    const e = makeEvent({ type, body, author: a, signerIdentity: id, prev: heads.get(a) || null, other_parent, loc, at: at || tick(1000) });
    heads.set(a, e);
    events.push(e);
    Object.defineProperty(e, '_h', { value: eventHash(e), enumerable: false });
    return e;
  }
  return { person, emit, tick, days, events, heads, people, now: () => new Date(now).toISOString() };
}
