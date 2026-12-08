// cryptoAnarchy-HashGraph storage (template: chaosD6 radicle-adapter pushDimension + Doors, one writer per file).
//
//   branch  ledger/persons/<z6Mk…>        one per person   (Profiles: persons/<id>)
//           ledger/groups/<slug>          one per group    (Profiles: groups/<slug>)
//   files   events/<YYYY-MM>/<seq:8>-<hash:16>.json   one signed event per file, never rewritten
//           head.json                                  { author, seq, hash, at, count } — the tip, for quick sync
//
// Every person commits each activity to their own branch, in their own Radicle namespace, so simultaneous writers
// never touch the same file or branch. Reading unions every branch/namespace and dedupes by event hash; events are
// self-authenticating (events.mjs), so a copy carried by someone else's namespace is as good as the original.
import { commitFiles, listRefs, readTree, ensureRepo } from './gitstore.mjs';
import { eventHash, verifyEvent, GROUP_RE } from './events.mjs';
import { canonicalJson } from './canonical.mjs';

export const LEDGER_PREFIX = 'ledger/';
export const branchFor = (author) => (GROUP_RE.test(author) ? `ledger/groups/${author.slice(6)}` : `ledger/persons/${author}`);
export const eventPath = (e, h = eventHash(e)) => `events/${e.at.slice(0, 7)}/${String(e.seq).padStart(8, '0')}-${h.slice(0, 16)}.json`;
const pretty = (e) => JSON.stringify(JSON.parse(canonicalJson(e)), null, 1) + '\n';

/** Append signed events (same author, in seq order) to the author's branch. → commit id. */
export function appendEvents(dir, events, { verify = true } = {}) {
  if (!events.length) return null;
  ensureRepo(dir);
  const author = events[0].author;
  const files = {};
  for (const e of events) {
    if (e.author !== author) throw new Error('appendEvents: one author per call');
    if (verify) { const why = verifyEvent(e, { isMember: () => true, isDevice: () => true }); if (why) throw new Error(`appendEvents: ${why}`); }
    files[eventPath(e)] = pretty(e);
  }
  const last = events[events.length - 1];
  const prevCount = readHead(dir, branchFor(author))?.count || 0;
  files['head.json'] = JSON.stringify({ author, seq: last.seq, hash: eventHash(last), at: last.at, count: prevCount + events.length }, null, 1) + '\n';
  const types = [...new Set(events.map(e => e.type))].join(',');
  return commitFiles(dir, branchFor(author), files, {
    message: `[${author.slice(0, 16)}] ${events.length === 1 ? `#${last.seq}` : `#${events[0].seq}..#${last.seq}`} ${types}`,
    name: author.slice(0, 16), email: `${author.replace(/^group:/, 'group.')}@hashgraph.cryptoanarchy`, date: last.at,
  });
}

export function readHead(dir, branch) {
  const t = readTree(dir, `refs/heads/${branch}`, 'head.json');
  const b = t.get('head.json');
  return b ? JSON.parse(b.toString('utf8')) : null;
}

/**
 * Every event in every ledger branch the repo (or Radicle storage dir) knows. → { events, sources }
 * sources: [{ branch, namespace, count }] for the UI ("who carries what").
 */
export function readAllEvents(dir) {
  const seen = new Map();
  const sources = [];
  for (const r of listRefs(dir, LEDGER_PREFIX)) {
    const tree = readTree(dir, r.oid, 'events');
    let n = 0;
    for (const [p, buf] of tree) {
      if (!p.endsWith('.json')) continue;
      try {
        const e = JSON.parse(buf.toString('utf8'));
        const h = eventHash(e);
        if (!seen.has(h)) { seen.set(h, e); n++; }
      } catch { /* a broken file is skipped; tools/verify reports it */ }
    }
    sources.push({ branch: r.branch, namespace: r.namespace, ref: r.ref, new_events: n, files: tree.size });
  }
  return { events: [...seen.values()], sources };
}

/** The author's last event as stored (to chain the next one), or null. */
export function lastEventOf(dir, author) {
  const head = readHead(dir, branchFor(author));
  if (!head) return null;
  const tree = readTree(dir, `refs/heads/${branchFor(author)}`, 'events');
  for (const [p, buf] of tree) if (p.includes(`/${String(head.seq).padStart(8, '0')}-${head.hash.slice(0, 16)}`)) return JSON.parse(buf.toString('utf8'));
  return null;
}
