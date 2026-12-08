// The cryptoAnarchy LLM gate (infra/oci/llm-gate.mjs) in-process against a fake llama-server: who gets in, which key
// goes upstream, and that chaosD6 credentials (X-Chaos-Device, domain chaosd6-oci/1) never pass.
//   node tools/gate-check.mjs → "all gate checks passed"
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { loadOrCreateIdentity } from '../src/identity.mjs';
import { deviceSigner, authHeaders } from '../src/llm.mjs';

let n = 0, failed = 0;
const ok = (c, m) => { n++; if (!c) { failed++; console.log(`FAIL ${m}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-gate-'));
const home = (name) => { const h = path.join(dir, name); fs.mkdirSync(h); loadOrCreateIdentity(h); return h; };
const ana = home('ana'), eve = home('eve');
const anaSigner = deviceSigner(ana), eveSigner = deviceSigner(eve);
fs.writeFileSync(path.join(dir, 'api-key'), 'client-master\n');
fs.writeFileSync(path.join(dir, 'upstream-key'), 'llama-key\n');
fs.writeFileSync(path.join(dir, 'allow'), `# test\n${anaSigner.id}\n`);

// the fake llama-server: records the Authorization it was given
const seenAuth = [];
const llama = http.createServer((req, res) => { seenAuth.push(req.headers.authorization || ''); req.resume(); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }); });
await new Promise(r => llama.listen(0, '127.0.0.1', r));
Object.assign(process.env, {
  KEY_FILE: path.join(dir, 'api-key'), UPSTREAM_KEY_FILE: path.join(dir, 'upstream-key'), ALLOW_FILE: path.join(dir, 'allow'),
  DENY_FILE: path.join(dir, 'deny'), CA_PROFILES_REPO: path.join(dir, 'no-profiles'), UPSTREAM_BIG: `http://127.0.0.1:${llama.address().port}`,
});
const origLog = console.log; console.log = () => {};
const { startGate } = await import('../infra/oci/llm-gate.mjs');
const gate = await startGate({ port: 0, host: '127.0.0.1' });
console.log = origLog;
const base = `http://127.0.0.1:${gate.address().port}`;
const PUBLIC = 'https://ca.92-5-138-121.sslip.io';   // what the client signs (path + query only)
const p = '/llm-big/v1/chat/completions', body = '{"messages":[]}';
const post = async (headers, b = body, at = p) => { const r = await fetch(base + at, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: b }); return r.status; };

ok(await post(authHeaders({ signer: anaSigner }, 'POST', PUBLIC + p, body)) === 200, 'an allowed person with an X-CA-Device signature gets in');
ok(seenAuth.at(-1) === 'Bearer llama-key', `upstream gets the upstream key, not the client key (${seenAuth.at(-1)})`);
ok(await post({ Authorization: 'Bearer client-master' }) === 200, 'the cryptoAnarchy master key gets in');
ok(await post({ Authorization: 'Bearer llama-key' }) === 401, 'the upstream (llama) key is not a client key');
ok(await post({ Authorization: 'Bearer nope' }) === 401, 'a wrong key → 401');
ok(await post(authHeaders({ signer: eveSigner }, 'POST', PUBLIC + p, body)) === 403, 'a signed device without a cryptoAnarchy profile → 403');
const h = authHeaders({ signer: anaSigner }, 'POST', PUBLIC + p, body);
ok(await post(h, '{"messages":[1]}') === 401, 'a changed body → 401');
ok(await post(authHeaders({ signer: anaSigner }, 'POST', PUBLIC + '/llm/v1/chat/completions', body)) === 401, 'a signature for another path → 401');
const once = authHeaders({ signer: anaSigner }, 'POST', PUBLIC + p, body);
await post(once);
ok(await post(once) === 401, 'a replayed request → 401');

// a chaosD6-style request by the same person key: X-Chaos-Device, domain chaosd6-oci/1 → never accepted
const pem = fs.readFileSync(path.join(ana, 'identity.pem'), 'utf8');
const ts = Date.now(), nonce = crypto.randomBytes(12).toString('hex'), sha = crypto.createHash('sha256').update(body).digest('hex');
const sig = crypto.sign(null, Buffer.from(`chaosd6-oci/1\n${anaSigner.id}\nPOST\n${p}\n${sha}\n${ts}\n${nonce}`), crypto.createPrivateKey(pem)).toString('base64');
const chaos = Buffer.from(JSON.stringify({ id: anaSigner.id, ts, nonce, sha, sig })).toString('base64');
ok(await post({ 'X-Chaos-Device': chaos }) === 401, 'a chaosD6 header → 401 (missing X-CA-Device)');
ok(await post({ 'X-CA-Device': chaos }) === 401, 'a chaosD6-domain signature in the cryptoAnarchy header → 401');
ok((await fetch(`${base}/llm-big/health`)).status === 200, 'health passes without auth');

gate.close(); llama.close();
fs.rmSync(dir, { recursive: true, force: true });
if (failed) { console.log(`${failed}/${n} gate checks FAILED`); process.exit(1); }
console.log(`all gate checks passed (${n})`);
