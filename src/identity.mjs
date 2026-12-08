// Person / device identity. Adapted from chaosD6 game/profile-auth.mjs: no dependencies (node:crypto only, works on
// nodejs-mobile's Node 18), a person is an ed25519 key and its id is the Radicle-style did:key multibase `z6Mk…`
// (base58btc(0xed01 ‖ pubkey)), so it reads like a Radicle NID.
//
// Difference from chaosD6: every record is signed by the person key (chaosD6 game envelopes carried a stub signature).
// Signatures are domain separated: sign(domain + '\n' + canonicalJson(record without sig)).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson } from './canonical.mjs';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ED25519_MULTICODEC = Buffer.from([0xed, 0x01]);
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
export const ID_RE = /^z6Mk[1-9A-HJ-NP-Za-km-z]{40,50}$/;

function b58encode(buf) {
  let n = BigInt('0x' + (buf.toString('hex') || '0'));
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b !== 0) break; out = '1' + out; }
  return out;
}

function b58decode(str) {
  let n = 0n;
  for (const c of str) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error(`bad base58 char ${c}`);
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const lead = str.match(/^1*/)[0].length;
  return Buffer.concat([Buffer.alloc(lead), Buffer.from(n ? hex : '', 'hex')]);
}

export function idFromRawPublicKey(raw) {
  return 'z' + b58encode(Buffer.concat([ED25519_MULTICODEC, Buffer.from(raw)]));
}

export function rawPublicKeyFromId(id) {
  if (!ID_RE.test(String(id))) throw new Error(`not an ed25519 did:key id: ${id}`);
  const bytes = b58decode(id.slice(1));
  if (bytes.length !== 34 || !bytes.subarray(0, 2).equals(ED25519_MULTICODEC)) throw new Error(`not an ed25519 did:key id: ${id}`);
  return bytes.subarray(2);
}

/** { id, privateKeyPem } — a fresh identity. */
export function generateIdentity() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length);
  return { id: idFromRawPublicKey(raw), privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}

/** { id, privateKeyPem } from a 32-byte seed: the same seed always gives the same key (demo people, tests). */
export function identityFromSeed(seed) {
  const sk = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed).subarray(0, 32)]), format: 'der', type: 'pkcs8' });
  const raw = crypto.createPublicKey(sk).export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length);
  return { id: idFromRawPublicKey(raw), privateKeyPem: sk.export({ format: 'pem', type: 'pkcs8' }) };
}

export function idFromPrivateKeyPem(pem) {
  const pub = crypto.createPublicKey(crypto.createPrivateKey(pem));
  return idFromRawPublicKey(pub.export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length));
}

/** Load `<dir>/identity.pem`, creating it (mode 600) the first time. */
export function loadOrCreateIdentity(dir) {
  const file = path.join(dir, 'identity.pem');
  if (fs.existsSync(file)) {
    const privateKeyPem = fs.readFileSync(file, 'utf8');
    return { id: idFromPrivateKeyPem(privateKeyPem), privateKeyPem, file };
  }
  fs.mkdirSync(dir, { recursive: true });
  const ident = generateIdentity();
  fs.writeFileSync(file, ident.privateKeyPem, { mode: 0o600 });
  return { ...ident, file };
}

const textOf = (domain, record) => {
  const { sig, ...rest } = record;
  return Buffer.from(`${domain}\n${canonicalJson(rest)}`);
};

/** record + { sig } signed by `privateKeyPem` under `domain`. */
export function signRecord(domain, record, privateKeyPem) {
  const { sig, ...rest } = record;
  const s = crypto.sign(null, textOf(domain, rest), crypto.createPrivateKey(privateKeyPem));
  return { ...rest, sig: s.toString('base64') };
}

/** true when `record.sig` is `signerId`'s signature of the record under `domain`. Never throws. */
export function verifyRecord(domain, record, signerId) {
  try {
    if (!record || typeof record.sig !== 'string') return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, rawPublicKeyFromId(signerId)]), format: 'der', type: 'spki' });
    return crypto.verify(null, textOf(domain, record), key, Buffer.from(record.sig, 'base64'));
  } catch { return false; }
}

// Branch-safe slugs for group names (from chaosD6 teamSlug/teamKey: case twins must not split or spoof a group).
export function slug(name) {
  return String(name || '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 40);
}
export const slugKey = (name) => slug(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
