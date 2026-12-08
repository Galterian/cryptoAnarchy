// Oracles for the QR encoder (src/qr.mjs) and the voucher cards (src/voucher-card.mjs).
// 1. ISO/IEC 18004 vectors: the Reed–Solomon example, format and version bits, capacities, alignment centres.
// 2. A decoder written here from the spec (its own GF log tables, its own masks, the syndrome check, no shared code
//    except the tables checked in 1.): every encoded string reads back the same, for every version and level.
// 3. Voucher cards: signed under cryptoanarchy-voucher/1, the QR decodes to the card, tampering is caught, and the
//    scanner's own ledger is compared.
//   node tools/qr-check.mjs → "all qr checks passed"
import { qrEncode, qrSvg, qrText, rsDivisor, rsRemainder, formatBits, versionBits, dataCodewords, alignmentPositions, blockInfo } from '../src/qr.mjs';
import { voucherQr, verifyCard, decodeCard, cardUri, cardLink, signCard, cardFor, CARD_DOMAIN, CARD_PREFIX } from '../src/voucher-card.mjs';
import { foldLedger } from '../src/economy.mjs';
import { createCatalog } from '../src/catalog.mjs';
import { createWorld } from './world.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };
const hex = (a) => a.map(b => b.toString(16).padStart(2, '0')).join(' ');

// ---- 1. spec vectors ---------------------------------------------------------------------------------------------
// ISO/IEC 18004 Annex I: "01234567" at 1-M → 16 data codewords, 10 EC codewords
const iso = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
ok(hex(rsRemainder(iso, rsDivisor(10))) === 'a5 24 d4 c1 ed 36 c7 87 2c 55', `RS: the ISO example's EC codewords (${hex(rsRemainder(iso, rsDivisor(10)))})`);
ok(formatBits('M', 0) === 0b101010000010010 && formatBits('L', 0) === 0b111011111000100 && formatBits('H', 0) === 0b001011010001001 && formatBits('Q', 0) === 0b011010101011111, 'format bits (L/M/Q/H, mask 0)');
ok(versionBits(7) === 0x07c94 && versionBits(40) === 0x28c69, 'version bits (7, 40)');
const caps = [[1, 'M', 16], [1, 'L', 19], [5, 'Q', 62], [10, 'M', 216], [40, 'L', 2956], [40, 'H', 1276], [27, 'M', 1128], [27, 'L', 1468]];
ok(caps.every(([v, e, n]) => dataCodewords(v, e) === n), `data capacities (${caps.map(([v, e]) => `${v}-${e}:${dataCodewords(v, e)}`).join(' ')})`);
const al = { 2: [6, 18], 7: [6, 22, 38], 14: [6, 26, 46, 66], 32: [6, 34, 60, 86, 112, 138], 40: [6, 30, 58, 86, 114, 142, 170] };
ok(Object.entries(al).every(([v, p]) => alignmentPositions(+v).join() === p.join()), 'alignment pattern centres (2, 7, 14, 32, 40)');
let tablesOk = true;
for (let v = 1; v <= 40; v++) for (const e of 'LMQH') { const b = blockInfo(v, e); if (!(b.raw - b.blocks * b.ecc > 0 && Math.floor(b.raw / b.blocks) > b.ecc)) tablesOk = false; }
ok(tablesOk, 'every version/level has data codewords in every block');

// ---- 2. an independent decoder ------------------------------------------------------------------------------------
const EXP = new Array(512), LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
const MASK = [(i, j) => (i + j) % 2 === 0, (i) => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0];   // i = row, j = column
function bch(data5) { let v = data5 << 10; for (let i = 14; i >= 10; i--) if (v & (1 << i)) v ^= 0x537 << (i - 10); return (data5 << 10) | v; }
function decode(M) {
  const n = M.length, ver = (n - 17) / 4;
  if (!Number.isInteger(ver) || ver < 1 || ver > 40) throw new Error(`bad size ${n}`);
  const at = (x, y) => M[y][x];
  // format: copy 1 around the top-left finder (bit 14 … bit 0)
  const pos = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  let fmt = 0; pos.forEach(([x, y], i) => { if (at(x, y)) fmt |= 1 << i; });
  let best = null;
  for (let d = 0; d < 32; d++) { const c = bch(d) ^ 0x5412; const dist = [...(c ^ fmt).toString(2)].filter(b => b === '1').length; if (!best || dist < best.dist) best = { d, dist }; }
  if (best.dist > 3) throw new Error('unreadable format');
  const ecl = { 1: 'L', 0: 'M', 3: 'Q', 2: 'H' }[best.d >> 3], mask = best.d & 7;
  // function modules
  const F = Array.from({ length: n }, () => new Array(n).fill(false));
  const box = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < n && y < n) F[y][x] = true; };
  box(0, 0, 9, 9); box(n - 8, 0, 8, 9); box(0, n - 8, 9, 8); box(6, 0, 1, n); box(0, 6, n, 1);
  const c = alignmentPositions(ver);
  const corner = (x, y) => (x < 9 && y < 9) || (x >= n - 8 && y < 9) || (x < 9 && y >= n - 8);
  for (const y of c) for (const x of c) if (!corner(x, y)) box(x - 2, y - 2, 5, 5);
  if (ver >= 7) { box(n - 11, 0, 3, 6); box(0, n - 11, 6, 3); }
  // read the zigzag, unmasking
  const bits = [];
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    const up = ((n - 1 - col) >> 1) % 2 === 0 ? true : false;
    for (let k = 0; k < n; k++) {
      const y = up ? n - 1 - k : k;
      for (const x of [col, col - 1]) if (!F[y][x]) bits.push(at(x, y) !== MASK[mask](y, x) ? 1 : 0);
    }
  }
  const { blocks: nb, ecc, raw } = blockInfo(ver, ecl);
  const cw = []; for (let i = 0; i + 8 <= bits.length && cw.length < raw; i += 8) cw.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  // de-interleave: short blocks first, long ones have one more data codeword
  const short = Math.floor(raw / nb), nShort = nb - (raw % nb), dataLen = (j) => short - ecc + (j < nShort ? 0 : 1);
  const B = Array.from({ length: nb }, () => []);
  let k = 0;
  for (let i = 0; i < short - ecc + 1; i++) for (let j = 0; j < nb; j++) if (i < dataLen(j)) B[j].push(cw[k++]);
  for (let i = 0; i < ecc; i++) for (let j = 0; j < nb; j++) B[j].push(cw[k++]);
  // syndromes: a valid RS codeword vanishes at α^0 … α^(ecc−1)
  for (const blk of B) for (let s = 0; s < ecc; s++) {
    let v = 0; for (const b of blk) v = (v === 0 ? 0 : EXP[LOG[v] + s]) ^ b;
    if (v !== 0) throw new Error(`RS syndrome ${s} ≠ 0`);
  }
  const data = B.flatMap((blk, j) => blk.slice(0, dataLen(j)));
  const stream = data.flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].map(i => (b >> i) & 1));
  let p = 0; const take = (len) => { let v = 0; for (let i = 0; i < len; i++) v = (v << 1) | stream[p++]; return v; };
  if (take(4) !== 0b0100) throw new Error('not byte mode');
  const len = take(ver <= 9 ? 8 : 16);
  return { text: new TextDecoder().decode(Uint8Array.from({ length: len }, () => take(8))), ver, ecl, mask };
}

const samples = ['HELLO WORLD', 'a', 'https://ca.92-5-138-121.sslip.io/llm-big', 'Мед ×2 (≈ 24.00 gL) — ünïcödé ✓', 'x'.repeat(300), 'y'.repeat(1500)];
let rt = 0, rtFail = [];
for (const s of samples) for (const e of 'LMQH') {
  let q; try { q = qrEncode(s, { ecl: e }); } catch { continue; }   // 1500 bytes does not fit at H: fine
  try { const d = decode(q.modules); if (d.text === s && d.ecl === e && d.mask === q.mask && d.ver === q.version) rt++; else rtFail.push(`${s.slice(0, 12)}/${e}`); }
  catch (err) { rtFail.push(`${s.slice(0, 12)}/${e}: ${err.message}`); }
}
ok(rt >= 22 && rtFail.length === 0, `round trip through the independent decoder (${rt} codes${rtFail.length ? `; failed ${rtFail.join(', ')}` : ''})`);
let masks = 0;
for (let m = 0; m < 8; m++) { const q = qrEncode('mask test ' + m, { ecl: 'Q', mask: m }); try { if (decode(q.modules).mask === m && decode(q.modules).text === 'mask test ' + m) masks++; } catch {} }
ok(masks === 8, `all 8 masks decode (${masks})`);
let vers = 0;
for (let v = 1; v <= 40; v++) { const q = qrEncode('v' + v, { ecl: 'M', minVersion: v }); try { if (q.version === v && decode(q.modules).text === 'v' + v) vers++; } catch {} }
ok(vers === 40, `all 40 versions decode (${vers})`);
const tiny = qrEncode('HELLO WORLD', { ecl: 'Q' });
ok(tiny.version === 1 && tiny.size === 21, `11 bytes at Q fit version 1 (${tiny.version})`);
ok((() => { try { qrEncode('z'.repeat(3000), { ecl: 'L' }); return false; } catch { return true; } })(), 'too long → error');
const svg = qrSvg(tiny, { scale: 2 });
ok(/^<svg [^>]*viewBox="0 0 29 29"/.test(svg) && (svg.match(/h1v1h-1z/g) || []).length === tiny.modules.flat().filter(Boolean).length, 'SVG: 4-module quiet zone, one square per dark module');
ok(qrText(tiny).split('\n').length === Math.ceil((21 + 4) / 2), 'terminal text: two rows per line');

// ---- 3. voucher cards ----------------------------------------------------------------------------------------------
const here = path.dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'economy.json'), 'utf8'));
const catalog = createCatalog();
catalog.add('goods', { id: 'good_honey_jar', name: 'Honey', gsp: 'good', ref_value: 1200, lifespan: 'short', voucher: 'good' });
const w = createWorld();
const [ana, boris] = ['ana', 'boris'].map(w.person);
rules.versions.at(-1).data.start_pack.genesis = [ana.id, boris.id];
rules.versions.at(-1).data.goods.attest_required = 0;
const SOF = { lat: 42.697712, lon: 23.321934, region: 'BG-22' };
for (const n of ['ana', 'boris']) w.emit(n, 'person_join', {}, { loc: SOF });
const honey = w.emit('ana', 'gsp_register', { def: { repo: 'goods', id: 'good_honey_jar' }, units: 5, title: 'Мед (липов)' }, { loc: SOF });
const S = foldLedger(w.events, { rules, catalog, asOf: w.now() });
const v = voucherQr(S, honey._h, { identity: ana, network: 'bg' });
ok(v && v.card.units === 5 && v.card.by === ana.id && v.card.def === 'goods/good_honey_jar' && v.card.voucher === 'good' && v.card.net === 'bg', `card fields (${JSON.stringify(v?.card).slice(0, 160)})`);
ok(v.card.loc.lat === 42.698 && v.card.loc.lon === 23.322, 'card location rounded to ~100 m');
ok(v.uri.startsWith(CARD_PREFIX) && v.uri.length < 520 && v.qr.version <= 18, `uri is short enough for a phone to scan (${v.uri.length} chars, version ${v.qr.version})`);
const scanned = decode(qrEncode(v.uri, { ecl: 'M' }).modules).text;
ok(scanned === v.uri, 'the QR code decodes to the card uri');
const r = verifyCard(scanned, S);
ok(r.ok && r.signature && r.ledger.found && r.ledger.holder_units === 5 && r.ledger.def_ok, `a scanned card verifies against the scanner's ledger (${r.problems.join('; ')})`);
ok(verifyCard(scanned).ok && verifyCard(scanned).ledger === null, 'offline: signature only');
ok(verifyCard(v.link, S).ok && verifyCard(JSON.stringify(v.card), S).ok, 'the URL-safe link and the bare JSON verify too');
const forged = { ...decodeCard(scanned), units: 50 };
ok(!verifyCard(cardUri(forged), S).signature, 'tampered units → bad signature');
const stolen = signCard({ ...cardFor(S, honey._h, { by: boris.id }), by: boris.id, units: 5 }, boris.privateKeyPem);
const rs = verifyCard(cardUri(stolen), S);
ok(rs.signature && !rs.ok && !rs.ledger.units_ok, `a validly signed card for units the signer does not hold → not ok (${rs.problems.join('; ')})`);
const asAna = signCard({ ...cardFor(S, honey._h, { by: ana.id }) }, boris.privateKeyPem);
ok(!verifyCard(cardUri(asAna)).signature, "a card signed by someone else than its 'by' → bad signature");
const other = { ...decodeCard(scanned) }; delete other.sig;
const chaosSigned = (await import('../src/identity.mjs')).signRecord('chaosd6-oci/1', other, ana.privateKeyPem);
ok(!verifyCard(cardUri(chaosSigned)).signature && CARD_DOMAIN === 'cryptoanarchy-voucher/1', "a signature under another project's domain does not verify");
ok(!verifyCard('cryptoanarchy:voucher?c=bm9wZQ').ok && !verifyCard('cryptoanarchy:voucher:{').ok && !verifyCard('garbage').ok, 'garbage → not ok, no throw');
ok(voucherQr(S, 'no-such-holding', { identity: ana }) === null, 'unknown holding → null');

if (fails) { console.log(`${fails}/${checks} qr checks FAILED`); process.exit(1); }
console.log(`all qr checks passed (${checks})`);
