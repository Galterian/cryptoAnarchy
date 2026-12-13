// GSP chats and direct messages (user 2026-12-13: "Normally in: Nostr bus + local store"): signed messages that ride the
// live tiers (Nostr kind 29518 …) and are kept on each involved person's node — not on the public ledger, not on
// Radicle. A message marked permanent goes on the ledger instead (gsp_note). A node that was offline asks the others
// (and the always-online OCI peer) for what it missed (live 'chatq').
//   thread: gsp:<id> (its people) or dm:<a>|<b> (two people)
import fs from 'node:fs';
import path from 'node:path';
import { signRecord, verifyRecord, ID_RE } from './identity.mjs';
import { hashOf } from './canonical.mjs';

export const CHAT_DOMAIN = 'cryptoanarchy-chat/1';
export const CHAT_SCHEMA = 'ca.chat/1';
export const MAX_CHAT = 1000;
const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(s);

export const dmThread = (a, b) => `dm:${[a, b].sort().join('|')}`;
export const threadOf = (m) => (m.gsp ? `gsp:${m.gsp}` : dmThread(m.from, m.to));
export const chatId = (m) => hashOf(m);

/** A signed message from `identity`: to a GSP's people ({ gsp }) or to a person ({ to }). */
export function makeChat(identity, { gsp, to, text, at = new Date().toISOString() }) {
  const m = { schema: CHAT_SCHEMA, from: identity.id, ...(gsp ? { gsp } : { to }), text: String(text || '').trim().slice(0, MAX_CHAT), at };
  const why = chatProblem({ ...m, sig: 'x' }, { signature: false });
  if (why) throw new Error(why);
  return signRecord(CHAT_DOMAIN, m, identity.privateKeyPem);
}
/** '' when the message is well formed and signed by its sender. */
export function chatProblem(m, { signature = true } = {}) {
  if (!m || m.schema !== CHAT_SCHEMA) return 'not a chat message';
  if (!ID_RE.test(String(m.from))) return 'bad from';
  if ((m.gsp === undefined) === (m.to === undefined)) return 'to a GSP (gsp) or to a person (to)';
  if (m.gsp !== undefined && !/^[a-z][a-z0-9_]{2,63}$/.test(String(m.gsp))) return 'bad gsp';
  if (m.to !== undefined && (!ID_RE.test(String(m.to)) || m.to === m.from)) return 'bad to';
  if (typeof m.text !== 'string' || !m.text.trim() || m.text.length > MAX_CHAT) return `a text of 1..${MAX_CHAT}`;
  if (!isIso(m.at)) return 'bad at';
  if (signature && !verifyRecord(CHAT_DOMAIN, m, m.from)) return 'bad signature';
  return '';
}

/** The node's messages (chat.jsonl) and what each person has seen of each thread (chat-seen.json). dir = null: memory. */
export function createChatStore(dir = null) {
  const file = dir && path.join(dir, 'chat.jsonl'), seenFile = dir && path.join(dir, 'chat-seen.json');
  const byId = new Map();
  let seen = {};
  if (file && fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n')) { try { const m = JSON.parse(line); if (!chatProblem(m)) byId.set(chatId(m), m); } catch { /* a torn line */ } }
  if (seenFile && fs.existsSync(seenFile)) try { seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')) || {}; } catch { seen = {}; }
  return {
    /** Keep a message (verified, once): true when it is new. */
    add(m) {
      if (chatProblem(m)) return false;
      const id = chatId(m);
      if (byId.has(id)) return false;
      byId.set(id, m);
      if (file) try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(file, JSON.stringify(m) + '\n'); } catch { /* read-only home: kept in memory */ }
      return true;
    },
    list(thread) { return [...byId.values()].filter(m => threadOf(m) === thread).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)); },
    all() { return [...byId.values()]; },
    /** What arrived after `at` (for a node that was offline), the newest `limit`. */
    since(at = '', limit = 200) { return [...byId.values()].filter(m => m.at > at).sort((a, b) => (a.at < b.at ? -1 : 1)).slice(-limit); },
    last() { let t = ''; for (const m of byId.values()) if (m.at > t) t = m.at; return t; },
    seenAt(person, thread) { return seen[person]?.[thread] || ''; },
    markSeen(person, thread, at) {
      (seen[person] || (seen[person] = {}))[thread] = at;
      if (seenFile) try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(seenFile, JSON.stringify(seen)); } catch { /* memory only */ }
    },
  };
}
