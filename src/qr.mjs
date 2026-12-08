// QR Code encoder (ISO/IEC 18004), zero dependencies: byte mode, versions 1–40, error correction L/M/Q/H, the mask
// with the lowest penalty. Follows Project Nayuki's QR Code generator (MIT) step for step. Used for the shareable
// voucher cards (src/voucher-card.mjs); tools/qr-check.mjs decodes the output again and checks the spec vectors.
//
//   const q = qrEncode('cryptoanarchy:voucher?c=…', { ecl: 'M' })   → { version, size, ecl, mask, modules: boolean[y][x] }
//   qrSvg(q, { scale: 4, border: 4 }) → '<svg …>'          qrText(q) → the code in Unicode half blocks (terminal)

const ECL = { L: { i: 0, bits: 1 }, M: { i: 1, bits: 0 }, Q: { i: 2, bits: 3 }, H: { i: 3, bits: 2 } };
// [ecl][version]: error-correction codewords per block, and the number of blocks
const ECC_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const NUM_BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];
const bit = (x, i) => ((x >>> i) & 1) !== 0;

/** Modules available for data + ECC in a version (everything but the function patterns). */
export function rawDataModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) { const n = Math.floor(ver / 7) + 2; r -= (25 * n - 10) * n - 55; if (ver >= 7) r -= 36; }
  return r;
}
/** Data codewords (bytes) of a version at an error-correction level. */
export const dataCodewords = (ver, ecl) => Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ECL[ecl].i][ver] * NUM_BLOCKS[ECL[ecl].i][ver];
/** Block structure of a version at a level: { blocks, ecc (codewords per block), raw (all codewords) }. */
export const blockInfo = (ver, ecl) => ({ blocks: NUM_BLOCKS[ECL[ecl].i][ver], ecc: ECC_PER_BLOCK[ECL[ecl].i][ver], raw: Math.floor(rawDataModules(ver) / 8) });
/** Centres of the alignment patterns on each axis. */
export function alignmentPositions(ver) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2, size = ver * 4 + 17;
  const step = Math.floor((ver * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
  const r = [6];
  for (let pos = size - 7; r.length < n; pos -= step) r.splice(1, 0, pos);
  return r;
}

// ---- Reed–Solomon over GF(2^8), polynomial 0x11D --------------------------------------------------------------------
export function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
  return z & 0xff;
}
export function rsDivisor(degree) {
  const r = new Array(degree).fill(0); r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < r.length; j++) { r[j] = gfMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
    root = gfMul(root, 0x02);
  }
  return r;
}
export function rsRemainder(data, divisor) {
  const r = divisor.map(() => 0);
  for (const b of data) {
    const f = b ^ r.shift(); r.push(0);
    divisor.forEach((c, i) => { r[i] ^= gfMul(c, f); });
  }
  return r;
}
/** The 15 format bits (ECL + mask, BCH-protected, XOR 0x5412). */
export function formatBits(ecl, mask) {
  const data = (ECL[ecl].bits << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
/** The 18 version bits (version ≥ 7). */
export function versionBits(ver) {
  let rem = ver;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (ver << 12) | rem;
}
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];
export const maskAt = (mask, x, y) => MASKS[mask](x, y);

/** The data + ECC codewords of a version, interleaved (the order they are placed in). */
export function addEcc(data, ver, ecl) {
  const L = ECL[ecl].i, nb = NUM_BLOCKS[L][ver], eccLen = ECC_PER_BLOCK[L][ver];
  const raw = Math.floor(rawDataModules(ver) / 8), nShort = nb - (raw % nb), shortLen = Math.floor(raw / nb);
  const div = rsDivisor(eccLen), blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1)); k += dat.length;
    const ecc = rsRemainder(dat, div);
    if (i < nShort) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const out = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= nShort) out.push(b[i]); });
  return out;
}

function penalty(m, size) {
  let p = 0;
  const line = (get) => {
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b <= size; b++) {
        if (b < size && get(a, b) === get(a, b - 1)) run++;
        else { if (run >= 5) p += 3 + (run - 5); run = 1; }
      }
      // 1:1:3:1:1 finder look-alikes with 4 light modules on one side
      for (let b = 0; b + 11 <= size; b++) {
        const s = Array.from({ length: 11 }, (_, k) => (get(a, b + k) ? 1 : 0)).join('');
        if (s === '10111010000' || s === '00001011101') p += 40;
      }
    }
  };
  line((y, x) => m[y][x]); line((x, y) => m[y][x]);
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (m[y][x]) dark++;
    if (x + 1 < size && y + 1 < size && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
  }
  const total = size * size;
  return p + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
}

/** Which modules are function patterns (finders, separators, timing, alignment, format, version, the dark module). */
export function functionMap(ver) {
  const size = ver * 4 + 17;
  const f = Array.from({ length: size }, () => new Array(size).fill(false));
  const m = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { if (x >= 0 && x < size && y >= 0 && y < size) { f[y][x] = true; m[y][x] = dark; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  }
  const al = alignmentPositions(ver), n = al.length;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  drawFormat(set, size, 0);    // reserve; the real bits come after masking
  if (ver >= 7) {
    const v = versionBits(ver);
    for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, bit(v, i)); set(b, a, bit(v, i)); }
  }
  return { size, isFunction: f, modules: m };
}
function drawFormat(set, size, bits) {
  for (let i = 0; i <= 5; i++) set(8, i, bit(bits, i));
  set(8, 7, bit(bits, 6)); set(8, 8, bit(bits, 7)); set(7, 8, bit(bits, 8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(bits, i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(bits, i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(bits, i));
  set(8, size - 8, true);
}
/** The data module positions in placement order (two-column zigzag from the bottom right, skipping column 6). */
export function* zigzag(size, isFunction) {
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
      if (!isFunction[y][x]) yield [x, y];
    }
  }
}

/** Encode text (UTF-8, byte mode) at the smallest version that fits. */
export function qrEncode(text, { ecl = 'M', minVersion = 1, maxVersion = 40, mask: forceMask = -1 } = {}) {
  if (!ECL[ecl]) throw new Error(`ecl must be L, M, Q or H (${ecl})`);
  const bytes = [...new TextEncoder().encode(String(text))];
  let ver = minVersion;
  const need = (v) => 4 + (v <= 9 ? 8 : 16) + bytes.length * 8;
  while (ver <= maxVersion && need(ver) > dataCodewords(ver, ecl) * 8) ver++;
  if (ver > maxVersion) throw new Error(`too long for a QR code (${bytes.length} bytes at ${ecl})`);
  const bits = [];
  const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, ver <= 9 ? 8 : 16); for (const b of bytes) put(b, 8);
  const cap = dataCodewords(ver, ecl) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  const all = addEcc(data, ver, ecl);
  const { size, isFunction, modules: base } = functionMap(ver);
  const placed = base.map(r => r.slice());
  let i = 0;
  for (const [x, y] of zigzag(size, isFunction)) { placed[y][x] = i < all.length * 8 && bit(all[i >>> 3], 7 - (i & 7)); i++; }
  const build = (mask) => {
    const m = placed.map(r => r.slice());
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!isFunction[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x];
    drawFormat((x, y, d) => { m[y][x] = d; }, size, formatBits(ecl, mask));
    return m;
  };
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    if (forceMask >= 0 && mask !== forceMask) continue;
    const m = build(mask), p = penalty(m, size);
    if (!best || p < best.p) best = { p, mask, m };
  }
  return { version: ver, size, ecl, mask: best.mask, modules: best.m };
}

/** An SVG of the code: one path, dark on white, `border` quiet-zone modules (the spec asks for 4). */
export function qrSvg(q, { scale = 4, border = 4, dark = '#000', light = '#fff', title = '' } = {}) {
  const n = q.size + border * 2, parts = [];
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.modules[y][x]) parts.push(`M${x + border},${y + border}h1v1h-1z`);
  const esc = (s) => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * scale}" height="${n * scale}" shape-rendering="crispEdges">` +
    `${title ? `<title>${esc(title)}</title>` : ''}<rect width="100%" height="100%" fill="${light}"/><path d="${parts.join('')}" fill="${dark}"/></svg>\n`;
}

/** The code as text: two module rows per line in Unicode half blocks, light-on-dark terminals included (border 2). */
export function qrText(q, { border = 2 } = {}) {
  const at = (x, y) => x >= 0 && y >= 0 && x < q.size && y < q.size && q.modules[y][x];
  const lines = [];
  for (let y = -border; y < q.size + border; y += 2) {
    let s = '';
    for (let x = -border; x < q.size + border; x++) {
      const top = at(x, y), bot = at(x, y + 1);
      s += top && bot ? ' ' : top ? '▄' : bot ? '▀' : '█';   // inverted: light modules are drawn, the terminal background is dark
    }
    lines.push(s);
  }
  return lines.join('\n');
}
