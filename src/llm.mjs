// The 8B: Qwen3-8B on llama.cpp, the chaosD6 setup (tools/llm/install-llama.sh, infra/oci/llm-setup.sh --big). Reached
// on the desktop at its own llama-server (http://127.0.0.1:8096), else on the always-online OCI peer through its gate
// (https://<host>/llm-big, infra/oci/llm-gate.mjs). OpenAI-compatible POST /v1/chat/completions with a JSON schema.
// Template: chaosD6 game/oci-auth.mjs (device signature) + game/effect-gen.mjs (genConfig, longFetch, complete) +
// game/npc-mind.mjs (slotsFree). The 8B is always optional: callers fall back to the deterministic matcher.
//
// Auth at the gate: the master key (Bearer, the user's desktop: <home>/llm.json big_key), or — no shared secret on a
// phone — the X-CA-Device header: an ed25519 signature by this person's key (identity.pem) over
//   "cryptoanarchy-oci/1\n<id>\n<METHOD>\n<path+query>\n<sha256 hex of body>\n<ts>\n<nonce>"
// cryptoAnarchy's own domain: a cryptoAnarchy signature never verifies at a chaosD6 gate and vice versa. The gate is
// cryptoAnarchy's own service (infra/oci/ca-services-deploy.sh) on its own host ca.<ip-dashed>.sslip.io.
//
// Config: <home>/llm.json { big_url, big_key, local_big_url, local_big_key } (mode 600, never committed);
// env CA_LLM_BIG_URL (that url only; "0" = off), CA_LLM_BIG_KEY, CA_LLM_MODEL (qwen3-8b), CA_LLM_TIMEOUT_MS,
// CA_OCI_HOST (ca.92-5-138-121.sslip.io), CA_MOBILE=1 (no local model: OCI only).
// The 1.7B (tier 'small', user 2026-12-09: "Use 1.7B for helping me generate my offer"): Qwen3-1.7B, local
// http://127.0.0.1:8095 first, else the OCI gate's /llm; <home>/llm.json { small_url, small_key, local_small_url,
// local_small_key }, env CA_LLM_SMALL_URL ("0" = off), CA_LLM_SMALL_KEY, CA_LLM_SMALL_MODEL (qwen3-1.7b). Same signature.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { idFromPrivateKeyPem } from './identity.mjs';

const ENV = globalThis.__caEnv ?? process.env;
export const DEVICE_HEADER = 'x-ca-device';
export const OCI_DOMAIN = 'cryptoanarchy-oci/1';
export const OCI_HOST = ENV.CA_OCI_HOST || 'ca.92-5-138-121.sslip.io';
export const OCI_URLS = Object.freeze({ llm: `https://${OCI_HOST}/llm`, big: `https://${OCI_HOST}/llm-big` });
const sha256 = (b) => crypto.createHash('sha256').update(b ?? '').digest('hex');
const message = ({ id, method, target, sha, ts, nonce }) => Buffer.from(`${OCI_DOMAIN}\n${id}\n${String(method).toUpperCase()}\n${target}\n${sha}\n${ts}\n${nonce}`);
const targetOf = (url) => { const u = new URL(url); return u.pathname + u.search; };

/** This person's request signer from <home>/identity.pem, or null. */
export function deviceSigner(home) {
  try {
    const pem = fs.readFileSync(path.join(home, 'identity.pem'), 'utf8');
    const id = idFromPrivateKeyPem(pem), key = crypto.createPrivateKey(pem);
    return {
      id,
      sign(method, url, body = '') {
        const f = { id, method, target: targetOf(url), sha: sha256(body), ts: Date.now(), nonce: crypto.randomBytes(12).toString('hex') };
        const sig = crypto.sign(null, message(f), key).toString('base64');
        return Buffer.from(JSON.stringify({ id, ts: f.ts, nonce: f.nonce, sha: f.sha, sig })).toString('base64');
      },
    };
  } catch { return null; }
}

/** The key when set, AND the device signature on https (a rotated key still lets a signed device in). */
export function authHeaders(cfg, method, url, body = '') {
  const h = cfg?.key ? { Authorization: `Bearer ${cfg.key}` } : {};
  if (cfg?.signer?.sign && /^https:\/\//.test(String(url))) h[DEVICE_HEADER] = cfg.signer.sign(method, url, body);
  return h;
}

const readLlmFile = (home) => { try { return JSON.parse(fs.readFileSync(path.join(home, 'llm.json'), 'utf8')) || {}; } catch { return {}; } };

/** Where the 8B is (tier 'small': the 1.7B): { url, key, signer, fallback, model, timeoutMs } — url '' = none configured. */
export function llmConfig(home, env = ENV, { tier = 'big' } = {}) {
  const f = readLlmFile(home);
  if (tier === 'small') return smallConfig(home, env, f);
  const clean = (u) => { const s = String(u ?? '').replace(/\/+$/, ''); return s === '0' ? '' : s; };
  const desktop = env.CA_LLM_BIG_URL === undefined && env.CA_MOBILE !== '1';
  const signer = deviceSigner(home);
  const oci = clean(f.big_url) || OCI_URLS.big;
  const ociKey = String(env.CA_LLM_BIG_KEY ?? f.big_key ?? '');
  const url = env.CA_LLM_BIG_URL !== undefined ? clean(env.CA_LLM_BIG_URL) : desktop ? clean(f.local_big_url ?? 'http://127.0.0.1:8096') : oci;
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);
  return {
    url, key: desktop && local ? String(f.local_big_key ?? '') : ociKey, signer,
    fallback: desktop && local && oci !== url ? { url: oci, key: ociKey } : null,
    model: env.CA_LLM_MODEL || 'qwen3-8b',
    // OCI is slow (chaosD6 2026-11-23: ~8 prompt / 0.75 answer tok/s on 2 threads): minutes, not seconds
    timeoutMs: Math.max(10_000, Number(env.CA_LLM_TIMEOUT_MS) || (local ? 5 : 30) * 60_000),
  };
}

function smallConfig(home, env, f) {
  const clean = (u) => { const s = String(u ?? '').replace(/\/+$/, ''); return s === '0' ? '' : s; };
  const desktop = env.CA_LLM_SMALL_URL === undefined && env.CA_MOBILE !== '1';
  const oci = clean(f.small_url) || OCI_URLS.llm;
  const ociKey = String(env.CA_LLM_SMALL_KEY ?? f.small_key ?? '');
  const url = env.CA_LLM_SMALL_URL !== undefined ? clean(env.CA_LLM_SMALL_URL) : desktop ? clean(f.local_small_url ?? 'http://127.0.0.1:8095') : oci;
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);
  return {
    url, key: desktop && local ? String(f.local_small_key ?? '') : ociKey, signer: deviceSigner(home),
    fallback: desktop && local && oci !== url ? { url: oci, key: ociKey } : null,
    model: env.CA_LLM_SMALL_MODEL || 'qwen3-1.7b', tier: 'small',
    timeoutMs: Math.max(10_000, Number(env.CA_LLM_TIMEOUT_MS) || (local ? 2 : 5) * 60_000),
  };
}

/** POST without undici's 300 s headers timeout (a slow 8B sends nothing until the prompt is read). */
export function longFetch(url, { method = 'POST', headers = {}, body = '', signal } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method, headers: { ...headers, 'Content-Length': Buffer.byteLength(body) }, signal }, (res) => {
      const read = async () => { let s = ''; for await (const c of res) s += c; return s; };
      resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: read, json: async () => JSON.parse(await read()), chunks: () => res });
    });
    req.on('error', (e) => reject(e.name === 'AbortError' ? Object.assign(new Error('timeout'), { name: 'TimeoutError' }) : e));
    req.end(body);
  });
}

const UNREACHABLE = /^(ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ECONNRESET|EADDRNOTAVAIL)$/;

/** One JSON answer held to `schema`. → { json, ms, via } | { error, ms }. The local 8B unreachable → the OCI one, once.
 *  onText(textSoFar): the answer streams (SSE) and each new piece is reported — the findings so far, before the end
 *  (user 2026-12-09: "can you show the 8B findings so far, or they need to be served at the end?"). */
export async function askJson(cfg, { system, user, schema, name = 'answer', maxTokens = 1200, temperature = 0.3, fetchImpl = longFetch, onText = null, loadWaitMs = LOAD_WAIT_MS, sleep = SLEEP }) {
  if (!cfg?.url) return { error: cfg?.tier === 'small' ? 'no 1.7B configured' : 'no 8B configured', ms: 0 };
  const r = await askLoaded(cfg, { system, user, schema, name, maxTokens, temperature, fetchImpl, onText, loadWaitMs, sleep });
  if (!r.error || !cfg.fallback || !UNREACHABLE.test(r.error)) return r;
  const from = cfg.url;
  Object.assign(cfg, { url: cfg.fallback.url, key: cfg.fallback.key, fallback: null, timeoutMs: Math.max(cfg.timeoutMs, (cfg.tier === 'small' ? 5 : 30) * 60_000) });
  const again = await askLoaded(cfg, { system, user, schema, name, maxTokens, temperature, fetchImpl, onText, loadWaitMs, sleep });
  return { ...again, ms: again.ms + r.ms, fell_back: { from, error: r.error } };
}

// a model server still loading its model answers 503 "Loading model" (user 2026-12-11: the plan fell back to the
// template at once): that passes, so wait for it — every 15 s, up to 10 minutes — before giving up
const LOAD_WAIT_MS = 10 * 60_000, SLEEP = (ms) => new Promise(res => setTimeout(res, ms));
const LOADING = /^http 503\b.*loading/i;
async function askLoaded(cfg, opts) {
  const t0 = Date.now();
  for (let i = 0; ; i++) {
    const r = await askOnce(cfg, opts);
    if (!r.error || !LOADING.test(r.error)) return i ? { ...r, ms: Date.now() - t0, waited_for_load: i } : r;
    if (Date.now() - t0 + 15_000 > opts.loadWaitMs) return { error: `the ${cfg.tier === 'small' ? '1.7B' : '8B'} is still loading its model after ${Math.round((Date.now() - t0) / 60_000)} min — try again in a few minutes`, ms: Date.now() - t0 };
    await opts.sleep(15_000);
  }
}

async function askOnce(cfg, { system, user, schema, name, maxTokens, temperature, fetchImpl, onText }) {
  const t0 = Date.now();
  const url = `${cfg.url}/v1/chat/completions`;
  const body = JSON.stringify({
    model: cfg.model, messages: [{ role: 'system', content: system }, { role: 'user', content: `${user}\n/no_think` }],
    temperature, max_tokens: maxTokens, cache_prompt: true, chat_template_kwargs: { enable_thinking: false }, ...(onText ? { stream: true } : {}),
    ...(schema ? { response_format: { type: 'json_schema', json_schema: { name, strict: false, schema } } } : {}),
  });
  try {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(cfg, 'POST', url, body) }, body, signal: AbortSignal.timeout(cfg.timeoutMs) });
    if (!r.ok) return { error: `http ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`, ms: Date.now() - t0 };
    let j, raw;
    if (onText && r.chunks) {
      // SSE: data: {choices:[{delta:{content}}]} … data: [DONE]; a server that ignored stream answers plain JSON
      let buf = '', all = '', sse = false, got = '', usage = null;
      const dec = new TextDecoder();   // a character may be split between two chunks
      for await (const c of r.chunks()) {
        const s = typeof c === 'string' ? c : dec.decode(c, { stream: true }); buf += s; all += s;
        for (let i; (i = buf.indexOf('\n')) >= 0;) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          sse = true;
          const d = line.slice(5).trim();
          if (d === '[DONE]') continue;
          try { const x = JSON.parse(d); const t = x.choices?.[0]?.delta?.content; if (t) { got += t; onText(got); } if (x.usage) usage = x.usage; } catch { /* a partial line */ }
        }
      }
      j = sse ? { choices: [{ message: { content: got } }], usage } : JSON.parse(all);
    } else j = await r.json();
    raw = j;
    const text = String(raw?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
    const m = text.match(/\{[\s\S]*\}/);
    let o = null; try { o = m ? JSON.parse(m[0]) : null; } catch { o = null; }
    return o ? { json: o, ms: Date.now() - t0, via: cfg.url, usage: j?.usage || null } : { error: 'malformed answer', text: text.slice(0, 400), ms: Date.now() - t0 };
  } catch (e) {
    return { error: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : (e?.cause?.code || e?.code || e?.message || 'error'), ms: Date.now() - t0 };
  }
}

/** Is the 8B idle (llama-server /slots, every slot !is_processing)? A server without /slots counts as free. */
/** A helper's progress for the page (user 2026-12-10: "I do expect the feedback while it is progressing"): the steps so
 *  far and the model's answer as it is written, as one JSON text { steps: [...], writing } for streamed()'s { partial }. */
export function progress(onText) {
  const st = { steps: [], writing: '' };
  const send = () => { try { onText?.(JSON.stringify(st)); } catch { /* the page went away */ } };
  return { step(s) { st.steps.push(String(s)); st.writing = ''; send(); }, writing(t) { st.writing = String(t).slice(-400); send(); } };
}

export async function slotsFree(cfg, { timeoutMs = 10_000 } = {}) {
  if (!cfg?.url) return false;
  const url = `${cfg.url}/slots`;
  try {
    const r = await fetch(url, { headers: authHeaders(cfg, 'GET', url, ''), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return r.status === 404 || r.status === 501;
    const s = await r.json();
    return Array.isArray(s) ? s.every(x => !x?.is_processing) : true;
  } catch { return false; }
}

/** GET <url>/health through the gate (no auth needed). → { ok, status?, error? } */
export async function llmHealth(cfg, { timeoutMs = 8000 } = {}) {
  if (!cfg?.url) return { ok: false, error: 'no 8B configured' };
  try { const r = await fetch(`${cfg.url}/health`, { signal: AbortSignal.timeout(timeoutMs) }); return { ok: r.ok, status: r.status }; }
  catch (e) { return { ok: false, error: e?.cause?.code || e?.message || 'error' }; }
}
