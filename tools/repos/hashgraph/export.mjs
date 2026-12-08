// cryptoAnarchy-HashGraph: export the events of every ledger branch in the deterministic total order.
//   node tools/export.mjs [--dir <repo|rad storage>] [--author <id|group:slug>] [--since <ISO>] [--format jsonl|json|csv]
//                         [--out file]
// jsonl (default): one event per line, with "_hash". csv: hash,at,author,seq,type,lat,lon,region,other_parent —
// the shape spreadsheets and map tools import directly ("a google map and a histogram of the transactions").
// Only well-formed, signed events are exported; run tools/verify.mjs for the full report.
// Source: cryptoAnarchy/tools/repos/hashgraph/ (synced byte-for-byte by cryptoAnarchy/tools/repo-sync.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAllEvents } from './lib/hashgraph-store.mjs';
import { eventHash, verifyEvent, compareEvents } from './lib/events.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(arg('dir', path.join(here, '..')));
const author = arg('author', null), since = arg('since', null), format = arg('format', 'jsonl');

const all = readAllEvents(dir).events
  .filter(e => !verifyEvent(e, { isMember: () => true, isDevice: () => true }))
  .filter(e => (!author || e.author === author) && (!since || e.at >= since))
  .map(e => ({ ...e, _hash: eventHash(e) }))
  .sort(compareEvents);

const csvCell = (v) => (v === undefined || v === null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
let text;
if (format === 'json') text = JSON.stringify(all, null, 1) + '\n';
else if (format === 'csv') text = ['hash,at,author,seq,type,lat,lon,region,other_parent', ...all.map(e => [e._hash, e.at, e.author, e.seq, e.type, e.loc?.lat, e.loc?.lon, e.loc?.region, e.other_parent].map(csvCell).join(','))].join('\n') + '\n';
else text = all.map(e => JSON.stringify(e)).join('\n') + (all.length ? '\n' : '');

const out = arg('out', null);
if (out) { fs.writeFileSync(out, text); console.error(`wrote ${all.length} events to ${out}`); } else process.stdout.write(text);
