// cryptoAnarchy web UI — vanilla JS over the local node's /api (src/server.mjs). No build step.
// Tabs: wallet (+ act forms), market, station (swaps, rings), map (Leaflet/OSM, SVG fallback offline), histogram, pools &
// governance, network.
// Barter economy (rules.trade.settlement 'barter', the default): nothing is paid. Every holding is a VOUCHER (a Good,
// a Service, project effort, industry effort, infrastructure participation); trades swap vouchers or give them away.
// The golden Lion only MEASURES — it is shown small, in brackets, after the item. Under 'lions' the paper money layer
// (balances, lots, expiry, prices) is shown as before. Values from the API are minor units: 100 = 1 gL.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const gl = (minor) => (minor === null || minor === undefined ? '—' : `${nf.format(minor / 100)} gL`);
/** The measure, secondary: "(≈ 24.00 gL)" small and muted. */
const glb = (minor) => (minor === null || minor === undefined || Number.isNaN(minor) ? '' : `<small class="gl">(≈ ${nf.format(minor / 100)} gL)</small>`);
const isBarter = () => (S.state?.invariant?.settlement || S.me?.rules?.trade?.settlement || 'lions') === 'barter';
const defName = (id) => S.catalog.find(d => d.id === id)?.name || id;
const VOUCHER_LABEL = { good: 'good', service: 'service', promise: 'project promise', project_effort: 'project effort', industry_effort: 'industry effort', infrastructure_participation: 'infrastructure participation' };
const voucherKind = (h) => { const d = S.catalog.find(x => x.id === h.def); return VOUCHER_LABEL[d?.raw?.voucher || h.gsp] || h.gsp; };
const valueOf = (id) => S.marketValue?.get(id) ?? S.catalog.find(d => d.id === id)?.ref_value ?? null;
const day = (iso) => (iso ? String(iso).slice(0, 10) : '—');
const defOf = (id) => S.catalog?.find(d => d.id === (typeof id === 'string' ? id.split('/').pop() : id?.id)) || null;
// infrastructure work (voucher kind infrastructure_participation): bartered only for infrastructure work (rules 1.4.0)
const isInfraWork = (id) => (defOf(id)?.raw?.voucher || defOf(id)?.voucher) === 'infrastructure_participation';
// food and drink are eaten; the rest is kept (at a station: food burns, a durable good gets the station's voucher)
const isConsumable = (id) => { const d = defOf(id); return !!d && ['food', 'drink'].includes(d.category || d.raw?.category) && (d.lifespan || d.raw?.lifespan) !== 'long'; };
const DAY = 86_400_000;

// A static, read-only copy of the app (the Firebase site, user 2026-12-09: "see the demo-* users as readonly menus"):
// tools/firebase/app-snapshot.mjs saved the demo node's answers into shards api/<n>.json keyed by the path's hash;
// window.CA_STATIC = { shards, built } is set in that copy's index.html. Nothing can be signed there.
const STATIC = typeof window !== 'undefined' && window.CA_STATIC ? window.CA_STATIC : null;
/** cyrb53: the same 53-bit hash as tools/firebase/app-snapshot.mjs, to find a path's shard */
function pathHash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
const shards = new Map();
async function snap(path) {
  const k = pathHash(path) % STATIC.shards;
  if (!shards.has(k)) shards.set(k, fetch(`api/${k}.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({})));
  const v = (await shards.get(k))[path];
  if (v === undefined) throw new Error('not in this read-only snapshot of the demo');
  return v;
}
const READ_ONLY = 'read-only: a snapshot of the demo — get the app or run a node to act';
/** an image the node draws (QR codes): its URL, or in the static copy the saved SVG */
/** the modules (true = dark) of a QR code from its text form (src/qr.mjs qrText), quiet zone included */
function qrTextModules(text) {
  const lines = String(text || '').split('\n').filter(Boolean), rows = [];
  for (const l of lines) { const cs = [...l]; rows.push(cs.map(c => c === ' ' || c === '▄'), cs.map(c => c === ' ' || c === '▀')); }
  return rows;
}
async function apiSrc(path) {
  if (!STATIC) return `/api/${path}`;
  // the static copy keeps no SVGs: the voucher's QR is drawn from its text form (src/qr.mjs qrText: two module rows
  // per line, inverted — ' ' both dark, '▄' the upper dark, '▀' the lower dark, '█' both light)
  const m = /^voucher\/([^/]+)\/qr\.svg/.exec(path);
  if (!m) throw new Error('not in this read-only snapshot of the demo');
  const rows = qrTextModules((await snap(`voucher/${m[1]}`)).text), k = 6;
  let rects = '';
  rows.forEach((r, y) => r.forEach((dark, x) => { if (dark) rects += `<rect x="${x * k}" y="${y * k}" width="${k}" height="${k}"/>`; }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${(rows[0]?.length || 1) * k} ${rows.length * k}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
async function api(path) {
  if (STATIC) return snap(path);
  const r = await fetch(`/api/${path}`);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
// The 8B's answer as it is written (user 2026-12-09: "can you show the 8B findings so far, or they needs to be served at
// the end?"): the node streams NDJSON { partial } … { done }; onPartial gets the JSON written so far, repaired.
async function postStream(path, body, onPartial) {
  if (STATIC) throw new Error(READ_ONLY);
  if (S.demo) body = { ...body, as: S.actAs || null };
  const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, stream: true }) });
  if (!r.ok || !r.body) { const j = await r.json().catch(() => ({ error: r.statusText })); throw new Error(j.error || r.statusText); }
  const rd = r.body.getReader(), dec = new TextDecoder();
  let buf = '', done = null;
  const line = (l) => {
    if (!l.trim()) return;
    const m = JSON.parse(l);
    if (m.error) throw new Error(m.error);
    if (m.done) done = m.done; else if (m.partial != null) { const pj = partialJson(m.partial); if (pj) onPartial?.(pj); }
  };
  for (;;) {
    const { value, done: end } = await rd.read();
    if (value) buf += dec.decode(value, { stream: true });
    for (let i; (i = buf.indexOf('\n')) >= 0;) { const l = buf.slice(0, i); buf = buf.slice(i + 1); line(l); }
    if (end) break;
  }
  line(buf);
  if (!done) throw new Error('the node closed the answer early');
  if (done.error) throw new Error(done.error);
  return done;
}
/** JSON cut off mid-way → the object so far (open strings and brackets closed; an unfinished last item dropped). */
function partialJson(text) {
  let s = String(text || '');
  const a = s.indexOf('{');
  if (a < 0) return null;
  s = s.slice(a);
  for (let tries = 0; tries < 8 && s.length > 1; tries++) {
    let inStr = false, escd = false;
    const st = [];
    for (const ch of s) {
      if (inStr) { if (escd) escd = false; else if (ch === '\\') escd = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === '{' || ch === '[') st.push(ch); else if (ch === '}' || ch === ']') st.pop();
    }
    const t = (s + (inStr ? '"' : '')).replace(/[,:\s]+$/, '');
    try { return JSON.parse(t + st.reverse().map(c => (c === '{' ? '}' : ']')).join('')); } catch { /* cut back */ }
    const k = s.lastIndexOf(',');
    if (k <= 0) return null;
    s = s.slice(0, k);
  }
  return null;
}
/** What the 8B has written so far, field by field (lists grow as it writes). */
function liveView(pj, fields) {
  const item = (x) => (typeof x === 'string' ? esc(x) : x && typeof x === 'object' ? esc([x.kind ? `${x.kind}:` : '', x.what || x.def || '', x.units ? `×${x.units}` : '', x.why ? `— ${x.why}` : ''].filter(Boolean).join(' ')) : esc(String(x)));
  return `<div class="live small"><div class="muted">✍ the 8B is writing — so far:</div>${fields.map(([k, label]) => {
    const v = pj?.[k];
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
    return Array.isArray(v) ? `<h4>${esc(label)}</h4><ul>${v.map(x => `<li>${item(x)}</li>`).join('')}</ul>` : `<div><b>${esc(label)}</b> ${item(v)}</div>`;
  }).join('')}</div>`;
}

async function post(path, body) {
  if (STATIC) throw new Error(READ_ONLY);
  if (S.demo) body = { ...body, as: S.actAs || null };   // demo sandbox: acts are signed as the person being viewed
  const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
}

// ---- event kinds → 7 colour groups (fixed order, dark-surface steps of the reference categorical palette) ----
const GROUPS = [
  { key: 'trade', label: 'barter (offer, accept, ring)', color: '#3987e5', types: ['offer', 'accept', 'ring', 'ring_sign'] },
  { key: 'produce', label: 'production (register, attest, fulfil)', color: '#d95926', types: ['gsp_register', 'attest', 'promise_fulfil'] },
  { key: 'member', label: 'membership (join, vouch, leave)', color: '#199e70', types: ['person_join', 'vouch', 'person_leave'] },
  { key: 'wish', label: 'wish', color: '#c98500', types: ['wish'] },
  { key: 'rate', label: 'rating', color: '#d55181', types: ['rate'] },
  { key: 'pool', label: 'giving (give, burn; transfer, exit in lions)', color: '#008300', types: ['give', 'transfer', 'burn', 'exit'] },
  { key: 'gov', label: 'governance (proposal, vote, dispute)', color: '#9085e9', types: ['proposal', 'vote', 'dispute', 'resolve'] },
];
const GROUP_OF = Object.fromEntries(GROUPS.flatMap(g => g.types.map(t => [t, g])));
const groupOf = (type) => GROUP_OF[type] || GROUPS[0];
const legendHtml = () => GROUPS.map(g => `<span><i style="background:${g.color}"></i>${esc(g.label)}</span>`).join('');

// ---- shared state ----
const S = { me: null, state: null, map: null, names: new Map(), demo: false, catalog: [], viewAs: null, marketValue: new Map() };
// a pool reads as its place (user 2026-12-09): pool:BG-22 → Sofia pool, pool:global → central pool
const poolName = (id) => { const r = String(id).slice(5); return r === 'global' ? 'central pool' : `${REGION[r] || r} pool`; };
const nameOf = (id) => (id ? S.names.get(id) || (String(id).startsWith('pool:') ? poolName(id) : String(id).slice(0, 10) + '…') : '—');
const who = (id) => `<span title="${esc(id)}">${esc(nameOf(id))}</span>`;
const shortHash = (h) => `<code title="${esc(h)}">${esc(String(h || '').slice(0, 10))}</code>`;
// ---- tables: click a header to sort (again: reverse, a third time: off), search, groups -------------------------------
// opts: { group: row → "Industry · Electronics" | "Goods · Food" …, searchMin (6: rows before the 🔍 show), key }
// Search (user 2026-12-12: "every search should be on clicking the zoom glass symbol before the header, not as an edit box
// over the property"): a 🔍 before each header; clicking it puts a search of that column in the header, Esc / empty closes it.
// Groups come from the definitions (catalog.group): Industry · <industry>, Goods / Services · <category>,
// Infrastructure · <domain>, Projects · <category>. A group header folds its rows; the select shows one group only.
const TBL = new Map();   // key → { cols, rows, empty, opts, sort, q, only, closed }
const strip = (h) => String(h ?? '').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const sortKey = (c, r) => {
  if (c.s) return c.s(r);
  const t = strip(c.f(r));
  if (!c.n) return t.toLowerCase();
  const m = t.replace(/[\s,]/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : -Infinity;
};
function table(cols, rows, empty = 'nothing yet', opts = {}) {
  const key = opts.key || `${cols.map(c => c.h).join('|')}|${empty}`;
  const t = TBL.get(key) || { sort: null, cq: {}, open: new Set(), only: '', closed: new Set() };
  Object.assign(t, { cols, rows, empty, opts });
  TBL.set(key, t);
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  const groups = opts.group ? [...new Set(rows.map(opts.group))].sort() : [];
  if (t.only && !groups.includes(t.only)) t.only = '';
  t.search = rows.length >= (opts.searchMin ?? 6);
  const tools = groups.length > 1 ? `<div class="ttools">${groups.length > 1
    ? `<select class="tgroup"><option value="">all groups (${groups.length})</option>${groups.map(g => `<option${g === t.only ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select>` : ''}</div>` : '';
  return `<div class="tbl" data-tbl="${esc(key)}">${tools}<div class="tbody">${tableBody(t)}</div></div>`;
}
function tableBody(t) {
  const { cols } = t;
  const head = `<thead><tr>${cols.map((c, i) => `<th class="${c.n ? 'n' : ''}${c.h ? ' sortable' : ''}" data-sort="${i}" title="${c.h ? 'sort' : ''}">${c.h && t.search ? `<span class="thq${t.cq[i] ? ' on' : ''}" data-q="${i}" title="search ${esc(c.h)}">🔍</span>` : ''}${t.open.has(i) ? `<input class="thqin" data-qi="${i}" type="search" value="${esc(t.cq[i] || '')}" placeholder="${esc(c.h)}…" aria-label="search ${esc(c.h)}">` : `${esc(c.h)}${t.sort?.i === i ? (t.sort.dir > 0 ? ' ▲' : ' ▼') : ''}`}</th>`).join('')}</tr></thead>`;
  return `<table>${head}<tbody>${tableRows(t)}</tbody></table>`;
}
function tableRows(t) {
  const { cols, opts } = t;
  let rows = t.rows.map(r => ({ r, g: opts.group ? opts.group(r) : '' }));
  if (t.only) rows = rows.filter(x => x.g === t.only);
  if (opts.filter) rows = rows.filter(x => opts.filter(x.r));
  for (const [i, q] of Object.entries(t.cq)) { const terms = String(q).toLowerCase().split(/\s+/).filter(Boolean); if (terms.length && cols[i]) rows = rows.filter(x => { const hay = `${Number(i) === 0 ? x.g : ''} ${strip(cols[i].f(x.r))}`.toLowerCase(); return terms.every(w => hay.includes(w)); }); }
  if (t.sort && cols[t.sort.i]) { const c = cols[t.sort.i]; rows = rows.map(x => ({ ...x, k: sortKey(c, x.r) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) * t.sort.dir); }
  if (opts.group) rows.sort((a, b) => (a.g < b.g ? -1 : a.g > b.g ? 1 : 0));   // stable: the column order stays inside a group
  const count = new Map(); for (const x of rows) count.set(x.g, (count.get(x.g) || 0) + 1);
  let body = '', last = null;
  const more = opts.limit && !t.all && rows.length > opts.limit ? rows.length - opts.limit : 0;
  if (more) rows = rows.slice(0, opts.limit);
  for (const x of rows) {
    if (opts.group && x.g !== last) { last = x.g; body += `<tr class="grp" data-grp="${esc(x.g)}"><td colspan="${cols.length}">${t.closed.has(x.g) ? '▸' : '▾'} ${esc(x.g)} <span class="muted small">${count.get(x.g)}</span></td></tr>`; }
    if (opts.group && t.closed.has(x.g)) continue;
    body += `<tr>${cols.map(c => `<td class="${c.n ? 'n' : ''}">${c.f(x.r)}</td>`).join('')}</tr>`;
  }
  if (more) body += `<tr class="tmore"><td colspan="${cols.length}"><button type="button" class="small">show ${more} more</button></td></tr>`;
  return body || `<tr><td colspan="${cols.length}" class="empty">no match</td></tr>`;
}
const redraw = (box) => { const t = TBL.get(box.dataset.tbl); if (t) box.querySelector('.tbody').innerHTML = tableBody(t); };
document.addEventListener('click', (ev) => {
  const box = ev.target.closest?.('.tbl');
  const t = box && TBL.get(box.dataset.tbl);
  if (!t) return;
  if (ev.target.closest('tr.tmore')) { t.all = true; redraw(box); return; }
  const qb = ev.target.closest('.thq'), th = ev.target.closest('th[data-sort]'), gr = ev.target.closest('tr.grp');
  if (qb) { const i = Number(qb.dataset.q); if (t.open.has(i) && !t.cq[i]) t.open.delete(i); else t.open.add(i); redraw(box); box.querySelector(`.thqin[data-qi="${i}"]`)?.focus(); return; }
  if (ev.target.closest('.thqin')) return;
  if (th && t.cols[Number(th.dataset.sort)]?.h) { const i = Number(th.dataset.sort); t.sort = t.sort?.i !== i ? { i, dir: 1 } : t.sort.dir > 0 ? { i, dir: -1 } : null; redraw(box); }
  else if (gr) { const g = gr.dataset.grp; if (t.closed.has(g)) t.closed.delete(g); else t.closed.add(g); redraw(box); }
});
document.addEventListener('input', (ev) => { if (!ev.target.matches?.('.tbl .thqin')) return; const box = ev.target.closest('.tbl'), t = TBL.get(box.dataset.tbl), i = Number(ev.target.dataset.qi); t.cq[i] = ev.target.value; if (!t.cq[i]) delete t.cq[i]; box.querySelector('tbody').innerHTML = tableRows(t); box.querySelector(`.thq[data-q="${i}"]`)?.classList.toggle('on', !!t.cq[i]); });
document.addEventListener('keydown', (ev) => { if (ev.key !== 'Escape' || !ev.target.matches?.('.tbl .thqin')) return; const box = ev.target.closest('.tbl'), t = TBL.get(box.dataset.tbl), i = Number(ev.target.dataset.qi); delete t.cq[i]; t.open.delete(i); redraw(box); });
document.addEventListener('change', (ev) => { if (!ev.target.matches?.('.tbl .tgroup')) return; const box = ev.target.closest('.tbl'); TBL.get(box.dataset.tbl).only = ev.target.value; redraw(box); });
// row buttons: one delegated click per data-<name> (tables re-render their rows when sorted or searched)
const ACTIONS = {};
const onData = (name, fn) => { ACTIONS[name] = fn; };
// a product anywhere (wallet, market, QR dialog): its provenance tree
onData('tree', b => openTree(b.dataset.tree));
onData('copy', b => { navigator.clipboard?.writeText(b.dataset.copy).then(() => { b.textContent = 'copied'; setTimeout(() => { b.textContent = 'clone branch'; }, 1500); }, () => prompt('copy:', b.dataset.copy)); });
document.addEventListener('click', (ev) => {
  for (const [name, fn] of Object.entries(ACTIONS)) { const b = ev.target.closest?.(`[data-${name}]`); if (b && !b.disabled) { fn(b); return; } }
});
// the group of a definition id (catalog.group on the node: Industry · Electronics, Goods · Food …)
const groupOfDef = (id) => S.catalogById?.get(id)?.group || 'Other';
// its Infrastructure / Industry direction ('Agro-Food / Preservation'; GET /api/catalog's place), or ''
const placeOfDef = (id) => S.catalogById?.get(id)?.place || '';
// My vouchers' lists: grouped by group, by direction, or none (newest first) — #vsort, kept on this device
const vsortOf = () => { try { return localStorage.getItem('ca.vsort') ?? 'group'; } catch { return 'group'; } };
const vgroup = () => { const k = vsortOf(); return k === 'direction' ? (r) => placeOfDef(r) || 'not placed in a direction' : k === 'group' ? groupOfDef : null; };
// the tiny group › direction line of a voucher (user 2026-12-15: "use tinier texts for group and directions")
const gdLine = (id) => { const g = groupOfDef(id), p = placeOfDef(id); return `<div class="gd">${esc(g)}${p ? ` <span class="gdsep">›</span> ${esc(p)}` : ''}</div>`; };

// ---- tabs ----
const loaded = {};
const RENDER = { wallet: renderWallet, market: renderMarket, barter: renderBarter, map: renderMap, histogram: renderHistogram, pools: renderPools, hashgraph: renderHashgraph, projects: renderProjects, governance: renderGovernanceTab, network: renderNetwork };
// Stats = map · histogram · pools · network: one tab with its own sub-tabs; #stats opens the last one seen
const STATS = ['map', 'histogram', 'pools', 'hashgraph', 'network'];
function showTab() {
  let t = (location.hash || '#wallet').slice(1);
  if (!$('#actDialog')?.open && S.camStop) { S.camStop(); S.camStop = null; if ($('#rcvCam')) $('#rcvCam').textContent = '📷 Scan'; }   // leaving the tab: the camera off
  if (t === 'stats') { t = S.statsSub || 'map'; history.replaceState(null, '', `#${t}`); }
  const name = RENDER[t] ? t : 'wallet', inStats = STATS.includes(name);
  if (inStats) S.statsSub = name;
  $$('#tabs a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${name}` || (inStats && a.getAttribute('href') === '#stats')));
  $('#statsNav').classList.toggle('hidden', !inStats);
  $$('#statsNav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === `#${name}`));
  $$('.tab').forEach(s => s.classList.toggle('active', s.id === `tab-${name}`));
  if (!loaded[name]) { loaded[name] = true; RENDER[name]().catch(e => console.error(e)); }
  else if (name === 'map') mapView?.resize?.();
  if ($('#actType')?.dataset.ready && !$('#actDialog')?.open) mountActs(name);
  else if (ACT_HOMES[name] && name !== 'wallet' && !loaded.wallet) { loaded.wallet = true; renderWallet().catch(e => console.error(e)); }   // the act form is built with the wallet
}
window.addEventListener('hashchange', showTab);
// ---- every tab's sections (user 2026-12-13: "make all the App parts to have the sections like Stats part sections
// navigation: pinned buttons"): a tab's top-level parts marked data-sec="<name>" (or "A|B": in both) are its sections;
// pinned buttons on top show one at a time (the last one seen per tab is kept); the unmarked parts always show
function setupSections() {
  for (const tab of $$('.tab')) {
    const parts = [...tab.children].filter(x => x.dataset.sec);
    const names = [...new Set(parts.flatMap(x => x.dataset.sec.split('|')))];
    if (names.length < 2) continue;
    tab.insertAdjacentHTML('afterbegin', `<nav class="subtabs secnav">${names.map(n => `<button type="button" data-secgo="${esc(n)}">${esc(n)}</button>`).join('')}</nav>`);
    let saved = null;
    try { saved = localStorage.getItem(`ca.sec.${tab.id}`); } catch { /* no storage */ }
    showSec(tab, names.includes(saved) ? saved : names[0]);
  }
  onData('secgo', b => { showSec(b.closest('.tab'), b.dataset.secgo); window.scrollTo({ top: 0 }); });
  // pinned under the header when the header is on top (on the phone it is the bottom bar)
  const hdr = () => { const r = $('header').getBoundingClientRect(); document.documentElement.style.setProperty('--hdr', `${r.top < 4 && r.bottom < innerHeight / 2 ? Math.round(r.height) : 0}px`); };
  hdr(); window.addEventListener('resize', hdr);
}
function showSec(tab, name) {
  for (const x of [...tab.children].filter(x => x.dataset.sec)) {
    const on = x.dataset.sec.split('|').includes(name);
    x.classList.toggle('secoff', !on);
    if (on && x.tagName === 'DETAILS' && !x.dataset.secOpened) { x.dataset.secOpened = '1'; x.open = true; }   // a section shows its content
  }
  $$('.secnav [data-secgo]', tab).forEach(b => b.classList.toggle('on', b.dataset.secgo === name));
  try { localStorage.setItem(`ca.sec.${tab.id}`, name); } catch { /* no storage */ }
  if (tab.id === 'tab-governance' && (name === 'Infrastructure' || name === 'Industry') && S.me) drawDirections(name === 'Industry' ? 'industry' : 'infrastructure').catch(e => console.error(e));
}
/** Show the section that holds `el` (something opened from elsewhere). */
function revealSec(el) { const p = el?.closest?.('[data-sec]'); if (p?.classList.contains('secoff')) showSec(p.closest('.tab'), p.dataset.sec.split('|')[0]); }

function roNote() { const n = $('#roNote'); if (!n) return; n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash'); n.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
// the app's version; on the phone, a newer published APK shows a banner to download it (user 2026-12-10)
async function showVersion() {
  try {
    const v = await api('version');
    S.version = v;
    const tag = `v${v.name || '?'}${v.code ? ` (${v.code}${v.mode === 'debug' ? ', debug' : ''})` : ''}`;
    $('#appVersion')?.remove();
    $('header')?.insertAdjacentHTML('beforeend', `<span id="appVersion" class="muted small" title="${v.latest ? `latest published: v${esc(v.latest.name)} (${v.latest.code}), ${esc(String(v.latest.built_at || '').slice(0, 10))}` : 'no published version seen'}">${esc(tag)}</span>`);
    if (v.update) $('main').insertAdjacentHTML('afterbegin', `<div id="updateNote" class="ronote small">⬆ A new version is out: v${esc(v.latest.name)} (${v.latest.code}${v.latest.mode === 'release' ? '' : ', ' + esc(v.latest.mode)}) — you have v${esc(v.name)} (${v.code}). <a href="${esc(v.url)}" target="_blank" rel="noopener"><button type="button" class="small">Download the update</button></a>${v.latest.mode !== v.mode ? ' <span class="muted">(another build kind: uninstall this app first, your node home is kept only within the same signing key)</span>' : ''}</div>`);
    // the rules (2026-12-29): behind the network's → update before they are in force; newer on disk → restart the node
    const r = v.rules;
    if (r?.behind) $('main').insertAdjacentHTML('afterbegin', `<div id="rulesNote" class="ronote small">⚠ The network's rules are v${esc(r.behind.version)}${r.behind.from ? ` from ${esc(String(r.behind.from).slice(0, 10))}` : ''}; this app has v${esc(r.version)}. Update it${r.behind.from && Date.now() < Date.parse(r.behind.from) ? ' before then' : ''} — ${r.behind.from && Date.now() < Date.parse(r.behind.from) ? 'after that' : 'until then'} it signs nothing (what it signed, the others might refuse).</div>`);
    else if (r?.restart) $('main').insertAdjacentHTML('afterbegin', `<div id="rulesNote" class="ronote small">↻ Rules v${esc(r.disk.version)} are installed; this node still runs v${esc(r.version)}. Restart it to use them${r.disk.from ? ` (in force from ${esc(String(r.disk.from).slice(0, 10))})` : ''}.</div>`);
  } catch { /* an older node: no /api/version */ }
}
async function boot() {
  if (STATIC) {
    document.body.classList.add('static');
    $('main').insertAdjacentHTML('afterbegin', `<div id="roNote" class="ronote small">👁 Read-only: the demo ledger as it was on ${esc(String(STATIC.built).slice(0, 10))} — pick a person in “View” and browse every tab; acting needs <a href="/crypto-anarchy">the app</a> or a node.</div>`);
    $('#tmjLink')?.remove();
  }
  const [me, state, map, catalog] = await Promise.all([api('me'), api('state'), api('map'), api('catalog').catch(() => [])]);
  if (!STATIC) showVersion();
  S.me = me; S.state = state; S.map = map; S.catalog = catalog;
  S.catalogById = new Map(catalog.map(d => [d.id, d]));
  S.marketValue = new Map((state.market || []).map(m => [m.id, m.value]));
  for (const p of map.persons) S.names.set(p.id, p.name);
  if (me.profile?.handle) S.names.set(me.id, me.profile.display_name || me.profile.handle);
  S.names.set('ledger', 'the ledger');   // it opens a recall vote by itself when an officer's feedback is under 50 %
  S.demo = me.demo ?? (await api('network').catch(() => ({ sources: [] }))).sources.some(s => s.branch === 'demo');
  document.body.classList.toggle('barter', isBarter());
  $('#footerNote').innerHTML = isBarter()
    ? 'Nothing is paid in any currency: vouchers are bartered or given away. The golden Lion <small class="gl">(≈ gL)</small> only measures what each side is worth. Every event is signed by its author and checked by every peer.'
    : 'Settlement “lions”: amounts in golden Lions (gL, 100 minor units = 1 gL) are paid. Every event is signed by its author and checked by every peer.';
  $('#badge').classList.toggle('hidden', !S.demo);
  $('#badge').textContent = me.can_play ? 'demo · sandbox' : 'demo · read-only';
  $('#asof').textContent = `as of ${String(state.as_of).replace('T', ' ').slice(0, 16)}`;
  $('#myid').textContent = S.demo && !me.wallet.joined_at ? `this node · ${me.id.slice(0, 14)}… (outside the demo)` : `${me.profile?.display_name || me.profile?.handle || 'me'} · ${me.id.slice(0, 14)}…`;
  $('#myid').title = `${me.id} — my profile & ratings`;
  $('#myid').onclick = () => { if (location.hash !== '#wallet') location.hash = '#wallet'; const p = $('#profilePanel'); revealSec(p); p.open = true; setTimeout(() => p.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); };
  hgShareBadge();
  startGspPoll();
  startGatewayPoll();
  setupSections();
  showTab();
  if (me.onboard && !STATIC) onboard();
}

// ---- the first start (user 2026-12-14: "for each new user that installs this app … he will be asked to fill his name
// (all the others are optional), and to allow the location service to get his region"; "after filled, on a waiting
// widget generate the vouchers, trades, activities and all other relevant events to be a fully participant demo-user").
// src/onboard.mjs does it as a job on the node; the widget follows its steps (a reload in between finds it running).
async function onboard() {
  const info = await api('onboard').catch(() => ({ regions: [] }));
  const regs = info.regions || [], ppl = info.people || [];
  $('main').insertAdjacentHTML('beforeend', `<dialog id="onboardDialog" class="onbdlg"><div id="onbBody"></div></dialog>`);
  const d = $('#onboardDialog'), body = $('#onbBody');
  d.addEventListener('cancel', (ev) => ev.preventDefault());   // the name is needed: no Esc
  d.showModal();
  if (info.job?.running) return wait();
  const regionOpt = (r) => `<option value="${esc(r.region)}">${esc(r.name)} (${esc(r.region)}) — ${r.members} members, ${r.free ? `${r.free} free to take over` : 'none free: a new member'}${r.stations.length ? ` · ${esc(r.stations.join(', '))}` : ''}</option>`;
  body.innerHTML = `<form id="onbForm" class="fields" autocomplete="off">
    <h3 class="wide">Welcome to cryptoAnarchy</h3>
    <div class="wide muted small">${S.demo ? 'Demo phase: you take over a member of the demo under your name — the first free one of your region, or the one you pick below (their vouchers, ratings and history, topped up to ≈ 5,000 gL) — or you start as a new member: the node makes your whole history (the monthly package, your own vouchers, wishes, trades, a barter ring, a packed deal, ratings, votes, ≈ 5,000 gL).' : 'Your profile, signed with your key: only the name is needed.'}</div>
    <label class="wide">your name <input name="name" required maxlength="64" autocomplete="name"></label>
    <div class="wide row"><button type="button" id="onbLoc">Use my location</button> <span id="onbWhere" class="small muted"></span></div>
    ${regs.length ? `<label class="wide">region <select name="region"><option value="">from my location (else Sofia, BG-22)</option>${regs.map(regionOpt).join('')}<option value="other">another region (type it below)</option></select></label>` : ''}
    ${ppl.length ? `<label class="wide">who you become <select name="take" id="onbTake"></select></label><div class="wide small muted" id="onbWho"></div>` : ''}
    <details class="wide"><summary class="muted small">more about me (optional)</summary><div class="fields">
      <label>region code <input name="region_code" placeholder="BG-22" size="7"></label>
      <label>born (year) <input name="birth_year" inputmode="numeric" size="5"></label>
      <label>gender <input name="gender" size="10"></label>
      <label class="wide">about me <input name="bio"></label></div></details>
    <div class="wide row"><button type="submit" id="onbGo">Start</button> <span id="onbOut" class="small"></span></div></form>`;
  const f = $('#onbForm'), where = $('#onbWhere'), out = $('#onbOut');
  let here = null;
  // who you become (user 2026-12-19: "an option to reuse some of the demo users to take his place"): the first free
  // member of the region, one I pick (their vouchers, trades, rings, packed deals — topped up to ≈ 5,000 gL), or a new one
  const takeSel = $('#onbTake'), whoNote = $('#onbWho');
  const fillTake = () => {
    if (!takeSel) return;
    const reg = (f.region_code?.value || '').trim().toUpperCase() || (f.region?.value && f.region.value !== 'other' ? f.region.value : '') || (here ? near(here) : '') || 'BG-22';
    const cur = takeSel.value, mine = ppl.filter(p => p.region === reg), rest = ppl.filter(p => p.region !== reg);
    const opt = (p) => `<option value="${esc(p.id)}">${esc(p.name)} (@${esc(p.handle)}) — ${glb(p.value)} · ${p.vouchers} vouchers · ${p.trades} trades · ${p.rings} rings · ${p.packs} packed deals</option>`;
    takeSel.innerHTML = `<option value="">${mine.length ? `the first free member of ${esc(REGION[reg] || reg)} (automatic)` : `a new member in ${esc(REGION[reg] || reg)} (none free there)`}</option><option value="new">a new member — your own history, made now (≈ 5,000 gL)</option>`
      + (mine.length ? `<optgroup label="take over in ${esc(REGION[reg] || reg)}">${mine.map(opt).join('')}</optgroup>` : '')
      + (rest.length ? `<optgroup label="take over elsewhere">${rest.map(opt).join('')}</optgroup>` : '');
    if ([...takeSel.options].some(o => o.value === cur)) takeSel.value = cur;
    showWho();
  };
  const showWho = () => {
    if (!whoNote) return;
    const p = ppl.find(x => x.id === takeSel.value);
    whoNote.textContent = p ? `you become ${p.name}'s place in ${p.region_name}: their vouchers, ratings (${p.score}) and history — topped up to ≈ 5,000 gL; a barter ring and a packed deal are made if they have none`
      : takeSel.value === 'new' ? 'a new member: two neighbours vouch, the monthly package, your own vouchers, wishes, trades, a barter ring, a packed deal, votes — every one a signed event'
      : 'the first free member of your region, else a new member';
  };
  if (takeSel) { takeSel.onchange = showWho; f.region?.addEventListener('change', fillTake); f.region_code?.addEventListener('input', fillTake); }
  // the region the node will find: the nearest person's (within 40 km)
  const near = (p) => { let best = null; for (const q of S.map?.persons || []) if (q.region && Number.isFinite(q.lat)) { const dd = Math.hypot(q.lat - p.lat, (q.lon - p.lon) * Math.cos(p.lat * Math.PI / 180)) * 111; if (dd <= 40 && (!best || dd < best.d)) best = { d: dd, region: q.region }; } return best?.region || null; };
  const locate = () => {
    if (!navigator.geolocation) { where.textContent = 'no location service here: pick your region'; return; }
    where.className = 'small muted'; where.textContent = 'asking for your location…';
    navigator.geolocation.getCurrentPosition((p) => {
      here = { lat: p.coords.latitude, lon: p.coords.longitude };
      const r = near(here);
      where.className = 'small ok';
      where.textContent = r ? `📍 ${REGION[r] || r} (${r})` : `📍 ${here.lat.toFixed(2)}, ${here.lon.toFixed(2)} — no demo region near: pick one, or a new member`;
      if (r && f.region && !f.region.value) f.region.value = r;
      fillTake();
    }, (e) => { where.className = 'small muted'; where.textContent = `location off (${e.code === 1 ? 'not allowed' : 'not found'}): pick your region`; }, { timeout: 15000, maximumAge: 600000 });
  };
  $('#onbLoc').onclick = locate;
  fillTake();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(f)), by = String(v.birth_year || '').trim() ? Number(v.birth_year) : undefined;
    const code = String(v.region_code || '').trim().toUpperCase(), pickR = v.region && v.region !== 'other' ? v.region : '';
    const region = code || pickR || (here ? '' : regs.length ? 'BG-22' : '');
    if (!String(v.name || '').trim()) { out.className = 'small err'; out.textContent = 'your name, please'; return; }
    if (by !== undefined && !Number.isInteger(by)) { out.className = 'small err'; out.textContent = 'born: a year, e.g. 1985'; return; }
    $('#onbGo').disabled = true; out.className = 'small muted'; out.textContent = 'starting…';
    try {
      await post('onboard', { name: v.name.trim(), ...(region ? { region } : {}), ...(v.take ? { take: v.take } : {}), ...(here && !region ? here : here ? { lat: here.lat, lon: here.lon } : {}),
        ...(by !== undefined ? { birth_year: by } : {}), ...(v.gender?.trim() ? { gender: v.gender.trim() } : {}), ...(v.bio?.trim() ? { bio: v.bio.trim() } : {}) });
      wait(v.name.trim());
    } catch (e) { $('#onbGo').disabled = false; out.className = 'small err'; out.textContent = e.message; }
  };
  f.name.focus();
  locate();   // the location service asks at once (the phone's permission prompt)

  // the waiting widget: the node's steps as they are done
  async function wait(name = '') {
    body.innerHTML = `<h3>Making your place in the demo…</h3><div class="muted small">every voucher, trade and vote is a signed event</div><ol id="onbSteps" class="onbsteps small"></ol><div id="onbEnd"></div>`;
    for (;;) {
      const j = (await api('onboard').catch(() => null))?.job;
      if (j) $('#onbSteps').innerHTML = j.steps.map((t, i) => `<li class="${i === j.steps.length - 1 && j.running ? 'now' : 'did'}">${esc(t)}</li>`).join('');
      if (j && !j.running) {
        const r = j.result;
        if (j.error || !r) { $('#onbEnd').innerHTML = `<div class="err small">${esc(j.error || 'it stopped')}</div><div class="row"><button type="button" id="onbAgain">Back</button></div>`; $('#onbAgain').onclick = () => location.reload(); return; }
        const who = esc(name || S.names.get(r.id) || r.handle);
        const msg = r.mode === 'claimed' ? `You are ${who} now: ${esc(r.was)}'s place in ${esc(REGION[r.region] || r.region)} (@${esc(r.handle)}) — their vouchers, ratings and history are yours ${glb(r.value)}${r.new_rings || r.new_packs ? ` (+ ${[r.new_rings ? 'a barter ring' : '', r.new_packs ? 'a packed deal' : ''].filter(Boolean).join(' and ')})` : ''}.`
          : r.mode === 'new' ? `Welcome, ${who}: a new member (@${esc(r.handle)}) — vouched for by ${r.vouched}, ${r.vouchers} vouchers ${glb(r.value)} (the monthly package ${glb(r.package_value)}), ${r.counts.trades} trades, ${r.counts.rings} barter ring${r.counts.rings === 1 ? '' : 's'}, ${r.counts.packs} packed deal${r.counts.packs === 1 ? '' : 's'}, ${r.counts.ratings} ratings, ${r.counts.votes} votes.`
          : 'Your profile is signed.';
        $('#onbEnd').innerHTML = `<div>${msg}</div><div class="row"><button type="button" id="onbDone">Continue</button></div>`;
        $('#onbDone').onclick = () => location.reload();
        return;
      }
      await new Promise(r => setTimeout(r, 600));
    }
  }
}

// =============================================================================================== projects
// Every project (a promise in the Projects repo): who leads it, its backers and what each brought — materials and
// project work hours (project effort vouchers) — what it delivers per share, its deliveries, and its supply chain.
// Start a new project (user 2026-12-09): the 8B (or the template) drafts a plan, checked on the node (src/project-plan.mjs);
// I edit it here and start it: gsp_register of the template (the shares) + an offer of the shares for what they ask.
function setupNewProject() {
  const out = $('#npOut'), form = $('#npForm');
  const T = S.catalog.filter(d => d.repo === 'projects' && d.gsp === 'promise');
  let last = null;   // the draft on the page: revised by the remarks, and back when a revision fails
  const ask = async (noLlm, rev = null) => {
    out.className = 'small muted'; out.textContent = noLlm ? 'planning…' : rev ? 'the 8B is revising the draft…' : 'the 8B is planning… (up to a few minutes on the OCI gate)';
    form.innerHTML = '';
    // the button shows it is working until the plan is in (user 2026-12-09: "in progress state toggled once clicked")
    const btn = noLlm ? $('#npTpl') : $('#npPlan'), label = btn.textContent;   // (the revise button goes with the form)
    $('#npPlan').disabled = $('#npTpl').disabled = true;
    btn.classList.add('busy'); btn.textContent = noLlm ? 'planning…' : '⏳ the 8B is planning…';
    const restore = () => { btn.classList.remove('busy'); btn.textContent = label; $('#npPlan').disabled = $('#npTpl').disabled = false; };
    const t0 = Date.now(), tick = noLlm ? null : setInterval(() => { out.textContent = `the 8B is ${rev ? 'revising the draft' : 'planning'}… ${Math.round((Date.now() - t0) / 1000)} s (the OCI gate takes minutes; up to 30)`; }, 1000);
    try {
      const body = { text: $('#npIdea').value.trim(), ...(noLlm ? { no_llm: true } : {}), ...(rev ? { draft: rev.draft, remarks: rev.remarks } : {}) };
      const r = noLlm ? await post('project-plan', body) : await postStream('project-plan', body, (pj) => {
        const rc = pj?.recipe && typeof pj.recipe === 'object' ? [pj.recipe.product?.name ? `${pj.recipe.product.name} — made of:` : null, ...(Array.isArray(pj.recipe.parts) ? pj.recipe.parts : []).map(x => x && `${x.name || x.id || '…'}${x.role ? ` (${x.role})` : ''}${x.labour_hours ? ` · ${x.labour_hours} h each` : ''}`)].filter(Boolean) : [];
        form.innerHTML = liveView({ ...pj, recipe_lines: rc }, [['title', 'title'], ['template', 'template'], ['recipe_lines', 'its own recipe (no template makes it)'], ['steps', 'the plan'], ['needs', 'it needs'], ['assumptions', 'it assumed'], ['questions', 'it asks you'], ['asks', 'each backer brings']]);
      });
      if (!r.plan) { out.className = 'small err'; out.textContent = (r.problems || []).join('; ') || 'no plan'; if (rev && last) drawPlan(last.p, last.problems, rev.remarks); return; }
      out.className = 'small muted';
      out.textContent = rev ? `the draft, revised by the 8B by your remarks — check it, add more remarks, or start it (${Math.round(r.ms / 1000)} s)` : r.plan.recipe ? `the 8B's plan with its own recipe for ${r.plan.recipe.product.name} — no template makes it; ${r.plan.template.name} carries only the shares (${Math.round(r.ms / 1000)} s)` : r.source === '8b+template' ? `the 8B's plan on the nearest template, checked (${Math.round(r.ms / 1000)} s)` : r.source === '8b' ? `the 8B's plan, checked (${Math.round(r.ms / 1000)} s)` : `the template's plan${r.llm_error && !noLlm ? ` — ${r.llm_error}` : ''}`;
      if (noLlm) {
        const words = $('#npIdea').value.toLowerCase().split(/[^a-zа-я0-9]+/).filter(x => x.length > 2);
        const score = (x) => words.filter(w => `${x.name} ${x.goal}`.toLowerCase().includes(w)).length;
        const best = [...(S.savedTpl || [])].sort((a, b) => score(b) - score(a))[0];
        r.plan.loadTemplate = best && score(best) > 0 ? best.id : r.plan.template.id;
      }
      drawPlan(r.plan, r.problems || []);
      if (r.plan.loadTemplate) $('[name=np_t]', form).value = r.plan.loadTemplate;
    } catch (e) {
      out.className = 'small err';
      out.textContent = /failed to fetch|networkerror|load failed/i.test(e.message) ? `lost the connection to this node after ${Math.round((Date.now() - t0) / 1000)} s — is it still running? (the template's plan answers at once)` : e.message;
      if (rev && last) drawPlan(last.p, last.problems, rev.remarks);
    } finally { if (tick) clearInterval(tick); restore(); }
  };
  const drawPlan = (p, problems, remarks = '') => {
    last = { p, problems };
    form.innerHTML = `<div class="small muted">📝 a draft — nothing is signed until <b>Start the project</b>. Edit it here, or tell the 8B what to change below.</div><div class="kv">
      <span class="k">template</span><div><select name="np_t">${T.map(t => `<option value="${esc(t.id)}" ${t.id === p.template.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}${(S.savedTpl || []).length ? `<optgroup label="from finished projects">${S.savedTpl.map(x => `<option value="${esc(x.id)}">${esc(x.name)} — ${x.delivered ? 'delivered' : 'all steps done'} ${day(x.done_at)}</option>`).join('')}</optgroup>` : ''}</select> <span id="npTplNote" class="muted small"></span></div>
      <span class="k">title</span><input name="np_title" value="${esc(p.title)}" maxlength="80">
      <span class="k">backers (shares)</span><input name="np_shares" value="${p.shares}" size="4" inputmode="numeric">
      <span class="k">open for days</span><input name="np_days" value="${p.days}" size="4" inputmode="numeric">
      <span class="k">each backer brings</span><div data-rows="np_want"><div class="rowbox"></div><button type="button" class="small" id="npAdd">+ add</button></div>
      <span class="k">measure</span><span>a share asks ${glb(p.ask_value)} for a share of ${glb(p.share_value)} ${p.fair ? '<span class="flag passed">fair</span>' : '<span class="flag yellow">check it</span>'}${p.delivers ? ` · each backer gets ${p.delivers.per_share} × ${esc(p.delivers.name || defName(p.delivers.id))}` : ''}</span>
    </div>
    ${p.recipe ? `<label class="small"><input type="checkbox" name="np_recipe" checked> the 8B's own recipe for <b>${esc(p.recipe.product.name)}</b>: ${p.recipe.parts.length} parts${p.recipe.roles?.length ? `, made by ${p.recipe.roles.map(x => `${esc(x.role)} ×${x.count}`).join(', ')}` : ''} <span class="flag yellow">proposed, not in the catalog</span> <span class="muted">kept with the project; untick to plan on the template's own product</span></label>`
      : p.fits === false ? `<div class="small err">⚠ no template makes this: the supply chain below is ${esc(p.template.name)}'s, not yours — plan with the 8B to get the product's own recipe</div>` : ''}
    <div id="npTree"></div>
    <h4>The plan <span class="muted small">one step per line — signed with the project, everyone sees it and which step is in progress</span></h4>
    <textarea name="np_steps" rows="6" class="wide">${esc((p.steps || []).join('\n'))}</textarea>
    ${p.why ? `<div class="muted small">${esc(p.why)}</div>` : ''}
    <h4>What it needs in addition <span class="muted small">one per line — kind: what (material, tool, skill, people, permission, place, information)</span></h4>
    <textarea name="np_needs" rows="3" class="wide">${esc((p.needs || []).map(n => `${n.kind}: ${n.what}`).join('\n'))}</textarea>
    ${p.assumptions?.length ? `<h4>It assumed</h4><ul class="small muted">${p.assumptions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
    ${p.questions?.length ? `<h4>It asks you</h4><div class="small">${p.questions.map((q, i) => `<label class="wide">${esc(q)} <input data-npq="${i}" placeholder="my answer"></label>`).join('')}</div>` : ''}
    <h4>Remarks for the 8B <span class="muted small">what to change — it revises this draft (with your edits above) and keeps the rest</span></h4>
    <textarea name="np_remarks" rows="3" class="wide" placeholder="e.g. the decks come from a workshop in Plovdiv, 5 days away · two woodworkers, not one · no paint, the boards stay natural · 20 backers">${esc(remarks)}</textarea>
    <div class="row"><button type="button" id="npRevise">✨ update the draft (8B)</button> <span class="small muted">${p.questions?.length ? 'your answers above go with the remarks' : ''}</span></div>
    ${problems.length ? `<div class="small">checked: ${problems.map(esc).join(' · ')}</div>` : ''}
    <div class="row"><button id="npStart">Start the project</button> <span id="npRes" class="small"></span></div>`;
    const box = $('[data-rows="np_want"] .rowbox', form);
    p.asks.forEach(x => addRow(box, 'wants', { def: x.def, units: x.units }));
    $('#npAdd').onclick = () => addRow(box, 'wants', {});
    // opening a template loads its plan (user 2026-12-09: "When I open a template load the plan there as well"): a finished
    // project's whole plan, shares and asks; a catalog template's milestones
    const loadTpl = (v) => {
      const sv = (S.savedTpl || []).find(x => x.id === v), t = sv ? T.find(x => x.id === sv.base.id) : T.find(x => x.id === v);
      if (!t) return;
      const set = (n, val) => { const el = $(`[name=${n}]`, form); if (el && val != null) el.value = val; };
      if (sv) {
        set('np_title', sv.name); set('np_shares', sv.shares);
        set('np_steps', sv.steps.join('\n')); set('np_needs', sv.needs.map(n => `${n.kind}: ${n.what}`).join('\n'));
        if (sv.asks.length) { box.innerHTML = ''; sv.asks.forEach(a => { const d = S.catalog.find(c => c.id === a.def); addRow(box, 'wants', { def: d ? { repo: d.repo, id: d.id } : a.def, units: a.units }); }); }
      } else {
        const ms = t.raw?.milestones || [];
        if (ms.length) set('np_steps', ms.map(m => `${m.name}${m.days ? ` (by day ${m.days})` : ''}`).join('\n'));
      }
      $('#npTplNote').textContent = sv ? `the plan of “${sv.name}”, finished ${day(sv.done_at)}` : `${t.raw?.milestones?.length ? 'its milestones loaded' : 'no milestones in this template'}${t.raw?.goal ? ` — ${t.raw.goal}` : ''}`;
    };
    // the supply chain it stands for, from the catalog's recipes (user 2026-12-09): redrawn with the template and the shares
    const hist = [];   // the recipes before each schedule change, for undo
    const drawTree = async (edited) => {
      const v = $('[name=np_t]', form).value, sv = (S.savedTpl || []).find(x => x.id === v), tid = sv ? sv.base.id : v;
      const shares = Math.max(1, Number($('[name=np_shares]', form).value) || 1);
      const recipe = p.recipe && $('[name=np_recipe]', form)?.checked ? p.recipe : null;
      const r = await (recipe ? post('project-tree', { template: tid, shares, recipe }) : api(`project-tree?template=${encodeURIComponent(tid)}&shares=${shares}`)).catch(e => ({ error: e.message }));
      if (edited === true && r.error && hist.length) { p.recipe = hist.pop(); alert(`the recipe: ${r.error}`); return drawTree(true); }
      if (edited === true && r.steps) {   // the plan's "Day" steps follow the new schedule; the other steps stay where they are
        const ta = $('[name=np_steps]', form), keep = ta.value.split('\n').map(x => x.trim()).filter(x => x && !/^Day \d/.test(x));
        ta.value = [...keep.slice(0, 1), ...r.steps, ...keep.slice(1)].slice(0, 16).join('\n');
      }
      const ed = recipe && !r.error ? { recipe, onRecipe: (rc) => { hist.push(p.recipe); p.recipe = rc; return drawTree(true); }, undo: hist.length ? () => { p.recipe = hist.pop(); drawTree(true); } : null } : null;
      $('#npTree').innerHTML = plannedHtml(r, { open: true, edit: ed, why: p.recipe ? 'tick “the 8B\'s own recipe” above to change them' : 'this plan is the template\'s, from the catalog — plan with the 8B for a recipe of its own' });
    };
    $('[name=np_t]', form).onchange = (ev) => { loadTpl(ev.target.value); drawTree(); };
    $('[name=np_shares]', form).addEventListener('change', drawTree);
    if ($('[name=np_recipe]', form)) $('[name=np_recipe]', form).onchange = drawTree;
    if (p.loadTemplate) loadTpl(p.loadTemplate);
    drawTree();
    // the draft as it is on the page, with the remarks and the answers, to the 8B
    $('#npRevise', form).onclick = () => {
      const qa = (p.questions || []).map((q, i) => [q, $(`[data-npq="${i}"]`, form)?.value.trim()]).filter(([, a]) => a);
      const remarks = [$('[name=np_remarks]', form).value.trim(), ...qa.map(([q, a]) => `${q} — ${a}`)].filter(Boolean).join('\n');
      if (!remarks) { $('[name=np_remarks]', form).focus(); $('[name=np_remarks]', form).placeholder = 'write what the 8B should change first'; return; }
      const tv = $('[name=np_t]', form).value, sv = (S.savedTpl || []).find(x => x.id === tv);
      const draft = { template: sv ? sv.base.id : tv, title: $('[name=np_title]', form).value.trim(), shares: Number($('[name=np_shares]', form).value) || p.shares, days: Number($('[name=np_days]', form).value) || p.days,
        asks: $$('.rowpair', box).map(r => ({ def: r.querySelector('[data-r=def]').value.split('/')[1], units: Number(r.querySelector('[data-r=units]').value) })).filter(x => x.def && x.units > 0),
        steps: $('[name=np_steps]', form).value.split('\n').map(x => x.trim()).filter(Boolean),
        needs: $('[name=np_needs]', form).value.split('\n').map(x => x.trim()).filter(Boolean).map(x => { const m = /^([a-z_]{1,20})\s*:\s*(.+)$/i.exec(x); return m ? { kind: m[1].toLowerCase(), what: m[2] } : { kind: 'information', what: x }; }),
        fits: p.fits, ...(p.recipe && $('[name=np_recipe]', form)?.checked ? { recipe: p.recipe } : {}) };
      ask(false, { draft, remarks });
    };
    $('#npStart').onclick = async () => {
      const tv = $('[name=np_t]', form).value, sv = (S.savedTpl || []).find(x => x.id === tv);
      const res = $('#npRes'), t = T.find(x => x.id === (sv ? sv.base.id : tv));
      const steps = [...new Set($('[name=np_steps]', form).value.split('\n').map(x => x.trim()).filter(Boolean))].slice(0, 16);
      const needs = $('[name=np_needs]', form).value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 16).map(x => { const m = /^([a-z_]{1,20})\s*:\s*(.+)$/i.exec(x); return m ? { kind: m[1].toLowerCase(), what: m[2].slice(0, 120) } : { kind: 'information', what: x.slice(0, 120) }; });
      const shares = Number($('[name=np_shares]', form).value), days = Number($('[name=np_days]', form).value) || 30, title = $('[name=np_title]', form).value.trim();
      const want = $$('.rowpair', box).map(r => { const [repo, id] = r.querySelector('[data-r=def]').value.split('/'); return { def: { repo, id }, units: Number(r.querySelector('[data-r=units]').value) }; }).filter(x => x.def.id && x.units > 0);
      if (!t || !Number.isInteger(shares) || shares < 1 || !want.length) { res.className = 'small err'; res.textContent = 'a template, whole shares and at least one thing each backer brings'; return; }
      res.className = 'small muted'; res.textContent = 'signing…';
      try {
        const reg = await post('act', { type: 'gsp_register', body: { def: { repo: t.repo, id: t.id }, units: shares, ...(title ? { title } : {}) } });
        if (reg.applied === false) throw new Error(`register: ${reg.why}`);
        const off = await post('act', { type: 'offer', body: { holding: reg.event._hash, units: shares, want, days } });
        if (off.applied === false) throw new Error(`shares offer: ${off.why}`);
        // the plan goes into the ledger too: everyone sees it on the project and in its supply chain
        const recipe = p.recipe && $('[name=np_recipe]', form)?.checked ? p.recipe : null;
        if (recipe && !steps.length) steps.push(`Make ${recipe.product.name} ×${shares * (recipe.units_per_share || 1)}`);
        if (steps.length) { const pl = await post('act', { type: 'project_plan', body: { project: reg.event._hash, steps, needs, ...(recipe ? { recipe } : {}), ...(p.why || sv?.goal ? { goal: (p.why || sv.goal).slice(0, 300) } : {}) } }); if (pl.applied === false) throw new Error(`plan: ${pl.why}`); }
        // started: the panel folds (user 2026-12-09: "When I start the project the 'Start a new project' will be collapsed")
        out.className = 'small ok'; out.textContent = `started “${title || t.name}”: ${shares} shares open for ${days} days${steps.length ? `, ${steps.length} steps` : ''}${reg.sandbox ? ' (sandbox)' : ''}`;
        form.innerHTML = ''; $('#npIdea').value = ''; $('#newProj').open = false;
        for (const k of ['projects', 'wallet', 'market']) loaded[k] = false;
        setTimeout(() => renderProjects().catch(e => console.error(e)), 300);
      } catch (e) { res.className = 'small err'; res.textContent = e.message; }
    };
  };
  $('#npPlan').onclick = () => ask(false);
  $('#npTpl').onclick = () => ask(true);
}

// ---- a project's plan, from the ledger (user 2026-12-09: "I want the people to see the whole plan in the supply chain
// and the part that is currently in progress"): every step with its status, the current one marked; its lead starts /
// finishes steps (project_step) and writes or revises the plan (project_plan)
const STEP_FLAG = { done: 'passed', in_progress: 'yellow', todo: 'fresh' };
const meNow = () => S.actAs || S.me?.id;
// the vouchers I marked ⇄ expendable (user 2026-12-10, first called tradeable), kept on this device per person: the 1.7B proposes them first
const expendableKey = () => `ca.expendable.${meNow() || ''}`;
const expendableSet = () => { try { return new Set(JSON.parse(localStorage.getItem(expendableKey()) ?? localStorage.getItem(`ca.tradeable.${meNow() || ''}`) ?? '[]')); } catch { return new Set(); } };
const isExpendable = (id) => expendableSet().has(id);
function toggleExpendable(id) { const s = expendableSet(), on = !s.has(id); if (on) s.add(id); else s.delete(id); try { localStorage.setItem(expendableKey(), JSON.stringify([...s])); } catch {} shareExpendable(); return on; }
// …and in my signed profile as kinds (user 2026-12-15: "list the expendable items … so I may easily know what the others
// have"): profile.expendable = the def ids, so the people of a ring see what I would give away first
function shareExpendable() {
  clearTimeout(S.expShareT);
  S.expShareT = setTimeout(() => {
    const hs = new Map((actWallet().holdings || []).map(h => [h.id, h]));
    const defs = [...new Set([...expendableSet()].map(id => hs.get(id)?.def).filter(Boolean))].slice(0, 60);
    post('profile', { expendable: defs }).catch(() => {});   // no profile yet / read-only: it stays on this device
  }, 2500);
}
function planHtml(pl, { project, lead } = {}) {
  if (!pl) return '';
  const mine = project && lead && lead === meNow();
  const btn = (s, status, label) => `<button class="small" data-pstep="${esc(project)}|${s.i}|${status}">${label}</button>`;
  return `<div class="plan"><h4>The plan <span class="muted small">${pl.done}/${pl.steps.length} done${pl.current != null ? ` · now: <b>${esc(pl.steps[pl.current].text)}</b>` : ' · all done'} · revision ${pl.rev}, ${day(pl.at)}</span></h4>
    ${pl.goal ? `<div class="small muted">${esc(pl.goal)}</div>` : ''}
    <ol class="steps small">${pl.steps.map(s => `<li class="${s.status}${s.i === pl.current ? ' current' : ''}"><span class="flag ${STEP_FLAG[s.status]}">${s.status.replace('_', ' ')}</span> ${esc(s.text)}${s.started_at ? ` <span class="muted">since ${day(s.started_at)}</span>` : ''}${s.done_at ? ` <span class="muted">done ${day(s.done_at)}</span>` : ''}${s.note ? ` <span class="muted">— ${esc(s.note)}</span>` : ''}${mine ? ` ${s.status === 'todo' ? btn(s, 'in_progress', 'start') : ''}${s.status !== 'done' ? btn(s, 'done', 'done') : btn(s, 'in_progress', 'reopen')}` : ''}</li>`).join('')}</ol>
    ${pl.needs?.length ? `<div class="small"><b>it needs</b> ${pl.needs.map(n => `<span class="chip" title="${esc(n.why || '')}">${esc(n.kind)}: ${esc(n.what)}</span>`).join(' ')}</div>` : ''}</div>`;
}
// the plan as boxes in the supply chain (user 2026-12-09: "I see no boxes in the Supply chain besides the project"):
// what the backers brought → each step, done / in progress / to do, the current one marked → what it delivers
function planFlow(t) {
  const pl = t.plan;
  if (!pl && !t.backed?.length) return '';
  const brought = new Map();
  for (const b of t.backed || []) for (const l of b.legs) { const k = l.def || l.name; const x = brought.get(k) || brought.set(k, { name: l.name, units: 0, from: new Set(), holding: l.holding }).get(k); x.units += l.units; x.from.add(b.name || b.id); }
  const inBox = brought.size ? `<div class="pf in"><div class="pfh">brought by ${(t.backed || []).length} backer${t.backed.length === 1 ? '' : 's'}</div>${[...brought.values()].map(x => `<div><a class="trace" data-tree="${esc(x.holding)}">${esc(x.name)}</a> ×${x.units}</div>`).join('')}</div>` : '<div class="pf in empty"><div class="pfh">backers</div><div class="muted">none yet — their materials and work hours come in here</div></div>';
  const box = (s) => `<div class="pf ${s.status}${s.i === pl.current ? ' current' : ''}" title="${esc(s.note || '')}"><div class="pfh">${s.i + 1}. ${s.status === 'done' ? '✓ done' : s.status === 'in_progress' ? '⏳ in progress' : 'to do'}</div><div>${esc(s.text)}</div>${s.done_at ? `<div class="muted">${day(s.done_at)}</div>` : s.started_at ? `<div class="muted">since ${day(s.started_at)}</div>` : ''}</div>`;
  // side by side (user 2026-12-11: "the supply chain is still linear"): the steps that start on the same day — the recipe's
  // "Day 3–4 · Make …" (or an older plan's ", day 3–4") — stack in one column, worked on at the same time
  const dayOf = (t) => { const m = /^Day (\d+)/.exec(t) || /, day (\d+)(?:–\d+)?$/.exec(t); return m ? Number(m[1]) : /^Find or make what the catalog lacks/.test(t) ? 1 : null; };
  const cols = [];
  for (const s of pl?.steps || []) { const dd = dayOf(s.text), c = cols.at(-1); if (dd != null && c && c.day === dd) c.steps.push(s); else cols.push({ day: dd, steps: [s] }); }
  const steps = cols.map(c => (c.steps.length > 1 ? `<div class="pfcol"><div class="pfcolh">day ${c.day} · ${c.steps.length} side by side</div>${c.steps.map(box).join('')}</div>` : box(c.steps[0])));
  const out = `<div class="pf out"><div class="pfh">delivers</div><div>${esc(t.name)}</div><div class="muted">${t.chain?.delivered ?? ''}</div></div>`;
  return `<h4>The project <span class="muted small">${pl ? `${pl.done}/${pl.steps.length} steps done${pl.current != null ? ` · now: ${esc(pl.steps[pl.current].text)}` : ' · all done'}` : 'no plan signed yet'}</span></h4>
    <div class="planflow">${[inBox, ...steps, out].join('<span class="pfa">→</span>')}</div>`;
}
/** The expected supply chain of a project (src/project-tree.mjs) as the same indented timeline. */
function plannedHtml(r, { open = false, plan = null, layout = 'draft', edit = null, why = '' } = {}) {
  if (!r || r.error) return r?.error ? `<div class="muted small">expected supply chain: ${esc(r.error)}</div>` : '';
  const late = r.late_days ? ` <span class="flag red">${r.late_days} d later than the ${r.promised_days} d it promises</span>` : r.promised_days ? ` <span class="muted">· promises ${r.promised_days} d</span>` : '';
  const who = (r.people || []).map(x => `<span class="chip" title="${esc(x.role)}">${esc(x.name)}: ${x.parts ? `${x.hours} h, ${x.parts} part${x.parts === 1 ? '' : 's'}` : x.hours ? `${x.hours} h` : /organi[sz]|coordinat|lead|manag/i.test(x.role) ? 'brings the materials' : 'free'}</span>`).join(' ');
  return `<details class="planned" ${open ? 'open' : ''}><summary><b>Expected supply chain</b> <span class="small muted"><span style="color:#9b7bea">✦ new parts</span> · ${esc(r.product.name)} ×${r.product.units} · ${r.parts} parts · ${r.hours} h of work for ${r.workers} people, side by side${(r.bars || []).some(b => b.deliver_days) ? ' · <span style="color:#f0a030">🚚 days to deliver between the workshops</span>' : ''} · ${r.days} d${late}</span></summary>
    <div class="small muted">${r.proposed ? 'from the project\'s own recipe (proposed, not in the catalog)' : 'from the catalog'}: each part's inputs and work hours; raw materials to bring: ${r.raw.map(x => `${esc(x.name)} ×${x.units}${x.proposed ? ' <span class="flag yellow">not in the catalog</span>' : ''}`).join(' · ') || '—'}${r.truncated ? ' · (cut at 120 parts)' : ''}</div>
    ${who ? `<div class="small">who does what: ${who}</div>` : ''}
    ${pbChart(r, plan, layout, edit, why)}
    <details><summary class="small">the same as a timeline, part by part</summary><div class="chainbox">${timeGraph(r)}</div></details></details>`;
}
function planEditor(p) {
  if (p.lead !== meNow()) return '';
  const steps = (p.plan?.steps || []).map(s => s.text).join('\n'), needs = (p.plan?.needs || []).map(n => `${n.kind}: ${n.what}`).join('\n');
  return `<details class="planedit"><summary class="small">${p.plan ? 'revise the plan' : '<b>add the plan</b> — so everyone sees it, and which step is in progress'}</summary>
    <textarea data-r="steps" rows="6" placeholder="one step per line">${esc(steps)}</textarea>
    <textarea data-r="needs" rows="3" placeholder="what it needs, one per line — kind: what (material, tool, skill, people, permission, place, information)">${esc(needs)}</textarea>
    <input data-r="goal" placeholder="the goal in a sentence (optional)" value="${esc(p.plan?.goal || '')}" maxlength="300">
    <div class="row"><button class="small" data-plansave="${esc(p.id)}">sign the plan</button> <span class="small pout"></span></div></details>`;
}
onData('plansave', async (b) => {
  const box = b.closest('.planedit'), out = $('.pout', box);
  const steps = $('[data-r=steps]', box).value.split('\n').map(x => x.trim()).filter(Boolean);
  const needs = $('[data-r=needs]', box).value.split('\n').map(x => x.trim()).filter(Boolean).map(x => { const m = /^([a-z_]{1,20})\s*:\s*(.+)$/i.exec(x); return m ? { kind: m[1].toLowerCase(), what: m[2] } : { kind: 'information', what: x }; });
  if (!steps.length) { out.className = 'small err pout'; out.textContent = 'at least one step'; return; }
  out.className = 'small muted pout'; out.textContent = 'signing…';
  try {
    const goal = $('[data-r=goal]', box).value.trim();
    const r = await post('act', { type: 'project_plan', body: { project: b.dataset.plansave, steps, needs, ...(goal ? { goal } : {}) } });
    if (r.applied === false) throw new Error(r.why);
    loaded.projects = false; renderProjects().catch(e => console.error(e));
  } catch (e) { out.className = 'small err pout'; out.textContent = e.message; }
});
onData('pstep', async (b) => {
  const [project, i, status] = b.dataset.pstep.split('|');
  const note = status === 'done' ? prompt('A note for everyone (optional): what was done?', '') : '';
  if (note === null) return;
  try {
    const r = await post('act', { type: 'project_step', body: { project, step: Number(i), status, ...(note ? { note } : {}) } });
    if (r.applied === false) throw new Error(r.why);
    loaded.projects = false;
    if ($('#treeDialog').open) openTree(project, { back: true });
    if (location.hash === '#projects') renderProjects().catch(e => console.error(e));
  } catch (e) { alert(e.message); }
});

// New GSP (user 2026-12-12): New Goods and New Service — the group, a title, a detailed description and the machines it
// needs (optional; the global pool sponsors them), then the 8B defines its gL reference and the rest (weight, size, how
// long it is good …; a service: how long it takes, where). Checked on the node (src/gsp-define.mjs), edited here, then
// signed: a Good is made from my vouchers (produce + its definition), a Service registered with the units I offer
// (gsp_register + its definition). A Good from the catalog is made the same way, without a definition.
function setupNewGsp(box) {
  const gsp = box.dataset.gsp, isGood = gsp === 'good', repo = isGood ? 'goods' : 'services', noun = isGood ? 'Good' : 'Service';
  const groups = () => [...new Set(S.catalog.filter(d => d.repo === repo && d.gsp === gsp && d.category).map(d => d.category))].sort();
  const label = (c) => String(c).replace(/_/g, ' ').replace(/^\w/, x => x.toUpperCase());
  let cur = null;   // the definition on the page
  box.innerHTML = `<div class="kv">
      <span class="k">based on <span class="muted">(a template, optional)</span></span><select name="g_tpl"><option value="">— nothing: a new one from scratch —</option>${optgroups(S.catalog.filter(d => d.repo === repo && d.gsp === gsp), d => d.group || 'Other', d => `<option value="${esc(d.repo)}/${esc(d.id)}">${esc(d.name)} (≈ ${nf.format(d.ref_value / 100)} gL / ${esc(d.unit)})${d.defined ? ' ✦' : ''}</option>`)}</select>
      <span class="k">group</span><div><select name="g_group">${groups().map(c => `<option value="${esc(c)}">${esc(label(c))}</option>`).join('')}<option value="">＋ a new group…</option></select> <input name="g_newgroup" class="hidden" placeholder="the new group" maxlength="30"></div>
      <span class="k">${isGood ? 'make' : 'offer'}</span><select name="g_which"><option value="">✦ a new ${noun} (not in the catalog)</option></select>
      <span class="k">title</span><input name="g_name" maxlength="80" placeholder="${isGood ? 'e.g. Smoked tomato sauce, Oak cutting board, Hand-knitted scarf' : 'e.g. Bread baking lesson, Bicycle tune-up, Garden design visit'}">
      <span class="k">detailed description</span><textarea name="g_text" rows="4" maxlength="2000" placeholder="${isGood ? 'what it is, what it is made of, how it is made, how it is used' : 'what is done, how, for whom, what the client brings'}"></textarea>
      <span class="k">machines / infrastructure <span class="muted">(optional)</span></span><div data-infra><div class="rowbox"></div><button type="button" class="small" data-infra-add>＋ a machine</button> <span class="small muted">sponsored by the global pool — not counted in its value</span></div>
    </div>
    <div class="row"><button type="button" data-g-ask>✨ define it with the 8B</button> <button type="button" class="ghost" data-g-rule title="without the 8B: like the nearest item of its group">without the 8B</button> <span class="small muted" data-g-out></span></div>
    <div data-g-def></div>`;
  const $b = (s) => box.querySelector(s), out = $b('[data-g-out]');
  const infraRow = (v = {}) => { $b('[data-infra] .rowbox').insertAdjacentHTML('beforeend', `<div class="rowpair"><input data-r="iname" value="${esc(v.name || '')}" placeholder="e.g. a cold smoker, a lathe, a bakery oven" maxlength="80"><input data-r="itext" value="${esc(v.text || '')}" placeholder="note (optional)" maxlength="200"><button type="button" class="small" data-del>×</button></div>`); const r = $b('[data-infra] .rowbox').lastElementChild; r.querySelector('[data-del]').onclick = () => r.remove(); };
  $b('[data-infra-add]').onclick = () => infraRow();
  const groupOfForm = () => ($b('[name=g_group]').value || $b('[name=g_newgroup]').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'other');
  const which = () => $b('[name=g_which]').value;
  const fillWhich = () => {
    const sel = $b('[name=g_which]'), g = $b('[name=g_group]').value, v = sel.value;
    sel.innerHTML = `<option value="">✦ a new ${noun} (not in the catalog)</option>${S.catalog.filter(d => d.repo === repo && d.gsp === gsp && (!g || d.category === g)).map(d => `<option value="${esc(d.id)}">${esc(d.name)} (≈ ${nf.format(d.ref_value / 100)} gL)${d.defined ? ' ✦' : ''}</option>`).join('')}`;
    sel.value = [...sel.options].some(o => o.value === v) ? v : '';
  };
  const showWhich = () => {   // a catalog Good / Service: no definition to make, straight to what it is made of / the units
    const id = which();
    for (const n of ['g_name', 'g_text']) $b(`[name=${n}]`).disabled = !!id;
    $b('[data-g-ask]').classList.toggle('hidden', !!id); $b('[data-g-rule]').classList.toggle('hidden', !!id); $b('[data-infra]').classList.toggle('hidden', !!id);
    if (id) { cur = null; drawSign(S.catalogById.get(id)); } else if (!cur) $b('[data-g-def]').innerHTML = '';
  };
  // a template: its group, and its description to start from; the 8B (or the button without it) starts from its numbers
  $b('[name=g_tpl]').onchange = (e) => {
    const t = S.catalog.find(d => `${d.repo}/${d.id}` === e.target.value);
    if (!t) { out.textContent = ''; return; }
    const g = $b('[name=g_group]'); if ([...g.options].some(o => o.value === t.category)) { g.value = t.category; g.dispatchEvent(new Event('change')); }
    if (!$b('[name=g_text]').value.trim() && t.raw?.text) $b('[name=g_text]').value = t.raw.text;
    if (!infra().length) for (const m of t.raw?.infrastructure || []) infraRow(m);
    out.className = 'small muted'; out.textContent = `based on ${t.name}: give it its own title and description — the 8B adapts its numbers, “without the 8B” keeps them`;
  };
  $b('[name=g_group]').onchange = (e) => { $b('[name=g_newgroup]').classList.toggle('hidden', e.target.value !== ''); fillWhich(); showWhich(); };
  $b('[name=g_which]').onchange = showWhich; fillWhich();
  const infra = () => [...box.querySelectorAll('[data-infra] .rowpair')].map(r => ({ name: r.querySelector('[data-r=iname]').value.trim(), text: r.querySelector('[data-r=itext]').value.trim() })).filter(x => x.name);
  const ask = async (noLlm) => {
    const name = $b('[name=g_name]').value.trim();
    if (name.length < 2) { $b('[name=g_name]').focus(); out.className = 'small err'; out.textContent = 'a title first'; return; }
    const btn = noLlm ? $b('[data-g-rule]') : $b('[data-g-ask]'), was = btn.textContent;
    btn.disabled = true; btn.classList.add('busy'); btn.textContent = noLlm ? 'defining…' : '⏳ the 8B is defining it…';
    const t0 = Date.now(), tick = noLlm ? null : setInterval(() => { out.textContent = `the 8B is defining the new ${noun}… ${Math.round((Date.now() - t0) / 1000)} s`; }, 1000);
    out.className = 'small muted'; out.textContent = noLlm ? 'defining…' : 'the 8B is defining it…';
    try {
      const tv = $b('[name=g_tpl]').value, template = tv ? { repo: tv.split('/')[0], id: tv.split('/').slice(1).join('/') } : null;
      const body = { gsp, group: groupOfForm(), name, text: $b('[name=g_text]').value.trim(), infrastructure: infra(), ...(template ? { template } : {}), ...(noLlm ? { no_llm: true } : {}) };
      const r = noLlm ? await post('gsp-define', body) : await postStream('gsp-define', body, (pj) => { $b('[data-g-def]').innerHTML = liveView(pj, [['unit', 'unit'], ['ref_value_gl', 'gL reference'], ['weight_kg', 'weight (kg)'], ['expiry_days', 'good for (days)'], ['duration_minutes', 'takes (minutes)'], ['why', 'why']]); });
      if (r.error || !r.define) throw new Error(r.error || (r.problems || []).join('; ') || 'no definition');
      out.className = 'small muted';
      out.textContent = r.source === 'template' ? `the template's numbers, for your own ${noun} — edit them, then ${isGood ? 'make it' : 'register it'}${r.llm_error && !noLlm ? ` (${r.llm_error})` : ''}` : r.source === '8b' ? `the 8B's definition${template ? ` from ${template.id}` : ''}, checked — edit it, then ${isGood ? 'make it' : 'register it'} (${Math.round(r.ms / 1000)} s)` : `defined by rule${r.llm_error && !noLlm ? ` — ${r.llm_error}` : ''}`;
      drawDef(r);
    } catch (e) { out.className = 'small err'; out.textContent = e.message; }
    finally { if (tick) clearInterval(tick); btn.disabled = false; btn.classList.remove('busy'); btn.textContent = was; }
  };
  $b('[data-g-ask]').onclick = () => ask(false);
  $b('[data-g-rule]').onclick = () => ask(true);
  const v = (n) => $b(`[name=${n}]`)?.value.trim() ?? '';
  const numOr = (n) => (v(n) === '' ? undefined : Number(v(n).replace(',', '.')));
  // the definition as edited on the page
  const edited = () => ({ ...cur, name: v('g_name') || cur.name, category: groupOfForm(), text: v('g_text'), unit: v('d_unit') || cur.unit, ref_value: Math.round((numOr('d_gl') || 0) * 100) || cur.ref_value,
    labour_hours: numOr('d_hours'), lifespan: v('d_life') || cur.lifespan, expiry_days: numOr('d_exp'), infrastructure: infra(),
    ...(isGood ? { weight_kg: numOr('d_kg'), size_cm: { height: numOr('d_h'), width: numOr('d_w'), depth: numOr('d_d') } } : { duration_minutes: numOr('d_min'), where: v('d_where') || cur.where }) });
  const fairText = (f) => (!f ? '' : f.verdict === 'unchecked' ? '<span class="muted">fair line: no inputs or work hours to compare</span>' : `fair line: inputs + work ≈ ${glb(f.cost)} → ×${f.ratio} <span class="flag ${f.verdict === 'fair' ? 'passed' : f.verdict === 'rejected' ? 'red' : 'yellow'}">${esc(f.verdict)}</span>`);
  const drawDef = (r) => {
    cur = r.define;
    const d = cur, num = (n, val, w = 6) => `<input name="${n}" value="${val ?? ''}" size="${w}" inputmode="decimal">`;
    $b('[data-g-def]').innerHTML = `<h4>The new ${noun}: ${esc(d.name)} <span class="muted small">${esc(repo)}/${esc(d.id)} · ${esc(label(d.category))} — nothing is signed until you ${isGood ? 'make' : 'register'} it</span></h4>
      <div class="kv">
        <span class="k">unit</span><input name="d_unit" value="${esc(d.unit)}" maxlength="30">
        <span class="k">gL reference <span class="muted">(one unit)</span></span><div>${num('d_gl', d.ref_value / 100, 8)} gL <span class="small" data-g-fair>${fairText(r.fair)}</span></div>
        <span class="k">work hours <span class="muted">(one unit)</span></span>${num('d_hours', d.labour_hours)}
        ${isGood ? `<span class="k">weight <span class="muted">(kg)</span></span>${num('d_kg', d.weight_kg)}
        <span class="k">size <span class="muted">(cm: height × width × depth)</span></span><div>${num('d_h', d.size_cm?.height, 5)} × ${num('d_w', d.size_cm?.width, 5)} × ${num('d_d', d.size_cm?.depth, 5)}</div>` : `<span class="k">takes <span class="muted">(minutes)</span></span>${num('d_min', d.duration_minutes)}
        <span class="k">where</span><select name="d_where">${[['provider_site', 'at the provider’s'], ['on_site', 'at the client’s'], ['remote', 'online']].map(([x, l]) => `<option value="${x}" ${x === d.where ? 'selected' : ''}>${l}</option>`).join('')}</select>`}
        <span class="k">lifespan</span><select name="d_life"><option value="short" ${d.lifespan === 'short' ? 'selected' : ''}>short</option><option value="long" ${d.lifespan === 'long' ? 'selected' : ''}>long</option></select>
        <span class="k">good to use for <span class="muted">(days; empty = keeps)</span></span>${num('d_exp', d.expiry_days)}
        ${isGood && d.inputs?.length ? `<span class="k">its recipe <span class="muted">(per unit)</span></span><span class="small">${d.inputs.map(x => `${esc(S.catalogById.get(x.def.id)?.name || x.def.id)} ×${x.units}`).join(' · ')}</span>` : ''}
        ${d.infrastructure?.length ? `<span class="k">machines</span><span class="small">${d.infrastructure.map(x => esc(x.name)).join(' · ')} <span class="flag fresh">sponsored by the global pool</span></span>` : ''}
      </div>
      ${r.why ? `<div class="small muted">${esc(r.why)}</div>` : ''}${(r.problems || []).length ? `<div class="small">checked: ${r.problems.map(esc).join(' · ')}</div>` : ''}
      <div data-g-sign></div>`;
    drawSign(null);
    // the fair line follows the edits (checked on the node, as when it is signed)
    let tq = null;
    $b('[data-g-def] .kv').addEventListener('input', () => { clearTimeout(tq); tq = setTimeout(async () => { const c = await post('gsp-define', { gsp, define: edited() }).catch(() => null); const f = $b('[data-g-fair]'); if (c?.fair && f) f.innerHTML = fairText(c.fair); }, 450); });
  };
  // what to sign: a Good is made from my vouchers; a Service registered with the units I offer
  const drawSign = (catalogDef) => {
    const host = catalogDef ? $b('[data-g-def]') : $b('[data-g-sign]');
    host.innerHTML = `<div class="kv">
        <span class="k">${isGood ? 'units made' : 'units I offer'}</span><input name="s_units" value="1" size="4" inputmode="numeric">
        ${isGood ? `<span class="k">made of <span class="muted">(my vouchers; burned into it)</span></span><div data-rows="s_inputs"><div class="rowbox"></div><button type="button" class="small" data-s-add>+ voucher</button></div>
        <span class="k">title <span class="muted">(optional)</span></span><input name="s_title" maxlength="120">` : ''}
        <span class="k"></span><label class="check small"><input type="checkbox" name="s_pool" value="pool:${esc(S.me.wallet.region || 'global')}"> give it to the common pool (${esc(poolName(`pool:${S.me.wallet.region || 'global'}`))})</label>
      </div>
      <div class="row"><button type="button" data-s-go>${isGood ? `Make it` : 'Register it'}</button>${catalogDef ? '' : ` <button type="button" class="ghost" data-s-gsp title="a GSP: add people as pending, prepare it together on its branch, chat, then start it">Create the GSP with others</button>`} <span class="small" data-s-res></span></div>
      <div class="small muted">${isGood ? 'made where my wallet is; a new Good still needs its attests' : 'my vouchers of it: offer them, or redeem them when the service is done'}</div>`;
    if (isGood) { const rb = host.querySelector('[data-rows=s_inputs] .rowbox'); addRow(rb, 'gives', {}); host.querySelector('[data-s-add]').onclick = () => addRow(rb, 'gives', {}); }
    host.querySelector('[data-s-go]').onclick = () => sign(catalogDef, host);
    const gb = host.querySelector('[data-s-gsp]');
    if (gb) gb.onclick = async () => {
      const res = host.querySelector('[data-s-res]');
      res.className = 'small muted'; res.textContent = 'checking…';
      try {
        const c = await post('gsp-define', { gsp, define: edited() });
        if (!c.define) throw new Error((c.problems || []).join('; ') || 'not a definition');
        if (c.fair?.verdict === 'rejected') throw new Error(`${nf.format(c.define.ref_value / 100)} gL is outside the fair line (≈ ${nf.format(c.fair.cost / 100)} gL)`);
        const d = c.define;
        const r = await gspAct('gsp_create', { gsp: d.id, kind: gsp, title: d.name, group: d.category || groupOfForm(), text: d.text || '', define: d }, res);
        if (r) { drawGspList().catch(() => {}); openGsp(d.id); }
      } catch (e) { res.className = 'small err'; res.textContent = e.message; }
    };
  };
  const sign = async (catalogDef, host) => {
    const res = host.querySelector('[data-s-res]'), units = Math.trunc(Number(host.querySelector('[name=s_units]').value));
    const say = (t, cls = 'err') => { res.className = `small ${cls}`; res.textContent = t; };
    if (!(units >= 1)) return say('whole units, at least 1');
    const inputs = isGood ? [...host.querySelectorAll('[data-rows=s_inputs] .rowpair')].map(r => ({ holding: r.querySelector('[data-r=holding]').value, units: Math.trunc(Number(r.querySelector('[data-r=units]').value)) })).filter(x => x.holding && x.units >= 1) : [];
    if (isGood && !inputs.length) return say('name what it is made of (my vouchers)');
    try {
      let def, define = null;
      if (catalogDef) def = { repo: catalogDef.repo, id: catalogDef.id };
      else {   // the page's edits, in the normal form the ledger checks
        say('checking…', 'muted');
        const c = await post('gsp-define', { gsp, define: edited() });
        if (!c.define) throw new Error((c.problems || []).join('; ') || 'not a definition');
        if (c.fair?.verdict === 'rejected') throw new Error(`${nf.format(c.define.ref_value / 100)} gL is outside the fair line: its inputs + work are ≈ ${nf.format(c.fair.cost / 100)} gL (0.25× … 3×) — lower the gL or raise the work hours`);
        define = c.define; def = { repo, id: define.id }; cur = define;
        const f = $b('[data-g-fair]'); if (f) f.innerHTML = fairText(c.fair);
      }
      say('signing…', 'muted');
      const title = isGood ? host.querySelector('[name=s_title]')?.value.trim() : '';
      const r = await post('act', { type: isGood ? 'produce' : 'gsp_register', body: { def, units, ...(isGood ? { inputs } : {}), ...(title ? { title } : {}), ...(define ? { define } : {}) } });
      if (r.applied === false) throw new Error(r.why);
      let given = '';
      const toPool = host.querySelector('[name=s_pool]');
      if (toPool?.checked) {   // made for the common pool (its priorities)
        const g = await post('act', { type: 'give', body: { holding: r.event._hash, units, to: toPool.value } }).catch(e => ({ applied: false, why: e.message }));
        given = g.applied === false ? ` — not given to the pool yet: ${g.why}` : ` and given to ${poolName(toPool.value)}`;
        loaded.pools = false;
      }
      say(`${isGood ? 'made' : 'registered'}: ${define?.name || catalogDef.name} ×${units}${define ? ' — a new definition in the ledger' : ''}${given}${r.sandbox ? ' (sandbox)' : ''}`, 'ok');
      S.catalog = await api('catalog').catch(() => S.catalog); S.catalogById = new Map(S.catalog.map(d => [d.id, d]));
      for (const k of ['wallet', 'market']) loaded[k] = false;
      fillWhich();
    } catch (e) { say(e.message); }
  };
}

// The common pool's priorities (user 2026-12-12: "a priority of the pool's services and goods that should be produced by
// the common pool … not as a rating value but a priority marker (calculated by all people's priority sets)"): my priority
// on each item is a pool wish (wish { def, units, pool, priority }); the marker P1 … P5 and the rank come from everyone's.
const KIND_NAME = { good: 'Goods', service: 'Services', industry: 'Industry', obligation: 'Obligations' };
// The pool's provisioned items (user 2026-12-12: "Define in the pool the Provisioned Goods, Provisioned Services, Provisioned
// Industry (machines that any person may use …)"), with the obligations, each with its priority marker
async function drawPoolStock() {
  const box = $('#poolStock'), sel = $('#psPool');
  if (!box) return;
  const r = await api(`pool-stock?as=${encodeURIComponent(S.actAs || S.me.id)}${sel.value ? `&pool=${encodeURIComponent(sel.value)}` : ''}`).catch(e => ({ error: e.message }));
  if (r.error) { box.innerHTML = `<div class="err small">${esc(r.error)}</div>`; return; }
  if (sel.options.length !== r.pools.length) sel.innerHTML = r.pools.map(p => `<option value="${esc(p)}">${esc(poolName(p))}</option>`).join('');
  sel.value = r.pool; sel.onchange = drawPoolStock;
  const MARK = { P1: 'red', P2: 'yellow', P3: 'fresh', P4: 'open', P5: '' };
  const part = (k, title, note) => `<details class="ringfold" ${r[k].length ? 'open' : ''}><summary><b>${title}</b> <span class="muted small">${r[k].length} kinds · ${note}</span></summary>${table([
    { h: 'item', f: x => `${esc(x.name)} <span class="muted small">${esc(x.group || '')}</span>` },
    { h: 'in the pool', n: 1, f: x => `${x.units} <span class="muted small">${esc(x.unit || '')}</span>` },
    { h: 'next month', n: 1, s: x => x.next_month ?? -1, f: x => `<b class="mono">${x.next_month ?? '—'}</b>${x.plan_factor != null && x.plan_factor !== 1 ? ` <span class="small ${x.plan_factor > 1 ? 'ok' : 'warn'}" title="${x.units} × ${x.plan_factor}: its priority ÷ the others' mean ${x.plan_mean}">×${x.plan_factor}</span>` : ''}` },
    { h: 'each', n: 1, s: x => x.value || 0, f: x => glb(x.value) },
    { h: 'priority', s: x => x.rank ?? 1e9, f: x => (x.marker ? `<span class="flag ${MARK[x.marker] || ''}">${x.marker}</span>${x.short ? ` <span class="small">${x.short} short</span>` : ''}` : '<span class="muted small">—</span>') + (k === 'obligation' && x.factor !== 1 ? ` <span class="flag ${x.factor > 1 ? 'red' : 'open'}">gL ×${x.factor}</span>` : '') },
  ], r[k], `nothing provisioned yet`, { key: `ps-${k}`, searchMin: 8 })}</details>`;
  box.innerHTML = part('good', 'Provisioned Goods', 'what the pool holds to hand out') + part('service', 'Provisioned Services', 'service vouchers given to the pool')
    + part('industry', 'Provisioned Industry', 'machines anyone may use, and their hours — inputs to make new goods, services and projects')
    + part('obligation', 'Obligations (infrastructure participation)', 'hours given to the pool; a priority moves an obligation’s gL');
}
/** From a known GSP (Governance → Industry): the New Goods / New Service panel, on that catalog item, given to that pool when made. */
function openNewGsp(gsp, defId, pool) {
  const panel = $(gsp === 'service' ? '#newSvc' : '#newGood'), box = $(gsp === 'service' ? '#nsForm' : '#ngForm');
  if (location.hash !== '#projects') location.hash = '#projects';
  revealSec(panel); panel.open = true;
  const d = S.catalogById.get(defId), g = $('[name=g_group]', box);
  if (d && [...g.options].some(o => o.value === d.category)) { g.value = d.category; g.dispatchEvent(new Event('change')); }
  const w = $('[name=g_which]', box); w.value = defId; w.dispatchEvent(new Event('change'));
  const c = $('[name=s_pool]', box); if (c) { c.checked = true; c.value = pool; c.closest('label').lastChild.textContent = ` give it to the common pool (${poolName(pool)})`; }
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// =============================================================================================== GSPs
// A GSP's life (user 2026-12-12): its creator adds people as pending, pushes it into preparation (its own Radicle
// branch: description, supply chain, prerequisites — saved only over the newest head, else my edits come back to add
// again), a chat for its people (signed messages over the live tiers; “permanent” puts one on the ledger), open to
// people who meet requirements, started (only its people see and make it), finished; saved as a template when enough is
// made and all its people agree. Invitations and unread chats show in New GSP and on its tab.
const PHASE_FLAG = { draft: 'open', preparation: 'yellow', started: 'fresh', finished: 'passed' };
const GSP_KIND = { good: 'Goods', service: 'Service', project: 'Project', industry: 'Industry' };
const asQ = () => `as=${encodeURIComponent(S.actAs || S.me.id)}`;
const govBadge = (g) => { const b = $('#govBadge'); if (!b) return; const n = g?.total || 0; b.textContent = n > 99 ? '99+' : String(n || ''); b.classList.toggle('hidden', !n); b.title = n ? `${n} vote${n === 1 ? '' : 's'} the ledger opened and waiting for me:\n${(g.votes || []).slice(0, 8).map(v => `• ${v.title}`).join('\n')}` : ''; };
const gspBadge = (n) => { const b = $('#gspBadge'); if (!b) return; b.textContent = n > 99 ? '99+' : String(n || ''); b.classList.toggle('hidden', !n); b.title = n ? `${n} new in New GSP: invitations and chats` : ''; };
let gspPoll = null;
function startGspPoll() {   // the tab's badge, wherever I am
  if (gspPoll || STATIC) return;
  const tick = () => { if (!document.hidden && S.me) api(`notifications?${asQ()}&peek=1`).then(n => { gspBadge(n.total); govBadge(n.governance); }).catch(() => {}); };
  gspPoll = setInterval(tick, 20000); tick();
}
async function gspAct(type, body, out, other_parent) {
  out.className = 'small muted'; out.textContent = 'signing…';
  const r = await post('act', { type, body, ...(other_parent ? { other_parent } : {}) }).catch(e => ({ applied: false, why: e.message }));
  out.className = r.applied === false ? 'small err' : 'small ok';
  out.textContent = r.applied === false ? r.why : `signed${r.sandbox ? ' (sandbox)' : ''}`;
  return r.applied !== false ? r : null;
}
async function drawGspInbox() {
  const box = $('#gspInbox');
  if (!box) return;
  const n = await api(`notifications?${asQ()}&peek=1`).catch(e => ({ error: e.message }));
  if (n.error) { $('#gspInboxList').innerHTML = `<div class="err small">${esc(n.error)}</div>`; return; }
  gspBadge(n.total); govBadge(n.governance);
  $('#gspInboxCount').textContent = n.total ? `${n.total} new` : '';
  const inv = n.invites.map(x => `<div class="row small"><span class="flag yellow">invited</span> <b>${esc(x.title)}</b> <span class="muted">${esc(GSP_KIND[x.kind] || x.kind)} · by ${esc(x.name)}</span>
    <button class="small" data-gspjoin="${esc(x.gsp)}">accept</button> <button class="small" data-gspdecline="${esc(x.gsp)}">decline</button> <button class="small" data-gspopen="${esc(x.gsp)}">open</button> <span class="small"></span></div>`).join('');
  const th = n.threads.filter(t => t.last).map(t => `<div class="row small">${t.unread ? `<span class="flag red">${t.unread} new</span>` : '<span class="flag">read</span>'} ${t.gsp ? '💬' : '✉'} <b>${esc(t.title)}</b> <span class="muted">${day(t.last)}</span>
    <button class="small" ${t.gsp ? `data-gspopen="${esc(t.gsp)}"` : `data-dmopen="${esc(t.with)}"`}>open</button></div>`).join('');
  $('#gspInboxList').innerHTML = inv || th ? inv + th : '<div class="empty">nothing new — invitations and chats show here</div>';
  if (document.activeElement?.id !== 'gspFRating' && document.activeElement?.id !== 'gspFGsps') { $('#gspFRating').value = n.filter?.min_rating || ''; $('#gspFGsps').value = n.filter?.min_gsps || ''; }
}
async function drawGspList() {
  const box = $('#gspList');
  if (!box) return;
  const list = await api(`gsps?${asQ()}`).catch(e => ({ error: e.message }));
  if (list.error) { box.innerHTML = `<div class="err small">${esc(list.error)}</div>`; return; }
  const pend = (g) => g.people.filter(p => p.status === 'pending').length;
  const cols = [
    { h: 'GSP', f: g => `<b>${esc(g.title)}</b> <span class="muted small">${esc(GSP_KIND[g.kind] || g.kind)} · ${esc(g.group)}</span>${g.unread ? ` <span class="flag red">${g.unread} new</span>` : ''}` },
    { h: 'phase', s: g => ['draft', 'preparation', 'started', 'finished'].indexOf(g.phase), f: g => `<span class="flag ${PHASE_FLAG[g.phase]}">${g.phase}</span>${g.saved ? ' <span class="flag passed">template</span>' : ''}${g.open && g.phase === 'preparation' ? ' <span class="flag fresh">open</span>' : ''}` },
    { h: 'people', n: 1, s: g => g.people.length, f: g => `${g.people.filter(p => p.status === 'involved').length}${pend(g) ? ` <span class="muted small">+${pend(g)} pending</span>` : ''}` },
    { h: 'me', f: g => (g.creator ? 'creator' : g.mine ? esc(g.mine) : g.eligible ? '<span class="flag fresh">I may join</span>' : g.why_not ? `<span class="muted small">needs ${esc(g.why_not)}</span>` : '—') },
    { h: '', f: g => `<button class="small" data-gspopen="${esc(g.id)}">open</button>` },
  ];
  const mine = list.filter(g => g.mine), open = list.filter(g => !g.mine && g.phase === 'preparation'), done = list.filter(g => !g.mine && g.phase === 'finished');
  $('#gspCount').textContent = `${mine.length} mine${open.length ? ` · ${open.length} open to join` : ''}`;
  box.innerHTML = table(cols, mine, 'no GSP of mine yet — Goods / Services: “Create the GSP with others”, or a project below', { key: 'gspmine', searchMin: 8 })
    + (open.length ? `<h4>Open to join</h4>${table(cols, open, '', { key: 'gspopenl' })}` : '')
    + (done.length ? `<details class="ringfold"><summary class="small">finished GSPs (${done.length})</summary>${table(cols, done, '', { key: 'gspdone' })}</details>` : '');
}
const docOfForm = (box) => ({
  description: $('[name=gd_desc]', box)?.value || '',
  supply_chain: $$('.gsprow', box).map(r => ({ what: $('[data-c=what]', r).value.trim(), units: Number($('[data-c=units]', r).value.replace(',', '.')) || 1, from: $('[data-c=from]', r).value.trim() })).filter(x => x.what),
  prerequisites: ($('[name=gd_pre]', box)?.value || '').split('\n').map(x => x.trim()).filter(Boolean),
});
const chainRow = (x = {}) => `<div class="gsprow rowpair"><input data-c="what" value="${esc(x.what || '')}" placeholder="what (an input, a part, work)" maxlength="120"><input data-c="units" value="${esc(x.units ?? 1)}" size="4" inputmode="decimal"><input data-c="from" value="${esc(x.from || '')}" placeholder="from (who / where)" maxlength="80" size="12"><button type="button" class="small" data-del>×</button></div>`;
const docText = (d) => [`description: ${d.description || ''}`, ...(d.supply_chain || []).map(x => `supply chain: ${x.what} ×${x.units}${x.from ? ` from ${x.from}` : ''}`), ...(d.prerequisites || []).map(x => `prerequisite: ${x}`)].join('\n');
async function openGsp(id) {
  const d = $('#gspDialog');
  S.gspView = { thread: `gsp:${id}`, gsp: id };
  if (!d.open) d.showModal();
  await drawGsp(id);
}
async function drawGsp(id, note = '') {
  const box = $('#gspBody');
  const g = await api(`gsp/${encodeURIComponent(id)}?${asQ()}`).catch(e => ({ error: e.message }));
  if (g.error) { box.innerHTML = `<div class="err">${esc(g.error)}</div>`; return; }
  S.gspView = { thread: `gsp:${id}`, gsp: id, base: g.branch.head || null, g };
  const inv = g.mine === 'involved', cr = g.creator, ph = g.phase;
  const doc = g.branch.doc || { description: g.text, supply_chain: (g.define?.inputs || []).map(x => ({ what: defName(x.def.id), units: x.units })), prerequisites: (g.define?.infrastructure || []).map(x => `machine: ${x.name}`) };
  const editable = inv && (ph === 'preparation' || (ph === 'draft' && cr));
  const others = [...S.map.persons].filter(p => !g.people.some(x => x.id === p.id)).sort((a, b) => a.name.localeCompare(b.name));
  const vote = g.template_vote, myVote = vote?.votes.find(v => v.id === (S.actAs || S.me.id));
  box.innerHTML = `<h3>${esc(g.title)} <span class="flag ${PHASE_FLAG[ph]}">${ph}</span>${g.saved ? ' <span class="flag passed">saved as a template</span>' : ''}</h3>
    <div class="small muted">${esc(GSP_KIND[g.kind] || g.kind)} · ${esc(g.direction ? g.direction.replace('/', ' / ') : g.group)} · created by ${esc(g.by_name)} ${day(g.at)} · branch <code>${esc(g.branch.name)}</code>${g.branch.head ? ` @ ${esc(g.branch.head.slice(0, 8))} (rev ${g.branch.doc?.rev || '?'}, ${esc(g.branch.doc?.updated_by || '')})` : ' — nothing pushed yet'}</div>
    ${note ? `<div class="small">${note}</div>` : ''}
    <h4>People</h4><div class="row small">${g.people.map(p => `<span class="chip ${p.status === 'pending' ? 'ex' : 'in'}">${esc(p.name)} <span class="muted">${esc(p.role || p.status)}</span></span>${p.id !== (S.actAs || S.me.id) ? ` <button type="button" class="small linkish" data-dmopen="${esc(p.id)}" title="message ${esc(p.name)}">✉</button>` : ''}`).join(' ')}</div>
    ${cr && (ph === 'draft' || ph === 'preparation') ? `<div class="row small">add <select data-gsp-person><option value=""></option>${others.map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.region || '')}</option>`).join('')}</select> as pending <button type="button" class="small" data-gsp-invite>add</button> <span class="small" data-gsp-out1></span></div>` : ''}
    ${g.mine === 'pending' ? `<div class="row"><span class="flag yellow">you are invited</span> <button type="button" data-gspjoin="${esc(g.id)}">accept</button> <button type="button" data-gspdecline="${esc(g.id)}">decline</button> <span class="small"></span></div>` : ''}
    ${!g.mine && g.eligible && ph === 'preparation' ? `<div class="row"><span class="flag fresh">open — you meet its requirements</span> <button type="button" data-gspjoin="${esc(g.id)}">join</button> <span class="small"></span></div>` : ''}
    ${!g.mine && g.open && !g.eligible && g.why_not ? `<div class="small muted">open to people with ${esc(g.why_not)}</div>` : ''}
    <h4>Preparation ${editable ? '<span class="muted small">— edit and push: saved on its branch only when nobody pushed since you opened it</span>' : ''}</h4>
    ${editable ? `<div class="gspdoc"><textarea name="gd_desc" rows="4" placeholder="what it is, how it is made, who does what">${esc(doc.description || '')}</textarea>
      <div class="small muted">supply chain</div><div data-gsp-chain>${(doc.supply_chain || []).map(chainRow).join('')}</div><button type="button" class="small" data-gsp-addrow>+ step</button>
      <div class="small muted">prerequisites (one a line)</div><textarea name="gd_pre" rows="3" placeholder="a permit, a place, a machine, a skill…">${esc((doc.prerequisites || []).join('\n'))}</textarea>
      <div class="row">${ph === 'draft' ? `<button type="button" data-gsp-prep>Push it into preparation</button>` : `<button type="button" data-gsp-push>Push my changes</button>`} <span class="small" data-gsp-out2></span></div><div data-gsp-conflict></div></div>`
    : `<div class="small">${esc(doc.description || '—')}</div>${(doc.supply_chain || []).length ? `<div class="small"><b>supply chain</b> ${doc.supply_chain.map(x => `${esc(x.what)} ×${x.units}${x.from ? ` <span class="muted">from ${esc(x.from)}</span>` : ''}`).join(' · ')}</div>` : ''}${(doc.prerequisites || []).length ? `<div class="small"><b>prerequisites</b> ${doc.prerequisites.map(esc).join(' · ')}</div>` : ''}`}
    ${cr && ph === 'preparation' ? `<h4>Open it <span class="muted small">— to people who meet these (empty = no requirement)</span></h4><div class="row small">rating ≥ <input name="go_rating" size="3" value="${g.open?.min_rating || ''}" inputmode="numeric"> · GSPs of the group ${esc(g.group)} ≥ <input name="go_group" size="2" value="${g.open?.group_gsps || ''}" inputmode="numeric"> · GSPs in all ≥ <input name="go_all" size="2" value="${g.open?.min_gsps || ''}" inputmode="numeric">
      <button type="button" class="small" data-gsp-open>${g.open ? 'change' : 'open it'}</button>${g.open ? ' <button type="button" class="small" data-gsp-close>close it</button>' : ''} <span class="small" data-gsp-out3></span></div>` : ''}
    ${cr && NEXT_PHASE_UI[ph] && ph !== 'draft' ? `<div class="row"><button type="button" data-gsp-next="${NEXT_PHASE_UI[ph]}">${ph === 'preparation' ? 'Start it' : 'Finish it'}</button> <span class="muted small">${ph === 'preparation' ? 'from then only its people see and make it; the invitations end' : 'everyone sees it again; anyone may make it'}</span> <span class="small" data-gsp-out4></span></div>` : ''}
    ${(ph === 'started' && inv) || ph === 'finished' ? `<h4>Make it <span class="muted small">${g.made} made so far${g.made_list.length ? ` (${g.made_list.map(m => `${esc(m.name)} ×${m.units}`).join(', ')})` : ''}</span></h4>${g.kind === 'project'
      ? (g.template_of ? `<div class="row small">shares <input name="gm_units" value="10" size="4" inputmode="numeric"> <button type="button" class="small" data-gsp-make>register the project</button> <span class="small" data-gsp-out5></span></div>` : '<div class="small muted">a project GSP registers its project from a template project</div>')
      : `<div class="row small">units <input name="gm_units" value="1" size="4" inputmode="numeric"> <button type="button" class="small" data-gsp-make>${g.kind === 'service' ? 'register them' : 'make them'}</button> <span class="small" data-gsp-out5></span></div>`}` : ''}
    ${(ph === 'started' || ph === 'finished') && inv && !g.saved ? `<h4>Save it as a template</h4>${vote && vote.status === 'open'
      ? `<div class="small">a vote is open (proposed by ${esc(nameOf(vote.by))}): ${vote.votes.map(v => `${esc(v.name)} ${v.value > 0 ? 'agrees' : 'disagrees'}`).join(', ') || 'no votes yet'} — it passes when every one of its people agrees</div>${vote.by !== (S.actAs || S.me.id) && !myVote ? `<div class="row"><button type="button" class="small" data-gsp-agree="${esc(vote.id)}">agree</button> <button type="button" class="small" data-gsp-disagree="${esc(vote.id)}">disagree</button> <span class="small" data-gsp-out6></span></div>` : ''}`
      : g.template_ready ? `<div class="row small"><button type="button" class="small" data-gsp-tpl>propose to save it as a template</button> <span class="muted">its people vote; all must agree</span> <span class="small" data-gsp-out6></span></div>${vote ? `<div class="small muted">the last vote: ${esc(vote.status)}</div>` : ''}`
      : `<div class="small muted">once ${g.kind === 'project' ? 'its project delivered' : `${g.template_units} are made (${g.made} so far)`}</div>`}` : ''}
    ${ph !== 'draft' && g.mine ? `<h4>Chat <span class="muted small">— to its ${g.people.length} people; signed, kept on their nodes</span></h4><div class="chatbox" data-chat></div>
      <div class="row"><textarea name="gc_text" rows="2" maxlength="1000" placeholder="a proposal, a question, news…"></textarea></div>
      <div class="row small"><label class="check"><input type="checkbox" name="gc_perm"> permanent <span class="muted">(on the public ledger)</span></label> <button type="button" data-chat-send>Send</button> <span class="small" data-gsp-out7></span></div>` : ph === 'draft' ? '<div class="small muted">the chat opens in preparation</div>' : ''}`;
  wireGsp(box, g);
  if (ph !== 'draft' && g.mine) drawChat(box, `gsp:${g.id}`);
}
const NEXT_PHASE_UI = { draft: 'preparation', preparation: 'started', started: 'finished' };
function wireGsp(box, g) {
  const q = (s) => box.querySelector(s), id = g.id, again = (note) => Promise.all([drawGsp(id, note), drawGspList(), drawGspInbox()]).catch(e => console.error(e));
  q('[data-gsp-invite]')?.addEventListener('click', async () => { const p = q('[data-gsp-person]').value; if (!p) return; if (await gspAct('gsp_invite', { gsp: id, person: p }, q('[data-gsp-out1]'))) again(); });
  q('[data-gsp-addrow]')?.addEventListener('click', () => q('[data-gsp-chain]').insertAdjacentHTML('beforeend', chainRow()));
  q('[data-gsp-chain]')?.addEventListener('click', (ev) => { if (ev.target.matches('[data-del]')) ev.target.closest('.gsprow').remove(); });
  const push = async (thenPhase) => {
    const out = q('[data-gsp-out2]'), mine = docOfForm(box);
    out.className = 'small muted'; out.textContent = 'pushing…';
    const r = await post('gsp-branch', { gsp: id, doc: mine, base: S.gspView.base }).catch(e => ({ error: e.message }));
    if (r.error) { out.className = 'small err'; out.textContent = r.error; return; }
    if (r.conflict) {   // no merge (user 2026-12-12): theirs is shown; my edits come back to add again
      await drawGsp(id, `<span class="flag red">conflict</span> someone pushed this GSP since you opened it${r.theirs?.updated_by ? ` (${esc(r.theirs.updated_by)}, rev ${r.theirs.rev})` : ''} — your changes were <b>not</b> saved. Their version is below; your changes, to add again:`);
      box.querySelector('[data-gsp-conflict]')?.insertAdjacentHTML('beforeend', `<pre class="small gspmine">${esc(docText(mine))}</pre>`);
      return;
    }
    if (thenPhase) { if (!(await gspAct('gsp_phase', { gsp: id, phase: 'preparation', head: r.head }, out))) return; }
    again(`<span class="flag passed">pushed</span> rev ${r.doc?.rev} on <code>${esc(r.branch)}</code> — ${esc(typeof r.pushed === 'string' ? r.pushed : r.pushed?.results?.every(x => x.ok) ? 'pushed to Radicle' : `Radicle: ${r.pushed?.results?.map(x => x.out).join('; ') || 'not pushed'}`)}`);
  };
  q('[data-gsp-push]')?.addEventListener('click', () => push(false));
  q('[data-gsp-prep]')?.addEventListener('click', () => push(true));
  const openReq = () => ({ min_rating: Number(q('[name=go_rating]').value) || 0, group_gsps: Number(q('[name=go_group]').value) || 0, min_gsps: Number(q('[name=go_all]').value) || 0 });
  q('[data-gsp-open]')?.addEventListener('click', async () => { if (await gspAct('gsp_phase', { gsp: id, phase: 'preparation', open: openReq() }, q('[data-gsp-out3]'))) again(); });
  q('[data-gsp-close]')?.addEventListener('click', async () => { if (await gspAct('gsp_phase', { gsp: id, phase: 'preparation', open: null }, q('[data-gsp-out3]'))) again(); });
  q('[data-gsp-next]')?.addEventListener('click', async (ev) => { if (await gspAct('gsp_phase', { gsp: id, phase: ev.target.dataset.gspNext }, q('[data-gsp-out4]'))) again(); });
  q('[data-gsp-make]')?.addEventListener('click', async () => {
    const units = Math.trunc(Number(q('[name=gm_units]').value));
    const def = g.kind === 'project' ? g.template_of : { repo: g.repo, id: g.def_id };
    if (await gspAct('gsp_register', { def, units, gsp: id, ...(g.kind === 'project' ? { title: g.title } : {}) }, q('[data-gsp-out5]'))) { for (const k of ['wallet', 'market']) loaded[k] = false; again(); }
  });
  q('[data-gsp-tpl]')?.addEventListener('click', async () => { if (await gspAct('proposal', { kind: 'gsp_template', gsp: id, title: `save ${g.title} as a template` }, q('[data-gsp-out6]'))) again(); });
  q('[data-gsp-agree]')?.addEventListener('click', async (ev) => { if (await gspAct('vote', { proposal: ev.target.dataset.gspAgree, value: 3 }, q('[data-gsp-out6]'))) again(); });
  q('[data-gsp-disagree]')?.addEventListener('click', async (ev) => { const c = prompt('why not? (a no needs a comment)'); if (!c) return; if (await gspAct('vote', { proposal: ev.target.dataset.gspDisagree, value: -3, comment: c }, q('[data-gsp-out6]'))) again(); });
  q('[data-chat-send]')?.addEventListener('click', () => sendChat(box, { gsp: id }));
}
// a chat thread in a box: drawn now and every few seconds while its dialog is open (what I see counts as read)
async function drawChat(box, thread) {
  const host = box.querySelector('[data-chat]');
  if (!host) return;
  const r = await api(`chat?thread=${encodeURIComponent(thread)}&${asQ()}`).catch(e => ({ error: e.message }));
  if (r.error) { host.innerHTML = `<div class="err small">${esc(r.error)}</div>`; return; }
  const atEnd = host.scrollTop + host.clientHeight >= host.scrollHeight - 8;
  host.innerHTML = r.messages.length ? r.messages.map(m => `<div class="chatmsg${m.mine ? ' mine' : ''}"><span class="small muted">${esc(m.name)} · ${esc(String(m.at).slice(0, 16).replace('T', ' '))}${m.permanent ? ' · <span class="flag">permanent</span>' : ''}</span><div>${esc(m.text)}</div></div>`).join('') : '<div class="empty small">no messages yet</div>';
  if (atEnd) host.scrollTop = host.scrollHeight;
  S.chatSeenTick = Date.now();
}
async function sendChat(box, to) {
  const ta = box.querySelector('[name=gc_text]'), perm = box.querySelector('[name=gc_perm]'), out = box.querySelector('[data-gsp-out7]');
  const text = ta.value.trim();
  if (!text) return;
  out.className = 'small muted'; out.textContent = perm.checked ? 'signing the permanent note…' : 'sending…';
  const r = await post('chat', { ...to, text, permanent: perm.checked }).catch(e => ({ error: e.message }));
  if (r.error || r.applied === false) { out.className = 'small err'; out.textContent = r.error || r.why; return; }
  out.className = 'small ok'; out.textContent = r.permanent ? 'on the ledger' : 'sent';
  ta.value = ''; perm.checked = false;   // permanent is for one note (user 2026-12-13: unchecked again once it is sent)
  await drawChat(box, S.gspView.thread);
}
async function openDm(personId) {
  const d = $('#gspDialog'), me = S.actAs || S.me.id;
  S.gspView = { thread: `dm:${[me, personId].sort().join('|')}`, dm: personId };
  $('#gspBody').innerHTML = `<h3>✉ ${esc(nameOf(personId))}</h3><div class="small muted">a direct message: signed, carried over the live tiers, kept on your two nodes; “permanent” puts it on the public ledger</div>
    <div class="chatbox" data-chat></div><div class="row"><textarea name="gc_text" rows="2" maxlength="1000" placeholder="write…"></textarea></div>
    <div class="row small"><label class="check"><input type="checkbox" name="gc_perm"> permanent <span class="muted">(on the public ledger)</span></label> <button type="button" data-chat-send>Send</button> <span class="small" data-gsp-out7></span></div>`;
  if (!d.open) d.showModal();
  $('#gspBody [data-chat-send]').onclick = () => sendChat($('#gspBody'), { to: personId });
  await drawChat($('#gspBody'), S.gspView.thread);
}
function setupGsp() {
  onData('gspopen', b => openGsp(b.dataset.gspopen));
  onData('dmopen', b => openDm(b.dataset.dmopen));
  onData('gspjoin', async b => { if (await gspAct('gsp_join', { gsp: b.dataset.gspjoin }, b.parentElement.querySelector('span.small:last-child') || b)) { drawGspInbox(); drawGspList(); if ($('#gspDialog').open && S.gspView?.gsp) drawGsp(S.gspView.gsp); } });
  onData('gspdecline', async b => { if (await gspAct('gsp_join', { gsp: b.dataset.gspdecline, decline: true }, b.parentElement.querySelector('span.small:last-child') || b)) { drawGspInbox(); drawGspList(); if ($('#gspDialog').open) $('#gspDialog').close(); } });
  $('#gspClose').onclick = () => $('#gspDialog').close();
  $('#gspDialog').addEventListener('close', () => { S.gspView = null; drawGspInbox(); drawGspList(); });
  setInterval(() => { if ($('#gspDialog').open && S.gspView?.thread && !document.hidden) drawChat($('#gspBody'), S.gspView.thread).catch(() => {}); }, 4000);
  $('#gspDmGo').onclick = () => { const p = $('#gspDmTo').value; if (p) openDm(p); };
  $('#gspDmTo').innerHTML = `<option value=""></option>${[...S.map.persons].filter(p => p.id !== (S.actAs || S.me.id)).sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.region || '')}</option>`).join('')}`;
  $('#gspFSave').onclick = async () => {
    const out = $('#gspFOut'), r = await post('chat-filter', { min_rating: $('#gspFRating').value, min_gsps: $('#gspFGsps').value }).catch(e => ({ error: e.message }));
    out.className = r.error ? 'small err' : 'small ok'; out.textContent = r.error || (r.filter ? 'saved in my profile' : 'anyone may write to me');
  };
  // a project made as a GSP (goods and services start from New Goods / New Service)
  $('#gspPrjTpl').innerHTML = `<option value="">— no template —</option>${S.catalog.filter(d => d.gsp === 'promise').map(d => `<option value="${esc(d.repo)}/${esc(d.id)}">${esc(d.name)}</option>`).join('')}`;
  // its direction: the Industry directions (Governance → Industry) — the project's branch goes under it
  api(`directions?repo=industry&${asQ()}`).then(r => { $('#gspPrjGroup').innerHTML = `<option value="">— its direction —</option>${(r.groups || []).map(g => `<optgroup label="${esc(g.group)}">${g.directions.map(d => `<option value="${esc(`${g.group}/${d.direction}`)}">${esc(d.direction)}</option>`).join('')}</optgroup>`).join('')}`; }).catch(() => {});
  $('#gspPrjGo').onclick = async () => {
    const out = $('#gspPrjOut'), title = $('#gspPrjTitle').value.trim(), direction = $('#gspPrjGroup').value, tpl = $('#gspPrjTpl').value;
    const group = (direction.split('/')[1] || 'Other').replace(/[^A-Za-z0-9 _-]+/g, ' ').trim().slice(0, 40) || 'Other';
    if (!title) { out.className = 'small err'; out.textContent = 'a title'; return; }
    const id = `prj_${title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'project'}`;
    const [repo, ...tid] = tpl.split('/');
    const r = await gspAct('gsp_create', { gsp: id, kind: 'project', title, group, ...(direction ? { direction } : {}), text: $('#gspPrjText').value.trim(), ...(tpl ? { template: { repo, id: tid.join('/') } } : {}) }, out);
    if (r) { $('#gspPrjTitle').value = ''; $('#gspPrjText').value = ''; drawGspList(); openGsp(id); }
  };
}

async function renderProjects() {
  S.savedTpl = await api('project-templates').catch(() => []);   // finished projects, reusable as templates
  if (!$('#npForm').dataset.ready) { $('#npForm').dataset.ready = '1'; setupNewProject(); }
  for (const id of ['#ngForm', '#nsForm']) if ($(id) && !$(id).dataset.ready) { $(id).dataset.ready = '1'; setupNewGsp($(id)); }
  if ($('#gspInbox') && !$('#gspInbox').dataset.ready) { $('#gspInbox').dataset.ready = '1'; setupGsp(); }
  drawGspInbox().catch(e => console.error(e)); drawGspList().catch(e => console.error(e));
  const list = await api('projects');
  const B = isBarter();
  const flag = { delivered: 'passed', funding: 'fresh', 'in progress': 'yellow', defaulted: 'red' };
  $('#projCards').innerHTML = [
    ['Projects', `<span class="v big">${list.length}</span>`],
    ['Funding now', `<span class="v">${list.filter(p => p.status === 'funding').length}</span>`],
    ['Delivered', `<span class="v">${list.filter(p => p.status === 'delivered').length}</span>`],
    ['Backers', `<span class="v">${new Set(list.flatMap(p => p.backers.map(b => b.id))).size}</span>`],
    ['Project work', `<span class="v">${list.reduce((a, p) => a + p.effort_hours, 0)} h</span> <span class="muted small">project effort vouchers brought by backers</span>`],
  ].map(([k, v]) => `<div class="card"><div class="k">${k}</div>${v}</div>`).join('');
  $('#projects').innerHTML = list.length ? list.map(p => {
    const pct = p.funding?.target ? Math.min(100, Math.round((100 * p.raised) / p.funding.target)) : null;
    return `<div class="prop proj">
      <div class="row"><span class="flag ${flag[p.status] || 'fresh'}">${esc(p.status)}</span><span class="title">${esc(p.title)}</span>
        <span class="muted small">${esc(p.def_name)} · led by ${who(p.lead)} · ${esc(p.region || '')} · since ${day(p.at)}${p.deliver_by ? ` · deliver by ${day(p.deliver_by)}` : ''}</span>
        <span style="margin-left:auto"></span><button class="small chain" data-tree="${esc(p.id)}" title="what it delivered and everything that went into it: parts, raw materials, work hours, hops">supply chain</button>
        ${p.offer && B ? `<button class="small" data-backproj="${esc(p.id)}" title="take a share: the form is filled with what the project asks for">back it</button>` : ''}</div>
      <div class="kv">
        <span class="k">delivers</span><span>${p.delivers ? `${esc(p.delivers.name)} ×${p.delivers.per_share} per share` : '—'} <span class="muted small">a share ≈ ${glb(p.share_value)}</span></span>
        <span class="k">backers</span><div class="vote-row"><div class="bar pass"><i style="width:${pct ?? Math.min(100, p.backers.length * 10)}%"></i></div><span class="mono">${p.backers.length}${p.funding?.min_backers ? ` / min ${p.funding.min_backers}` : ''}${pct !== null ? ` · ${pct} % of ${glb(p.funding.target)}` : ''}</span></div>
        ${p.offer ? `<span class="k">asks per share</span><span>${(p.offer.want || []).map(x => `${esc(defName(x.def))} ×${x.units}`).join(' + ') || 'a gift'} <span class="muted small">${p.offer.units_left} share${p.offer.units_left === 1 ? '' : 's'} left · until ${day(p.offer.expires_at)}</span></span>` : ''}
      </div>
      ${planHtml(p.plan, { project: p.id, lead: p.lead })}${planEditor(p)}
      ${p.backers.length ? `<details open><summary class="small muted">what the backers brought (${p.effort_hours} h of project work)</summary>${table([
        { h: 'backer', f: b => who(b.id) },
        { h: 'shares', n: 1, f: b => b.units },
        { h: 'brought', f: b => b.paid.map(x => `${x.effort ? '<span class="flag fresh" title="a project effort voucher: their own work hours">work</span> ' : ''}<a class="trace" data-tree="${esc(x.holding)}">${esc(x.name)}</a> ×${x.units}`).join(' · ') || '—' },
        { h: 'got', f: b => b.got.map(g => `<a class="trace" data-tree="${esc(g.holding)}">${esc(g.name)}</a> ×${g.units} <span class="muted small">${day(g.at)}</span>`).join(' · ') || '<span class="muted small">not yet</span>' },
      ], p.backers, 'no backers')}</details>` : '<div class="empty">no backers yet</div>'}
    </div>`;
  }).join('') : '<div class="empty">no projects yet — register one from the Projects repo (gsp_register) and offer its shares</div>';
  onData('backproj', b => {
    const p = list.find(x => x.id === b.dataset.backproj);
    const mine = (actWallet().holdings || []).filter(h => h.units > 0);
    const give = [];
    for (const x of p.offer.want || []) { let n = x.units; for (const h of mine.filter(h => h.def === x.def)) { if (n <= 0) break; const u = Math.min(n, h.units); give.push({ holding: h.id, units: u }); n -= u; } if (n > 0) give.push({ holding: '', units: n }); }
    prefill('accept', { offer: p.offer.id, units: 1, give });
  });
}

// =============================================================================================== wallet
async function renderWallet() {
  const sel = $('#viewAs');
  const persons = [...S.map.persons].sort((a, b) => a.name.localeCompare(b.name));
  sel.innerHTML = `<option value="">${S.demo && !S.me.wallet.joined_at ? `this node — not in the demo (${esc(S.me.id.slice(0, 10))}…)` : `me (${esc(S.me.profile?.display_name || S.me.profile?.handle || S.me.id.slice(0, 10))})`}</option>` + persons.filter(p => p.id !== S.me.id).map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.region || '')}</option>`).join('');
  // In the demo "me" is a stranger with an empty wallet: start on the first genesis member instead.
  if (S.demo && !S.me.wallet.joined_at && persons.length) sel.value = S.me.rules.start_pack.genesis?.find(g => S.names.has(g)) || persons[0].id;
  { const v = new URLSearchParams(location.search).get('view'); if (v && persons.some(p => p.id === v)) sel.value = v; }
  const note = () => { S.actAs = S.demo && S.me.can_play ? sel.value || null : null;
    $('#actNote').textContent = S.demo ? (S.me.can_play ? `Demo sandbox: acts are signed as ${sel.value ? sel.selectedOptions[0].textContent.split(' · ')[0] : 'this node'} and saved in the demo sandbox (published to its demo branches).` : 'Demo: read-only.') : 'Acts are always signed with this node’s own key.'; };
  sel.onchange = async () => { note(); await drawWallet(sel.value || null); drawFields($('#actType').value); };
  note();
  await drawWallet(sel.value || null);
  setupActForm();
  if (S.pendingPrefill) { const [t, v] = S.pendingPrefill; S.pendingPrefill = null; prefill(t, v); }
}

async function drawWallet(id) {
  await loadChoices();
  const w = id ? await api(`person/${encodeURIComponent(id)}`) : (await api('me')).wallet;
  S.viewWallet = w;
  const R = S.me.rules;
  const asOf = Date.parse(S.state.as_of);
  const expireMs = (R.expiry?.expire_days || 60) * DAY;
  const yellowSum = w.lots.filter(l => l.flagged_at).reduce((a, l) => a + l.amount, 0);
  const B = isBarter();
  const vouchers = w.holdings.filter(h => h.units > 0);
  const measured = w.measured_value ?? vouchers.reduce((a, h) => a + (h.value || 0) * h.units, 0);
  const common = [
    ['Score · voting power', `<span class="v">${w.ratings?.score ?? '—'} · ${w.ratings?.voting_power ?? '—'}</span>`],
    ['Member', `<span class="v">${w.start_paid ? 'yes' : w.joined_at ? 'awaiting vouches' : S.demo && !id ? 'not in the demo' : 'not joined'}</span>${S.demo && !id && !w.joined_at ? '<div class="muted small">this is the node’s own key; the demo ledger only has its 40 simulated people — pick one in “View”</div>' : ''}`],
    ['Region', `<span class="v">${esc(w.region || '—')}</span>`],
  ];
  $('#walletCards').innerHTML = B ? walletStrip(w, id) : ([
    ['Vouchers', `<span class="v big">${vouchers.length}</span> <span class="muted small">${vouchers.reduce((a, h) => a + h.units, 0)} units</span>`],
    ['Measured value', `<span class="v">${glb(measured) || '—'}</span>`],
    ['Wealth share', w.wealth?.mean ? `<span class="v ${w.wealth.share < 1 ? 'err' : ''}" title="at or under the members' average you get the whole monthly package and the full barter tolerance; above it both halve for every average more">${Math.round(w.wealth.share * 100)} %</span> <span class="muted small">vs average ${glb(w.wealth.mean)} (${esc(w.wealth.month)}) · tolerance ±${w.wealth.tolerance_pct} %${w.wealth.seller_tolerance_pct > w.wealth.tolerance_pct ? ` (as a seller ±${w.wealth.seller_tolerance_pct} %: your trade rating)` : ''}</span>` : '<span class="v">100 %</span> <span class="muted small">measured at the first month close</span>'],
    ['Expiring next', (w.expiring || []).length ? `<div class="small">${w.expiring.slice(0, 3).map(x => `<div><span class="mono ${Date.parse(x.at) - Date.parse(S.state.as_of) < 7 * DAY ? 'err' : 'muted'}">${day(x.at)}</span> ${esc(x.name)} ×${x.units}</div>`).join('')}</div><div class="muted small">unbartered vouchers go to the common pool${(w.expired || []).length ? ` · ${w.expired.length} expired so far` : ''}</div>` : '<span class="v">—</span>'],
    ['Rings', `<span class="v">${(w.rings || []).filter(r => r.status === 'done').length} done · ${(w.rings || []).filter(r => r.status === 'open').length} open</span>`],
    ...common,
  ], [
    ['Balance', `<span class="v big">${gl(w.balance)}</span>`],
    ['Lots', `<span class="v">${w.lots.length}</span>`],
    ['Yellow-flagged', `<span class="v">${gl(yellowSum)}</span>`],
    ['Holdings', `<span class="v">${w.holdings.length}</span>`],
    ...common,
  ])[1].map(([k, v]) => `<div class="card"><div class="k">${k}</div>${v}</div>`).join('') + (!B && w.rich ? '<div class="card"><div class="k">Note</div><span class="v small">rich: receiving does not reset lot clocks</span></div>' : '');
  $('#vouchersTitle').innerHTML = B ? 'My vouchers' : 'My holdings';
  $('#vouchersTitle').title = B ? 'what I can barter or give; the gL in brackets only measures — click: my notices' : 'click: my notices';
  // how many, what they measure, my wealth share: in the title, small (user 2026-12-09: "part of the My vouchers title
  // somehow in a pretty visual way")
  { const units = vouchers.reduce((a, h) => a + h.units, 0), sh = w.wealth?.mean ? w.wealth.share : null;
    const shTip = w.wealth?.mean ? `${Math.round(sh * 100)} % of the monthly package and of the barter tolerance: measured ${strip(glb(measured))} vs the members' average ${strip(glb(w.wealth.mean))} (${w.wealth.month}) · tolerance ±${w.wealth.tolerance_pct} %${w.wealth.seller_tolerance_pct > w.wealth.tolerance_pct ? ` (as a seller ±${w.wealth.seller_tolerance_pct} %: your trade rating)` : ''} — at or under the average you get it all; above it both halve for every average more` : 'measured at the first month close';
    $('#vstats').innerHTML = !B ? '' : `<span class="pill" title="${vouchers.length} vouchers, ${units} units">${vouchers.length} <span class="muted">vouchers ·</span> ${units} <span class="muted">units</span></span>
      <span class="pill" title="what they measure together (gL only measures; nothing is paid)">${glb(measured) || '—'}</span>
      <span class="pill meter ${sh != null && sh < 1 ? 'low' : ''}" title="${esc(shTip)}"><span class="muted">share</span> ${sh != null ? Math.round(sh * 100) : 100} %<i style="width:${Math.round((sh ?? 1) * 100)}%"></i></span>`; }
  $('#regBtn').onclick = () => prefill('gsp_register', {});
  $('#wishBtn').onclick = () => prefill('wish', {});

  $('#lots').innerHTML = `<div class="scrollx">${table([
    { h: 'serial', f: l => `<code>${esc(l.serial.slice(0, 10))}</code>` },
    { h: 'amount', n: 1, f: l => gl(l.amount) },
    { h: 'since', f: l => day(l.since) },
    { h: 'state', f: l => {
      const left = Math.ceil((Date.parse(l.since) + expireMs - asOf) / DAY);
      return l.flagged_at ? `<span class="flag ${left <= 7 ? 'red' : 'yellow'}">yellow · expires in ${left} d</span>` : `<span class="flag fresh">${left} d left</span>`;
    } },
  ], w.lots, 'no golden Lions')}</div>`;

  // each voucher: 🔔 when it expires, ⚠ within a week, ⛔ within 3 days (user 2026-12-09: instead of the "Expiring next" card)
  const expOf = new Map((w.expiring || []).map(x => [x.holding, x.at]));
  const expMark = (h) => {
    const at = expOf.get(h.id);
    if (!at) return '';
    const left = Math.ceil((Date.parse(at) - asOf) / DAY), tip = `expires ${day(at)} (in ${left} day${left === 1 ? '' : 's'}) — unbartered, it goes to the common pool`;
    return `<span class="exp ${left <= 3 ? 'alert' : left <= 7 ? 'warn' : ''}" title="${esc(tip)}">${left <= 3 ? '⛔' : left <= 7 ? '⚠' : '🔔'}${left <= 7 ? ` ${left} d` : ''}</span> `;
  };
  const vg = vgroup(), byDef = (f) => (vg ? { group: (r) => vg(f(r)) } : {});
  $('#holdings').innerHTML = `<div class="scrollx">${table(B ? [
    { h: 'voucher', f: h => `${expMark(h)}<a class="trace" data-tree="${esc(h.id)}" title="where it comes from: its inputs, owners, places and times">${esc(h.name || h.def)}</a> ×${h.units} ${h.gw && !h.value ? '<small class="gl">(no gL yet)</small>' : glb((h.value || 0) * h.units)} <span class="muted small">${esc(voucherKind(h))}</span>${h.gw ? gwBadge(h) : ''}${gdLine(h.def)}`, s: h => (h.name || h.def).toLowerCase() },
    { h: 'state', f: h => (h.gw ? gwStateCell(h) : h.obligation ? `<span class="flag yellow" title="comes with the monthly package; not transferable">owed · by ${day(h.deliver_by)}</span>` : h.gsp === 'good' && !h.minted ? '<span class="flag yellow">awaiting attests</span>' : h.deliver_by ? `<span class="muted small">deliver by ${day(h.deliver_by)}</span>` : '<span class="flag fresh">ready</span>') },
    { h: 'where', f: h => (h.stocked_at?.length ? h.stocked_at.map(x => `${who(x.station)} ×${x.units}`).join(', ') : h.gsp === 'good' ? '<span class="muted small">with its holder</span>' : '—'), s: h => h.stocked_at?.length || 0 },
    { h: '', f: h => (h.obligation
      ? `<button class="small" data-done="${esc(h.id)}" title="I did these hours: the Infrastructure station (the site) confirms them — all, or the part done so far">done</button> <button class="small" data-otrade="${esc(h.id)}" title="barter these owed hours for other infrastructure work that suits me better (person to person)">trade</button>`
      : h.gw ? `<button class="small" data-sell="${esc(h.id)}">offer</button> <button class="small" data-give="${esc(h.id)}">give</button> ${h.gw.issuer === w.id
        ? `<button class="small" data-gwoff="${esc(h.id)}" title="back in ${esc(h.gw.system_name)}: the voucher burns and ${esc(h.gw.system_name)} unlocks it (turning the toggle off there does the same)">turn off</button>`
        : `<button class="small" data-gwget="${esc(h.id)}" title="${esc(h.gw.system_name)} of its registrant hands it over to my own ${esc(h.gw.realm)}: the voucher burns, my system takes it in">collect in ${esc(h.gw.realm)}</button>`}`
      : `<button class="small" data-sell="${esc(h.id)}">offer</button> <button class="small" data-give="${esc(h.id)}">give</button> <button class="small" data-use="${esc(h.id)}" title="${h.gsp === 'good' ? 'eaten / used up, or picked up at a station' : 'received from its provider'}: burns it">use/burn</button>${h.gsp === 'good' && h.stocked_at?.length ? ` <button class="small" data-home="${esc(h.id)}" title="${isConsumable(h.def) ? 'take it at the Barter station: food is eaten — the voucher burns (asks first)' : 'take it home from the Barter station: my voucher burns and the station issues me its own (traceable)'}">take at station</button>` : ''}`)
      + (h.obligation ? '' : ` <button class="small expendable${isExpendable(h.id) ? ' on' : ''}" data-expendable="${esc(h.id)}" title="expendable: the station's 1.7B proposes it first when I only say what I want in a Shopping">⇄</button>`)
      + ` <button class="small" data-qr="${esc(h.id)}" title="a signed card of this voucher as a QR code, to share; and where it has been">QR</button>` },
  ] : [
    { h: 'item', f: h => `${esc(h.name || h.def)} <span class="muted small">${esc(h.gsp)}</span>${gdLine(h.def)}`, s: h => (h.name || h.def).toLowerCase() },
    { h: 'units', n: 1, f: h => h.units },
    { h: 'value/unit', n: 1, f: h => gl(h.value) },
    { h: 'minted', f: h => (h.minted ? day(h.minted) : h.gsp === 'good' ? '<span class="flag yellow">awaiting attests</span>' : '—') },
    { h: 'id', f: h => shortHash(h.id) },
    { h: '', f: h => `<button class="small" data-sell="${esc(h.id)}">sell</button> <button class="small" data-qr="${esc(h.id)}">QR</button>` },
  ], vouchers, B ? 'no vouchers — register what you make, do or give (gsp_register)' : 'no holdings', byDef(h => h.def))}</div>`;
  onData('sell', b => prefill('offer', { holding: b.dataset.sell }));
  onData('give', b => prefill('give', { holding: b.dataset.give, units: 1, to: `pool:${w.region || 'global'}` }));
  onData('qr', b => openQr(b.dataset.qr));
  onData('use', b => { const h = vouchers.find(x => x.id === b.dataset.use); prefill('redeem', { holding: b.dataset.use, units: 1, ...(h && h.gsp !== 'good' && h.author ? { provider: h.author } : {}) }); });
  onData('done', b => prefill('redeem', { holding: b.dataset.done, units: 1, station: 'any' }));
  onData('gwoff', b => { const h = vouchers.find(x => x.id === b.dataset.gwoff); if (h && confirm(`Turn ${h.name} off?\n\nThe voucher burns and ${h.gw.system_name} unlocks it there again.`)) submitAct('burn', { holding: h.id, units: h.units }, undefined, $('#actResult')); });
  onData('gwget', b => { const h = vouchers.find(x => x.id === b.dataset.gwget); if (h && confirm(`Collect ${h.name} ×${h.units} in your ${h.gw.realm}?\n\nThe voucher burns; ${h.gw.system_name} of its registrant hands it over, and your own ${h.gw.realm} takes it in (open it with cryptoAnarchy running).`)) submitAct('redeem', { holding: h.id, units: h.units }, undefined, $('#actResult')); });
  drawGateway(w, id);
  onData('otrade', b => tradeObligation(vouchers.find(x => x.id === b.dataset.otrade)));
  // at the Barter station (user 2026-12-09): food taken there is eaten — the voucher burns, after a confirmation; a
  // durable good goes home and the station issues me its own voucher of it
  onData('expendable', b => { const on = toggleExpendable(b.dataset.expendable); b.classList.toggle('on', on); if ($('#actType')?.value === 'wish' && $('#actFields .exptags')) wishTags(); });
  onData('home', b => {
    const h = vouchers.find(x => x.id === b.dataset.home), at = h?.stocked_at?.[0];
    const v = { holding: b.dataset.home, units: Math.min(h?.units || 1, at?.units || 1), station: at?.station || 'any' };
    if (isConsumable(h?.def) && confirm(`Take ${h.name || defName(h.def)} ×${v.units} at the station to eat?\n\nOK: it is eaten — the voucher burns.\nCancel: keep it instead (take it home; the station issues you its own voucher).`)) return prefill('redeem', v);
    prefill('pickup', v);
  });
  const now = Date.parse(S.state.as_of);
  const dflag = (d) => ({ owed: 'yellow', late: 'red', failed: 'red', picked_up: 'open', delivered: 'passed' })[d.status] || 'fresh';
  $('#deliveries').innerHTML = `<div class="scrollx">${table([
    { h: 'goods', f: d => `${esc(d.name || defName(d.def))} ×${d.units}${gdLine(d.def)}`, s: d => (d.name || defName(d.def)).toLowerCase() },
    { h: 'from → to', f: d => `${who(d.from)} → ${d.to ? who(d.to) : 'any station'}` },
    { h: 'how', f: d => (d.via === 'post' ? `📮 post${d.tracking ? ` <code title="${esc(d.courier?.slice(5) || '')}">${esc(d.tracking)}</code>` : ''}` : d.via === 'station' ? `🏪 at ${who(d.drop)}` : `🚚 courier${d.courier ? ` ${who(d.courier)}` : ''}`) },
    { h: 'status', f: d => `<span class="flag ${dflag(d)}">${esc(d.status.replace('_', ' '))}${d.late && d.status === 'delivered' ? ' late' : ''}</span>${d.courier ? ` <span class="muted small">courier ${who(d.courier)}</span>` : ''}` },
    { h: 'due', f: d => (d.status === 'owed' ? `${day(d.due_by)} <span class="muted small">${Math.max(0, Math.round((Date.parse(d.due_by) - now) / 3600000))} h left</span>` : day(d.delivered_at || d.due_by)), s: d => d.due_by },
    { h: '', f: d => (['owed', 'late', 'picked_up'].includes(d.status) && (d.from === S.me.id || d.to === S.me.id) ? `<button class="small" data-dqr="${esc(d.id)}" title="show it to the courier">QR</button>` : '') },
  ], [...(w.deliveries || [])].reverse(), 'no deliveries — a swap with “deliver” owes the goods within a day', byDef(d => d.def))}</div>`;
  onData('dqr', b => openDeliveryQr(b.dataset.dqr));

  drawPackage(w, id);
  if (!id) drawProfile();
  $('#redemptions').innerHTML = `<div class="scrollx">${table([
    { h: 'when', f: r => day(r.at) },
    { h: 'voucher', f: r => `${esc(defName(r.def))} ×${r.units} ${glb(r.value)}${gdLine(r.def)}`, s: r => defName(r.def).toLowerCase() },
    { h: 'how', f: r => `<span class="flag ${r.how === 'obligation done' ? 'passed' : 'fresh'}">${esc(r.how)}</span>` },
    { h: 'where / with', f: r => (r.station ? `at ${who(r.station)}` : r.provider ? `from ${who(r.provider)}` : '—') },
  ], [...(w.redemptions || [])].reverse(), 'nothing used yet', byDef(r => r.def))}</div>`;

  // trades: each one rated in place, once, if I want; and how it went (user 2026-12-14: "add the type of trade (in person, courier, ...)")
  const TRADE_HOW = { in_person: ['in person', 'fresh', 'handed over: no delivery owed'], courier: ['courier', 'yellow', 'a courier carries it'], post: ['post', 'yellow', 'sent by post'],
    station: ['via station', 'open', 'dropped at a station, taken home from its shelf'], at_station: ['at a station', 'open', 'a shopping barter at a Barter station'], ring: ['ring', 'passed', 'a barter ring: each gives to the next'], pack: ['packed deal', 'passed', 'part of a packed deal'] };
  // the rating (user 2026-12-09: "should be on every trade you participate. one time
  // voting of it if you want optional per record unobtrusive")
  const mine = !id || S.actAs === id;
  const stars = (t) => (t.rateable === false ? '<span class="muted small" title="a ring or a station barter: its parties are rated by the ledger itself">—</span>' : t.my_stars ? `<span class="stars" title="I rated it">${'★'.repeat(t.my_stars)}<span class="muted">${'★'.repeat(5 - t.my_stars)}</span></span>`
    : mine ? `<span class="rater" data-trade="${esc(t.id)}" title="rate ${esc(S.names.get(t.with) || 'them')} once (optional)">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-rstar="${n}" aria-label="${n} stars">☆</button>`).join('')}</span>` : '<span class="muted">—</span>');
  const tdef = (t) => t.def || t.gets?.[0]?.def;
  $('#tradesBox').innerHTML = `<div class="scrollx">${table([
    { h: 'when', f: t => day(t.at) },
    { h: 'trade', f: t => (t.side === 'buyer' ? `got ${(t.gets || [{ def: t.def, units: t.units }]).map(g => `${esc(defName(g.def))} ×${g.units}`).join(' + ')}${t.barter.length ? ` for ${t.barter.map(b => `${esc(defName(b.def))} ×${b.units}`).join(' + ')}` : t.gift ? ' <span class="flag passed">gift</span>' : ''}`
      : `gave ${esc(defName(t.def))} ×${t.units}${t.barter.length ? ` for ${t.barter.map(b => `${esc(defName(b.def))} ×${b.units}`).join(' + ')}` : t.gift ? ' <span class="flag passed">gift</span>' : ''}`) + gdLine(tdef(t)), s: t => defName(tdef(t)).toLowerCase() },
    { h: 'with', f: t => who(t.with) },
    { h: 'how', f: t => (t.how || []).map(k => `<span class="flag ${TRADE_HOW[k]?.[1] || ''}" title="${esc(TRADE_HOW[k]?.[2] || '')}">${esc(TRADE_HOW[k]?.[0] || k)}</span>`).join(' ') },
    { h: 'my rating', f: stars },
    { h: 'theirs', f: t => (t.their_stars ? `${t.their_stars} ★` : '<span class="muted">—</span>') },
  ], w.trades || [], 'no trades yet', byDef(tdef))}</div>`;
  S.vsubN = { holdings: vouchers.length, redemptions: (w.redemptions || []).length, deliveries: (w.deliveries || []).length, tradesBox: (w.trades || []).length, lots: (w.lots || []).length };
  setupVouchersPanel();
  $('#tradesBox').onclick = async (ev) => {
    const b = ev.target.closest('[data-rstar]'), box = b?.closest('.rater');
    if (!b || !box) return;
    box.innerHTML = '<span class="muted small">signing…</span>';
    const r = await post('act', { type: 'rate', body: { trade: box.dataset.trade, stars: Number(b.dataset.rstar) } }).catch(e => ({ applied: false, why: e.message }));
    if (r.applied === false) { box.innerHTML = `<span class="err small">${esc(r.why)}</span>`; return; }
    refresh();
  };
  $('#tradesBox').onmouseover = (ev) => { const b = ev.target.closest('[data-rstar]'); const box = b?.closest('.rater'); if (box) $$('[data-rstar]', box).forEach(x => { x.textContent = Number(x.dataset.rstar) <= Number(b.dataset.rstar) ? '★' : '☆'; }); };
  $('#tradesBox').onmouseout = (ev) => { const box = ev.target.closest('.rater'); if (box && !box.contains(ev.relatedTarget)) $$('[data-rstar]', box).forEach(x => { x.textContent = '☆'; }); };

  const r = w.ratings || {}, pts = r.points || {};
  const RATING_HELP = { trade: 'stars the other side gave after a trade (1..5, starting from a prior)', promise: 'promises kept vs broken: deliveries, projects fulfilled, services done', social: 'gifts to people: points bound to their gL value', common_good: 'gifts to the common pool, pool projects', infrastructure: 'infrastructure effort (road-work hours …) given to the pool: 1.5 points per labour hour of value', governance: 'votes, passed proposals, elected officers', disputes: 'taking part in and resolving disputes', greedy: 'lopsided barters, hoards, large raw-material holdings (counts against you)', honesty: 'forks, upheld disputes, fake attests or vouches (counts against you)', aggression: 'upheld violence disputes (counts against you)' };
  const HOW = { trade: () => `${pts.rated || 0} ratings, ${pts.rated ? Math.round((pts.stars / pts.rated) * 10) / 10 : '—'} ★ on average`, promise: () => `${Math.round((pts.promise_kept || 0) * 10) / 10} kept, ${Math.round((pts.promise_broken || 0) * 10) / 10} broken → (kept + 1) / (all + 2)`,
    social: () => `${Math.round((pts.social || 0) * 100) / 100} points → 100 · (1 − e^(−points/10))`, common_good: () => `${Math.round((pts.common_good || 0) * 100) / 100} points → 100 · (1 − e^(−points/10))`, infrastructure: () => `${Math.round((pts.infrastructure || 0) * 100) / 100} points → 100 · (1 − e^(−points/10))`,
    governance: () => `${Math.round((pts.governance || 0) * 100) / 100} points → 100 · (1 − e^(−points/5))`, disputes: () => `${Math.round((pts.disputes || 0) * 100) / 100} points → 100 · (1 − e^(−points/5))` };
  const params = ['trade', 'promise', 'social', 'common_good', 'infrastructure', 'governance', 'disputes', 'greedy', 'honesty', 'aggression'];
  const NEG = new Set(['greedy', 'aggression']);
  const log = r.log || [];
  const why = (p) => log.filter(x => x.param === p).reverse();
  $('#ratings').innerHTML = `<div class="kv">${params.map(p => {
    const v = Number(r[p] || 0), n = why(p).length;
    const pct = Math.max(0, Math.min(100, Math.abs(v)));
    return `<span class="k" title="${esc(RATING_HELP[p] || '')}">${p.replace('_', ' ')}</span><div class="vote-row rparam${S.ratingOpen === p ? ' open' : ''}" data-rwhy="${p}" title="${n ? `click: the ${n} reason${n === 1 ? '' : 's'}` : 'no changes yet'}"><div class="bar ${NEG.has(p) || v < 0 ? 'neg' : ''}"><i style="width:${pct}%"></i></div><span class="mono">${Math.round(v * 10) / 10}</span><span class="muted small">${n ? `${n} ▸` : ''}</span></div>`;
  }).join('')}<span class="k">score</span><b>${r.score ?? '—'}</b><span class="k">voting power</span><b>${r.voting_power ?? '—'}</b></div><div id="ratingWhy"></div>`;
  const drawWhy = () => {
    const p = S.ratingOpen, box = $('#ratingWhy');
    $$('#ratings .rparam').forEach(x => x.classList.toggle('open', x.dataset.rwhy === p));
    if (!p) { box.innerHTML = ''; return; }
    const rows = why(p);
    box.innerHTML = `<div class="ratingwhy"><div class="row"><b>${esc(p.replace('_', ' '))}</b> <span class="muted small">${esc(RATING_HELP[p] || '')}${HOW[p] ? ` · ${esc(HOW[p]())}` : ''}</span> <button class="small" data-rwhy="">×</button></div>
      ${rows.length ? `<div class="scroll short">${rows.map(x => `<div class="small"><span class="mono muted">${day(x.at)}</span> <span class="mono ${x.delta < 0 || (NEG.has(p) && x.delta > 0) ? 'err' : 'ok'}">${x.stars ? `★${x.stars}` : `${x.delta > 0 ? '+' : ''}${x.delta}`}</span> ${esc(x.reason)}${x.proposal ? ` <a class="trace" data-goprop="${esc(x.proposal)}" title="open it in Governance">proposal ↗</a>` : ''}${x.by ? ` <span class="muted">by ${who(x.by)}</span>` : ''}</div>`).join('')}</div>` : '<div class="empty">nothing has changed this Param yet</div>'}</div>`;
  };
  onData('rwhy', b => { S.ratingOpen = b.dataset.rwhy && S.ratingOpen !== b.dataset.rwhy ? b.dataset.rwhy : null; drawWhy(); });
  drawWhy();

  const notices = [...(w.notices || [])].reverse();
  // the notices open from the title (user 2026-12-09: "the Notices should be opened only if the Vouchers title get clicked (an info should remind you that)")
  $('#noticeHint').innerHTML = `ⓘ click “${B ? 'My vouchers' : 'My holdings'}” for the notices${notices.length || (w.debts || []).length ? ` <span class="chip">${notices.length}${(w.debts || []).length ? ` · ${w.debts.length} debts` : ''}</span>` : ' (none)'}`;
  $('#notices').innerHTML = `<div class="scroll short">${notices.length ? notices.slice(0, 60).map(n => `<div class="small">${day(n.at)} <span class="flag ${n.kind === 'yellow_flag' ? 'yellow' : 'fresh'}">${esc(n.kind.replace(/_/g, ' '))}</span> ${n.amount !== undefined ? gl(n.amount) : ''} ${n.expires_at ? `<span class="muted">expires ${day(n.expires_at)}</span>` : ''} ${n.text ? esc(n.text) : ''}</div>`).join('') : '<div class="empty">no notices</div>'}${(w.debts || []).length ? `<h3>Debts</h3>${w.debts.map(d => `<div class="err small">${d.amount !== undefined ? gl(d.amount) : `${d.units} units`} to ${who(d.pool || d.to)} (${shortHash(d.holding)})</div>`).join('')}` : ''}</div>`;

  $('#myOffers').innerHTML = `<div class="scroll short">${table([
    { h: 'item', f: o => `${esc(defName(o.def))} ${B ? glb(o.price) : ''}` },
    { h: 'left', n: 1, f: o => `${o.units_left}/${o.units}` },
    B ? { h: 'in exchange', f: o => (o.want ? o.want.map(x => `${x.units}× ${esc(defName(x.def))} ${glb(valueOf(x.def) * x.units)}`).join(' + ') : '<span class="flag passed">gift</span>') }
      : { h: 'price', n: 1, f: o => gl(o.price) },
    { h: 'expires', f: o => day(o.expires_at) },
    { h: '', f: o => `<button type="button" class="small xbtn" data-withdraw="${esc(o.id)}" title="close the offer (withdraw it): its units are free again"></button>` },
  ], (w.offers || []).filter(o => o.open && o.expires_at >= S.state.as_of), 'no open offers', { group: o => groupOfDef(o.def) })}</div>`;
  { const n = (w.offers || []).filter(o => o.open && o.expires_at >= S.state.as_of).length; S.moN = { ...S.moN, open: n }; }
  onData('withdraw', b => submitAct('offer_withdraw', { offer: b.dataset.withdraw }, undefined, $('#actResult')));

  const sug = id ? [] : (S.me.suggestions || []);
  S.moN = { ...S.moN, sug: sug.length };
  moApply();
  $('#suggestions').innerHTML = sug.length ? table([
    { h: 'wish', f: s => `${esc(defName(s.wish))} ×${s.units}${s.wished > s.units ? ` <span class="muted small" title="what I can give for now, of the ${s.wished} I wish">of ${s.wished}</span>` : ''} ${glb((s.value ?? s.price) * s.units)}` },
    { h: 'from', f: s => who(s.seller) },
    B ? { h: 'I give', f: s => (s.pay_with === 'gift' ? '<span class="flag passed">gift</span>' : s.counter ? `<span class="muted small"><s>${(s.give || []).map(g => `${g.units}× ${esc(defName(g.def))}`).join(' + ')}</s> instead:</span> ${s.counter.units}× ${esc(s.counter.name || defName(s.counter.def))} ${glb(s.counter.value)}` : (s.give || []).map(g => `${g.units}× ${esc(defName(g.def))} ${glb(valueOf(g.def) * g.units)}`).join(' + ')) }
      : { h: 'price', n: 1, f: s => `${gl(s.price)}${s.pay_with === 'barter' ? ' + barter' : ''}` },
    { h: 'km', n: 1, f: s => (s.distance_km === null || s.distance_km === undefined ? '—' : Math.round(s.distance_km)) },
    { h: '', f: (s, i) => (s.affordable ? `<button class="small" data-sug="${sug.indexOf(s)}">take</button>` : s.counter ? `<button class="small" data-sugc="${sug.indexOf(s)}" title="I lack what it wants: offer this seller one of mine, worth at least what I get">offer mine</button>` : `<span class="muted small">${B ? 'I lack what it wants' : 'cannot afford'}</span>`) },
  ], sug, 'no suggestions', { group: s => groupOfDef(s.wish) }) : `<div class="empty">${id ? 'suggestions are shown for my own wallet' : 'no suggestions — add wishes to get matches (see also the Station tab for rings)'}</div>`;
  onData('sug', b => {
    const s = sug[Number(b.dataset.sug)];
    // give rows: take the units each want needs from my holdings of that def, oldest first
    const give = [];
    for (const g of s.give || []) { let need = g.units; for (const f of g.from || []) { if (need <= 0) break; const n = Math.min(need, f.units); give.push({ holding: f.holding, units: n }); need -= n; } }
    prefill('accept', { offer: s.offer, units: s.units, give });
  });
  // I lack what it wants: my voucher offered to that seller for one bundle (like the market's counter-offer)
  onData('sugc', b => {
    const s = sug[Number(b.dataset.sugc)], c = s.counter, d = S.catalog.find(d => d.id === s.wish);
    prefill('offer', { holding: c.holding, units: c.units, per: c.units, want: [{ def: d ? { repo: d.repo, id: d.id } : s.wish, units: c.per }], to: s.seller, days: 7 });
  });
}

// ---- the Resource Gateway (user 2026-12-26: "a Resource Gateway … external systems … register their resources" — a game,
// a stock sheet, any program on this device; src/gateway.mjs). A system asks to pair → a dialog with its code (the system
// shows the same one) → Approve signs gateway_key. Its resources show in My vouchers with its badge and how their gL forms
// (the time it took to acquire them, or windows of 10 trades); the panel lists my systems and the hand-overs.
const GW_STATUS = {
  anchored: ['anchored', 'passed', 'its gL is the time it took to acquire it (its system says so), plus what went into it'],
  discovering: ['no gL yet', 'yellow', 'its gL forms from trades: barter it with one person (an offer or a packed deal) against goods that have a gL — 10 trades make a window'],
  provisional: ['provisional', 'open', 'its gL is the median of its last window of 10 trades; it varies until two windows in a row stay within the tolerance'],
  stable: ['stable', 'fresh', 'its gL is stable: an ordinary good now (the monthly reprice, the matcher)'],
};
const gwBadge = (h) => `<div class="gwline small"><span class="gwbadge" title="registered by ${esc(h.gw.system_name)} (${esc(h.gw.realm)}) — its id there"><img class="lion-coin xs" src="favicon.svg" alt=""> ${esc(h.gw.system_name)}</span> <code class="muted">${esc(h.gw.ref)}</code>${h.gw.holders === 'realm' ? ` <span class="flag" title="only people who run ${esc(h.gw.realm)} (a ${esc(h.gw.realm)} system paired in their wallet) can take it">${esc(h.gw.realm)} only</span>` : ''}</div>`;
function gwStateCell(h) {
  const v = h.gw.valuation || {}, [label, cls, tip] = GW_STATUS[v.status] || [v.status || '—', '', ''];
  const more = v.status === 'anchored' ? (h.gw.anchor ? ` · ${h.gw.anchor.hours} h` : '')
    : v.status === 'discovering' ? ` · ${v.trades_in_window}/${v.window_trades} trades`
    : v.status === 'provisional' ? ` · window ${v.window}: ${v.trades_in_window}/${v.window_trades}${v.last?.change_pct != null ? ` (last ${v.last.change_pct > 0 ? '+' : ''}${v.last.change_pct} %)` : ''} · ${v.run}/${v.stable_windows} within ±${v.tolerance_pct} %` : '';
  return `<span class="flag ${cls}" title="${esc(tip)}">${esc(label)}${esc(more)}</span>${v.disputed ? ` <span class="flag red" title="its last window's median is ${v.disputed.change_pct} % off its anchor">⚠ trades disagree</span>` : ''}${h.gw.state !== 'registered' ? ` <span class="muted small">${esc(h.gw.state.replace('_', ' '))}</span>` : ''}`;
}
async function drawGateway(w, id) {
  const box = $('#gwBox'), mine = !id;
  if (!box) return;
  const g = mine ? (S.gateway || await api('gateway').catch(() => null)) : null;
  const systems = w.gateways || [], hos = w.handovers || [], pend = g?.pending || [];
  const items = (w.holdings || []).filter(h => h.gw && h.units > 0), ecos = mine ? (g?.ecosystems || []) : [];
  $('#gwSum').innerHTML = `${systems.filter(x => !x.revoked).length ? `<span class="chip">${systems.filter(x => !x.revoked).length} paired</span>` : ''}${pend.length ? ` <span class="chip ex">${pend.length} asking</span>` : ''}${items.length ? ` <span class="chip">${items.length} resources</span>` : ''}${ecos.map(e => ` <span class="chip" title="${e.bound ? `${esc(e.realm)} resources trade only among them` : 'they run it too'}">${esc(e.realm)}: ${e.members.length} ${e.members.length === 1 ? 'person' : 'people'}</span>`).join('')}${hos.some(x => x.status === 'owed') ? ` <span class="chip ex">${hos.filter(x => x.status === 'owed').length} hand-overs owed</span>` : ''}`;
  box.innerHTML = `${mine && pend.length ? `<h4>Asking to connect</h4>${pend.map(p => `<div class="row gwask"><b>${esc(p.name)}</b> <span class="muted small">${esc(p.realm)} · ${esc(p.system.slice(0, 14))}…</span> <span class="pill" title="the same code shows in the system: check they match">code ${esc(p.code)}</span> <button class="small" data-gwok="${esc(p.system)}">Approve</button> <button class="small" data-gwno="${esc(p.system)}">Deny</button></div>`).join('')}` : ''}
    <h4>Paired systems</h4>${systems.length ? `<div class="scrollx">${table([
      { h: 'system', f: x => `<img class="lion-coin xs" src="favicon.svg" alt=""> <b>${esc(x.name)}</b> <span class="muted small">${esc(x.realm)}</span>` },
      { h: 'key', f: x => `<code class="small" title="${esc(x.system)}">${esc(x.system.slice(0, 14))}…</code>` },
      { h: 'may', f: x => esc(x.scopes.join(', ')) },
      { h: 'since', f: x => day(x.at) },
      { h: 'this month', n: 1, f: x => x.months?.[String(S.state.as_of).slice(0, 7)] || 0 },
      { h: '', f: x => (x.revoked ? `<span class="muted small">revoked ${day(x.revoked)}</span>` : mine ? `<button class="small" data-gwrevoke="${esc(x.system)}" title="it registers nothing more; what it registered stays">revoke</button>` : '') },
    ], systems, '')}</div>` : `<div class="empty">no system paired — a program on this device connects at <code>http://127.0.0.1:${esc(String(g?.port || 7458))}/gw/api</code> (the client: <code>sdk/ca-gateway-client.mjs</code>)</div>`}
    ${ecos.length ? `<h4>Ecosystems</h4>${ecos.map(e => `<p class="small">${e.bound
      ? `<b>${esc(e.realm)}</b> resources trade only among the people below — each paired a ${esc(e.realm)} system in their wallet. They go person to person (an offer, a gift, a ring of them), never into a pool, a station swap or a promise; someone outside ${esc(e.realm)} cannot take them.`
      : `<b>${esc(e.realm)}</b>: ${e.from ? `from ${day(e.from)} its resources trade only among the people below (each paired a ${esc(e.realm)} system)` : 'the people below run it too'}${e.bound_resources ? ` · ${e.bound_resources} of its resources are bound to them already (their system asked so)` : ''}.`}
      <span class="muted">${e.members.length} ${e.members.length === 1 ? 'person' : 'people'} · ${e.resources} resource${e.resources === 1 ? '' : 's'}</span></p>
      <div class="scrollx">${table([
        { h: 'person', f: m => `${who(m.id)}${m.me ? ' <span class="pill">me</span>' : ''}` },
        { h: 'their systems', f: m => (m.systems.length ? esc(m.systems.join(', ')) : '<span class="muted small">none paired — holds only</span>') },
        { h: 'since', f: m => (m.since ? day(m.since) : '—') },
        { h: 'registered', n: 1, f: m => m.registered },
        { h: 'holds', n: 1, f: m => m.held },
      ], e.members, '')}</div>`).join('')}` : ''}
    ${hos.length ? `<h4>Hand-overs</h4><div class="scrollx">${table([
      { h: 'when', f: x => day(x.at) },
      { h: 'resource', f: x => `${esc(x.name)} ×${x.units} <span class="muted small">${esc(x.realm)}</span>` },
      { h: 'from → to', f: x => `${who(x.issuer)} → ${who(x.to)}` },
      { h: 'status', f: x => `<span class="flag ${x.status === 'owed' ? 'yellow' : x.status === 'delivered' ? 'open' : 'passed'}" title="${x.status === 'owed' ? `${esc(x.system_name)} of ${esc(S.names.get(x.issuer) || 'its registrant')} hands it over when it next runs with cryptoAnarchy` : x.status === 'delivered' ? `waiting for ${esc(S.names.get(x.to) || 'the redeemer')}'s ${esc(x.realm)} to take it in` : 'taken in'}">${esc(x.status)}</span>` },
    ], [...hos].reverse(), '')}</div>` : ''}`;
  onData('gwok', async b => { b.disabled = true; const r = await post('gateway/approve', { system: b.dataset.gwok }).catch(e => ({ error: e.message })); if (r.error) toast(esc(r.error), 'err'); else { toast('paired — the system may register its resources now'); S.gateway = null; refresh(); } });
  onData('gwno', async b => { await post('gateway/deny', { system: b.dataset.gwno }).catch(() => {}); S.gateway = null; refresh(); });
  onData('gwrevoke', b => { if (confirm('Revoke this system? It registers nothing more; what it registered stays yours.')) submitAct('gateway_key', { system: b.dataset.gwrevoke, revoke: true }, undefined, $('#actResult')); });
}
// a system asking to pair opens a dialog at once (wherever I am); new gateway resources and hand-overs refresh the wallet
const gwAsked = new Set();
let gwRev = null;
function gwPairDialog(p) {
  let d = $('#gwDialog');
  if (!d) { $('main').insertAdjacentHTML('beforeend', '<dialog id="gwDialog" class="actdlg"><div id="gwDlgBody"></div></dialog>'); d = $('#gwDialog'); }
  $('#gwDlgBody').innerHTML = `<h3><img class="lion-coin" src="favicon.svg" alt=""> ${esc(p.name)} wants to connect</h3>
    <p class="small">A program on this device (<b>${esc(p.realm)}</b>, key <code>${esc(p.system.slice(0, 18))}…</code>) asks to register its resources as your tradeable Goods. Approve it only if it shows the same code:</p>
    <p class="gwcode">${esc(p.code)}</p>
    <p class="small muted">It may: ${esc(p.scopes.join(', '))}. Each resource it registers becomes a voucher in your wallet; you can revoke it any time (Wallet → Systems).</p>
    <div class="row"><button type="button" id="gwDlgOk">Approve &amp; sign</button> <button type="button" id="gwDlgNo" class="small">Deny</button> <button type="button" id="gwDlgLater" class="small">Later</button> <span id="gwDlgOut" class="small"></span></div>`;
  $('#gwDlgOk').onclick = async () => { $('#gwDlgOut').textContent = 'signing…'; const r = await post('gateway/approve', { system: p.system }).catch(e => ({ error: e.message })); if (r.error) { $('#gwDlgOut').className = 'small err'; $('#gwDlgOut').textContent = r.error; return; } d.close(); toast(`${esc(p.name)} paired — its resources can be registered now`); refresh(); };
  $('#gwDlgNo').onclick = async () => { await post('gateway/deny', { system: p.system }).catch(() => {}); d.close(); };
  $('#gwDlgLater').onclick = () => d.close();
  if (!d.open) d.showModal();
}
function startGatewayPoll() {
  if (STATIC) return;
  const tick = async () => {
    if (document.hidden) return;
    const g = await api(`gateway${S.demo && S.actAs ? `?as=${encodeURIComponent(S.actAs)}` : ''}`).catch(() => null);
    if (!g) return;
    S.gateway = g;
    for (const p of g.pending || []) if (!gwAsked.has(p.system)) { gwAsked.add(p.system); gwPairDialog(p); }
    if (gwRev !== null && g.rev !== gwRev) refresh();
    gwRev = g.rev;
  };
  setInterval(tick, 4000);
  tick();
}

// ---- the monthly package (user 2026-12-09: "I should see my monthly remuneration package from the global pool, when
// should the next one come, and what it contains … add the obligations there as well as infrastructure effort")
const PK_GROUPS = [['goods', 'Goods', 'box'], ['services', 'Services', 'heart'], ['owe', 'I owe (infrastructure participation)', 'clock']];
function drawPackage(w, id) {
  const pk = w.package || {}, cur = pk.current, items = pk.items || [];
  const defId = (d) => (typeof d === 'string' ? d.split('/').pop() : d?.id);
  const repoOf = (d) => (typeof d === 'string' ? d.split('/')[0] : d?.repo);
  const left = pk.next_at ? Math.max(0, Math.ceil((Date.parse(pk.next_at) - Date.parse(S.state.as_of || pk.next_at)) / DAY)) : null;
  const head = `<div class="pk-head"><div><span class="muted small">next package</span><br><b>${pk.next_at ? day(pk.next_at) : '—'}</b>${left !== null ? ` <span class="muted small">in ${left} day${left === 1 ? '' : 's'}</span>` : ''}</div>
    <div><span class="muted small">from</span><br>pool:${esc(pk.region || 'global')} → pool:global</div>
    <div><span class="muted small">my share</span><br><b>${Math.round((pk.share ?? 1) * 100)} %</b> <span class="muted small" title="above the members’ average wealth the goods and services halve per average more; obligations stay">of each good</span></div>
    <div><span class="muted small">worth</span><br>${glb(pk.value) || '—'}</div></div>`;
  let body = '';
  if (!items.length) body = '<div class="empty">no package voted yet — propose one (Governance → proposal, kind monthly_package)</div>';
  else for (const [g, label] of PK_GROUPS) {
    const rows = items.filter(x => (g === 'owe' ? x.obligation : !x.obligation && (g === 'goods' ? repoOf(x.def) === 'goods' : repoOf(x.def) !== 'goods')));
    if (!rows.length) continue;
    body += `<h4>${label}</h4><div class="pk-list">${rows.map(x => {
      const n = x.obligation ? x.units : x.get;
      const pool = x.obligation ? '<span class="flag yellow">owe</span>' : x.short > 0 ? `<span class="flag red" title="the pools hold ${x.pool_has} now; more may come in before the month closes">short ${x.short}</span>` : '<span class="flag fresh">in the pool</span>';
      return `<div class="pk-row"><span>${esc(defName(defId(x.def)))}</span><span class="n">×${n}${!x.obligation && x.get < x.units ? ` <span class="muted small">of ${x.units}</span>` : ''}</span><span>${glb((x.value || 0) * n)}</span><span>${pool}</span></div>`;
    }).join('')}</div>`;
  }
  const owed = pk.owed || [];
  const owedHtml = owed.length ? `<h4>Owed now <span class="muted small">(do the hours; the Infrastructure station — the site — confirms what is done, all or part: those vouchers burn and my infrastructure rating rises; left at the month close: promise −0.5 per hour. Rather other work? trade them for other infrastructure hours)</span></h4>${owed.map(o => { const all = o.units + o.done; return `<div class="pk-row"><span>${esc(o.name || defName(o.def))}${o.from ? ` <span class="muted small">from ${who(o.from)}</span>` : ''}</span><span class="n">${o.done}/${all} h<div class="bar pass" title="done ${o.done} of ${all}"><i style="width:${all ? Math.round(o.done / all * 100) : 0}%"></i></div></span><span class="muted small">${o.units} left · by ${day(o.due_by)}</span><span>${!id && o.units > 0 ? `<button class="small" data-pkdo="${esc(o.holding)}" data-n="${o.units}" title="confirmed at the Infrastructure station">done</button> <button class="small" data-otrade="${esc(o.holding)}">trade</button>` : ''}</span></div>`; }).join('')}` : '';
  const sug = !id ? (S.me.suited_obligations || []) : [];
  const prof = S.me.profile || {};
  const sugHtml = sug.length ? `<h4>Obligations that suit me <span class="muted small">(by my profile${!(prof.expertise?.length || prof.interests?.length) ? ' — add expertise and interests below for a better match' : ''})</span></h4>${sug.map(s => `<div class="pk-row"><span>${esc(s.name)}</span><span><span class="flag ${s.kind === 'civic_service' ? 'open' : 'passed'}">${s.kind === 'civic_service' ? 'civic' : 'community'}</span></span><span>${glb(s.value)}<span class="muted small">/${esc(s.unit || 'h')}</span></span><span class="muted small">${esc(s.why.join(' · ') || 'open to anyone')}</span></div>`).join('')}
    <div class="muted small">An officer can put these in the package instead of the default hours (a monthly_package proposal).</div>` : '';
  const voted = cur ? `<div class="muted small">${cur.proposal ? `voted by proposal ${shortHash(cur.proposal)} from ${day(cur.from)}` : 'the default in the rules'}</div>` : '';
  const jump = S.demo && !id ? `<div class="row"><button class="small" id="pkNext" title="demo: let time pass to the next month close — the package comes, owed hours left over are marked">⏩ jump to the next package</button> <span id="pkNextOut" class="small muted"></span></div>` : '';
  // previous · this month · next (user 2026-12-09: "I want to see the previous and next and current month of Monthly
  // package, not only jump to the next package"): a month received shows what came, what the pools lacked and how each
  // owed obligation went; next is the forecast
  const months = pk.log || [], nowM = months.length - 1;
  if (S.pkSel == null || (S.pkSel !== 'next' && !months[S.pkSel])) S.pkSel = months.length ? nowM : 'next';
  // one control: ◀ the month shown ▶ (user 2026-12-09: "Too many redundant buttons"); the header is that month's
  const order = [...months.map((_, i) => i), 'next'], pos = order.indexOf(S.pkSel);
  const monthName = (k) => (k === 'next' ? 'next package' : `${k === nowM ? 'this month' : k === nowM - 1 ? 'previous month' : 'earlier'} · ${months[k].month}`);
  const tabs = `<div class="row pk-nav"><button type="button" class="small" data-pkm="${pos > 0 ? order[pos - 1] : ''}" ${pos > 0 ? '' : 'disabled'} title="${pos > 0 ? esc(monthName(order[pos - 1])) : ''}">◀</button>
    <b class="pk-sel">${esc(monthName(S.pkSel))}</b>
    <button type="button" class="small" data-pkm="${pos < order.length - 1 ? order[pos + 1] : ''}" ${pos < order.length - 1 ? '' : 'disabled'} title="${pos < order.length - 1 ? esc(monthName(order[pos + 1])) : ''}">▶</button></div>`;
  const valOf = (g) => (S.marketValue?.get(g.def) || 0) * g.units;
  const monthBody = (x) => {
    const goods = x.got.filter(g => !g.obligation), obl = x.got.filter(g => g.obligation);
    const st = (g) => (g.done >= g.units ? ['passed', 'done'] : g.closed ? ['red', g.done ? `missed ${g.units - g.done}` : 'missed'] : g.done ? ['yellow', 'in progress'] : ['fresh', 'open']);
    return `${x.share != null && x.share < 1 ? '<div class="muted small">my share was cut by wealth (over the members’ average)</div>' : ''}
      ${goods.length ? `<h4>I got</h4><div class="pk-list">${goods.map(g => `<div class="pk-row"><span><a class="trace" data-tree="${esc(g.holding)}" title="where it comes from">${esc(defName(g.def))}</a></span><span class="n">×${g.units}</span><span>${glb(valOf(g))}</span><span class="muted small">${esc(g.from || '')}</span></div>`).join('')}</div>` : '<div class="empty">nothing from the pools that month</div>'}
      ${x.short?.length ? `<h4>The pools were short</h4><div class="small">${x.short.map(s => `${esc(defName(s.def))} ×${s.units}`).join(', ')}</div>` : ''}
      ${obl.length ? `<h4>I owed</h4><div class="pk-list">${obl.map(g => { const [f, t] = st(g); return `<div class="pk-row"><span>${esc(defName(g.def))}</span><span class="n">${g.done || 0}/${g.units} h</span><span></span><span><span class="flag ${f}">${t}</span></span></div>`; }).join('')}</div>` : ''}`;
  };
  const x = S.pkSel === 'next' ? null : months[S.pkSel];
  const monthHead = x ? `<div class="pk-head"><div><span class="muted small">package of</span><br><b>${esc(x.month)}</b> <span class="muted small">received ${day(x.at)}</span></div>
    <div><span class="muted small">from</span><br>pool:${esc(pk.region || 'global')} → pool:global</div>
    <div><span class="muted small">my share</span><br><b>${Math.round((x.share ?? 1) * 100)} %</b></div>
    <div><span class="muted small">worth</span><br>${glb(x.got.filter(g => !g.obligation).reduce((a, g) => a + valOf(g), 0)) || '—'}</div></div>` : head;
  const view = x ? monthBody(x) + (S.pkSel === nowM ? owedHtml : '') : jump + body + voted;
  $('#package').innerHTML = tabs + monthHead + view + sugHtml;
  onData('pkm', b => { if (b.dataset.pkm === '') return; S.pkSel = b.dataset.pkm === 'next' ? 'next' : Number(b.dataset.pkm); drawPackage(w, id); });
  if ($('#pkNext')) $('#pkNext').onclick = async () => { const o = $('#pkNextOut'); o.textContent = 'time passes…'; try { const r = await post('demo/advance', { to: 'next_month' }); o.textContent = `now ${day(r.at)}`; refresh(); } catch (e) { o.className = 'small err'; o.textContent = e.message; } };
  onData('pkdo', b => prefill('redeem', { holding: b.dataset.pkdo, units: Number(b.dataset.n), station: 'here' }));
  onData('otrade', b => tradeObligation((w.holdings || []).find(x => x.id === b.dataset.otrade)));
}

// owed hours for other infrastructure work: an offer of them, wanting the obligation that suits me best (rules 1.4.0)
function tradeObligation(h) {
  if (!h) return;
  const best = (S.me.suited_obligations || []).find(x => x.def.id !== (typeof h.def === 'string' ? h.def : h.def?.id));
  prefill('offer', { holding: h.id, units: h.units, per: 1, ...(best ? { want: [{ def: best.def, units: 1 }] } : {}), days: 7 });   // an hour for an hour
}

// profile tags (user 2026-12-09: "add tags so I might not make a syntax error"): click to pick, × to drop, or type a
// word of my own; the suggestions are the words the obligations are matched on (their tags in the catalog)
const BASE_TAGS = {
  expertise: ['software', 'it', 'accounting', 'law', 'engineering', 'design', 'carpentry', 'painting', 'repair', 'construction', 'nursing', 'care', 'teaching', 'cooking', 'gardening', 'logistics', 'admin', 'driving', 'cleaning', 'music'],
  interests: ['gardening', 'outdoors', 'environment', 'music', 'reading', 'languages', 'math', 'games', 'children', 'elderly', 'social', 'cooking', 'food', 'health', 'physical', 'teaching', 'art'],
};
const NOT_TAGS = new Set(['community_service', 'civic_service', 'institutional', 'group', 'expert']);
const TAGS = new Proxy({}, { get: (_, k) => {
  const fromDefs = (S.catalog || []).filter(d => (d.raw?.voucher || d.voucher) === 'infrastructure_participation').flatMap(d => d.raw?.tags || []).filter(t => !NOT_TAGS.has(t));
  return [...new Set([...(BASE_TAGS[k] || []), ...(k === 'interests' ? fromDefs : [])])];
} });
const tagChip = (t, on) => `<button type="button" class="chip pick${on ? ' on' : ''}" data-tag="${esc(t)}">${esc(t)}${on ? ' ×' : ''}</button>`;
function tagPicker(name, chosen = [], vocab = []) {
  const mine = [...new Set((chosen || []).map(String))];
  return `<div class="tagpick" data-name="${name}"><div class="chosen">${mine.map(t => tagChip(t, true)).join(' ') || '<span class="muted small none">none yet — pick below</span>'}</div>
    <div class="offer">${vocab.filter(t => !mine.includes(t)).map(t => tagChip(t, false)).join(' ')}</div>
    <input class="tagnew" placeholder="another word + Enter" size="18" maxlength="40"></div>`;
}
function wireTagPickers(root) {
  for (const box of $$('.tagpick', root)) {
    const chosen = box.querySelector('.chosen'), offer = box.querySelector('.offer');
    const sync = () => { chosen.querySelector('.none')?.remove(); if (!chosen.querySelector('.chip')) chosen.innerHTML = '<span class="muted small none">none yet — pick below</span>'; };
    box.addEventListener('click', (ev) => {
      const c = ev.target.closest('.chip.pick');
      if (!c) return;
      const on = !c.classList.contains('on'), t = c.dataset.tag;
      if (on && chosen.querySelectorAll('.chip').length >= 20) return;
      c.remove();
      (on ? chosen : offer).insertAdjacentHTML(on ? 'beforeend' : 'afterbegin', tagChip(t, on));
      sync();
    });
    const inp = box.querySelector('.tagnew');
    inp.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ',') return;
      ev.preventDefault();
      const t = inp.value.trim().toLowerCase().replace(/[,\s]+/g, ' ').slice(0, 40);
      inp.value = '';
      if (!t || [...chosen.querySelectorAll('.chip')].some(c => c.dataset.tag === t) || chosen.querySelectorAll('.chip').length >= 20) return;
      offer.querySelector(`.chip[data-tag="${CSS.escape(t)}"]`)?.remove();
      chosen.insertAdjacentHTML('beforeend', tagChip(t, true));
      sync();
    });
  }
}

// one line on top of the wallet, informative only (user 2026-12-09: "on top in a most compact unobtrusive way")
function walletStrip(w, id) {
  const now = Date.parse(S.state.as_of), ex = w.expiring || [];
  const exp = ex.length ? `<span class="it" title="unbartered vouchers go to the common pool${(w.expired || []).length ? ` · ${w.expired.length} expired so far` : ''}">⏳ ${ex.slice(0, 3).map(x => `<span class="${Date.parse(x.at) - now < 7 * DAY ? 'err' : ''}">${esc(String(x.at).slice(5, 10))}</span> ${esc(x.name)} ×${x.units}`).join(' · ')}${ex.length > 3 ? ` · +${ex.length - 3}` : ''}</span>` : '<span class="it">⏳ nothing expiring</span>';
  const rings = `<span class="it" title="barter rings I took part in">◎ rings ${(w.rings || []).filter(r => r.status === 'done').length} done · ${(w.rings || []).filter(r => r.status === 'open').length} open</span>`;
  const score = `<span class="it" title="score · voting power">★ ${w.ratings?.score ?? '—'} · ⚖ ${w.ratings?.voting_power ?? '—'}</span>`;
  const member = `<span class="it">${w.start_paid ? '✓ member' : w.joined_at ? '… awaiting vouches' : S.demo && !id ? 'not in the demo — pick a person in “View”' : 'not joined'}</span>`;
  // rings, score, membership, region: in my profile (user 2026-12-09: "My Profile and Ratings should be on one place")
  $('#profSum').innerHTML = `<span class="infostrip inline muted">${member}${score}${rings}<span class="it">⌖ ${esc(w.region || '—')}</span></span>`;
  return '';
}

// ---- "My vouchers": one panel, sub-tabs Vouchers · Used vouchers · Deliveries · Lots; the notices open from its title
// (user 2026-12-09: "Group the Vouchers, Used vouchers and Deliveries on subsection")
// (user 2026-12-15: "Make those tabs … toggable"): each list on or off, several at once, the choice kept on this device
const VSUBS = [['holdings', 'Vouchers'], ['redemptions', 'Used vouchers'], ['deliveries', 'Deliveries'], ['tradesBox', 'Trades'], ['lots', 'Lots']];
function vsubShow() { try { return { holdings: true, ...JSON.parse(localStorage.getItem('ca.vsubs') || '{}') }; } catch { return { holdings: true }; } }
function setupVouchersPanel() {
  const show = () => {
    const s = vsubShow(), n = S.vsubN || {}, B = isBarter();
    $('#vsubs').innerHTML = VSUBS.filter(([k]) => !(B && k === 'lots')).map(([k, label]) => `<button type="button" class="chip pick${s[k] ? ' on' : ''}" data-vsub="${k}" aria-pressed="${!!s[k]}">${label}${n[k] !== undefined ? ` <span class="muted small">${n[k]}</span>` : ''}</button>`).join(' ');
    $$('#vouchersPanel [data-vpart]').forEach(el => el.classList.toggle('hidden', !s[el.dataset.vpart] || (B && el.dataset.vpart === 'lots')));
  };
  show();
  $('#vsort').value = vsortOf();
  const box = $('#vouchersPanel');
  if (box.dataset.ready) return;
  box.dataset.ready = '1';
  $('#vsubs').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-vsub]');
    if (!b) return;
    const s = vsubShow(); s[b.dataset.vsub] = !s[b.dataset.vsub];
    try { localStorage.setItem('ca.vsubs', JSON.stringify(s)); } catch { /* no storage */ }
    show();
  });
  $('#vsort').addEventListener('change', () => { try { localStorage.setItem('ca.vsort', $('#vsort').value); } catch { /* no storage */ } drawWallet($('#viewAs').value || null); });
  const t = $('#vouchersTitle'), toggle = () => { $('#noticesBox').classList.toggle('hidden'); t.classList.toggle('on', !$('#noticesBox').classList.contains('hidden')); };
  t.addEventListener('click', toggle);
  t.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });
}

// ---- my profile (age, gender, interests, expertise: what the obligations are matched to) — seen first, edited on demand
function drawProfile() {
  const box = $('#profileEdit');
  if (!box) return;
  const p = S.me.profile || {}, year = new Date(S.state.as_of || Date.now()).getUTCFullYear();
  const list = (x) => esc((x || []).join(', '));
  const chips = (x, cls) => (x?.length ? x.map(t => `<span class="chip ${cls}">${esc(t)}</span>`).join(' ') : '<span class="muted small">—</span>');
  const summary = `<div class="prof-sum">
    <div><b>${esc(p.display_name || p.handle || 'me')}</b> <span class="muted small">@${esc(p.handle || '—')} · ${esc(p.region || 'no region')}${Number.isInteger(p.birth_year) ? ` · age ${year - p.birth_year}` : ''}${p.gender ? ` · ${esc(p.gender)}` : ''}</span></div>
    <div><span class="muted small">strong expertise</span> ${chips(p.expertise, 'ex')}</div>
    <div><span class="muted small">interests</span> ${chips(p.interests, 'in')}</div>
    ${p.bio ? `<div class="muted small">${esc(p.bio)}</div>` : ''}</div>`;
  box.innerHTML = summary + `<details id="profDetails"><summary class="muted small">edit my profile</summary><form id="profForm" class="fields" autocomplete="off">
    <label>name <input name="display_name" value="${esc(p.display_name || '')}"></label>
    <label>region <input name="region" value="${esc(p.region || '')}" placeholder="BG-22" size="7"></label>
    <label>born (year) <input name="birth_year" value="${esc(p.birth_year ?? '')}" inputmode="numeric" size="5"> <span class="muted small">${Number.isInteger(p.birth_year) ? `age ${year - p.birth_year}` : ''}</span></label>
    <label>gender <input name="gender" value="${esc(p.gender || '')}" size="10" placeholder="optional"></label>
    <div class="wide tagfield"><span class="muted small">strong expertise</span>${tagPicker('expertise', p.expertise, TAGS.expertise)}</div>
    <div class="wide tagfield"><span class="muted small">interests</span>${tagPicker('interests', p.interests, TAGS.interests)}</div>
    <label class="wide">about me <input name="bio" value="${esc(p.bio || '')}"></label>
    <div class="row"><button type="submit">Save &amp; sign profile</button> <span id="profResult" class="small muted">${p.rev ? `revision ${p.rev}` : 'no profile yet'} · gender is never used to rank</span></div></form></details>`;
  wireTagPickers(box);
  $('#profForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target)), out = $('#profResult');
    const tags = (name) => $$(`.tagpick[data-name="${name}"] .chip.on`).map(c => c.dataset.tag).slice(0, 20);
    const by = f.birth_year.trim() ? Number(f.birth_year) : undefined;
    if (by !== undefined && !Number.isInteger(by)) { out.className = 'small err'; out.textContent = 'born: a year, e.g. 1985'; return; }
    try {
      const r = await post('profile', { handle: p.handle || 'me', display_name: f.display_name.trim(), ...(f.region.trim() ? { region: f.region.trim().toUpperCase() } : {}), ...(by !== undefined ? { birth_year: by } : {}),
        gender: f.gender.trim(), interests: tags('interests'), expertise: tags('expertise'), bio: f.bio.trim() });
      out.className = 'small ok'; out.textContent = r.sandbox ? `signed revision ${r.rev} (sandbox: in memory only)` : `signed revision ${r.rev} — publish it with ca sync`;
      const msg = out.textContent;
      await refresh();
      const o2 = $('#profResult'); if (o2) { o2.className = 'small ok'; o2.textContent = msg; }
    } catch (e) { out.className = 'small err'; out.textContent = e.message; }
  };
}

// ---- act forms: one spec per event type. Kinds: text, int, gl (gL → minor units), def, select:…, textarea,
// check, wants (rows of catalog item + units), gives (rows of my holding + units). `only: 'barter'|'lions'` hides a
// form in the other settlement.
const optgroups = (items, groupOf, opt) => { const by = new Map(); for (const x of items) { const g = groupOf(x); if (!by.has(g)) by.set(g, []); by.get(g).push(x); }
  return [...by.keys()].sort().map(g => `<optgroup label="${esc(g)}">${by.get(g).sort((a, b) => strip(opt(a)).localeCompare(strip(opt(b)))).map(opt).join('')}</optgroup>`).join(''); };
// a gateway good (Resource Gateway) shows its market value, or that its gL is still forming — not the placeholder ref_value
const defGl = (d) => { const v = /^good_gw_/.test(d.id) ? valueOf(d.id) : d.ref_value; return v > 0 ? `≈ ${nf.format(v / 100)} gL` : 'no gL yet'; };
const defOptions = () => optgroups(S.catalog, d => d.group || 'Other', d => `<option value="${esc(d.repo)}/${esc(d.id)}">${esc(d.name)} (${defGl(d)})</option>`);
// my vouchers; in the read-only demo the viewed wallet stands in, so the forms show something real
// The station I am at (user 2026-12-09: "barter in a Station where I am currently"): the nearest station (whoever acks
// swaps, GET /api/state stations) to the device's position, else to my home. 'here' in a station field means it.
const hereNow = () => S.here || S.me?.profile?.home || null;
function nearestStation() {
  const me = hereNow(), list = (S.state?.stations || []).filter(x => x.id !== (S.actAs || S.me.id));
  if (!list.length) return null;
  if (!me) return list[0];
  const d = (x) => (Number.isFinite(x.lat) ? Math.hypot(x.lat - me.lat, (x.lon - me.lon) * Math.cos(me.lat * Math.PI / 180)) : 99);
  return [...list].sort((a, b) => d(a) - d(b))[0];
}
const stationOf = (v) => (String(v || '').trim().toLowerCase() === 'here' ? nearestStation()?.id || '' : String(v || '').trim());
if (navigator.geolocation) navigator.geolocation.getCurrentPosition(p => { S.here = { lat: p.coords.latitude, lon: p.coords.longitude }; }, () => {}, { maximumAge: 600000, timeout: 8000 });
// free units of my voucher: what I hold minus what my open, unexpired offers promise (the ledger's reserved())
const freeUnits = (h, w = actWallet()) => h.units - (w.offers || []).filter(o => o.open && o.holding === h.id && (!S.state?.as_of || o.expires_at >= S.state.as_of)).reduce((a, o) => a + o.units_left, 0);
const actWallet = () => (S.demo && S.viewWallet ? S.viewWallet : S.me.wallet);
const myHoldingOptions = () => optgroups((actWallet().holdings || []).filter(h => h.units > 0), h => groupOfDef(h.def), h => `<option value="${esc(h.id)}">${esc(h.name || h.def)} ×${h.units} (${h.gw && !h.value ? 'no gL yet' : `≈ ${nf.format(((h.value || 0) * h.units) / 100)} gL`}) · ${esc(h.id.slice(0, 8))}</option>`);
// what the forms pick from (GET /api/choices), refreshed with the wallet; a 'pick:<list>' field shows it as a dropdown
// filtered by typing — ids and hashes are never typed (user 2026-12-09)
const STATION_PICKS = [{ v: 'here', l: 'here — the station I am at', g: 'where I am' }, { v: 'any', l: 'any station', g: 'where I am' }];
function pickList(list) {
  const C = S.choices || {};
  if (list === 'stations?') return [...STATION_PICKS, ...(C.stations || [])];
  return C[list] || [];
}
function pickOptions(items, q, cur, optional) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hit = items.filter(x => x.v === cur || words.every(w => `${x.l} ${x.g}`.toLowerCase().includes(w)));
  const by = new Map();
  for (const x of hit.slice(0, 300)) (by.get(x.g || '') || by.set(x.g || '', []).get(x.g || '')).push(x);
  const opt = (x) => `<option value="${esc(x.v)}" ${x.v === cur ? 'selected' : ''}>${esc(x.l)}</option>`;
  return (optional ? `<option value="">${esc(optional)}</option>` : '') + ([...by].map(([g, xs]) => (g ? `<optgroup label="${esc(g)}">${xs.map(opt).join('')}</optgroup>` : xs.map(opt).join(''))).join('')
    || (optional ? '' : '<option value="">(nothing to choose — none open)</option>'));
}
function pickHtml(name, list, optional, dflt) {
  const items = pickList(list);
  return `<span class="pick" data-pick="${esc(list)}" data-opt="${esc(optional || '')}">${items.length > 6 ? '<button type="button" class="pickqb" title="search the list">🔍</button><input type="search" class="pickq hidden" placeholder="search…" aria-label="search">' : ''}<select name="${name}">${pickOptions(items, '', dflt, optional)}</select></span>`;
}
function wirePicks(root) {
  for (const box of $$('.pick', root)) {
    const q = $('.pickq', box), sel = $('select', box);
    if (!q || q.dataset.ready) continue;
    q.dataset.ready = '1';
    $('.pickqb', box).onclick = () => { q.classList.toggle('hidden'); if (!q.classList.contains('hidden')) q.focus(); else if (q.value) { q.value = ''; q.dispatchEvent(new Event('input')); } };
    q.addEventListener('input', () => { sel.innerHTML = pickOptions(pickList(box.dataset.pick), q.value, sel.value, box.dataset.opt); if (!sel.value && sel.options.length > (box.dataset.opt ? 1 : 0)) sel.selectedIndex = box.dataset.opt ? Math.min(1, sel.options.length - 1) : 0; sel.dispatchEvent(new Event('change', { bubbles: true })); });
  }
}
async function loadChoices() {
  S.choices = await api(`choices?as=${encodeURIComponent(S.actAs || S.me?.id || '')}`).catch(() => S.choices || {});
}
const ACTS = {
  offer: { help: () => (isBarter()
      ? 'Offer units of one of my vouchers in exchange for what I want (per unit), or give them away. The gL in brackets only measures.'
      : 'Offer units of one of my holdings for a price in gL; optional barter items.'),
    fields: () => (isBarter()
      ? [['holding', 'my voucher', 'holding?', '', '— none yet: ✨ help me picks it for what I want —'], ['units', 'units', 'int', 1], ['want', 'I want in exchange (per bundle)', 'wants'], ['per', 'a bundle is … of my units', 'int', 1], ['to', 'only for', 'pick:persons?', '', 'anyone'], ['giveaway', 'give away (price 0) — no want', 'check'], ['ring', 'put it in an open ring: it closes by itself when others’ ring offers complete it (one item wanted)', 'check'], ['days', 'open for days', 'int', 30]]
      : [['holding', 'my voucher', 'holding'], ['units', 'units', 'int', 1], ['price', 'price per unit (gL)', 'gl'], ['days', 'open for days', 'int', 30], ['want', 'barter: want (optional)', 'wants']]),
    body: f => (isBarter()
      ? { holding: f.holding || need([], 'choose my voucher — or let ✨ help me (1.7B) pick it for what I want'), units: f.units, days: f.days, ...(f.per > 1 ? { per: f.per } : {}), ...(f.to ? { to: f.to } : {}), ...(f.ring && !f.giveaway ? { ring: true } : {}), ...(f.giveaway ? { price: 0 } : { want: need(f.want, 'name what you want, or tick “give away”') }) }
      : { holding: f.holding, units: f.units, price: f.price, days: f.days, ...(f.want.length ? { want: f.want } : {}) }) },
  accept: { help: () => (isBarter() ? 'Take an open offer and hand over what it wants (the offer becomes the other parent of my event). Gifts need no give rows.' : 'Buy from an open offer (the offer becomes the other parent of my event).'),
    fields: () => [['offer', 'offer', 'pick:offers'], ['units', 'units', 'int', 1], ['give', 'I give', 'gives'], ...(isBarter() ? [['handover', 'how the goods travel', 'select:in person,courier,post,station'], ['station', `station (for station${nearestStation() ? `; here: ${nearestStation().name}` : ''})`, 'pick:stations?', 'here', '—'], ['delivery_days', 'within days (retention; post: 5)', 'int?']] : [])],
    body: f => {
      const via = f.handover && f.handover !== 'in person' ? f.handover : null;
      const station = via === 'station' ? stationOf(f.station) : '';
      if (via === 'station' && !station) throw new Error('no station known near you: type its id');
      const days = f.delivery_days || (via === 'post' ? 5 : 0);
      return { offer: f.offer, units: f.units, ...(f.give.length ? { give: f.give } : {}), ...(via ? { deliver: true, via, ...(station ? { station } : {}), ...(days ? { delivery_days: days } : {}) } : {}) };
    }, other: f => f.offer },
  offer_withdraw: { help: 'Close one of my open offers: its units are free again (to offer, give or swap). The button in “My open offers” fills this in.', fields: () => [['offer', 'my offer', 'pick:my_offers']], body: f => ({ offer: f.offer }) },
  give: { only: 'barter', help: 'Give vouchers away: to a person, a group, or a common pool (pool:<region>) — e.g. infrastructure participation hours. It earns rating points bound to its value: about 1 point per labour hour of gL (infrastructure effort to the pool ×1.5, at most 8 per gift).',
    fields: () => [['holding', 'my voucher', 'holding'], ['units', 'units', 'int', 1], ['to', 'to (a person, a group or a common pool)', 'pick:targets', () => `pool:${S.me.wallet.region || 'global'}`]],
    body: f => ({ holding: f.holding, units: f.units, to: f.to }) },
  swap: { only: 'barter', help: 'Shopping: my vouchers for the ones I want — people\'s open offers first, then the common pool (it keeps what nobody took). Fill in either side (or both) and let the station propose the rest (1.7B): what I give → what I get; what I want (＋ from my wishes) → which of my vouchers to give, the ⇄ expendable ones first. Check… opens the check: Sign & append is there only, and only within the station tolerance (±10 %; the 1.7B fits the units to it). A swap that takes more than that marks me greedy. A station swap does not raise my trade rating (a fair barter with a person does). It always goes through a station (here, any, or its id): Sign & append gives the QR code — the station, you or the other person scans it, and only then it runs. Without a station it is a barter with a person: a packed deal (Packed deals → ＋ my own packed deal).',
    fields: () => [['give', 'I give', 'gives'], ['want', 'I want', 'wants'], ['station', `at a station${nearestStation() ? ` (here: ${nearestStation().name})` : ''}`, 'pick:stations?', () => (nearestStation() ? 'here' : 'any'), false], ['pool', 'pool', 'pick:pools', () => `pool:${S.me.wallet.region || 'global'}`],
      ['take', 'take the goods with me now (off the station shelf)', 'check'], ['deliver', 'online: my goods are at home (I send them), goods on no shelf come to me — courier or by hand', 'check'], ['delivery_days', 'within days (retention)', 'int?']],
    body: f => ({ give: need(f.give, 'name what you give'), want: need(f.want, 'name what you want'), pool: f.pool, station: need(stationOf(f.station), 'pick a station: the swap runs when it scans the QR code'),
      ...(f.take ? { take: true } : {}), ...(f.deliver ? { deliver: true, ...(f.delivery_days ? { delivery_days: f.delivery_days } : {}) } : {}) }) },
  // a swap without a station is a barter with a person (user 2026-12-12: "the swaps without the station should be part of
  // the package deal"): a 2-party packed deal, both sign it in Open rings, then it moves at once
  pack: { only: 'barter', help: 'My own packed deal: a barter with a person, no station. Name what I give and what I want; the node finds the person who holds it (or the one I name) and balances the two packs in gL. Propose posts it as a ring: we both sign it in Open rings, and the last signature moves everything at once. The common pool is not in it — its goods are on station shelves (Shopping).',
    fields: () => [['give', 'I give', 'gives'], ['want', 'I want', 'wants'], ['with', 'with', 'pick:persons?', '', 'anyone who holds it']],
    body: f => ({ give: need(f.give, 'name what you give'), want: need(f.want, 'name what you want'), ...(f.with ? { with: f.with } : {}) }) },
  redeem: { only: 'barter', help: 'Use a voucher: it is burned, its good or service has left circulation. Food eaten at home: no station. Picked up at a station (its id or any): it waits, show the pick-up QR there and the station hands the good out of its shelf. A service from its provider (the haircutter): provider = who issued it, their promise rating rises. An infrastructure obligation: station = someone at the site (or any) confirms the hours.',
    fields: () => [['holding', 'my voucher', 'holding'], ['units', 'units', 'int', 1], ['station', 'pick up / confirm at a station', 'pick:stations?', '', 'none — at home'], ['provider', 'service received from (its issuer)', 'pick:persons?', '', '—']],
    body: f => ({ holding: f.holding, units: f.units, ...(f.station ? { station: stationOf(f.station) } : {}), ...(f.provider ? { provider: f.provider } : {}) }) },
  produce: { help: 'Make a product (a new good, project or compound) out of vouchers I hold: goods, service or effort hours, project or industry effort, infrastructure participation. The inputs are burned into it, and its provenance tree shows each one with its owners, places and times. A new Good still needs its attests.',
    fields: () => [['def', 'product', 'def'], ['units', 'units made', 'int', 1], ['inputs', 'made of (my vouchers)', 'gives'], ['title', 'title (optional)', 'text']],   // made where my wallet is (user 2026-12-12: no lat / lon)
    body: f => ({ def: f.def, units: f.units, inputs: need(f.inputs, 'name what it is made of'), ...(f.title ? { title: f.title } : {}) }) },
  move: { help: 'I carried a Good to another place (the cart to the market): its trace gets a step here. Empty lat/lon = this device\'s location.',
    fields: () => [['holding', 'my voucher', 'holding'], ['note', 'note', 'text?'], ['lat', 'lat (empty = here)', 'text?'], ['lon', 'lon', 'text?']],
    body: f => ({ holding: f.holding, ...(f.note ? { note: f.note } : {}) }), loc: f => locOf(f, true) },
  pickup: { only: 'barter', help: 'My vouchers that sit at a station (the monthly package’s goods among them): tick the ones to take home — they go in one pack with one QR. Signing moves nothing yet: the station scans the pack, then they are with me (the station issues me its own voucher of each, traceable to the old one).',
    fields: () => [['items', 'my vouchers at a station', 'stocked'], ['station', 'the station', 'pick:stations?', 'any']],
    body: f => { const items = need(f.items, 'tick the vouchers to take home'), station = stationOf(f.station);
      return { holding: items[0].holding, units: items[0].units, ...(items.length > 1 ? { items } : {}), station }; } },
  scanpack: { only: 'barter', help: 'I am the station: scan the customer’s pack (a swap or a pick-up QR). It shows what is inside; Unpack moves every voucher at once.', fields: () => [], body: () => ({}) },
  courier: { only: 'barter', help: 'Scan the delivery QR on the parcel: I received my vouchers’ goods (or, as the courier, I picked them up).',
    fields: () => [['delivery', 'delivery', 'pick:deliveries'], ['status', 'status', 'select:picked_up,checkpoint,delivered,posted'], ['carrier', 'posted: the postal service', 'text?', 'Bulgarian Posts'], ['tracking', 'posted: the tracking number', 'text?'], ['note', 'note', 'text?'], ['lat', 'where: lat (empty = here)', 'text?'], ['lon', 'lon', 'text?']],
    body: f => ({ delivery: f.delivery, status: f.status, ...(f.status === 'posted' ? { carrier: f.carrier || 'post', tracking: need(f.tracking, 'posted: the tracking number') } : {}), ...(f.note ? { note: f.note } : {}) }), loc: f => locOf(f, true) },
  station_stock: { only: 'barter', help: 'Station: record units of a Good physically put on (+) or taken off (−) my shelf. Goods handed in at my swaps are stocked by themselves.',
    fields: () => [['holding', 'the good', 'pick:goods'], ['units', 'units (+ in, − out)', 'text', '1']],
    body: f => ({ holding: f.holding, units: Math.trunc(Number(f.units)) }) },
  wish: { help: 'Wish list: what I want, as tags by group — ＋ adds several, then Sign & append; × removes one; one I got turns gray, click it to wish it again. Offers and barter rings are matched against it. Expendable list: my vouchers I can spare, by group — the 1.7B proposes them first in a Shopping (kept on this device, nothing to sign).', fields: () => [['def', 'item', 'def'], ['units', 'units', 'int', 1], ['max_price', isBarter() ? 'at most worth per unit (gL measure, optional)' : 'max price per unit (gL, optional)', 'gl?']],
    body: f => ({ def: f.def, units: f.units, ...(f.max_price ? { max_price: f.max_price } : {}) }) },
  ring_sign: { only: 'barter', help: 'Agree to an open barter ring I give in; the last signature swaps every leg at once.', fields: () => [['ring', 'ring', 'pick:rings']],
    body: f => ({ ring: f.ring }), other: f => f.ring },
  transfer: { only: 'lions', help: 'Pay a person or give to a common pool (pool:<region> or pool:global).', fields: () => [['to', 'to', 'pick:targets', () => `pool:${S.me.wallet.region || 'global'}`], ['amount', 'amount (gL)', 'gl'], ['memo', 'memo', 'text']],
    body: f => ({ to: f.to, amount: f.amount, ...(f.memo ? { memo: f.memo } : {}) }) },
  person_join: { help: 'Join the economy as a person. Then two members vouch for you (that makes you a member; the genesis members need none).', fields: () => [], body: () => ({}) },
  vouch: { help: () => (isBarter() ? 'Vouch that a newcomer is a real, single person (2 vouches make a member).' : 'Vouch that a newcomer is a real, single person (2 vouches pay the start pack).'), fields: () => [['person', 'the newcomer', 'pick:newcomers']], body: f => ({ person: f.person }) },
  attest: { help: () => (isBarter() ? 'Attest that a newly registered Good really exists (only then can it change hands).' : 'Attest that a newly registered Good really exists (mints its value into the pool).'), fields: () => [['holding', 'the new Good', 'pick:attest']], body: f => ({ holding: f.holding }) },
  gsp_register: { help: 'Register vouchers from the catalog: Goods, Services, project promises, industry effort, infrastructure participation.', fields: () => [['def', 'item', 'def'], ['units', 'units', 'int', 1], ['title', 'title (optional)', 'text']],
    body: f => ({ def: f.def, units: f.units, ...(f.title ? { title: f.title } : {}) }) },
  rate: { help: 'Rate the other side of a trade, 1..5 stars.', fields: () => [['trade', 'the trade', 'pick:trades'], ['stars', 'stars', 'select:5,4,3,2,1']], body: f => ({ trade: f.trade, stars: Number(f.stars) }) },
  // the trigger (user 2026-12-16: officers act only "when a peer signs a dispute_open event"): a jury of the region's
  // dispute officers is drawn for it, 2 of 3 agreeing decide
  dispute: { help: 'Open a dispute about a voucher I got (a fake Good, a service not done, harm): it wakes a jury of 3 dispute officers of the region (the genesis officers where none is elected); 2 of them agreeing decide — revoke the voucher, mark a fake person, or dismiss it. Nobody else is involved; a dismissed dispute costs me a little honesty.',
    fields: () => [['about', 'about', 'pick:disputable'], ['claim', 'claim', 'select:fake_good,unfulfilled,substandard,unsafe,violence,sybil,other'], ['evidence', 'evidence (what happened)', 'textarea']],
    body: f => ({ about: f.about, claim: f.claim, ...(f.evidence ? { evidence: f.evidence } : {}) }) },
  vote: { help: 'Vote −6..+6. A minus vote needs a comment.', fields: () => [['proposal', 'proposal', 'pick:proposals'], ['value', 'value', 'select:6,5,4,3,2,1,0,-1,-2,-3,-4,-5,-6', '3'], ['comment', 'comment', 'text']],
    body: f => ({ proposal: f.proposal, value: Number(f.value), ...(f.comment ? { comment: f.comment } : {}) }) },
  proposal: { help: () => (isBarter()
      ? 'pool_spend / project_funding hand vouchers the pool holds (holding + units) to someone (to); officer_election needs role + person (a term of 30..365 days, 180 by default); officer_recall (role + person) ends a term now; militia_mandate needs days (1..30; not renewed while one runs; once a district officer is elected, they convene it); monthly_package: what every member of the region gets each month (from the common pool) and the infrastructure hours each one owes.'
      : 'pool_spend / project_funding need amount + to; officer_election needs role + person (term 30..365 days); officer_recall ends a term; militia_mandate needs days (1..30, not renewed while one runs).'),
    fields: () => [['kind', 'kind', `select:pool_spend,project_funding,rule_change,officer_election,officer_recall,militia_mandate,capacity_increase,${isBarter() ? 'monthly_package,' : ''}text`], ['def', 'capacity_increase: the item short of capacity', 'def?'], ['title', 'title', 'text'],
      ...(isBarter() ? [['items', 'monthly_package: each member gets', 'wants'], ['owes', 'monthly_package: each member owes (infrastructure participation)', 'wants']] : []),
      ...(isBarter() ? [['holding', 'pool voucher', 'pick:pool_holdings?', '', '—'], ['units', 'units', 'int?']] : [['amount', 'amount (gL)', 'gl?']]),
      ['to', 'to', 'pick:fund_targets?', '', '—'], ['role', 'role', `select:,${(S.offKinds || ['dispute_officer', 'district_officer']).join(',')}`], ['person', 'person', 'pick:persons?', '', '—'], ['days', 'days (militia 1..30 · officer term 30..365, default 180)', 'int?'], ['mandate', 'officer_election: the mandate (what the officer is for; empty = the role’s from the rules)', 'text'],
      ['path', 'rule_change: rule', 'pick:rule_paths?', '', '—'], ['value', 'rule_change: value (number)', 'text'], ['vote_days', 'voting days', 'int', 14], ['text', 'text', 'textarea']],
    body: f => Object.fromEntries(Object.entries({ kind: f.kind, title: f.title, amount: f.amount, holding: f.holding, units: f.units, to: f.to, role: f.role, person: f.person, days: f.days, mandate: f.kind === 'officer_election' ? f.mandate : undefined, def: f.kind === 'capacity_increase' ? f.def : undefined,
      path: f.path, value: f.value === '' || f.value === undefined ? undefined : (f.value === 'true' ? true : f.value === 'false' ? false : Number(f.value)), vote_days: f.vote_days, text: f.text,
      items: f.kind === 'monthly_package' ? need([...(f.items || []), ...(f.owes || []).map(x => ({ ...x, obligation: true }))], 'name what each member gets or owes') : undefined })
      .filter(([, v]) => v !== '' && v !== undefined && v !== null)) },
  json: { help: 'Any event type with a raw JSON body (e.g. ring, dispute, resolve).', fields: () => [['type', 'type', 'text', 'ring'], ['body', 'body (JSON)', 'textarea', '{}'], ['other_parent', 'other parent (optional)', 'text']],
    body: f => JSON.parse(f.body || '{}'), type: f => f.type, other: f => f.other_parent || undefined },
};
// where an act happens: typed lat/lon, else (here) this device's location, else the node's home (server side)
async function locOf(f, here = false) {
  const lat = Number(f.lat), lon = Number(f.lon);
  if (f.lat && f.lon && Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon, ...(S.me.wallet.region ? { region: S.me.wallet.region } : {}) };
  if (!here || !navigator.geolocation) return undefined;
  const p = await new Promise((res) => navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 8000, maximumAge: 60000 }));
  return p ? { lat: Math.round(p.coords.latitude * 1e5) / 1e5, lon: Math.round(p.coords.longitude * 1e5) / 1e5, ...(S.me.wallet.region ? { region: S.me.wallet.region } : {}) } : undefined;
}
const need = (rows, msg) => { if (!rows.length) throw new Error(msg); return rows; };
const textOf = (x) => (typeof x === 'function' ? x() : x);
const actsForMode = () => Object.keys(ACTS).filter(k => !ACTS[k].only || ACTS[k].only === (isBarter() ? 'barter' : 'lions'));

// Each act is done in the tab it belongs to (user 2026-12-09: "rework the Act not to have 20 options without tags, but
// each of them to be handled by the proper tab … the proposal and vote … should be done by Governance"). One form engine
// (fields, fairness, the 1.7B helpers, prefill) moves into the tab's host and shows only that tab's acts, as tags.
// Votes are cast on each proposal's card; a new text / rule / package proposal is drafted by the 8B in Governance.
const ACT_HOMES = {
  // the wallet keeps only the wish list (user 2026-12-09); my vouchers' acts open from their buttons, in the modal
  wallet: { title: 'Wish/Expendable', acts: ['wish'] },
  vouchers: { title: 'My vouchers', acts: ['gsp_register', 'give', 'redeem', 'transfer'], modalOnly: true },
  // only making an offer (user 2026-12-15: "Remove then the redundand Offers -> make an offer, withdraw my offer section"):
  // withdrawing is the ✕ on each of My open offers; the form sits in My Offers → Make an offer
  market: { title: 'Make an offer', acts: ['offer'], noTags: true },
  // taking an offer opens from its "take" button, filled in (user 2026-12-15: "the listed is already listed in Take now …
  // Isnt this redundant?"): no empty "take an offer" form in the tab
  take: { title: 'Take an offer', acts: ['accept'], modalOnly: true, noTags: true },
  barter: { title: 'Pick Up', acts: ['swap', 'pickup', 'courier', 'scanpack'] },
  packs: { title: 'My own packed deal', acts: ['pack'], modalOnly: true },   // opens from Packed deals → ＋ my own packed deal
  rings: { title: 'Open rings', acts: ['ring_sign', 'station_stock'], modalOnly: true },
  governance: { title: 'Other proposals', acts: ['proposal', 'dispute'] },
  network: { title: 'Membership', acts: ['person_join', 'vouch', 'attest', 'json'] },
};
const ACT_LABEL = { gsp_register: 'register vouchers', give: 'give away', redeem: 'use/burn', wish: 'Wish/Expendable', move: 'I moved it', rate: 'rate a trade', transfer: 'pay',
  offer: 'make an offer', accept: 'take an offer', offer_withdraw: 'withdraw my offer', swap: 'Shopping', pickup: 'Redeem my vouchers', ring_sign: 'sign a ring',
  courier: 'Receive my vouchers', scanpack: 'Test: Scan a pack (station)', pack: 'my own packed deal', station_stock: 'station shelf', produce: 'make a product', proposal: 'pool spend · officers · militia', dispute: '⚖ open a dispute', person_join: 'join', vouch: 'vouch for a newcomer',
  attest: 'attest a new Good', json: 'raw event (advanced)' };
const homeOf = (type) => Object.keys(ACT_HOMES).find(k => ACT_HOMES[k].acts.includes(type)) || null;
/** Put the act form in this tab's host with its acts as tags; → true when the act shown changed (fields redrawn). */
function mountActs(home, type, into = null) {
  const host = into || $(`.actHost[data-acthome="${home}"]`), panel = $('#actPanel'), sel = $('#actType');
  if (!host || !panel || !ACT_HOMES[home]) return false;
  if (!into && ACT_HOMES[home].modalOnly) { if (panel.parentElement !== host) host.appendChild(panel); host.classList.add('hidden'); return false; }   // parked: its buttons open it
  const acts = ACT_HOMES[home].acts.filter(k => actsForMode().includes(k));
  if (!acts.length) { host.classList.add('hidden'); return false; }
  host.classList.remove('hidden');
  if (panel.parentElement !== host) host.appendChild(panel);
  const before = sel.value;
  const t = acts.includes(type) ? type : acts.includes(before) ? before : acts[0];
  sel.innerHTML = acts.map(k => `<option>${k}</option>`).join('');
  sel.value = t;
  $('#actTitle').textContent = ACT_HOMES[home].title;
  $('#actTags').innerHTML = ACT_HOMES[home].noTags ? ''
    : acts.length === 1 && acts[0] === 'wish'
    ? (() => { const s = wexShow(); return `<button type="button" class="chip pick${s.wish ? ' on' : ''}" data-wex="wish" aria-pressed="${s.wish}">Wish list</button> <button type="button" class="chip pick${s.exp ? ' on' : ''}" data-wex="exp" aria-pressed="${s.exp}">Expendable list</button>`; })()
    : acts.map(k => `<button type="button" class="chip pick${k === t ? ' on' : ''}${k === 'scanpack' ? ' testchip' : ''}" data-acttag="${k}">${esc(ACT_LABEL[k] || k)}</button>`).join(' ');
  wireWex();
  if (t !== before || !$('#actFields').childElementCount) { drawFields(t); drawFairness(); return true; }
  return false;
}
ACTIONS.acttag = (b) => { const sel = $('#actType'); sel.value = b.dataset.acttag; $$('#actTags .chip').forEach(c => c.classList.toggle('on', c === b)); sel.onchange(); };

// An offer's fairness before it is signed (user 2026-12-09: "informed first for the % over/under what you give … and
// notified with approval if I am about to make a greedy offer or non beneficial to be under the tolerance (different
// than give away)"). The ledger's acceptBarter: the seller is greedy when what it asks > what it gives × (1 + seller
// tolerance); the taker when what it gets > what it gives × (1 + taker tolerance) — so asking too little marks them.
function offerFairness(f) {
  if (!isBarter() || f.giveaway) return f.giveaway ? { status: 'gift' } : null;
  const h = (actWallet().holdings || []).find(x => x.id === f.holding);
  if (!h || !f.want?.length) return null;
  if (f.want.some(x => isInfraWork(x.def.id) !== isInfraWork(h.def))) return { status: 'infra' };
  const per = f.per > 1 ? f.per : 1, give = (h.value || valueOf(h.def) || 0) * per;
  const want = f.want.reduce((a, x) => a + (valueOf(x.def.id) || 0) * x.units, 0);
  if (!give || !want) return null;
  const base = (S.me.rules?.trade?.barter_tolerance_pct ?? 15) / 100;
  const sw = actWallet().wealth?.seller_tolerance_pct, tolS = sw === undefined || sw === null ? base : sw / 100, tolT = base;
  const pct = Math.round((want / give - 1) * 1000) / 10;
  const status = want > give * (1 + tolS) ? 'greedy' : give > want * (1 + tolT) ? 'under' : 'fair';
  return { give, want, pct, tolS, tolT, status };
}
const pctOf = (x) => `${Math.round(x * 1000) / 10} %`;
function drawFairness() {
  const box = $('#actFair');
  if (!box) return;
  $('#offerAI')?.classList.toggle('hidden', !($('#actType').value === 'offer' && isBarter()));
  $('#swapAI')?.classList.toggle('hidden', !($('#actType').value === 'swap' && isBarter()));
  let x = null;
  if ($('#actType').value === 'offer') try { x = offerFairness(readFields(ACTS.offer)); } catch { x = null; }
  if (!x) { box.innerHTML = ''; return; }
  if (x.status === 'gift') { box.innerHTML = '<span class="flag passed">gift</span> <span class="muted">nothing wanted back — nobody is marked greedy</span>'; return; }
  if (x.status === 'infra') { box.innerHTML = '<span class="flag red">infrastructure only</span> <span class="muted">infrastructure work is bartered only for other infrastructure work (and goods and services for goods and services)</span>'; return; }
  const sign = x.pct > 0 ? '+' : '';
  box.innerHTML = `I give ${glb(x.give)} ⇄ I ask ${glb(x.want)}: <b>${sign}${x.pct} %</b> `
    + (x.status === 'greedy' ? `<span class="flag red">greedy</span> <span class="muted">over my tolerance ±${pctOf(x.tolS)} — when someone takes it, I am marked greedy</span>`
      : x.status === 'under' ? `<span class="flag yellow">under tolerance</span> <span class="muted">I give more than ±${pctOf(x.tolT)} over what I get — the taker gets marked greedy; ask more, or tick “give away” if it is a gift</span>`
      : `<span class="flag passed">fair</span> <span class="muted">within ±${pctOf(x.tolS)}</span>`);
}

// A 1.7B helper at work (user 2026-12-10: "I do expect the feedback while it is progressing and the buttons to be
// disabled … in progress … like the 8B on creating a project … everywhere it is used"): every button and field in
// `lock` is disabled, the clicked one says ⏳ … in progress, and `out` shows the steps and the 1.7B's answer as written.
async function ask17(path, body, { out, lock = [], btn = null, busyText = '⏳ the 1.7B is thinking… in progress' }) {
  const els = lock.filter(Boolean), was = els.map(e => e.disabled), label = btn?.textContent;
  els.forEach(e => { e.disabled = true; });
  if (btn) { btn.classList.add('busy'); btn.textContent = busyText; }
  const t0 = Date.now();
  const draw = (pj) => {
    const steps = (pj?.steps || []).map((s, i, a) => `<li class="${i === a.length - 1 && !pj.done ? '' : 'muted'}">${i === a.length - 1 && !pj.done ? '⏳' : '✓'} ${esc(s)}</li>`).join('');
    out.className = 'small';
    out.innerHTML = `<ol class="steps17">${steps}</ol>${pj?.writing ? `<div class="live small"><span class="muted">✍ the 1.7B is writing:</span> ${esc(pj.writing)}</div>` : ''}<div class="muted small">${Math.round((Date.now() - t0) / 1000)} s</div>`;
  };
  out.className = 'small muted'; out.textContent = '⏳ starting…';
  try { return await postStream(path, body, draw); }
  catch (e) { throw new Error(/failed to fetch|networkerror|load failed/i.test(e.message) ? `lost the connection to this node after ${Math.round((Date.now() - t0) / 1000)} s — is it still running?` : e.message); }
  finally { els.forEach((e, i) => { e.disabled = was[i]; }); if (btn) { btn.classList.remove('busy'); btn.textContent = label; } }
}

// the 1.7B drafts my offer (user 2026-12-09: "Use 1.7B for helping me generate my offer"): it picks what to ask; the
// node computes the bundle and the units within ±10 % (or says what I wrote is OK as it is); I still sign it myself
async function helpOffer() {
  const out = $('#offerAIOut'), holding = $('#actFields [name="holding"]')?.value, units = Number($('#actFields [name="units"]')?.value) || undefined;
  let current = null;
  try { const f = readFields(ACTS.offer); if (!f.giveaway && f.want?.length) current = { per: f.per || 1, want: f.want }; } catch { /* nothing wanted yet */ }
  // no voucher chosen (user 2026-12-15: "work without setting up my voucher … the 1.7B to be able to extract the proper
  // match from my vouchers"): from what I want, the 1.7B picks which of mine to give
  if (!holding && !current) { out.className = 'small err'; out.textContent = 'choose my voucher, or add what I want in exchange — the 1.7B then picks the voucher'; return; }
  const btn = $('#offerAIBtn');
  try {
    const r = await ask17('offer-draft', { holding, units: holding ? units : undefined, current, expendable: [...expendableSet()], text: $('#offerAIText').value.trim() }, { out, btn, lock: [btn, $('#offerAIText'), $('#actForm [type=submit]')] });
    if (r.error) throw new Error(r.error);
    if (!r.ok_as_is) prefill('offer', { ...r.draft, giveaway: false });
    if (r.picked_voucher && /choose my voucher/.test($('#actResult')?.textContent || '')) $('#actResult').textContent = '';
    out.className = r.fair ? 'small ok' : 'small err';
    out.innerHTML = r.ok_as_is
      ? `✓ ${esc(r.why)}`
      : `${r.source === '1.7b' ? '✨ the 1.7B' : 'by rule'}${r.picked_voucher ? ` <span class="muted">(my voucher: ${esc((h => h?.name || h?.def || '')(actWallet().holdings?.find(h => h.id === r.draft.holding)))})</span>` : ''}: ${esc(r.why || '')} · <b>${r.pct > 0 ? '+' : ''}${r.pct} %</b> ${r.fair ? `<span class="flag passed">within ±${r.tolerance_pct} %</span>` : `<span class="flag red">outside ±${r.tolerance_pct} %</span> <span class="muted">the nearest these items get — try other wishes</span>`}${r.problems?.length ? ` · <span class="muted">${esc(r.problems.join('; '))}</span>` : ''}${r.llm_error ? ` <span class="muted" title="${esc(r.llm_error)}">(1.7B away: ${esc(r.llm_error.slice(0, 60))})</span>` : ''}`;
    drawFairness();
  } catch (e) { out.className = 'small err'; out.textContent = e.message; }
}

// the station proposes my swap (user 2026-12-09: "the station will always propose you near by 2-3% tolerance (you cant
// get a benefit of it easily)" … "via 1.7B" … "ok, let it be +- 5% on the station"): I fill in what I bring, the 1.7B
// picks what the pool holds, the node sets the units within the station tolerance (rules trade.station_tolerance_pct). No trade-rating credit at a station (only people).
async function helpSwap() {
  const out = $('#swapAIOut');
  const give = $$('#actFields [data-rows="give"] .rowpair').map(r => ({ holding: r.querySelector('[data-r=holding]')?.value, units: Math.trunc(Number(r.querySelector('[data-r=units]')?.value)) || undefined })).filter(g => g.holding);
  const f = { station: $('#actFields [name="station"]')?.value.trim(), pool: $('#actFields [name="pool"]')?.value.trim() || undefined };
  const want = $$('#actFields [data-rows="want"] .rowpair').map(r => { const [repo, id] = (r.querySelector('[data-r=def]')?.value || '').split('/'); return { def: { repo, id }, units: Math.trunc(Number(r.querySelector('[data-r=units]')?.value)) || 1 }; }).filter(w => w.def.id);
  if (!give.length && !want.length) { out.className = 'small err'; out.textContent = 'fill in what I give, or what I want (＋ from my wishes)'; return; }
  const btn = $('#swapAIBtn');
  try {
    const r = await ask17('swap-draft', { give, want, expendable: [...expendableSet()], text: $('#swapAIText').value.trim(), station: f.station ? stationOf(f.station) : 'any', pool: f.pool },
      { out, btn, lock: [btn, $('#swapAIText'), $('#actForm [type=submit]')], busyText: give.length && want.length ? '⏳ the station fits the units… in progress' : '⏳ the station asks the 1.7B… in progress' });
    if (r.error) throw new Error(r.error);
    await prefill('swap', { give: r.draft.give, want: r.draft.want, ...(f.station ? { station: r.draft.station } : {}), pool: r.draft.pool });
    shopCheck({ ...r.draft, ...(f.station ? {} : { station: undefined }) }, $('#actResult'));
    out.className = r.fair ? 'small ok' : 'small err';
    out.innerHTML = `${r.source === '1.7b' ? '✨ the 1.7B' : r.source === 'fit' ? 'fitted' : 'the station'}: ${esc(r.why || '')} · ${r.pct > 0 ? '+' : ''}${r.pct} % (the station keeps ±${r.tolerance_pct} %)${r.problems?.length ? ` · <span class="muted">${esc(r.problems.join('; '))}</span>` : ''}${r.llm_error ? ` <span class="muted" title="${esc(r.llm_error)}">(1.7B away: ${esc(r.llm_error.slice(0, 60))})</span>` : ''}`;
  } catch (e) { out.className = 'small err'; out.textContent = e.message; }
}

function setupActForm() {
  const sel = $('#actType');
  $('#offerAIBtn').onclick = helpOffer;
  $('#swapAIBtn').onclick = helpSwap;
  $('#actForm').addEventListener('input', drawFairness);
  $('#actForm').addEventListener('change', drawFairness);
  sel.onchange = () => { drawFields(sel.value); drawFairness(); };
  sel.dataset.ready = '1';
  if (!$('#actDialog').dataset.ready) { $('#actDialog').dataset.ready = '1'; $('#actDialog').addEventListener('close', actDialogClosed); $('#actDlgClose').onclick = () => $('#actDialog').close(); }
  const tab = (location.hash || '#wallet').slice(1);
  if (!$('#actDialog').open) mountActs(ACT_HOMES[tab] ? tab : 'wallet');   // a refresh after signing leaves an open modal alone
  $('#actForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const out = $('#actResult');
    const spec = ACTS[sel.value];
    if (sel.value === 'wish') { wishSign(out); return; }
    let f, body;
    try { f = readFields(spec); body = spec.body(f); } catch (e) { out.className = 'small err'; out.textContent = e.message; return; }
    const fair = sel.value === 'offer' ? offerFairness(f) : null;
    if (fair?.status === 'infra') { out.className = 'small err'; out.textContent = 'infrastructure work is bartered only for other infrastructure work'; return; }
    if (fair && (fair.status === 'greedy' || fair.status === 'under')) {
      const msg = fair.status === 'greedy'
        ? `This offer asks ${fair.pct} % more than it gives (≈ ${nf.format(fair.want / 100)} for ≈ ${nf.format(fair.give / 100)} gL), over your tolerance of ${pctOf(fair.tolS)}. Whoever takes it, you get marked greedy.

Sign it anyway?`
        : `This offer gives ${Math.round((fair.give / fair.want - 1) * 1000) / 10} % more than it asks (≈ ${nf.format(fair.give / 100)} for ≈ ${nf.format(fair.want / 100)} gL), past the tolerance of ${pctOf(fair.tolT)}: not beneficial to you, and the taker gets marked greedy. If you mean it as a gift, tick “give away” instead.

Sign it anyway?`;
      if (!confirm(msg)) { out.className = 'small muted'; out.textContent = 'not signed — change what you ask, then sign'; return; }
    }
    let loc;
    try { loc = await spec.loc?.(f); } catch (e) { out.className = 'small err'; out.textContent = e.message; return; }
    if (sel.value === 'swap') { shopCheck(body, out, loc); return; }
    if (sel.value === 'pack') { packCheck(body, out, loc); return; }
    await submitAct(spec.type ? spec.type(f) : sel.value, body, spec.other?.(f), out, loc);
  };
}

// My own packed deal: the node finds who holds what I want and balances it; Propose posts the 2-party ring
async function packCheck(body, out, loc) {
  out.className = 'small muted'; out.textContent = '⏳ looking for who holds it…';
  const r = await post('pack-draft', body).catch(e => ({ problems: [e.message] }));
  if (r.problems) { out.className = 'small err'; out.textContent = r.problems.join(' · '); return; }
  const pct = Math.round(r.imbalance * 1000) / 10;
  out.className = 'small';
  out.innerHTML = `with <b>${esc(r.name)}</b>: I give ${r.legs.filter(l => l.to === r.with).map(l => `${esc(defName(l.def))} ×${l.units}`).join(', ')} ${glb(r.gives)} ⇄ I get ${r.legs.filter(l => l.from === r.with).map(l => `${esc(defName(l.def))} ×${l.units}`).join(', ')} ${glb(r.gets)} · <span class="flag ${r.fair ? 'passed' : 'red'}">${r.fair ? `within ±${r.tolerance_pct} %` : `${pct} % off, outside ±${r.tolerance_pct} % — change the units`}</span>
    ${r.fair ? ' <button type="button" class="small" data-packgo>Propose — we both sign it</button> <span class="small"></span>' : r.fit ? ` <button type="button" class="small" data-packfit>fit the units: ×${r.fit.give[0].units} for ×${r.fit.want[0].units}</button>` : ''}`;
  const fit = out.querySelector('[data-packfit]');
  if (fit) fit.onclick = () => packCheck(r.fit, out, loc);
  const go = out.querySelector('[data-packgo]');
  if (go) go.onclick = () => proposeRing(r.body, go, go.nextElementSibling, loc);
}

// Shopping: Sign & append opens the check first (user 2026-12-10: "should instead open the modal like the 1.7B and
// should be possible only if the tolerance is 5% or less"): the node measures both sides; the 1.7B can fit the units
async function shopCheck(body, out, loc) {
  const d = $('#shopDialog'), msg = $('#shopMsg'), sign = $('#shopSign'), fitB = $('#shopFit');
  let cur = body;
  const line = (x) => `<tr><td>${esc(x.name)}</td><td class="num">×${x.units}</td><td class="num">${glb(x.unit)}</td><td class="num">${glb(x.value)}</td></tr>`;
  const show = (r, note = '') => {
    const sg = r.pct > 0 ? '+' : '';
    const L = r.lines || { give: [], want: [] };
    $('#shopBody').innerHTML = `<table class="shoptbl"><tr><th colspan="4">I give</th></tr>${L.give.map(line).join('')}<tr><th colspan="4">I get</th></tr>${L.want.map(line).join('')}</table>
      ${r.ledger && !r.ledger.ok ? `<p class="err">✗ the ledger would refuse it now: ${esc(r.ledger.why)}</p>` : ''}<p>I give ${glb(r.give_value)} ⇄ I get ${glb(r.get_value)}: <b>${r.pct === null ? '—' : `${sg}${r.pct} %`}</b> ${r.fair ? `<span class="flag passed">within ±${r.tolerance_pct} %</span>` : `<span class="flag red">outside ±${r.tolerance_pct} %</span> <span class="muted">not signed — let the 1.7B fit the units, or change the items</span>`}</p>
      ${note}${r.problems?.length ? `<div class="muted">${r.problems.map(esc).join(' · ')}</div>` : ''}`;
    sign.disabled = !signable(r);
  };
  const run = async (what, payload, busy) => {
    sign.disabled = true; fitB.disabled = true; msg.className = 'small muted'; msg.textContent = `⏳ ${busy} in progress`;
    try {
      const r = await postStream('swap-draft', payload, (pj) => {
        msg.innerHTML = `⏳ ${esc(busy)} ${esc((pj.steps || []).at(-1) || '')}${pj.writing ? ` <span class="muted">✍ ${esc(pj.writing.slice(-160))}</span>` : ''}`;
      });
      if (r.error) throw new Error(r.error);
      msg.textContent = '';
      return r;
    } catch (e) { msg.className = 'small err'; msg.textContent = e.message; return null; }
    finally { fitB.disabled = false; }
  };
  // every try is a line in the log, shown as it runs: fit the units, then small steps (one more / one less, a small
  // extra item on either side), then the 1.7B's own picks — until it is within the tolerance
  let tries = 0, busy = false, last = null;
  const signable = (r) => !!r?.fair && r.ledger?.ok !== false;
  const first = { give: body.give || [], want: body.want || [] };
  const pctTxt = (r) => (r.pct === null ? '—' : `${r.pct > 0 ? '+' : ''}${r.pct} %`);
  const log = (html, cls = 'muted') => { $('#shopLog').insertAdjacentHTML('beforeend', `<li class="${cls}">${html}</li>`); const li = $('#shopLog').lastElementChild; li.scrollIntoView({ block: 'nearest' }); return li; };
  const ways = [
    ['fit the units', 'fit', () => ({ give: cur.give, want: cur.want })],
    ['a small step', 'step', () => ({ give: cur.give, want: cur.want, step: true })],
    ['a small step', 'step', () => ({ give: cur.give, want: cur.want, step: true })],
    ['a small step', 'step', () => ({ give: cur.give, want: cur.want, step: true })],
    ['the 1.7B picks what I give for what I want', 'give', () => ({ give: [], want: first.want })],
    ['a small step', 'step', () => ({ give: cur.give, want: cur.want, step: true })],
    ['the 1.7B picks what I get for what I give', 'get', () => ({ give: first.give, want: [] })],
    ['a small step', 'step', () => ({ give: cur.give, want: cur.want, step: true })],
  ];
  async function balance(maxTries = 8) {
    if (busy) return;
    busy = true; sign.disabled = true; fitB.disabled = true;
    const fitLabel = fitB.textContent; fitB.classList.add('busy'); fitB.textContent = '⏳ balancing… in progress';
    try {
      for (let k = 0; k < maxTries; k++) {
        const [label, kind, way] = ways[tries % ways.length], p = way();
        tries++;
        if (!(p.give.length || p.want.length) || (kind === 'step' && !(p.give.length && p.want.length))) continue;
        const li = log(`⏳ try ${tries}: ${esc(label)}…`);
        let r;
        try {
          r = await postStream('swap-draft', { ...p, expendable: [...expendableSet()], station: cur.station || 'any', pool: cur.pool }, (pj) => {
            li.innerHTML = `⏳ try ${tries}: ${esc(label)}… ${esc((pj.steps || []).at(-1) || '')}${pj.writing ? ` <span class="muted">✍ ${esc(pj.writing.slice(-120))}</span>` : ''}`;
          });
          if (r.error) throw new Error(r.error);
        }
        catch (e) { li.className = 'err'; li.innerHTML = `✗ try ${tries}: ${esc(label)} — ${esc(e.message)}`; continue; }
        const who = r.source === '1.7b' ? '✨ the 1.7B' : r.source === 'station' ? 'by rule (no 1.7B)' : '';
        const better = !last || signable(r) || (!signable(last) && (r.ledger?.ok !== false && last.ledger?.ok === false || Math.abs(r.pct ?? 1e9) < Math.abs(last.pct ?? 1e9)));
        li.className = signable(r) ? 'ok' : better ? '' : 'muted';
        li.innerHTML = `${signable(r) ? '✓' : better ? '→' : '·'} try ${tries}: ${esc(label)}${who ? ` — ${who}` : ''}: ${esc(r.why || 'done')} · <b>${pctTxt(r)}</b>${signable(r) ? ` — within ±${r.tolerance_pct} %, the ledger takes it` : r.ledger && !r.ledger.ok ? ` — the ledger: ${esc(r.ledger.why)}` : better ? '' : ' (not nearer, kept the last)'}${r.llm_error ? ` <span class="muted">${esc(r.llm_error.slice(0, 60))}</span>` : ''}`;
        if (better && r.draft.give.length && r.draft.want.length) { cur = { ...cur, give: r.draft.give, want: r.draft.want }; last = r; show(r); }
        if (signable(last)) break;
      }
    } catch (e) { log(`✗ the check stopped: ${esc(e.message)} — ✨ Retry goes on`, 'err'); console.error(e); }
    try {
      if (!signable(last)) log(last?.fair ? `within ±${last.tolerance_pct} %, but the ledger would refuse it — ✨ Retry goes on, or change the items` : `still outside ±${last?.tolerance_pct ?? 10} % — ✨ Retry goes on, or change the items`, 'err');
    } finally { busy = false; fitB.disabled = false; fitB.classList.remove('busy'); sign.disabled = !signable(last); fitB.textContent = last ? '✨ Retry (1.7B)' : fitLabel; }
  }
  // Sign & append belongs to this window from the start (user 2026-12-11: "Clicking it does nothing" — it was attached only
  // after balancing, and a try that failed to draw left it without one, or with an older window's)
  sign.onclick = async () => { if (sign.disabled) return; d.close(); const { station, ...rest } = cur; await submitAct('swap', station ? cur : rest, undefined, out, loc); };
  $('#shopBody').innerHTML = '';
  $('#shopLog').innerHTML = '';
  fitB.textContent = '✨ balance it (1.7B)';
  fitB.onclick = () => balance();
  if (!d.open) d.showModal();
  const r0 = await run('measure', { ...cur, measure: true, no_llm: true }, 'measuring both sides…');
  if (r0) { last = r0; show(r0); log(`measured: ${pctTxt(r0)}${signable(r0) ? ` — within ±${r0.tolerance_pct} %, the ledger takes it: ready to sign` : r0.ledger && !r0.ledger.ok ? ` — the ledger would refuse it (${esc(r0.ledger.why)}), balancing…` : ` — outside ±${r0.tolerance_pct} %, balancing…`}`, signable(r0) ? 'ok' : ''); }
  if (r0 && !signable(r0)) await balance();
  $('#shopBack').onclick = () => d.close();
}

// what a signed act did, in words (the green note)
function actDone(type, b = {}) {
  const hn = (id) => esc(holdingName(id)), dn = (d) => esc(defName(d?.id || d));
  const list = (xs, f) => (xs || []).map(f).join(', ');
  switch (type) {
    case 'swap': return `${list(b.give, g => `${hn(g.holding)} ×${g.units}`)} → ${list(b.want, w => `${dn(w.def)} ×${w.units}`)} ${b.station ? 'packed for the station' : 'traded'}`;
    case 'redeem': return `${hn(b.holding)} ×${b.units} ${b.station ? 'packed for pick-up' : 'redeemed'}`;
    case 'pickup': return `${(b.items || [b]).length} voucher${(b.items || [b]).length === 1 ? '' : 's'} packed to take home`;
    case 'courier': return `delivery ${esc(String(b.status || '').replace('_', ' ') || 'updated')}`;
    case 'offer': return `offer of ${hn(b.holding)} ×${b.units} posted`;
    case 'accept': return 'offer taken: traded';
    case 'give': return `${hn(b.holding)} ×${b.units} given`;
    case 'wish': return b.units ? `${dn(b.def)} ×${b.units} wished` : `${dn(b.def)} off the wish list`;
    case 'vote': return `voted ${b.value > 0 ? '+' : ''}${b.value}`;
    case 'rate': return 'trade rated';
    default: return esc(ACT_LABEL[type] || type);
  }
}
function toast(html, cls = 'ok') {
  let box = $('#toasts');
  if (!box) { document.body.insertAdjacentHTML('beforeend', '<div id="toasts"></div>'); box = $('#toasts'); }
  box.insertAdjacentHTML('beforeend', `<div class="toast ${cls}">${html}</div>`);
  const t = box.lastElementChild;
  setTimeout(() => { t.classList.add('gone'); setTimeout(() => t.remove(), 400); }, 6000);
}
async function submitAct(type, body, other_parent, out, loc) {
  out.className = 'small muted'; out.textContent = 'signing…';
  try {
    const r = await post('act', { type, body, other_parent, ...(loc ? { loc } : {}) });
    const h = String(r.event?._hash || '').slice(0, 12);
    out.className = r.applied === false ? 'small err' : 'small ok';
    out.textContent = r.applied === false ? `signed ${h}, but the ledger rejected it: ${r.why}` : `appended ${h}${r.sandbox ? ' (sandbox)' : ''}`
      + (r.acked ? ` — the station ${r.acked.name} confirmed it` : r.waits_for_scan ? ' — packed: it waits for the station to scan its QR' : '')
      + (r.answered ? ` — ${r.answered.name} took it (${r.answered.units} unit${r.answered.units === 1 ? '' : 's'}) and handed over what you asked for` : r.unanswered === 'unfair' ? ' — the demo members find it unfair (you ask more than ~15 % over what you give, at market values); it stays open' : type === 'offer' && r.sandbox && r.applied !== false ? ' — no demo member has that free to give; it stays open (try something common, e.g. bread or hours)' : '');
    if (r.applied !== false) { toast(`${actDone(type, body)} successfully — appended ${h}${r.sandbox ? ' (sandbox)' : ''}${r.waits_for_scan ? ' · it waits for the station to scan its QR' : ''}`); if ($('#actDialog').open) $('#actDialog').close(); }
    if (['swap', 'redeem', 'pickup'].includes(type) && body.station && r.applied !== false) openSwapQr(r.event._hash);
    refresh();
    return r;
  } catch (e) {
    out.className = 'small err';
    out.textContent = /read-only/.test(e.message) ? 'This node runs a read-only demo (ca serve --demo): browse freely; acts need a real node (ca serve).' : e.message;
  }
}

const rowHtml = (kind, v = {}) => kind === 'wants'
  ? `<div class="rowpair"><select data-r="def"><option value=""></option>${defOptions()}</select><input data-r="units" value="${esc(v.units ?? 1)}" size="4" inputmode="decimal"><button type="button" class="small" data-del>×</button></div>`
  : `<div class="rowpair"><select data-r="holding"><option value=""></option>${myHoldingOptions()}${v.holding && !(actWallet().holdings || []).some(h => h.id === v.holding) ? `<option value="${esc(v.holding)}">${esc(v.holding.slice(0, 12))}…</option>` : ''}</select><input data-r="units" value="${esc(v.units ?? 1)}" size="4" inputmode="decimal"><button type="button" class="small" data-del>×</button></div>`;

function addRow(box, kind, v) {
  box.insertAdjacentHTML('beforeend', rowHtml(kind, v));
  const row = box.lastElementChild;
  if (v?.def) row.querySelector('[data-r=def]').value = typeof v.def === 'string' ? v.def : `${v.def.repo}/${v.def.id}`;
  if (v?.holding) row.querySelector('[data-r=holding]').value = v.holding;
  row.querySelector('[data-del]').onclick = () => row.remove();
}

function drawFields(type) {
  S.camStop?.(); S.camStop = null;
  const spec = ACTS[type], submit = $('#actForm [type=submit]');
  if (submit) { submit.disabled = false; submit.classList.toggle('hidden', type === 'scanpack'); submit.textContent = type === 'swap' ? 'Check… ⇄' : 'Sign & append'; }
  $('#actHelp').textContent = textOf(spec.help);
  $('#actFields').innerHTML = spec.fields().map(([name, label, kind = 'text', dflt, none]) => {
    const v = typeof dflt === 'function' ? dflt() : dflt ?? '';
    const k = kind.replace('?', '');
    let input;
    if (k === 'def') input = `<select name="${name}">${kind.endsWith('?') ? '<option value=""></option>' : ''}${defOptions()}</select>`;
    else if (k === 'holding') input = `<select name="${name}">${kind.endsWith('?') ? `<option value="">${esc(none || '—')}</option>` : ''}${myHoldingOptions() || '<option value="">(no vouchers)</option>'}</select>`;
    else if (k === 'stocked') return stockedHtml(name, label);
    else if (k === 'wants' || k === 'gives') return `<div class="wide rows" data-rows="${name}" data-kind="${k}"><span class="lbl">${esc(label)}</span><div class="rowbox"></div><button type="button" class="small" data-add>+ ${k === 'wants' ? 'item' : 'voucher'}</button></div>`;
    else if (k === 'check') return `<label class="check"><input type="checkbox" name="${name}"> ${esc(label)}</label>`;
    else if (k.startsWith('pick:')) input = pickHtml(name, k.slice(5) + (kind.endsWith('?') && k.slice(5) === 'stations' ? '?' : ''), kind.endsWith('?') && none !== false ? none || '—' : '', v);
    else if (k.startsWith('select:')) input = `<select name="${name}">${k.slice(7).split(',').map(o => `<option ${o === String(v) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else if (k === 'textarea') input = `<textarea name="${name}" rows="3">${esc(v)}</textarea>`;
    else input = `<input name="${name}" value="${esc(v)}" ${k === 'int' || k === 'gl' ? 'inputmode="decimal"' : ''}>`;
    return `<label class="${k === 'textarea' ? 'wide' : ''}">${esc(label)}${input}</label>`;
  }).join('');
  $$('#actFields [data-rows]').forEach(box => {
    const kind = box.dataset.kind;
    if (kind === 'wants' && isBarter() && type === 'offer') addRow($('.rowbox', box), kind);
    $('[data-add]', box).onclick = () => addRow($('.rowbox', box), kind);
  });
  if (type === 'courier') receiveScanner();
  if (type === 'scanpack') packScanner();
  if (type === 'wish') wishTags();
  if (type === 'pickup') wireStocked();
  if (type === 'swap') wantHelpers();
  wirePicks($('#actFields'));
  realmHint();
  const ga = $('#actFields [name=giveaway]');
  if (ga) ga.onchange = () => $('#actFields [data-rows=want]').classList.toggle('dim', ga.checked);
}

// A voucher of an ecosystem that keeps its resources to its own people (gw holders 'realm'): say who may take it
// (user 2026-12-30: "only the users that are part of the same external ecosystem may trade those GSP")
function realmHint() {
  const sel = $('#actFields select[name=holding]');
  if (!sel) return;
  const show = () => {
    $('#actFields .realmhint')?.remove();
    const h = (actWallet().holdings || []).find(x => x.id === sel.value);
    if (h?.gw?.holders !== 'realm') return;
    const e = (S.gateway?.ecosystems || []).find(x => x.realm === h.gw.realm), others = (e?.members || []).filter(m => !m.me);
    $('#actFields').insertAdjacentHTML('beforeend', `<p class="wide small realmhint">🔒 <b>${esc(h.gw.realm)} only</b>: it goes only to someone who paired a ${esc(h.gw.realm)} system — ${others.length ? others.map(m => who(m.id)).join(', ') : 'nobody else yet'} (Wallet → Systems). No pool, station swap or promise.</p>`);
  };
  sel.addEventListener('change', show);
  show();
}

function readFields(spec) {
  const f = {};
  for (const [name, label, kind = 'text'] of spec.fields()) {
    const optional = kind.endsWith('?');
    const k = kind.replace('?', '');
    if (k === 'stocked') {
      f[name] = $$(`#actFields [data-stocked="${name}"] .stk`).filter(r => r.querySelector('input[type=checkbox]').checked).map(r => {
        const units = Math.trunc(Number(r.querySelector('[data-r=units]').value));
        if (!(units >= 1)) throw new Error(`${label}: units must be ≥ 1`);
        return { holding: r.dataset.holding, units };
      });
      if (f[name].length > 12) throw new Error('at most 12 vouchers in one pack');
      continue;
    }
    if (k === 'wants' || k === 'gives') {
      f[name] = $$(`#actFields [data-rows="${name}"] .rowpair`).map(r => {
        const key = r.querySelector('[data-r=def]')?.value ?? r.querySelector('[data-r=holding]').value;
        const units = Math.trunc(Number(r.querySelector('[data-r=units]').value));
        if (!key) return null;
        if (!(units >= 1)) throw new Error(`${label}: units must be ≥ 1`);
        if (k === 'wants') { const [repo, ...id] = key.split('/'); return { def: { repo, id: id.join('/') }, units }; }
        return { holding: key, units };
      }).filter(Boolean);
      continue;
    }
    const el = $(`#actFields [name="${name}"]`);
    if (k === 'check') { f[name] = !!el?.checked; continue; }
    const raw = (el?.value || '').trim();
    if (k === 'int' || k === 'gl') {
      if (!raw) { if (optional) { f[name] = undefined; continue; } throw new Error(`${label}: required`); }
      const n = Number(raw.replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`${label}: not a number`);
      f[name] = k === 'gl' ? Math.round(n * 100) : Math.trunc(n);
    } else if (k === 'def') {
      if (!raw) { f[name] = undefined; continue; }
      const [repo, ...id] = raw.split('/');
      f[name] = { repo, id: id.join('/') };
    } else {
      if (k === 'holding' && !raw && !optional) throw new Error(`${label}: register a voucher first`);
      if (k.startsWith('pick:') && !optional && !raw) throw new Error(`${label}: choose one`);
      f[name] = raw;
    }
  }
  return f;
}

// ---- voucher QR cards (src/voucher-card.mjs): show + share mine, check someone else's -------------------------------
async function openQr(holding) {
  const d = $('#qrDialog');
  try {
    const v = await api(`voucher/${encodeURIComponent(holding)}`);
    const c = v.card;
    $('#qrTitle').innerHTML = `${esc(c.name)} ×${c.units} ${glb((c.value || 0) * c.units)}`;
    $('#qrImg').src = await apiSrc(`voucher/${encodeURIComponent(holding)}/qr.svg?scale=6`);
    $('#qrSave').href = $('#qrImg').src; $('#qrSave').download = `voucher-${holding.slice(0, 8)}.svg`;
    $('#qrInfo').innerHTML = `${esc(c.voucher)} · ${esc(c.def)} · signed by <code>${esc(c.by.slice(0, 14))}…</code> as of ${day(c.as_of)}` +
      (c.units ? '' : ' · <span class="flag yellow">this node holds none of it — the card shows 0 units</span>') + ` · QR v${v.qr.version}-${v.qr.ecl}`;
    $('#qrUri').value = v.uri;
    $('#qrMsg').textContent = '';
    api(`voucher/${encodeURIComponent(holding)}/trace`).then(t => {
      const nm = (s, k) => (s.names?.[k] ? esc(s.names[k]) : '');
      $('#qrInfo').insertAdjacentHTML('beforeend', ` · <a class="trace" data-tree="${esc(holding)}">provenance tree</a>`);
      $('#qrInfo').insertAdjacentHTML('beforeend', `<details class="small"><summary>where it has been (${t.steps.length}) · ${t.burned}/${t.units} used${t.chain_complete ? ' · <span class="flag passed">chain complete</span>' : ''}${t.stocked_at.length ? ` · on the shelf at ${t.stocked_at.map(x => `${esc(x.name)} ×${x.units}`).join(', ')}` : ''}</summary>${t.steps.map(s =>
        `<div>${day(s.at)} ${s.burned ? '<span class="flag fresh">burned</span> ' : ''}${esc(s.what)}${s.units != null ? ` ×${s.units}` : ''}${s.from ? ` ${nm(s, 'from')}` : ''}${s.to ? ` → ${nm(s, 'to')}` : ''}${s.by && !s.from ? ` by ${nm(s, 'by')}` : ''}${s.station ? ` @ ${nm(s, 'station')}` : ''}${s.provider ? ` from ${nm(s, 'provider')}` : ''}</div>`).join('')}</details>`);
    }).catch(() => {});
    $('#qrCopy').onclick = async () => { await navigator.clipboard.writeText(v.uri).then(() => { $('#qrMsg').textContent = 'copied'; }, () => { $('#qrUri').select(); $('#qrMsg').textContent = 'press Ctrl+C'; }); };
    $('#qrShare').disabled = !navigator.share;
    $('#qrShare').onclick = () => navigator.share({ title: `${c.name} ×${c.units}`, text: v.uri }).catch(() => {});
    $('#qrClose').onclick = () => d.close();
    d.showModal();
  } catch (e) { alert(`QR: ${e.message}`); }
}
// a swap waiting for a station: show its QR code (phone side)
async function openSwapQr(hash) {
  const d = $('#qrDialog');
  try {
    const v = await api(`swap/${encodeURIComponent(hash)}`);
    const b = v.event.body, pick = v.event.type !== 'swap';
    $('#qrTitle').textContent = v.event.type === 'pickup' ? 'Redeem my vouchers' : pick ? 'Pick up at a station' : 'Shopping';
    $('#qrImg').src = await apiSrc(`swap/${encodeURIComponent(hash)}/qr.svg?scale=6${v.qr?.ecl === 'L' ? '&ecl=L' : ''}`);
    $('#qrSave').href = $('#qrImg').src; $('#qrSave').download = `${pick ? 'pickup' : 'swap'}-${hash.slice(0, 8)}.svg`;
    $('#qrUri').title = 'the QR text of the pack: paste it where there is no camera';
    const items = b.items || (b.holding ? [{ holding: b.holding, units: b.units }] : []);
    $('#qrInfo').innerHTML = `<b>pack of ${pick ? items.length : b.give.length + b.want.length}</b> · ` + (pick ? items.map(it => `${esc(holdingName(it.holding))} ×${it.units}`).join(', ') : `give ${b.give.map(g => `${esc(holdingName(g.holding))} ×${g.units}`).join(', ')} → want ${b.want.map(w => `${esc(defName(w.def.id || w.def))} ×${w.units}`).join(', ')}`) +
      ` · station ${b.station === 'any' ? 'any' : `<code>${esc(b.station.slice(0, 14))}…</code>`} · ${v.pending ? `${esc(v.pending.status)}, until ${day(v.pending.expires_at)}` : v.swap || v.redemption || v.pickup ? 'done' : ''} · QR v${v.qr.version}-${v.qr.ecl}`;
    $('#qrUri').value = v.uri;
    $('#qrMsg').textContent = '';
    $('#qrCopy').onclick = async () => { await navigator.clipboard.writeText(v.uri).then(() => { $('#qrMsg').textContent = 'copied'; }, () => { $('#qrUri').select(); }); };
    $('#qrShare').disabled = !navigator.share;
    $('#qrShare').onclick = () => navigator.share({ title: 'cryptoAnarchy swap', text: v.uri }).catch(() => {});
    d.addEventListener('close', () => $('#qrTest')?.remove(), { once: true });
    // nothing moves at signing: the station scans the pack (user 2026-12-10). The sandbox can play that scan.
    $('#qrTest')?.remove();
    if (S.demo && S.me.can_play && v.pending?.status === 'pending') {
      $('#qrClose').insertAdjacentHTML('beforebegin', '<button id="qrTest" type="button" class="testbtn" title="testing-station function (demo sandbox only): plays the station scanning this pack — a real node never shows it">🧪 TEST · Scan Done</button> ');
      $('#qrTest').onclick = async () => {
        // a testing-station function: confirm it first (user 2026-12-10)
        if (!confirm('🧪 Testing-station function\n\nThis is NOT a real station scan: it plays a demo station scanning this pack, so its vouchers move now. It exists only in the demo sandbox.\n\nSimulate the station scan?')) return;
        $('#qrMsg').textContent = 'the station scans it…';
        const r = await post('sandbox/scan-done', { hash }).catch(e => ({ why: e.message }));
        if (r.by) { $('#qrMsg').textContent = `scanned by the station ${r.name} — unpacked`; $('#qrTest').remove(); refresh(); } else $('#qrMsg').textContent = `not done: ${r.why}`;
      };
    }
    $('#qrClose').onclick = () => d.close();
    d.showModal();
  } catch (e) { alert(`swap QR: ${e.message}`); }
}
// a delivery I owe (or receive): its signed QR for the courier
const plainName = (id) => S.names?.get(id) || String(id || '').slice(0, 12);
async function openDeliveryQr(id) {
  const d = $('#qrDialog');
  try {
    const v = await api(`delivery/${encodeURIComponent(id)}`);
    const c = v.card;
    $('#qrTitle').textContent = `Deliver ${c.name} ×${c.units}`;
    $('#qrImg').src = await apiSrc(`delivery/${encodeURIComponent(id)}/qr.svg?scale=6`);
    $('#qrSave').href = $('#qrImg').src; $('#qrSave').download = `delivery-${id.slice(0, 8)}.svg`;
    $('#qrInfo').innerHTML = `${who(c.from)} → ${c.to ? who(c.to) : 'any station'} · due ${day(c.due_by)} · <span class="flag yellow">${esc(v.delivery.status.replace('_', ' '))}</span> · QR v${v.qr.version}-${v.qr.ecl}`;
    $('#qrUri').value = v.uri;
    $('#qrMsg').textContent = '';
    $('#qrCopy').onclick = async () => { await navigator.clipboard.writeText(v.uri).then(() => { $('#qrMsg').textContent = 'copied'; }, () => { $('#qrUri').select(); }); };
    $('#qrShare').disabled = !navigator.share;
    $('#qrShare').onclick = () => navigator.share({ title: 'cryptoAnarchy delivery', text: v.uri }).catch(() => {});
    // the receiver accepts it (user 2026-12-14: "Test: Accept Delivery as <To>"), played in the demo sandbox: signed
    // "delivered" with the receiver's demo key (via a station: the station's, it confirms it is on its shelf)
    $('#qrTest')?.remove();
    const acceptBy = v.delivery.drop || v.delivery.to;
    if (S.demo && S.me.can_play && acceptBy && ['owed', 'late', 'picked_up'].includes(v.delivery.status)) {
      $('#qrClose').insertAdjacentHTML('beforebegin', `<button id="qrTest" type="button" class="testbtn" title="testing function (demo sandbox only): ${esc(plainName(acceptBy))} confirms it arrived — a real node never shows it">🧪 Test: Accept Delivery as ${esc(plainName(acceptBy))}</button> `);
      d.addEventListener('close', () => $('#qrTest')?.remove(), { once: true });
      $('#qrTest').onclick = async () => {
        if (!confirm(`🧪 Testing function\n\nThis is NOT a real delivery: it plays ${plainName(acceptBy)} confirming that ${c.name} ×${c.units} arrived. It exists only in the demo sandbox.\n\nAccept the delivery as ${plainName(acceptBy)}?`)) return;
        $('#qrMsg').textContent = 'accepting…';
        const r = await post('sandbox/accept-delivery', { id }).catch(e => ({ why: e.message }));
        if (r.by) { $('#qrMsg').textContent = `delivered — accepted by ${r.name}`; $('#qrTest').remove(); $('#qrInfo .flag')?.replaceWith(Object.assign(document.createElement('span'), { className: 'flag passed', textContent: 'delivered' })); refresh(); }
        else $('#qrMsg').textContent = `not done: ${r.why}`;
      };
    }
    $('#qrClose').onclick = () => d.close();
    d.showModal();
  } catch (e) { alert(`delivery QR: ${e.message}`); }
}
// courier / receiver side: a scanned delivery → its state → picked up / delivered (signs courier)
async function courierScan(text, status, out = $('#scanResult'), { buttons = true } = {}) {
  try {
    const loc = status ? await locOf({}, true).catch(() => undefined) : undefined;
    const r = await post('courier/scan', { uri: text.trim(), ...(status ? { status } : {}), ...(loc ? { loc } : {}) });
    S.lastCourierScan = r;
    const c = r.card;
    if (!c) { out.innerHTML = `<span class="err">${esc((r.problems || []).join('; '))}</span>`; return; }
    const st = r.delivery?.status || r.ledger?.status;
    const head = `${esc(c.name)} ×${c.units} · ${esc(r.names?.from || '?')} → ${esc(r.names?.to || '?')} · due ${day(c.due_by)}`;
    if (status) { out.innerHTML = r.applied ? `<span class="flag passed">${esc(st.replace('_', ' '))}</span> ${head}` : `<span class="flag red">no</span> ${head}: ${esc(r.why)}`; if (r.applied) refresh(); return; }
    if (!r.ok) { out.innerHTML = `<span class="flag red">invalid</span> ${head} — ${esc(r.problems.join('; '))}`; return; }
    const open = buttons && ['owed', 'late', 'picked_up'].includes(st);
    out.innerHTML = `<span class="flag ${st === 'late' ? 'red' : 'yellow'}">${esc(st.replace('_', ' '))}</span> ${head}${open ? ` <button id="cPick"${st === 'picked_up' ? ' disabled' : ''}>Picked up</button> <button id="cCheck"${st !== 'picked_up' ? ' disabled' : ''} title="I have it: record where it is now (this device's location)">Checkpoint here</button> <button id="cDrop">Delivered</button>` : ''}`;
    if (open) { $('#cPick', out).onclick = () => courierScan(text, 'picked_up', out); $('#cCheck', out).onclick = () => courierScan(text, 'checkpoint', out); $('#cDrop', out).onclick = () => courierScan(text, 'delivered', out); }
  } catch (e) { out.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
}
// ---- provenance tree (GET /api/voucher/:h/tree): the product, what it is made of, theirs …, each with its timeline
const place = (l) => (l && Number.isFinite(l.lat) ? `<a href="https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lon}#map=14/${l.lat}/${l.lon}" target="_blank" rel="noopener" title="${l.lat}, ${l.lon}">${l.region ? esc(l.region) + ' ' : ''}${l.lat.toFixed(3)}, ${l.lon.toFixed(3)}</a>` : '<span class="muted">—</span>');
const whenFmt = (t) => `${day(t)} <span class="muted">${String(t).slice(11, 16)}</span>`;
function treeNode(n, depth = 0) {
  const steps = n.steps.map(s => `<tr><td class="mono">${whenFmt(s.at)}</td><td>${s.burned ? '<span class="flag fresh">burned</span> ' : ''}${esc(s.what)}${s.units != null ? ` ×${s.units}` : ''}${s.note ? ` <span class="muted">“${esc(s.note)}”</span>` : ''}</td>
    <td>${s.names?.from ? esc(s.names.from) : s.names?.by ? esc(s.names.by) : ''}${s.names?.to ? ` → ${esc(s.names.to)}` : ''}${s.names?.station ? ` <span class="muted">@ ${esc(s.names.station)}</span>` : ''}</td>
    <td>${place(s.loc)}</td><td>${s.event ? `${s.radicle?.explorer ? `<a href="${esc(s.radicle.explorer)}" target="_blank" rel="noopener" title="on Radicle: ${esc(`${s.radicle.rid} · ${s.radicle.branch} · ${s.radicle.path}`)}">event ${esc(s.event.slice(0, 8))}</a>` : `event ${esc(s.event.slice(0, 8))}${s.sandbox ? ' <span class="muted small" title="made in the demo sandbox: kept in this node\'s memory until restart, not on Radicle">(sandbox, not on Radicle)</span>' : ''}`} <a class="muted small" href="/api/event/${esc(s.event)}" target="_blank" title="the signed event as JSON from this node">json</a>` : ''}</td></tr>`).join('');
  return `<details ${depth < 2 ? 'open' : ''}><summary><b>${esc(n.name)}</b> ×${n.used_units ?? n.units} ${glb((n.value || 0) * (n.used_units ?? n.units))}<span class="kind">${esc(VOUCHER_LABEL[n.voucher] || n.voucher)}</span>
    <span class="small muted">by ${esc(n.issuer_name || '?')} · from ${place(n.loc)} · ${n.km} km · ${n.steps.length} steps${n.produced ? ` · made of ${n.inputs.length}` : ''}${n.project ? ` · project${n.inputs.length ? `, delivered ${n.inputs.reduce((a, x) => a + x.used_units, 0)}` : ''}` : ''}${n.delivered ? ' · delivered by the project' : ''}${n.truncated ? ' · …' : ''}</span> ${n.voucher_radicle ? `<span class="small">${radLinks(n.voucher_radicle, 'voucher on Radicle')}</span>` : ''}</summary>
    ${n.recipe ? `<div class="small">recipe: ${n.recipe.map(r => `<span class="${r.ok ? '' : 'err'}">${r.ok ? '✓' : '✗'} ${esc(r.def === 'labour_hours' ? 'labour hours' : defName(r.def))} ${r.got}/${r.need}</span>`).join(' · ')}</div>` : ''}
    <table class="tl"><tbody>${steps}</tbody></table>${n.inputs.map(x => treeNode(x, depth + 1)).join('')}</details>`;
}
// the route on a small map picture (user 2026-12-09: "not the whole plugin"): OpenStreetMap tiles in Web Mercator behind
// the route, at the largest zoom that fits it; a click on a point opens the Map tab there. Offline it is the route alone.
const merc = (p, z) => { const n = 256 * 2 ** z, r = p.lat * Math.PI / 180; return { x: (p.lon + 180) / 360 * n, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n }; };
function treeMap(t) {
  const lines = []; const walk = (n, k) => { if (n.route.length) lines.push({ n, k }); n.inputs.forEach((x, i) => walk(x, k * 3 + i + 1)); }; walk(t, 0);
  const pts = lines.flatMap(l => l.n.route);
  if (!pts.length) return '';
  const W = 640, H = 320, pad = 34;
  let z = 13;
  for (; z > 3; z--) {
    const m = pts.map(p => merc(p, z)), xs = m.map(q => q.x), ys = m.map(q => q.y);
    if (Math.max(...xs) - Math.min(...xs) <= W - 2 * pad && Math.max(...ys) - Math.min(...ys) <= H - 2 * pad) break;
  }
  const m = pts.map(p => merc(p, z)), xs = m.map(q => q.x), ys = m.map(q => q.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, ox = W / 2 - cx, oy = H / 2 - cy;
  const X = (p) => merc(p, z).x + ox, Y = (p) => merc(p, z).y + oy;
  const col = ['#3987e5', '#d95926', '#3fae6a', '#c9a227', '#9b59b6', '#2bb3b3'];
  let s = `<svg class="routemap" width="100%" viewBox="0 0 ${W} ${H}" role="img" aria-label="where the parts travelled" ${SVG_TXT}><rect width="${W}" height="${H}" fill="#1a1a19" rx="8"/><g opacity="0.75">`;
  const n = 2 ** z;
  for (let tx = Math.floor(-ox / 256); tx <= Math.floor((W - ox) / 256); tx++) for (let ty = Math.floor(-oy / 256); ty <= Math.floor((H - oy) / 256); ty++) {
    if (ty < 0 || ty >= n) continue;
    s += `<image href="https://tile.openstreetmap.org/${z}/${((tx % n) + n) % n}/${ty}.png" x="${(tx * 256 + ox).toFixed(1)}" y="${(ty * 256 + oy).toFixed(1)}" width="256" height="256"/>`;
  }
  s += `</g><rect width="${W}" height="${H}" fill="#000" opacity="0.18"/>`;
  lines.forEach(({ n }, i) => {
    const c = col[i % col.length];
    s += `<polyline points="${n.route.map(p => `${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="3" stroke-linejoin="round"><title>${esc(n.name)}: ${n.km} km</title></polyline>`;
    n.route.forEach((p, j) => { s += `<circle class="mapgo" data-mapgo="${p.lat},${p.lon}" data-mapname="${esc(n.name)} · ${esc(p.what)}" cx="${X(p).toFixed(1)}" cy="${Y(p).toFixed(1)}" r="${j === 0 ? 6 : 4.5}" fill="${j === 0 ? '#fff' : c}" stroke="${c}" stroke-width="2"><title>${esc(n.name)} · ${esc(p.what)} · ${esc(placeName(p))} · ${esc(String(p.at).slice(0, 16).replace('T', ' '))} — open on the map</title></circle>`; });
    const p0 = n.route[0], left = X(p0) > W * 0.6;
    s += `<text x="${(X(p0) + (left ? -9 : 9)).toFixed(1)}" y="${(Y(p0) - 8).toFixed(1)}" font-size="12" fill="#fff" stroke="#1a1a19" stroke-width="3" paint-order="stroke" text-anchor="${left ? 'end' : 'start'}">${esc(n.name)}</text>`;
  });
  return s + `<text x="${W - 6}" y="${H - 6}" font-size="9" fill="#ddd" text-anchor="end">© OpenStreetMap contributors</text></svg>`;
}
// the supply chain: a diagram of boxes (raw materials on the left → parts → the product on the right, each box with who,
// where, when and the value it added; the arrows carry the trip), where the value comes from, and a timeline whose
// bars show when each part was held, when it travelled and when it was made into the next
const REGION = { 'BG-01': 'Blagoevgrad', 'BG-02': 'Burgas', 'BG-03': 'Varna', 'BG-04': 'Veliko Tarnovo', 'BG-13': 'Pazardzhik', 'BG-16': 'Plovdiv', 'BG-18': 'Ruse', 'BG-22': 'Sofia', 'BG-24': 'Stara Zagora' };
const placeName = (l) => (l ? REGION[l.region] || l.region || `${Number(l.lat).toFixed(2)}, ${Number(l.lon).toFixed(2)}` : '?');
const hrsFmt = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`);
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const gn = (minor) => (minor == null ? '—' : nf.format(minor / 100));   // a gL amount without the unit
const SVG_TXT = 'font-family="system-ui, sans-serif"';
const KIND_COL = { project: '#9b7bea', product: '#4f9be8', raw: '#c98a3d', other: '#8a8a85' };
const kindOf = (n) => (n.project ? 'project' : n.produced ? 'product' : n.gsp === 'good' ? 'raw' : 'other');
const pctTxt = (p) => (p == null ? '' : `${p >= 0 ? '+' : ''}${p} %`);

function chainView(t) {
  const c = t.chain;
  if (!c) return '';
  const v = c.value;
  return `<h4>Supply chain <span class="muted small">${c.bars.length} parts · ${c.hops.length} trips · ${c.total_km} km · ${c.stages.length} production step${c.stages.length === 1 ? '' : 's'} · ${day(c.start)} → ${day(c.end)}</span></h4>
    <div class="chainbox">${chainDiagram(t, c)}</div>
    ${v && v.parts.length ? `<h4>Where the value comes from <span class="muted small">raw materials ${gl(v.raw)} + labour ${gl(v.labour)}${v.other ? ` + other ${gl(v.other)}` : ''} + added by the makers ${gl(v.added)} = ${gl(v.total)}</span></h4><div class="chainbox">${valueBuild(v)}</div>` : ''}
    <h4>Timeline <span class="muted small">held · <span style="color:#f0a030">travelling</span> · ◆ made into the next part</span></h4>
    <div class="chainbox">${timeGraph(c)}</div>
    ${c.stages.length ? `<details><summary class="small">production steps (${c.stages.length})</summary><table class="tl"><thead><tr><th>made</th><th>step</th><th>inputs (at the time)</th><th>output (today's measure)</th><th>value added</th></tr></thead><tbody>${c.stages.map(s => `<tr><td class="mono">${whenFmt(s.at)}</td><td>${'· '.repeat(s.depth)}<b>${esc(s.name)}</b> ×${s.units} <span class="muted small">from ${s.inputs} input${s.inputs > 1 ? 's' : ''} · ${esc(placeName(s.loc))}</span></td>
      <td class="mono">${glb(s.inputs_value)}</td><td class="mono">${s.output_value == null ? '—' : glb(s.output_value)}</td><td class="mono ${s.added < 0 ? 'err' : 'ok'}">${s.added == null ? '—' : `${s.added >= 0 ? '+' : ''}${gl(s.added)}`} <span class="small">${pctTxt(s.added_pct)}</span></td></tr>`).join('')}</tbody></table></details>` : ''}
    ${c.hops.length ? `<details><summary class="small">trips (${c.hops.length})</summary><table class="tl"><thead><tr><th>when</th><th>part</th><th>from</th><th>to</th><th>km</th><th>took</th><th></th></tr></thead><tbody>${c.hops.map(h => `<tr><td class="mono">${whenFmt(h.from_at)} → ${whenFmt(h.to_at)}</td><td>${esc(h.name)}</td>
      <td>${esc(h.names?.from || '')} ${place(h.from)}</td><td>→ ${esc(h.names?.to || '')} ${place(h.to)}</td><td class="mono">${h.km} km</td><td class="mono">${hrsFmt(h.hours)}</td><td class="small muted">${esc(h.what)}</td></tr>`).join('')}</tbody></table></details>` : ''}
    <details><summary class="small">the route on a map</summary>${treeMap(t)}</details>`;
}

// boxes: the Goods and the project; service hours fold into the box of what they made, as its labour
function chainDiagram(t, c) {
  const stage = new Map(c.stages.map(s => [s.part, s]));
  const nodes = [];
  let leaf = 0;
  const lay = (n, depth, key) => {
    const node = { n, key, depth, labour: n.inputs.filter(x => x.gsp === 'service'), kids: [] };
    nodes.push(node);
    n.inputs.forEach((x, i) => { if (x.gsp !== 'service') node.kids.push(lay(x, depth + 1, `${key}.${i + 1}`)); });
    node.y = node.kids.length ? (node.kids[0].y + node.kids.at(-1).y) / 2 : leaf++;
    return node;
  };
  lay(t, 0, '1');
  const maxD = Math.max(...nodes.map(x => x.depth));
  for (const nd of nodes) nd.col = nd.kids.length ? nd.depth : maxD;   // raw materials all in the first column
  const BW = 228, BH = 78, CW = 378, RH = 92, P = 14;
  const W = P * 2 + maxD * CW + BW, H = P * 2 + Math.max(0, leaf - 1) * RH + BH;
  const X = (d) => P + (maxD - d) * CW, Y = (y) => P + y * RH;
  let s = `<svg width="${W}" viewBox="0 0 ${W} ${H}" role="img" aria-label="how it was made" ${SVG_TXT}>
    <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#888"/></marker></defs>`;
  // arrows first (under the boxes), each labelled with the part's trip before it was used
  for (const nd of nodes) for (const k of nd.kids) {
    const x1 = X(k.col) + BW, y1 = Y(k.y) + BH / 2, x2 = X(nd.col) - 2, y2 = Y(nd.y) + BH / 2, mx = (x1 + x2) / 2;
    const used = k.n.used_at || nd.n.at;
    const trips = c.hops.filter(h => h.holding === k.n.holding && h.to_at <= used);
    const km = Math.round(trips.reduce((a, h) => a + h.km, 0) * 10) / 10, took = (Date.parse(used) - Date.parse(k.n.at)) / 3600e3;
    const label = `×${k.n.used_units ?? k.n.units}${k.n.delivered ? ' delivered' : ''}${km ? ` · ${km} km` : ''} · ${hrsFmt(Math.max(0, took))}`;
    s += `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="#777" stroke-width="1.5" marker-end="url(#arr)"><title>${esc(k.n.name)} → ${esc(nd.n.name)}: ${trips.length} trip${trips.length === 1 ? '' : 's'}, ${km} km, ${hrsFmt(Math.max(0, took))} from made to used</title></path>`;
    const lw = label.length * 6 + 10, lc = x1 + 8 + lw / 2, lx = lc - lw / 2, ly = y1 - 8.5;   // on the arrow's own start: no pile-up where arrows meet
    s += `<rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${lw}" height="17" rx="8" fill="#1b1b1a" stroke="#444"/><text x="${lc.toFixed(1)}" y="${(ly + 12).toFixed(1)}" font-size="10.5" fill="#cfcfca" text-anchor="middle">${esc(label)}</text>`;
  }
  for (const nd of nodes) {
    const n = nd.n, x = X(nd.col), y = Y(nd.y), kind = kindOf(n), col = KIND_COL[kind], st = stage.get(nd.key);
    const who = n.issuer_name || '?', when = day(n.at);
    const valLine = st ? `${gn(st.inputs_value)} → ${gl(st.output_value)} · ${pctTxt(st.added_pct)}`
      : n.project ? `project · delivered ${n.inputs.reduce((a, i) => a + (i.used_units || 0), 0)}${n.fulfilled ? ` on ${day(n.fulfilled)}` : ''}`
      : `${kind === 'raw' ? 'raw material' : esc(VOUCHER_LABEL[n.voucher] || n.voucher)} · ≈ ${gl(n.used_value ?? (n.value || 0) * n.units)}`;
    const lab = nd.labour.length ? `⚒ ${nd.labour.reduce((a, l) => a + (l.used_units || 0), 0)} h · ${nd.labour.map(l => l.issuer_name || '').filter(Boolean).join(', ')}` : '';
    const link = n.voucher_radicle?.explorer, open = nd.depth > 0 && n.holding;
    s += `<g${open ? ` data-tree="${esc(n.holding)}" class="chainpart"` : ''}><title>${esc(n.name)} ×${n.used_units ?? n.units}${n.used_units != null && n.used_units !== n.units ? ` (of ${n.units})` : ''}
by ${esc(who)} · ${esc(placeName(n.loc))} ${n.loc ? `${n.loc.lat}, ${n.loc.lon}` : ''} · ${esc(String(n.at).slice(0, 16).replace('T', ' '))}${nd.labour.map(l => `\nlabour: ${esc(l.name)} ×${l.used_units} (${esc(l.issuer_name || '')})`).join('')}${open ? '\nclick: its own supply chain' : ''}</title>
      <rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="7" fill="#242423" stroke="${col}" stroke-width="${nd.depth === 0 ? 2.5 : 1.2}"/>
      <rect x="${x}" y="${y}" width="6" height="${BH}" rx="3" fill="${col}"/>
      <text x="${x + 13}" y="${y + 17}" font-size="12.5" font-weight="600" fill="#f2f2ee">${esc(clip(n.name, 26))} <tspan fill="#aaa" font-weight="400">×${n.used_units ?? n.units}</tspan></text>
      <text x="${x + 13}" y="${y + 34}" font-size="11" fill="#bdbdb7">${esc(clip(`${who} · ${placeName(n.loc)} · ${when}`, 36))}</text>
      <text x="${x + 13}" y="${y + 51}" font-size="11" fill="${st ? (st.added < 0 ? '#e8795a' : '#6fcf8e') : '#c8c8c2'}">${esc(clip(valLine, 36))}</text>
      ${lab ? `<text x="${x + 13}" y="${y + 68}" font-size="10.5" fill="#9fb4c8">${esc(clip(lab, 38))}</text>` : ''}
    </g>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener"><title>the voucher on Radicle</title><text x="${x + BW - 8}" y="${y + 16}" text-anchor="end" font-size="11" fill="#7fb2e5">↗</text></a>` : ''}`;
  }
  return s + '</svg>';
}

// waterfall: each raw material, each kind of labour, what each step added (summed by name) → the product's value
function valueBuild(v) {
  const agg = new Map();
  for (const p of v.parts) {
    const k = `${p.kind}|${p.name}`;
    const x = agg.get(k) || agg.set(k, { kind: p.kind, name: p.name, amount: 0, depth: p.depth }).get(k);
    x.amount += p.amount; x.depth = Math.max(x.depth, p.depth);
  }
  const order = { raw: 0, other: 1, labour: 2, stage: 3 };
  const rows = [...agg.values()].sort((a, b) => order[a.kind] - order[b.kind] || (a.kind === 'stage' ? b.depth - a.depth : b.amount - a.amount));
  const W = 1100, L = 250, R = 170, RH = 21, H = (rows.length + 1) * RH + 12;
  let cum = 0, lo = 0, hi = 0;
  for (const r of rows) { r.from = cum; cum += r.amount; r.to = cum; lo = Math.min(lo, r.from, r.to); hi = Math.max(hi, r.from, r.to); }
  const sx = (x) => L + ((x - lo) / Math.max(1e-9, hi - lo)) * (W - L - R);
  const col = { raw: '#c98a3d', other: '#8a8a85', labour: '#6f9fd0', stage: '#4caf72' };
  const lbl = { raw: 'raw', other: 'part', labour: 'labour', stage: 'added by' };
  let s = `<svg width="100%" viewBox="0 0 ${W} ${H}" role="img" aria-label="where the value comes from" ${SVG_TXT}>`;
  rows.forEach((r, i) => {
    const y = 6 + i * RH, x0 = sx(Math.min(r.from, r.to)), x1 = sx(Math.max(r.from, r.to)), neg = r.amount < 0;
    s += `<text x="${L - 8}" y="${y + 14}" font-size="11.5" fill="#cfcfca" text-anchor="end"><tspan fill="#888">${lbl[r.kind]}</tspan> ${esc(clip(r.name, 30))}</text>`;
    s += `<rect x="${x0.toFixed(1)}" y="${y + 3}" width="${Math.max(1.5, x1 - x0).toFixed(1)}" height="${RH - 6}" rx="2" fill="${neg ? '#d9592a' : col[r.kind]}"><title>${esc(r.name)}: ${r.amount >= 0 ? '+' : ''}${gl(r.amount)}</title></rect>`;
    if (i) s += `<line x1="${sx(r.from).toFixed(1)}" y1="${y - RH + 3 + RH - 6}" x2="${sx(r.from).toFixed(1)}" y2="${y + 3}" stroke="#555" stroke-dasharray="2 2"/>`;
    s += `<text x="${(x1 + 6).toFixed(1)}" y="${y + 14}" font-size="11" fill="${neg ? '#e8795a' : '#bdbdb7'}">${r.amount >= 0 ? '+' : ''}${gn(r.amount)} <tspan fill="#888">(${v.total ? Math.round((1000 * r.amount) / v.total) / 10 : 0} %)</tspan></text>`;
  });
  const y = 6 + rows.length * RH;
  s += `<text x="${L - 8}" y="${y + 14}" font-size="12" font-weight="600" fill="#f2f2ee" text-anchor="end">= its value</text><rect x="${sx(0).toFixed(1)}" y="${y + 3}" width="${Math.max(1.5, sx(v.total) - sx(0)).toFixed(1)}" height="${RH - 6}" rx="2" fill="#d9b23a"/><text x="${(sx(v.total) + 6).toFixed(1)}" y="${y + 14}" font-size="11.5" font-weight="600" fill="#f2f2ee">${gl(v.total)}</text>`;
  return s + '</svg>';
}

// the plan as boxes on a time axis (user 2026-12-11: "the supply chain full of boxes with time schedule like a project
// plan"): each part to make is a box from the day its work starts, its real length the bar under it, parts made at the
// same time one above the other; the raw materials each part needs are one box before it; arrows go into what they make
function plannedBoxes(r, plan, moved = {}, editable = false) {   // moved: box → lane, as arranged by dragging (pbDrag)
  const bars = (r?.bars || []).filter(b => b.gsp !== 'service'), top = bars.find(b => b.project);
  if (!top) return '';
  const t0 = Date.parse(top.start), dd = (iso) => (Date.parse(iso) - t0) / 864e5;
  const dayTxt = (s, e) => `Day ${Math.floor(s) + 1}${Math.ceil(e) > Math.floor(s) + 1 ? `–${Math.ceil(e)}` : ''}`;
  const stepOf = (re) => plan?.steps?.find(st => re.test(st.text))?.status;
  const boxes = new Map();
  for (const b of bars) {
    if (b.project) continue;
    if (b.produced) { boxes.set(b.part, { key: b.part, to: b.parent, s: dd(b.start), e: dd(b.end), depth: b.depth, kind: 'product', fresh: !!b.new_part, b, status: stepOf(new RegExp(`(Make|Assemble) ${b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ×${b.units}\\b`)) }); continue; }
    const k = `raw:${b.parent}${b.supply ? `|${b.supply}` : ''}`, g = boxes.get(k) || boxes.set(k, { key: k, to: b.parent, supply: b.supply || '', s: Infinity, e: 0, depth: b.depth, kind: 'raw', items: [], status: stepOf(/Bring the raw materials/) }).get(k);
    g.items.push(b); g.s = Math.min(g.s, dd(b.start)); g.e = Math.max(g.e, dd(b.end)); g.dl = Math.max(g.dl || 0, b.deliver_days || 0);
  }
  const list = [...boxes.values()];
  if (!list.length) return '';
  const end = Math.max(...list.map(x => x.e));
  list.push({ key: 'project', s: end, e: end, depth: 0, kind: 'project', b: top });
  const BW = 168, BH = 62, RH = 72, P = 12, TOP = 22, GAP = 10;
  const minD = Math.max(0.05, Math.min(...list.filter(x => x.kind !== 'project').map(x => x.e - x.s)));
  const PX = Math.max(22, Math.min(BW / minD, 220, 2600 / Math.max(1, end)));
  const X = (d) => P + d * PX;
  // lanes: the boxes moved by hand where they were put; then the parts earliest first (deeper first), each in the first
  // lane free for it; then each part's materials in its own lane, just before it, when there is room
  const lanes = [], free = (l, x0, x1) => lanes[l].every(([a, z]) => x1 + GAP <= a || z + GAP <= x0);
  const put = (x, l) => { while (lanes.length <= l) lanes.push([]); lanes[l].push([x.x, x.x + x.w]); x.l = l; };
  const hand = (x) => Number.isInteger(moved[x.key]) && moved[x.key] >= 0 && moved[x.key] < 60;
  const made = list.filter(x => x.kind !== 'raw').sort((a, b) => a.s - b.s || b.depth - a.depth), at0 = new Map(made.map(x => [x.key, x]));
  for (const x of list) { x.x = X(x.s); x.w = Math.max(BW, (x.e - x.s) * PX); }
  for (const x of list.filter(hand)) put(x, moved[x.key]);
  for (const x of made.filter(x => !hand(x))) { const l = lanes.findIndex((_, i) => free(i, x.x, x.x + x.w)); put(x, l < 0 ? lanes.length : l); }
  for (const x of list.filter(x => x.kind === 'raw' && !hand(x)).sort((a, b) => (at0.get(a.to)?.l ?? 0) - (at0.get(b.to)?.l ?? 0))) {
    const c = at0.get(x.to === 'project' ? 'project' : x.to);
    if (c && c.x - GAP - x.x >= 120 && x.x + x.w > c.x - GAP) x.w = c.x - GAP - x.x;   // fits before its part: shorten to it
    const l = c && free(c.l, x.x, x.x + x.w) ? c.l : lanes.findIndex((_, i) => free(i, x.x, x.x + x.w));
    put(x, l < 0 ? lanes.length : l);
  }
  // no empty lanes left between them
  const used = [...new Set(list.map(x => x.l))].sort((a, b) => a - b), lane = new Map(used.map((l, i) => [l, i]));
  for (const x of list) { x.l = lane.get(x.l); x.y = P + TOP + x.l * RH; }
  const W = Math.max(...list.map(x => x.x + x.w)) + P, H = P + TOP + used.length * RH;
  let s = `<svg width="${Math.ceil(W)}" viewBox="0 0 ${Math.ceil(W)} ${H}" data-px="${PX.toFixed(2)}" role="img" aria-label="the expected supply chain, day by day" ${SVG_TXT}><rect width="${Math.ceil(W)}" height="${H}" fill="#1a1a19" rx="8"/>
    <defs><marker id="parr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#888"/></marker></defs>`;
  const every = PX < 30 ? 7 : PX < 60 ? 2 : 1;
  for (let d = 0; d <= Math.ceil(end); d += every) s += `<line x1="${X(d).toFixed(1)}" y1="${P + 12}" x2="${X(d).toFixed(1)}" y2="${H - 4}" stroke="#2e2e2c"/><text x="${(X(d) + 3).toFixed(1)}" y="${P + 8}" font-size="10" fill="#888">day ${d + 1}</text>`;
  const at = new Map(list.map(x => [x.key, x]));
  const pill = (act, cx, cy, label, color, title, w = label.length * 6.2 + 14) => `<g class="pbadd" data-add="${act}"><title>${esc(title)}</title><rect x="${(cx - w / 2).toFixed(1)}" y="${cy - 8}" width="${w.toFixed(1)}" height="16" rx="8" fill="#1b1b1a" stroke="${color}"/><text x="${cx.toFixed(1)}" y="${cy + 3.8}" font-size="10.5" fill="${color}" text-anchor="middle" font-weight="600">${esc(label)}</text></g>`;
  const own = (b) => (/^recipe:/.test(b?.def || '') ? b.def.slice(7) : '');
  const ridOf = (x) => (!editable ? '' : x.kind === 'product' ? own(x.b) : x.kind === 'raw' ? own(at.get(x.to)?.b) : '');   // a materials box: the part it goes into
  for (const x of list) {   // arrows under the boxes
    const p = at.get(x.to === 'project' ? 'project' : x.to);
    if (!p) continue;
    const x1 = x.x + x.w, y1 = x.y + BH / 2, x2 = p.x - 2, y2 = p.y + BH / 2, mx = (x1 + x2) / 2;
    const dl = x.kind === 'raw' ? x.dl : x.b?.deliver_days;
    s += `<g class="pbarrow" data-from="${esc(x.key)}" data-to="${esc(p.key)}" data-ax1="${x1.toFixed(1)}" data-ay1="${y1}" data-ax2="${x2.toFixed(1)}" data-ay2="${y2}"><path d="M${x1.toFixed(1)},${y1} C${mx.toFixed(1)},${y1} ${mx.toFixed(1)},${y2} ${x2.toFixed(1)},${y2}" fill="none" stroke="${dl ? '#f0a030' : '#777'}" stroke-width="${dl ? 2 : 1.3}" ${dl ? 'stroke-dasharray="6 3"' : ''} marker-end="url(#parr)"/>${ridOf(x) && ridOf(p) && p.kind === 'product' ? `<path class="pbhit" d="M${x1.toFixed(1)},${y1} C${mx.toFixed(1)},${y1} ${mx.toFixed(1)},${y2} ${x2.toFixed(1)},${y2}" fill="none" stroke="transparent" stroke-width="12"/>` : ''}`;
    if (dl) s += `<g class="pblab"><title>${x.kind === 'raw' ? `the materials travel ${dl} d to the workshop of` : `${esc(x.b.name)} ×${x.b.units} travels ${dl} d to`} ${esc(p.b?.name || 'the assembly')}</title><rect x="${(x1 + 4).toFixed(1)}" y="${y1 - 9}" width="52" height="17" rx="8" fill="#1b1b1a" stroke="#f0a030"/><text x="${(x1 + 30).toFixed(1)}" y="${y1 + 3.5}" font-size="10.5" fill="#f0a030" text-anchor="middle">🚚 ${dl} d</text></g>`;
    s += '</g>';
  }
  const FLAG = { done: ['#3fae6a', '✓ done'], in_progress: ['#e0b44c', '⏳ in progress'] };
  for (const x of list) {
    const col = x.fresh ? KIND_COL.project : KIND_COL[x.kind], fl = FLAG[x.status], stroke = fl ? fl[0] : col;
    const who = x.b?.who?.length ? (x.b.who.length > 2 ? `${x.b.who.length} people: ${x.b.who.join(', ')}` : x.b.who.join(' + ')) : '';
    const lines = x.kind === 'project'
      ? [`${x.b.name} ×${r.product?.units ?? ''}`, `delivered · day ${Math.ceil(end) || 1}`, r.late_days ? `${r.late_days} d later than promised` : r.promised_days ? `promises ${r.promised_days} d` : '']
      : x.kind === 'raw'
        ? [`bring for ${at.get(x.to)?.b?.name || 'the project'}${x.supply ? ` · ${x.supply}` : ''}`, x.items.map(i => `${i.name} ×${i.units}${i.ready ? ' (ready)' : ''}`).join(', '), `${dayTxt(x.s, x.e)}${x.items.some(i => i.proposed || i.missing) ? ' · not all to be had yet' : ''}`]
        : [`${x.fresh ? '✦ new · ' : ''}${x.b.name} ×${x.b.units}`, `${dayTxt(x.s, x.e)} · ${x.b.hours} h of work`, who];
    const tip = x.kind === 'raw' ? x.items.map(i => `${i.name} ×${i.units}${i.proposed ? ' (not in the catalog)' : i.missing ? ' (nobody has it yet)' : i.ready ? ' (ready-made, someone has it)' : ''}${i.deliver_days ? ` · ${i.deliver_days} d to the workshop` : ''}`).join('\n') : `${lines.filter(Boolean).join('\n')}${x.fresh ? '\na new part: nobody has one yet, made here from its materials' : ''}`;
    const rid = ridOf(x);   // grips and + only where the recipe can change
    s += `<g data-pbox="${esc(x.key)}" data-lane="${x.l}" data-x0="${x.x.toFixed(0)}" data-x1="${(x.x + x.w).toFixed(0)}"${rid ? ` data-rid="${esc(rid)}" data-dur="${(x.e - x.s).toFixed(3)}" data-kind="${x.kind}" data-s="${x.s.toFixed(3)}" data-h="${x.b?.hours ?? ''}" data-path="${esc(x.kind === 'raw' ? x.to : x.key)}"` : ''}><title>${esc(tip)}${fl ? `\n${fl[1]}` : ''}\n(drag it up or down to arrange the flow${rid ? (x.kind === 'raw' ? '; its right edge: less or more days to find the materials; click: edit them' : '; left or right: fewer or more days of delivery before it; its right edge: less or more time to make it; click: edit it') : ''})</title>
      <rect x="${x.x.toFixed(1)}" y="${x.y}" width="${x.w.toFixed(1)}" height="${BH}" rx="7" fill="${fl ? stroke : '#242423'}" fill-opacity="${fl ? 0.16 : 1}" stroke="${stroke}" stroke-width="${x.kind === 'project' ? 2.5 : 1.2}" ${x.status === 'done' ? '' : 'stroke-dasharray="5 3"'}/>
      <rect x="${x.x.toFixed(1)}" y="${x.y}" width="6" height="${BH}" rx="3" fill="${col}"/>
      <rect class="pbbar" x="${x.x.toFixed(1)}" y="${x.y + BH - 4}" width="${Math.max(3, (x.e - x.s) * PX).toFixed(1)}" height="4" rx="2" fill="${col}" opacity="0.8"/>
      ${rid ? `<rect class="pbsize" x="${(x.x + x.w - 9).toFixed(1)}" y="${x.y + 4}" width="9" height="${BH - 8}" rx="3" fill="${col}" fill-opacity="0.35"/><path d="M${(x.x + x.w - 5.5).toFixed(1)},${x.y + 22} v18 M${(x.x + x.w - 2.5).toFixed(1)},${x.y + 22} v18" stroke="#f2f2ee" stroke-width="1" opacity="0.6" pointer-events="none" class="pbgrip"/>` : ''}
      ${lines.map((t, i) => (t ? `<text class="pbt${i}" x="${(x.x + 13).toFixed(1)}" y="${x.y + 16 + i * 15}" font-size="${i ? 10.5 : 12}" ${i ? '' : 'font-weight="600"'} fill="${i ? '#bdbdb7' : '#f2f2ee'}">${esc(clip(t, Math.floor((x.w - 18) / (i ? 5.8 : 6.6))))}${!i && fl ? ` <tspan fill="${stroke}" font-weight="400">${fl[1].slice(0, 1)}</tspan>` : ''}</text>` : '')).join('')}
      ${rid && (rid !== 'product' || x.kind === 'raw') ? pill('remove', x.x + x.w - 22, x.y + 11, '✕', '#e8795a', x.kind === 'raw' ? 'remove this orange box and its arrows' : 'remove this part (and what only it is made of)', 20) : ''}
      ${rid && (rid !== 'product' || x.kind === 'raw') ? pill('below', x.x + 46, x.y + BH, '⇉ parallel', col, x.kind === 'raw' ? 'a parallel clone below: the same materials once more, from a supply of their own' : 'a parallel clone below: the same part once more, made side by side, into the same place') : ''}
      ${rid && x.kind === 'product' ? pill('material', x.x + 124, x.y + BH, '＋ material', KIND_COL.raw, 'a material for it — its orange box, if it has none') : ''}
      ${rid && (rid !== 'product' || x.kind === 'raw') ? pill('after', x.x + x.w + 34, x.y + 10, x.kind === 'raw' ? '→ prepare' : '→ next', col, x.kind === 'raw' ? 'a sequential step: prepares these materials before the part' : 'a sequential clone after it: a next step that takes this part') : ''}
    </g>`;
  }
  // the arrows' handles, over the boxes: dropped on another part, that is what it goes into
  for (const x of list) {
    const p = at.get(x.to);
    if (!p || !ridOf(x) || !ridOf(p) || p.kind !== 'product') continue;
    const x1 = x.x + x.w, y1 = x.y + BH / 2, x2 = p.x - 2, y2 = p.y + BH / 2, mx = (x1 + x2) / 2, t = 0.55, u = 1 - t;   // half way: arrows into one box meet at its end
    const hx = u * u * u * x1 + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * x2, hy = u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2;
    s += `<circle class="pbend" data-from="${esc(x.key)}" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="7" fill="#1b1b1a" stroke="#f0a030" stroke-width="2"><title>drag it onto another part: ${esc(x.kind === 'raw' ? 'these materials go' : `${x.b.name} goes`)} there as well (Shift: there instead)\ndouble-click: a new box here, like the one it points to</title></circle>`;
  }
  return s + '</svg>';
}
// arranging the boxes (user 2026-12-11: "can I shift some boxes so it is better understandable what is the flow?"): a box
// dragged up or down goes to that lane, kept on this device for the project (or the draft); the days stay the schedule's
const PB = new Map();   // layout key → { r, plan, ed }
const pbMoved = (k) => { try { return JSON.parse(localStorage.getItem(`ca.pbox.${k}`) || '{}'); } catch { return {}; } };
// ed: { recipe, onRecipe(recipe), undo? } — the schedule can be changed (user 2026-12-11: "move the boxes horizontally (increase,
// reduce the delivery), make them smaller / bigger (the time required)"): moved left or right, the days of delivery into a part;
// its right edge, the work hours it takes; both into the project's recipe, so the plan's steps are worked out again
function pbChart(r, plan, k, ed = null, why = '') {
  PB.set(k, { r, plan, ed, why });
  const any = Object.keys(pbMoved(k)).length;
  return `<div class="pbchart" data-pbkey="${esc(k)}"><div class="chainbox">${plannedBoxes(r, plan, pbMoved(k), !!ed)}</div>
    <div class="small muted"><span class="pbhint">drag a box up or down to arrange the flow${ed ? ' · left or right: fewer or more days of delivery before it · its right edge: less or more time to make it (an orange box: to find its materials) · click: edit · ⇉ parallel: a clone below · → next: a sequential clone after · ＋ material: an orange box · ✕: remove · an arrow (its line or circle): drag onto a part for a new arrow (Shift: move it), double-click its circle for a new box on it' : (why ? ` — the days stay as planned: ${esc(why)}` : ' — the days stay as planned')}</span>${ed?.undo ? ' · <a href="#" data-pbundo>↶ undo the last change</a>' : ''}${any ? ` · <a href="#" data-pbreset="${esc(k)}">back to the plan's own order</a>` : ''}</div></div>`;
}
const pbRedraw = (wrap) => { const k = wrap.dataset.pbkey, c = PB.get(k); if (c) wrap.outerHTML = pbChart(c.r, c.plan, k, c.ed, c.why); };
/** A schedule edit on the recipe: { rid, path, shift } — the delivery days of every input of that part, by shift days (none
 *  below 0); { rid, dur, resize } — its work hours, so it takes dur + resize days. → the new recipe, or null */
function recipeEdit(rc, bars, op) {
  const r = structuredClone(rc), p = op.rid === 'product' ? r.product : r.parts.find(x => x.id === op.rid);
  if (!p) return null;
  if (op.source) {   // every raw material of that part takes dur + source days to find
    const raws = bars.filter(b => b.parent === op.path && !b.produced);
    for (const c of raws) { const x = p.inputs[Number(c.part.split('.').at(-1))]; if (x) x.source_days = Math.max(0, Math.min(60, Math.round((op.dur + op.source) * 10) / 10)); }
    return raws.length ? r : null;
  }
  if (op.shift) {
    const kids = bars.filter(b => b.parent === op.path);
    for (const c of kids) { const x = p.inputs[Number(c.part.split('.').at(-1))]; if (x) x.deliver_days = Math.max(0, Math.min(60, Math.round(((c.deliver_days || 0) + op.shift) * 10) / 10)); }
    return kids.length ? r : null;
  }
  const k = Math.max(0.05, op.dur + op.resize) / Math.max(0.05, op.dur);
  p.labour_hours = Math.max(0.01, Math.min(1000, Math.round(p.labour_hours * k * 100) / 100));
  return r;
}

// editing the recipe on the chart (user 2026-12-11: "add options to edit the boxes and add new boxes, move the arrows — under
// each box a + to clone it below, after each box a + to clone it as sequential"): a click opens the box's editor; + below,
// a part made side by side into the same place (or, on a materials box, one more material); + after, a next step behind it;
// an arrow's handle dropped on another box, what it goes into. The node checks the recipe (normRecipe) and refuses a broken one
const rpart = (r, id) => (id === 'product' ? r.product : r.parts.find(p => p.id === id));
const pbOwn = (b) => (/^recipe:/.test(b?.def || '') ? b.def.slice(7) : null);
/** The recipe behind a box: its part (rid), the part it goes into (parent) and its place in that part's inputs. */
function pbRef(bars, key) {
  if (key.startsWith('raw:')) { const [path, supply = ''] = key.slice(4).split('|'), b = bars.find(x => x.part === path); return { raw: true, path, supply, rid: pbOwn(b), b, kids: bars.filter(x => x.parent === path && !x.produced && (x.supply || '') === supply) }; }
  const b = bars.find(x => x.part === key), pb = bars.find(x => x.part === b?.parent);
  return { path: key, rid: pbOwn(b), b, parent: pbOwn(pb), pb, index: Number(key.split('.').at(-1)) };
}
const pbNewId = (r) => { let i = r.parts.length + 1; while (r.parts.some(p => p.id === 'p' + i)) i++; return 'p' + i; };
const pbName = (r, base) => { let n = base.slice(0, 56), i = 2; while (r.parts.some(p => p.name === n) || r.product.name === n) n = base.slice(0, 54) + ' ' + i++; return n; };
/** A structural edit → the new recipe; a refusal throws, said on the page. */
function recipeOp(rc, bars, op) {
  const r = structuredClone(rc), ref = pbRef(bars, op.key);
  const p = rpart(r, ref.rid);
  if (!p) throw new Error('only the parts of the project\'s own recipe can be edited');
  const drop = (part, idxs) => { for (const i of [...idxs].sort((a, b) => b - a)) part.inputs.splice(i, 1); };
  const prune = () => {   // a part nothing uses any more goes too
    for (let again = true; again;) { again = false; const used = new Set([r.product, ...r.parts].flatMap(x => x.inputs.filter(i => i.part).map(i => i.part))); const n = r.parts.length; r.parts = r.parts.filter(x => used.has(x.id)); again = r.parts.length < n; }
  };
  if (op.type === 'below' && ref.raw) {   // the same materials once more, a supply of their own, side by side
    const used = new Set(p.inputs.map(x => x.supply || '')); let n = 2; while (used.has('supply ' + n)) n++;
    p.inputs.push(...ref.kids.map(k => ({ ...p.inputs[Number(k.part.split('.').at(-1))], supply: 'supply ' + n })));
  } else if (op.type === 'after' && ref.raw) {   // a step that prepares the materials, before the part
    const q = { id: pbNewId(r), name: pbName(r, 'Prepare for ' + p.name), labour_hours: 0.25, ...(p.role ? { role: p.role } : {}), inputs: ref.kids.map(k => ({ ...p.inputs[Number(k.part.split('.').at(-1))] })) };
    drop(p, ref.kids.map(k => Number(k.part.split('.').at(-1))));
    p.inputs.push({ part: q.id, units: 1 }); r.parts.push(q);
  } else if (op.type === 'below') {   // the same part once more, made side by side, into the same place
    const a = rpart(r, ref.parent);
    if (!a) throw new Error('the product itself has no place to be cloned into');
    const q = { ...structuredClone(p), id: pbNewId(r), name: pbName(r, p.name + ' 2') };
    r.parts.push(q); a.inputs.push({ ...a.inputs[ref.index], part: q.id });
  } else if (op.type === 'after') {   // a next step: it takes this part and goes where it went
    const a = rpart(r, ref.parent);
    if (!a) throw new Error('nothing comes after the product: add a step before it');
    const q = { id: pbNewId(r), name: pbName(r, p.name + ' — next step'), labour_hours: p.labour_hours, ...(p.role ? { role: p.role } : {}), inputs: [{ part: p.id, units: 1, deliver_days: 0 }] };
    r.parts.push(q); a.inputs[ref.index] = { ...a.inputs[ref.index], part: q.id };
  } else if (op.type === 'relink') {   // the arrow: what this (or these materials) go into; op.copy: into that one as well
    const to = pbRef(bars, op.to), b = rpart(r, to.rid);
    if (!b || to.raw) throw new Error('drop the arrow on a part to make');
    if (ref.raw) {
      if (to.rid === ref.rid) return null;
      const idx = ref.kids.map(k => Number(k.part.split('.').at(-1)));
      b.inputs.push(...idx.map(i => ({ ...p.inputs[i] }))); if (!op.copy) drop(p, idx);
      if (!p.inputs.length) throw new Error(p.name + ' would be made of nothing');
    } else {
      const a = rpart(r, ref.parent);
      if (!a || to.rid === ref.parent) return null;
      if (to.rid === ref.rid) throw new Error('a part cannot go into itself');
      if (op.copy && b.inputs.some(x => x.part === ref.rid)) throw new Error(b.name + ' is made of ' + p.name + ' already');
      b.inputs.push({ ...a.inputs[ref.index] }); if (!op.copy) drop(a, [ref.index]);
      if (!a.inputs.length) throw new Error(a.name + ' would be made of nothing');
    }
  } else if (op.type === 'update') {
    const owner = ref.raw ? p : p, ownerPath = ref.raw ? ref.path : ref.path;
    if (!ref.raw) {
      if (op.name) p.name = op.name.slice(0, 60);
      if (op.role !== undefined) { if (op.role) p.role = op.role.slice(0, 40); else delete p.role; }
      if (op.hours != null) p.labour_hours = op.hours;
      if (op.units != null && ref.parent) rpart(r, ref.parent).inputs[ref.index].units = op.units;
      if (op.role && !r.roles.some(x => x.role === op.role)) r.roles.push({ role: op.role.slice(0, 40), count: 1 });
    }
    if (op.materials) {   // the materials, by name: the same ones keep their catalog item and days
      const mine = (x) => !x.part && (x.supply || '') === (ref.raw ? ref.supply : '');   // this orange box's (a part's editor: the first supply's)
      const leaf = owner.inputs.map((x, i) => ({ x, i, name: x.raw || bars.find(b => b.part === ownerPath + '.' + i)?.name || x.def?.id })).filter(e => mine(e.x));
      const keep = op.materials.map(m => { const old = leaf.find(e => e.name.toLowerCase() === m.name.toLowerCase()); return old ? { ...old.x, units: m.units } : { raw: m.name, units: m.units }; });
      owner.inputs = [...owner.inputs.filter(x => !mine(x)), ...keep.map(x => (ref.raw && ref.supply ? { ...x, supply: ref.supply } : x))];
      if (!owner.inputs.length && ref.rid === 'product') throw new Error(owner.name + ' would be made of nothing');
    }
  } else if (op.type === 'insert') {   // on the arrow: a box like the part it points to, between the two
    const tid = ref.raw ? ref.rid : ref.parent, t = rpart(r, tid);
    if (!t) throw new Error('this arrow goes to no part of the recipe');
    const q = { id: pbNewId(r), name: pbName(r, t.name + ' 2'), labour_hours: t.labour_hours, ...(t.role ? { role: t.role } : {}), inputs: [] };
    if (ref.raw) { const idx = ref.kids.map(k => Number(k.part.split('.').at(-1))); q.inputs = idx.map(i => ({ ...t.inputs[i] })); drop(t, idx); }
    else { q.inputs = [{ ...t.inputs[ref.index] }]; t.inputs.splice(ref.index, 1); }
    t.inputs.push({ part: q.id, units: 1 }); r.parts.push(q);
  } else if (op.type === 'material') {   // one more material for a part: its orange box, if it had none
    if (ref.raw) throw new Error('use the + under the orange box');
    p.inputs.push({ raw: op.name, units: op.units });
  } else if (op.type === 'remove' && ref.raw) {   // the orange box: all of that part's materials
    drop(p, ref.kids.map(k => Number(k.part.split('.').at(-1))));
    if (!p.inputs.length && ref.rid === 'product') throw new Error(p.name + ' would be made of nothing: give it a part or another material first');
  } else if (op.type === 'remove') {
    const a = rpart(r, ref.parent);
    if (!a) throw new Error('the product stays: remove its parts instead');
    drop(a, [ref.index]);
    if (!a.inputs.length && ref.parent === 'product') throw new Error(a.name + ' would be made of nothing');
  }
  prune();
  return r;
}
// the box's editor
function pbEditor(c, key, onDone) {
  const ref = pbRef(c.r.bars, key), rc = c.ed.recipe, p = rpart(rc, ref.rid);
  if (!p) return;
  const ownerPath = ref.path, mats = p.inputs.map((x, i) => (x.part || (x.supply || '') !== (ref.raw ? ref.supply : '') ? null : (x.raw || c.r.bars.find(b => b.part === ownerPath + '.' + i)?.name || x.def?.id) + ' × ' + x.units)).filter(Boolean);
  const a = ref.raw ? null : rpart(rc, ref.parent), per = a ? a.inputs[ref.index]?.units : null;
  let d = document.getElementById('pbEdit');
  if (!d) { d = document.createElement('dialog'); d.id = 'pbEdit'; d.className = 'pbedit'; document.body.append(d); }
  const roles = [...new Set([...(rc.roles || []).map(x => x.role), ...[rc.product, ...rc.parts].map(x => x.role).filter(Boolean)])];
  d.innerHTML = '<form method="dialog"><h4>' + (ref.raw ? 'the materials for ' + esc(p.name) : ref.rid === 'product' ? 'the product: ' + esc(p.name) : 'the part: ' + esc(p.name)) + '</h4><div class="kv">' +
    (ref.raw ? '' : '<span class="k">name</span><input name="name" maxlength="60" value="' + esc(p.name) + '">' +
      '<span class="k">made by</span><input name="role" list="pbRoles" maxlength="40" value="' + esc(p.role || '') + '"><datalist id="pbRoles">' + roles.map(x => '<option value="' + esc(x) + '">').join('') + '</datalist>' +
      '<span class="k">work hours, each</span><input name="hours" inputmode="decimal" value="' + p.labour_hours + '">' +
      (per != null ? '<span class="k">per one ' + esc(a.name) + '</span><input name="units" inputmode="decimal" value="' + per + '">' : '')) +
    '<span class="k">materials</span><textarea name="mats" rows="4" placeholder="one per line: name × units per one ' + esc(p.name) + '">' + esc(mats.join('\n')) + '</textarea></div>' +
    '<div class="row"><button value="save">save</button> ' + (ref.raw || ref.rid === 'product' ? '' : '<button value="remove" class="small">remove this part</button> ') + '<button value="cancel" class="small">cancel</button> <span class="small err pberr"></span></div></form>';
  d.onclose = () => {
    if (d.returnValue !== 'save' && d.returnValue !== 'remove') return;
    const f = d.querySelector('form'), num = (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null; };
    const materials = f.mats.value.split('\n').map(x => x.trim()).filter(Boolean).map(x => { const m = /^(.+?)\s*[×x*]\s*([\d.,]+)\s*$/i.exec(x); return m ? { name: m[1].trim().slice(0, 60), units: num(m[2]) || 1 } : { name: x.slice(0, 60), units: 1 }; });
    const op = d.returnValue === 'remove' ? { type: 'remove', key } : { type: 'update', key, materials, ...(ref.raw ? {} : { name: f.name.value.trim(), role: f.role.value.trim(), hours: num(f.hours.value), units: f.units ? num(f.units.value) : null }) };
    onDone(op);
  };
  d.showModal();
}
document.addEventListener('click', (ev) => {
  const u = ev.target.closest?.('[data-pbundo]');
  if (u) { ev.preventDefault(); PB.get(u.closest('.pbchart').dataset.pbkey)?.ed?.undo?.(); return; }
  const a = ev.target.closest?.('[data-pbreset]');
  if (!a) return;
  ev.preventDefault(); localStorage.removeItem(`ca.pbox.${a.dataset.pbreset}`); pbRedraw(a.closest('.pbchart'));
});
document.addEventListener('pointerdown', (ev) => {
  const line = ev.target.closest?.('.pbchart .pbarrow'), end = ev.target.closest?.('.pbchart .pbend') || (line && ev.target.classList?.contains('pbhit') ? line.ownerSVGElement.querySelector(`.pbend[data-from="${CSS.escape(line.dataset.from)}"]`) : null);
  if (end && ev.button <= 0) { pbRelink(ev, end); return; }
  const g = ev.target.closest?.('.pbchart [data-pbox]');
  if (!g || ev.button > 0) return;
  const wrap = g.closest('.pbchart'), svg = g.ownerSVGElement, k = wrap.dataset.pbkey, c = PB.get(k);
  const apply = (op) => {   // a structural edit: the layout starts again, the node checks the recipe
    try { const rc = recipeOp(c.ed.recipe, c.r.bars, op); if (!rc) return; localStorage.removeItem(`ca.pbox.${k}`); const h = $('.pbhint', wrap); if (h) h.textContent = 'working out the schedule again…'; Promise.resolve().then(() => c.ed.onRecipe(rc)).catch(e => { if (h) h.textContent = `✗ ${e.message}`; }); }
    catch (e) { const h = $('.pbhint', wrap); if (h) h.textContent = `✗ ${e.message}`; }
  };
  const plus = ev.target.closest('.pbadd');
  if (plus && c?.ed) {
    ev.preventDefault();
    const ref = pbRef(c.r.bars, g.dataset.pbox);
    if (plus.dataset.add === 'remove') { if (confirm(ref.raw ? `Remove the materials of ${ref.b?.name || 'it'}?` : `Remove ${ref.b?.name || 'this part'} (and what only it is made of)?`)) apply({ type: 'remove', key: g.dataset.pbox }); return; }
    if (plus.dataset.add === 'material') { const a = prompt(`A material for ${ref.b?.name || 'it'} — name × units per one:`, 'material × 1'); if (!a) return; const m = /^(.+?)\s*[×x*]\s*([\d.,]+)\s*$/i.exec(a.trim()); apply({ type: plus.dataset.add === 'material' ? 'material' : 'below', key: g.dataset.pbox, name: (m ? m[1] : a).trim().slice(0, 60), units: m ? Number(m[2].replace(',', '.')) || 1 : 1 }); return; }
    apply({ type: plus.dataset.add, key: g.dataset.pbox });
    return;
  }
  const scale = svg.viewBox.baseVal.height / Math.max(1, svg.getBoundingClientRect().height), x0 = ev.clientX, y0 = ev.clientY, px = Number(svg.dataset.px) || 40;
  const raw = g.dataset.kind === 'raw', can = !!(c?.ed && g.dataset.rid), sizing = can && !!ev.target.closest('.pbsize');
  // the arrows into and out of this box follow it
  const key = g.dataset.pbox, arrows = [...svg.querySelectorAll('.pbarrow')].filter(a => a.dataset.from === key || a.dataset.to === key);
  const follow = (ox, oy, grow = 0) => { for (const a of arrows) { const n = (k) => Number(a.dataset[k]); let x1 = n('ax1'), y1 = n('ay1'), x2 = n('ax2'), y2 = n('ay2');
    if (a.dataset.from === key) { x1 += ox + grow; y1 += oy; } if (a.dataset.to === key) { x2 += ox; y2 += oy; }
    const mx = (x1 + x2) / 2; a.querySelector('path').setAttribute('d', `M${x1.toFixed(1)},${y1.toFixed(1)} C${mx.toFixed(1)},${y1.toFixed(1)} ${mx.toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`);
    a.querySelector('.pblab')?.setAttribute('transform', `translate(${(x1 - n('ax1')).toFixed(1)},${(y1 - n('ay1')).toFixed(1)})`); } };
  const grip = g.querySelector('.pbsize'), gx0 = Number(grip?.getAttribute('x')), bar = g.querySelector('.pbbar'), b0 = Number(bar?.getAttribute('width'));
  const tline = g.querySelector(raw ? '.pbt2' : '.pbt1'), t0 = tline?.textContent;
  const dayTxt = (s, e) => `Day ${Math.floor(s) + 1}${Math.ceil(e) > Math.floor(s) + 1 ? `–${Math.ceil(e)}` : ''}`;
  const box = g.querySelector('rect'), w0 = Number(box.getAttribute('width')), hint = $('.pbhint', wrap), said = hint?.textContent;
  let dx = 0, dy = 0, axis = sizing ? 'x' : null;
  const days = () => Math.round((dx / px) * 2) / 2;   // half days
  ev.preventDefault();
  g.setPointerCapture(ev.pointerId); g.classList.add('dragging');
  const move = (e) => {
    dx = (e.clientX - x0) * scale; dy = (e.clientY - y0) * scale;
    if (!axis && Math.hypot(dx, dy) > 6) axis = can && !raw && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (sizing) {
      const w = Math.max(40, w0 + dx), dw = w - w0, dur = Number(g.dataset.dur), nd = Math.max(raw ? 0 : 0.05, dur + days()), s0 = Number(g.dataset.s);
      box.setAttribute('width', w.toFixed(1)); follow(0, 0, dw);
      grip?.setAttribute('x', (gx0 + dw).toFixed(1)); g.querySelector('.pbgrip')?.setAttribute('transform', `translate(${dw.toFixed(1)},0)`);
      bar?.setAttribute('width', Math.max(3, b0 + dx).toFixed(1));
      if (tline) tline.textContent = raw ? `${dayTxt(s0, s0 + nd)} · to find them` : `${dayTxt(s0, s0 + nd)} · ${Math.round(Number(g.dataset.h) * (nd / Math.max(0.05, dur)) * 10) / 10} h of work`;
    }
    else if (axis === 'x') { g.setAttribute('transform', `translate(${dx.toFixed(1)},0)`); follow(dx, 0); }
    else if (axis === 'y') { g.setAttribute('transform', `translate(0,${dy.toFixed(1)})`); follow(0, dy); }
    if (axis === 'x' && hint) { const d = days(), dur = Number(g.dataset.dur); hint.textContent = sizing ? `${raw ? 'finding the materials' : 'making it'}: ${Math.max(raw ? 0 : 0.05, dur + d).toFixed(1)} d (${d >= 0 ? '+' : ''}${d} d)` : `delivery before it: ${d >= 0 ? '+' : ''}${d} d`; }
  };
  const up = () => {
    g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
    g.classList.remove('dragging');
    if (axis === 'x') {   // the schedule: into the recipe, then everything is worked out again
      const d = days(), rc = d ? recipeEdit(c.ed.recipe, c.r.bars, sizing && raw ? { rid: g.dataset.rid, path: g.dataset.path, dur: Number(g.dataset.dur), source: d } : sizing ? { rid: g.dataset.rid, dur: Number(g.dataset.dur), resize: d } : { rid: g.dataset.rid, path: g.dataset.path, shift: d }) : null;
      const reset = () => { g.removeAttribute('transform'); box.setAttribute('width', String(w0)); follow(0, 0); grip?.setAttribute('x', String(gx0)); g.querySelector('.pbgrip')?.removeAttribute('transform'); bar?.setAttribute('width', String(b0)); if (tline) tline.textContent = t0; };
      if (!rc) { reset(); if (hint) hint.textContent = d ? 'nothing is delivered into it to move' : said; return; }
      if (hint) hint.textContent = 'working out the schedule again…';
      Promise.resolve().then(() => c.ed.onRecipe(rc)).catch(e => { reset(); if (hint) hint.textContent = `✗ the schedule: ${e.message}`; console.error(e); });
      setTimeout(() => { if (wrap.isConnected && hint?.textContent === 'working out the schedule again…') { reset(); hint.textContent = '✗ no answer from this node — is it running?'; } }, 30000);
      return;
    }
    if (!axis && can && !sizing) { g.removeAttribute('transform'); pbEditor(c, g.dataset.pbox, apply); return; }   // a click: its editor
    const by = Math.round(dy / 72);   // 72: plannedBoxes' lane height
    if (!by) { g.removeAttribute('transform'); follow(0, 0); if (hint && !can && Math.abs(dx) > 20 && Math.abs(dx) > Math.abs(dy)) hint.textContent = `the days cannot be changed here: ${c?.why || 'only a plan with its own recipe'}`; else if (hint && Math.abs(dy) > 10) hint.textContent = 'drop it at least half a row up or down to move it'; return; }
    // every box keeps the lane it has now; the dragged one goes to the lane it was dropped on, or, when a box there is on
    // the same days, to a new lane in between (nothing is drawn over anything)
    const all = [...svg.querySelectorAll('[data-pbox]')], m = {}, span = (o) => [Number(o.dataset.x0), Number(o.dataset.x1)];
    for (const o of all) m[o.dataset.pbox] = Number(o.dataset.lane);
    const to = Math.max(0, Number(g.dataset.lane) + by), [a, z] = span(g);
    const clash = all.some(o => o !== g && m[o.dataset.pbox] === to && span(o)[0] < z + 10 && a < span(o)[1] + 10);
    const at = clash && by > 0 ? to + 1 : to;
    if (clash) for (const o of all) if (o !== g && m[o.dataset.pbox] >= at) m[o.dataset.pbox]++;
    m[g.dataset.pbox] = at;
    localStorage.setItem(`ca.pbox.${k}`, JSON.stringify(m));
    pbRedraw(wrap);
  };
  g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
});
// an arrow's handle, dragged: its end follows the pointer; dropped on a part, a new arrow (Shift: the arrow moves); clicked
// twice, a new box on the arrow, cloned from the part it points to
let pbTap = null;
function pbRelink(ev, end) {
  const svg = end.ownerSVGElement, wrap = end.closest('.pbchart'), k = wrap.dataset.pbkey, c = PB.get(k), from = end.dataset.from;
  const arrow = [...svg.querySelectorAll('.pbarrow')].find(a => a.dataset.from === from), path = arrow?.querySelector('path'), d0 = path?.getAttribute('d'), hint = $('.pbhint', wrap);
  if (!c?.ed || !path) return;
  ev.preventDefault(); end.setPointerCapture(ev.pointerId); end.style.pointerEvents = 'none';
  const pt = (e) => { const m = svg.getScreenCTM().inverse(), q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m); return q; };
  const x1 = Number(arrow.dataset.ax1), y1 = Number(arrow.dataset.ay1);
  const move = (e) => { const q = pt(e), mx = (x1 + q.x) / 2; path.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${q.y} ${q.x},${q.y}`); end.setAttribute('cx', q.x); end.setAttribute('cy', q.y); };
  const cx0 = end.getAttribute('cx'), cy0 = end.getAttribute('cy'), sx = ev.clientX, sy = ev.clientY;
  const run = (op) => {
    try { const rc = recipeOp(c.ed.recipe, c.r.bars, op); if (!rc) { pbRedraw(wrap); return; } localStorage.removeItem(`ca.pbox.${k}`); if (hint) hint.textContent = 'working out the schedule again…'; Promise.resolve().then(() => c.ed.onRecipe(rc)).catch(() => pbRedraw(wrap)); }
    catch (er) { pbRedraw(wrap); const h = $('.pbhint', document.querySelector(`.pbchart[data-pbkey="${CSS.escape(k)}"]`) || wrap); if (h) h.textContent = `✗ ${er.message}`; }
  };
  const up = (e) => {
    end.removeEventListener('pointermove', move); end.removeEventListener('pointerup', up); end.removeEventListener('pointercancel', up);
    const inside = (g) => { const q = g.querySelector('rect').getBoundingClientRect(); return e.clientX >= q.left - 8 && e.clientX <= q.right + 8 && e.clientY >= q.top - 8 && e.clientY <= q.bottom + 8; };
    const boxes = [...svg.querySelectorAll('[data-pbox]')].filter(inside), tgt = boxes.find(g => g.dataset.kind === 'product' && g.dataset.rid) || boxes[0];
    end.style.pointerEvents = '';
    if (Math.hypot(e.clientX - sx, e.clientY - sy) < 5) {   // a click, not a drag: back in place; the second click in a row inserts
      path.setAttribute('d', d0); end.setAttribute('cx', cx0); end.setAttribute('cy', cy0);
      const now = Date.now(), twice = pbTap && pbTap.from === from && now - pbTap.at < 450;
      pbTap = twice ? null : { from, at: now };
      if (twice) run({ type: 'insert', key: from }); else if (hint) hint.textContent = 'double-click the circle: a new box on this arrow · drag it onto a part: a new arrow there (Shift: the arrow moves)';
      return;
    }
    if (!tgt || tgt.dataset.kind !== 'product' || !tgt.dataset.rid || tgt.dataset.pbox === from) { path.setAttribute('d', d0); pbRedraw(wrap); if (hint && tgt) hint.textContent = 'drop the arrow on a part to make'; return; }
    run({ type: 'relink', key: from, to: tgt.dataset.pbox, copy: !e.shiftKey });
  };
  end.addEventListener('pointermove', move); end.addEventListener('pointerup', up); end.addEventListener('pointercancel', up);
}
// one row per Good / project: the bar is the time it was held, orange where it travelled (with from → to), a diamond
// where it was made into the next part (dashed line up to that part's row), the added value at each made part
function timeGraph(c) {
  const bars = c.bars.filter(b => b.gsp !== 'service');
  if (!bars.length || !c.start) return '';
  const t0 = Date.parse(c.start), t1 = Math.max(Date.parse(c.end), t0 + 3600e3);
  const W = 1180, L = 250, RH = 24, H = bars.length * RH + 30;
  const X = (t) => L + ((Date.parse(t) - t0) / (t1 - t0)) * (W - L - 70);
  const row = new Map(bars.map((b, i) => [b.part, i]));
  const stage = new Map(c.stages.map(s => [s.part, s]));
  let s = `<svg width="100%" viewBox="0 0 ${W} ${H}" role="img" aria-label="timeline of the supply chain" ${SVG_TXT}><rect width="${W}" height="${H}" fill="#1a1a19" rx="8"/>`;
  const days = (t1 - t0) / 864e5, step = days > 90 ? 14 : days > 30 ? 7 : days > 8 ? 2 : days > 3 ? 1 : 0.25;
  for (let t = Math.ceil(t0 / (step * 864e5)) * step * 864e5; t <= t1; t += step * 864e5) { const x = X(new Date(t).toISOString()); s += `<line x1="${x.toFixed(1)}" y1="4" x2="${x.toFixed(1)}" y2="${H - 20}" stroke="#2e2e2c"/><text x="${x.toFixed(1)}" y="${H - 7}" font-size="10" fill="#888" text-anchor="middle">${new Date(t).toISOString().slice(5, step < 1 ? 13 : 10).replace('T', ' ')}</text>`; }
  bars.forEach((b, i) => {
    const y = 6 + i * RH, kind = b.project ? 'project' : b.produced ? 'product' : 'raw', col = KIND_COL[kind], x0 = X(b.start), x1 = Math.max(X(b.end), x0 + 3), st = stage.get(b.part);
    if (b.depth > 0 && b.parent && row.has(b.parent)) {   // the tree's guide: from the parent's row down to this one, then a tick
      const gx = 2 + (b.depth - 1) * 12 + 5, py = 6 + row.get(b.parent) * RH + RH - 4;
      s += `<path d="M${gx},${py} L${gx},${y + RH / 2} L${gx + 6},${y + RH / 2}" fill="none" stroke="#5a5a55" stroke-width="1"/>`;
    }
    s += `<text x="${8 + b.depth * 12}" y="${y + 15}" font-size="11.5" fill="${col}">${esc(clip(b.name, (b.units != null ? 28 : 34) - b.depth * 2))}${b.units != null ? `<tspan fill="#8f8e86"> ×${b.units}</tspan>` : ''}</text>`;
    if (b.planned) {   // expected, not yet happened: an outline with the days and hours it takes
      s += `<rect x="${x0.toFixed(1)}" y="${y + 6}" width="${(x1 - x0).toFixed(1)}" height="${RH - 12}" rx="3" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-dasharray="4 2"><title>${esc(b.name)}${b.units != null ? ` ×${b.units}` : ''}: ${b.project ? 'the project' : b.produced ? `made in ${b.days} d (${b.hours} h of work)` : `brought in ${b.days} d`}${b.who?.length ? ` by ${esc(b.who.join(', '))}` : ''} · ${esc(String(b.start).slice(0, 10))} → ${esc(String(b.end).slice(0, 10))}</title></rect>`;
      if (b.arrive) { const z = Math.max(X(b.arrive), x1 + 3); s += `<rect x="${x1.toFixed(1)}" y="${y + 6}" width="${(z - x1).toFixed(1)}" height="${RH - 12}" rx="3" fill="#f0a030" fill-opacity="0.35" stroke="#f0a030" stroke-dasharray="4 2"><title>${esc(b.name)}: delivered to the next maker in ${b.deliver_days} d</title></rect>`; }
      if (b.who?.length && b.produced) { const w = b.who.length > 2 ? `${b.who.length} people` : b.who.join(' + '); s += `<text x="${(x1 + 4).toFixed(1)}" y="${y + 15}" font-size="9.5" fill="#8f8e86">${esc(clip(w, 34))}</text>`; }
      if (b.parent && row.has(b.parent) && !b.project) { const py = 6 + row.get(b.parent) * RH + RH / 2; s += `<path d="M${x1.toFixed(1)},${y + RH / 2} L${x1.toFixed(1)},${py}" fill="none" stroke="${col}" stroke-dasharray="3 2" opacity="0.6"/>`; }
      return;
    }
    s += `<rect x="${x0.toFixed(1)}" y="${y + 6}" width="${(x1 - x0).toFixed(1)}" height="${RH - 12}" rx="3" fill="${col}" opacity="0.45"><title>${esc(b.name)}: held ${esc(String(b.start).slice(0, 16).replace('T', ' '))} → ${esc(String(b.end).slice(0, 16).replace('T', ' '))}</title></rect>`;
    for (const h of c.hops.filter(h => h.holding === b.holding && h.to_at <= b.end && h.from_at >= b.start)) {
      const a = X(h.from_at), z = Math.max(X(h.to_at), a + 3), txt = `${placeName(h.from)} → ${placeName(h.to)} · ${h.km} km`;
      s += `<rect x="${a.toFixed(1)}" y="${y + 3}" width="${(z - a).toFixed(1)}" height="${RH - 6}" rx="3" fill="#f0a030"><title>${esc(h.name)}: ${esc(txt)} · ${hrsFmt(h.hours)} · ${esc(h.what)}</title></rect>`;
      const fit = [txt, `→ ${placeName(h.to)} · ${h.km} km`, `${h.km} km`].find(x => z - a > x.length * 5.6 + 6);   // the longest label that fits
      if (fit) s += `<text x="${((a + z) / 2).toFixed(1)}" y="${y + 15.5}" font-size="10" fill="#1a1a19" text-anchor="middle">${esc(fit)}</text>`;
    }
    if (st) s += `<text x="${(x0 + 4).toFixed(1)}" y="${y + 3}" font-size="9.5" fill="${st.added < 0 ? '#e8795a' : '#6fcf8e'}">made ${pctTxt(st.added_pct)}</text>`;
    if (b.parent && row.has(b.parent)) {
      const py = 6 + row.get(b.parent) * RH + RH / 2;
      s += `<path d="M${x1.toFixed(1)},${y + RH / 2} L${x1.toFixed(1)},${py}" fill="none" stroke="${col}" stroke-dasharray="3 2" opacity="0.8"/><path d="M${x1.toFixed(1)},${py - 5} l5,5 l-5,5 l-5,-5 z" fill="#f2f2ee"><title>${esc(b.name)} made into the next part ${esc(String(b.end).slice(0, 16).replace('T', ' '))}</title></path>`;
    }
  });
  return s + '</svg>';
}
// where a record lives on Radicle: the explorer page on its author's branch, and a clone of only that branch
function radLinks(r, label) {
  if (!r?.explorer) return '';
  return `<a href="${esc(r.explorer)}" target="_blank" rel="noopener" title="${esc(`${r.rid} · ${r.branch} · ${r.path}`)}">${esc(label)}</a> <button class="small copy" data-copy="${esc(r.clone)}" title="${esc(r.clone)}">clone branch</button>`;
}
// a started project's schedule, changed on the page (pbChart) — per project: { recipe, steps, planned, hist }, until signed
const TE = new Map();
async function schedEdit(t, te, rc, push) {
  const f = t.planned_for, r = await post('project-tree', { template: f.template.id, shares: f.shares, start: f.start, recipe: rc }).catch(e => ({ error: e.message }));
  if (r.error) { alert(`the schedule: ${r.error}`); return; }
  if (push) te.hist.push(te.recipe || t.plan.recipe);
  Object.assign(te, { recipe: rc, steps: r.steps, planned: r });
  TE.set(t.holding, te);
  openTree(t.holding, { back: true });
}
onData('pbdiscard', (b) => { TE.delete(b.dataset.pbdiscard); openTree(b.dataset.pbdiscard, { back: true }); });
onData('pbsign', async (b) => {
  const holding = b.dataset.pbsign, te = TE.get(holding);
  if (!te) return;
  b.disabled = true; b.textContent = 'signing…';
  try {
    const t = await api(`voucher/${encodeURIComponent(holding)}/tree`);
    const keep = (t.plan?.steps || []).map(s => s.text).filter(x => !/^Day \d/.test(x));
    const steps = [...new Set([...keep.slice(0, 1), ...(te.steps || []), ...keep.slice(1)])].slice(0, 16);
    const r = await post('act', { type: 'project_plan', body: { project: holding, steps, needs: t.plan?.needs || [], recipe: te.recipe, ...(t.plan?.goal ? { goal: t.plan.goal } : {}) } });
    if (r.applied === false) throw new Error(r.why);
    TE.delete(holding); loaded.projects = false;
    openTree(holding, { back: true });
  } catch (e) { b.disabled = false; b.textContent = 'sign the revised plan'; alert(e.message); }
});
async function openTree(holding, { back = false } = {}) {
  const d = $('#treeDialog');
  try {
    const t = await api(`voucher/${encodeURIComponent(holding)}/tree`);
    // a part clicked inside an open tree: remember where we came from
    if (!d.open) S.treeStack = [];
    else if (!back && S.treeAt && S.treeAt !== holding) S.treeStack.push(S.treeAt);
    S.treeAt = holding;
    $('#treeBack').classList.toggle('hidden', !S.treeStack.length);
    $('#treeBack').onclick = () => { const prev = S.treeStack.pop(); if (prev) openTree(prev, { back: true }); };
    $('#treeTitle').textContent = t.name;
    const branch = t.voucher_radicle?.branch || t.steps.find(s => s.radicle)?.radicle.branch;
    $('#treeInfo').innerHTML = `${t.parts} part${t.parts > 1 ? 's' : ''} · ${t.chain?.total_km ?? t.total_km} km of goods travel · every step is a signed event on its author's own branch${t.explorer ? ` — <a href="${esc(t.explorer)}" target="_blank" rel="noopener">${esc(branch || t.radicle_repo)}</a>` : ''}`;
    $('#treeMap').innerHTML = '';
    const nothingYet = t.planned && (t.chain?.bars || []).length <= 2 ? '<div class="small muted">Nothing has been made or brought for it yet: the expected supply chain above is the plan — the real parts, trips and production steps show here as they are signed.</div>' : '';
    // the lead may change the schedule (only a plan with its own recipe): kept here until signed
    const te = TE.get(t.holding) || { hist: [] };
    if (te.planned) t.planned = te.planned;
    const canEdit = t.lead === meNow() && t.plan?.recipe && t.planned_for;
    const ed = canEdit ? { recipe: te.recipe || t.plan.recipe, undo: te.hist.length ? () => { const rc = te.hist.pop(); te.hist.length ? schedEdit(t, te, rc, false) : (TE.delete(t.holding), openTree(t.holding, { back: true })); } : null,
      onRecipe: (rc) => schedEdit(t, te, rc, true) } : null;
    const why = canEdit ? '' : !t.plan?.recipe ? 'its plan follows the catalog\'s template, with no recipe of its own' : t.lead !== meNow() ? 'only the project\'s lead changes its schedule' : 'this node runs older code — restart it';
    const signBar = te.recipe ? `<div class="pbsign"><b>The schedule is changed here, not signed yet.</b> <button data-pbsign="${esc(t.holding)}">sign the revised plan</button> <button class="small" data-pbdiscard="${esc(t.holding)}">discard</button> <span class="small muted">its "Day" steps follow the new schedule; a step whose text changes starts again as to do</span></div>` : '';
    $('#treeChain').innerHTML = planFlow(t) + signBar + (t.planned ? plannedHtml(t.planned, { open: (t.chain?.bars || []).length <= 2 || !!te.recipe, plan: t.plan, layout: t.holding, edit: ed, why }) : '') + (t.plan ? `<details class="small"><summary>the plan, step by step${t.lead === meNow() ? ' — mark the steps here' : ''}</summary>${planHtml(t.plan, { project: t.holding, lead: t.lead })}</details>` : '') + (nothingYet ? `${nothingYet}<details class="small"><summary>what is signed so far</summary>${chainView(t)}</details>` : chainView(t));
    $('#treeBody').innerHTML = treeNode(t);
    $('#treeClose').onclick = () => d.close();
    if (!d.open) d.showModal();
  } catch (e) { alert(`tree: ${e.message}`); }
}
const holdingName = (id) => (actWallet().holdings || []).find(h => h.id === id)?.name || id.slice(0, 8);
const legsText = (legs) => (legs || []).map(l => `${esc(l.def)} ×${l.units} ${l.from ? `from ${l.from.startsWith('pool:') ? esc(l.from) : who(l.from)}` : l.to ? `to ${l.to.startsWith('pool:') ? esc(l.to) : who(l.to)}` : ''}`).join(', ');
// station side: a scanned swap → preview → Exchange (signs station_ack)
async function stationScan(text, ack = false, out = $('#scanResult')) {
  try {
    const r = await post('station/scan', { uri: text.trim(), ack });
    const by = r.by ? (r.by.name ? esc(r.by.name) : who(r.by.id)) : '?';
    const x = r.preview?.swap || r.swap;
    if (!r.ok) { out.innerHTML = `<span class="flag red">no</span> ${r.kind === 'redeem' ? 'pick-up' : 'swap'} from ${by}: ${esc(r.why)}`; return; }
    if (r.kind !== 'swap') {
      const x = r.redemption || r.pickup;
      out.innerHTML = r.acked && r.pickups?.length > 1 ? `<span class="flag fresh">unpacked</span> ${r.pickups.map(p => `${esc(defName(p.def))} ×${p.units}`).join(', ')} — now with ${by}`
        : r.acked ? `<span class="flag fresh">${esc(r.pickup ? 'taken home' : x?.how || 'handed out')}</span> ${esc(defName(x?.def))} ×${x?.units} to ${by} — ${r.pickup ? 'the voucher stays theirs' : 'burned'}`
        : r.items?.length > 1 ? `<span class="flag yellow">pack of ${r.items.length}</span> ${by} takes ${r.items.map(it => `${esc(it.name || '?')} ×${it.units} <span class="muted">(shelf ${it.in_stock})</span>`).join(', ')} <button id="stationAck">Unpack</button>`
        : `<span class="flag yellow">pick-up</span> ${by} takes ${esc(r.name || '?')} ×${r.units}${r.obligation ? ' (infrastructure hours: confirm the work)' : ` · on my shelf: ${r.in_stock}`} <button id="stationAck">${r.obligation ? 'Confirm' : 'Unpack'}</button>`;
      if (!r.acked) $('#stationAck', out).onclick = () => stationScan(text, true, out); else refresh();
      return;
    }
    out.innerHTML = `${r.acked ? '<span class="flag fresh">exchanged</span>' : '<span class="flag yellow">preview</span>'} ${by} gets ${legsText(x?.got)} · gives ${legsText(x?.gave)} ` +
      `${glb(x?.measured?.take)} for ${glb(x?.measured?.give)}${r.acked ? '' : ' <button id="stationAck">Unpack</button>'}`;
    if (!r.acked) $('#stationAck', out).onclick = () => stationScan(text, true, out);
    else refresh();
  } catch (e) { out.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
}
// The iOS app scans natively (WebKit has no BarcodeDetector; user 2026-12-14: "make a fully working iOS app as well"):
// ios/CryptoAnarchy/QRScanner.swift, asked through window.webkit.messageHandlers.caScan, answers window.caNativeScan(text, error)
const nativeScan = () => !!window.webkit?.messageHandlers?.caScan;
const canScan = () => nativeScan() || ('BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia);
/** The camera reads QR codes into onHit(text) (only cryptoAnarchy ones matching re); → stop(). */
async function startCamera(video, re, onHit, onErr) {
  if (nativeScan()) {
    let live = true;
    const done = () => { live = false; window.caNativeScan = null; };
    window.caNativeScan = (text, err) => {
      if (!live) return;
      done();
      if (err) return onErr(new Error(err));
      if (!text) return onErr(new Error('no QR code read'));
      return re.test(text) ? onHit(text) : onErr(new Error('not a cryptoAnarchy QR code'));
    };
    window.webkit.messageHandlers.caScan.postMessage({ pattern: re.source });
    return () => { if (live) { done(); window.webkit?.messageHandlers?.caScan?.postMessage({ cancel: true }); } };
  }
  let stream = null;
  const stop = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; video.classList.add('hidden'); };
  try {
    const det = new BarcodeDetector({ formats: ['qr_code'] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.srcObject = stream; video.classList.remove('hidden'); await video.play();
    const tick = async () => {
      if (!stream) return;
      const hit = (await det.detect(video).catch(() => []))[0]?.rawValue;
      if (hit && re.test(hit)) { stop(); return onHit(hit); }
      setTimeout(tick, 250);
    };
    tick();
  } catch (e) { stop(); onErr(e); }
  return stop;
}
// Receive my vouchers (user 2026-12-09: the delivery update "should be renamed to Receive my vouchers and should open a QR
// scanner"): the camera opens with the form; the hand-filled form stays folded underneath
// ---- packs (user 2026-12-10): Redeem my vouchers takes all of mine at a station in one pack; a swap wants several
// vouchers off a station's shelf, picked or scanned; the station scans the pack and unpacks it
function stockedHtml(name, label) {
  const mine = (actWallet().holdings || []).filter(h => h.units > 0 && h.gsp === 'good' && !h.obligation && (h.stocked_at || []).some(x => x.units > 0));
  if (!mine.length) return `<div class="wide empty">none of my vouchers sits at a station — goods I swap for at a station, or the monthly package's, wait there until I take them home</div>`;
  return `<div class="wide rows stocked" data-stocked="${name}"><span class="lbl">${esc(label)} <button type="button" class="small" data-stkall>all / none</button></span>
    ${mine.map(h => { const at = h.stocked_at.filter(x => x.units > 0), n = Math.min(h.units, at.reduce((a, x) => a + x.units, 0));
      return `<label class="stk check" data-holding="${esc(h.id)}" data-stations="${esc(at.map(x => x.station).join(' '))}"><input type="checkbox" checked> ${esc(h.name || defName(h.def))} <input data-r="units" value="${n}" size="3" inputmode="numeric"> <span class="muted small">of ${n} · at ${at.map(x => esc(S.names.get(x.station) || x.station.slice(0, 8))).join(', ')}</span></label>`; }).join('')}</div>`;
}
function wireStocked() {
  const box = $('#actFields [data-stocked]');
  if (!box) return;
  const station = () => {   // all the ticked ones at one station: that station, else any
    const sets = $$('.stk', box).filter(r => r.querySelector('input[type=checkbox]').checked).map(r => r.dataset.stations.split(' '));
    const common = sets.length ? sets.reduce((a, s) => a.filter(x => s.includes(x))) : [];
    const sel = $('#actFields [name=station]');
    if (sel && common.length === 1) { if (![...sel.options].some(o => o.value === common[0])) sel.insertAdjacentHTML('beforeend', `<option value="${esc(common[0])}">${esc(S.names.get(common[0]) || common[0].slice(0, 8))}</option>`); sel.value = common[0]; }
    else if (sel && !common.length) sel.value = 'any';
  };
  box.addEventListener('change', station);
  $('[data-stkall]', box).onclick = () => { const cs = $$('.stk input[type=checkbox]', box), on = !cs.every(c => c.checked); cs.forEach(c => { c.checked = on; }); station(); };
  station();
}
function wantHelpers() {
  const box = $('#actFields [data-rows="want"]');
  if (!box) return;
  const rows = $('.rowbox', box);
  box.insertAdjacentHTML('beforeend', `<span class="row small"><button type="button" class="small" id="wishPick">＋ from my wishes</button> <button type="button" class="small" id="shelfPick">＋ from a station's shelf</button> <button type="button" class="small" id="wantScan">📷 scan voucher QRs</button> <span id="wantOut" class="muted"></span></span>
    <div id="shelfBox" class="subbox hidden"></div><video id="wantVideo" class="hidden" playsinline muted style="width:100%;max-height:240px"></video>`);
  const addDef = (def, units = 1) => { const d = S.catalogById.get(def); if (d) addRow(rows, 'wants', { def: { repo: d.repo, id: d.id }, units }); };
  $('#wishPick').onclick = () => {
    const sb = $('#shelfBox'), ws = S.choices?.my_wishes || [];
    if (!sb.classList.contains('hidden') && sb.dataset.of === 'wish') { sb.classList.add('hidden'); return; }
    sb.dataset.of = 'wish';
    sb.innerHTML = ws.length ? `<div class="small">${ws.map(x => `<label class="check"><input type="checkbox" checked data-wdef="${esc(x.v)}" data-wunits="${x.units}"> ${esc(x.l)}</label>`).join(' ')}</div><button type="button" class="small" id="wishAdd">add the ticked ones</button>`
      : '<span class="muted small">no wishes yet — add them in the Wallet’s Wish/Expendable</span>';
    sb.classList.remove('hidden');
    if ($('#wishAdd')) $('#wishAdd').onclick = () => { const p = $$('[data-wdef]:checked', sb); p.forEach(c => addDef(c.dataset.wdef, Number(c.dataset.wunits) || 1)); sb.classList.add('hidden'); $('#wantOut').textContent = `${p.length} from my wishes`; };
  };
  $('#shelfPick').onclick = () => {
    const sb = $('#shelfBox'), items = S.choices?.shelf || [];
    if (!sb.classList.contains('hidden') && sb.dataset.of === 'shelf') { sb.classList.add('hidden'); return; }
    sb.dataset.of = 'shelf';
    const by = new Map(); for (const x of items) (by.get(x.g) || by.set(x.g, []).get(x.g)).push(x);
    sb.innerHTML = items.length ? `${[...by].map(([g, xs]) => `<div class="small"><b>${esc(g)}</b> ${xs.map(x => `<label class="check"><input type="checkbox" data-sdef="${esc(x.def)}" data-sst="${esc(x.station)}"> ${esc(x.l)}</label>`).join(' ')}</div>`).join('')}
      <button type="button" class="small" id="shelfAdd">add the ticked ones</button>` : '<span class="muted small">no station holds anything on its shelf</span>';
    sb.classList.remove('hidden');
    if ($('#shelfAdd')) $('#shelfAdd').onclick = () => {
      const picked = $$('[data-sdef]:checked', sb);
      picked.forEach(c => addDef(c.dataset.sdef));
      const sts = [...new Set(picked.map(c => c.dataset.sst))], sel = $('#actFields [name=station]');
      if (sel && sts.length === 1) { if (![...sel.options].some(o => o.value === sts[0])) sel.insertAdjacentHTML('beforeend', `<option value="${esc(sts[0])}">${esc(S.names.get(sts[0]) || sts[0].slice(0, 8))}</option>`); sel.value = sts[0]; }
      sb.classList.add('hidden'); $('#wantOut').textContent = `${picked.length} added`;
    };
  };
  // scan one voucher QR after the other: each adds what it is to "I want"; Stop ends it
  let n = 0;
  const scanNext = async () => {
    S.camStop = await startCamera($('#wantVideo'), /^cryptoanarchy:voucher/, async (text) => {
      try { const r = await post('voucher/verify', { uri: text.trim() }); if (r.card?.def) { addDef(r.card.def); n++; $('#wantOut').textContent = `${n} scanned — ${r.card.name}`; } } catch (e) { $('#wantOut').textContent = e.message; }
      setTimeout(scanNext, 700);
    }, (e) => { S.camStop = null; $('#wantScan').textContent = '📷 scan voucher QRs'; $('#wantOut').textContent = `camera: ${e.message}`; });
  };
  $('#wantScan').onclick = () => {
    if (!canScan()) { $('#wantOut').textContent = 'no camera scanner in this browser — pick from the shelf'; return; }
    if (S.camStop) { S.camStop(); S.camStop = null; $('#wantScan').textContent = '📷 scan voucher QRs'; return; }
    $('#wantScan').textContent = '⏹ stop scanning'; n = 0; scanNext();
  };
}
// the wish list as tags (user 2026-12-10: "adding multiple items … removable tags … whenever I got it it should be gray
// (inactive) … and then enable it from the wish list tags"): ＋ add stages several, Sign & append signs them all;
// × and a gray tag sign at once
function wishTags() {
  const w = actWallet(), on = w.wishes || [], got = (w.wishes_got || []).filter(g => !on.some(x => x.def === g.def));
  S.wishStage = S.wishStage || [];
  const nm = (def) => esc(defName(def));
  // one row per group (user 2026-12-10: "they should be listed one after another in groups. the + button may choose from
  // that group. I don't want to scroll through everything each time")
  const groups = [...new Set([...[...on.map(x => x.def), ...got.map(x => x.def), ...S.wishStage.map(x => x.def.id)].map(groupOfDef), ...(S.wishOpen || [])])];
  const allGroups = [...new Set(S.catalog.map(d => d.group || 'Other'))].sort();
  const inGroup = (g) => S.catalog.filter(d => (d.group || 'Other') === g);
  const row = (g) => `<div class="wgroup" data-wgroup="${esc(g)}"><span class="wglabel">${esc(g)}</span>
      ${on.filter(x => groupOfDef(x.def) === g).map(x => `<span class="wtag on" title="wished${x.max_price ? ` · at most ${nf.format(x.max_price / 100)} gL each` : ''}">${nm(x.def)} ×${x.units}<button type="button" class="x" data-wdel="${esc(x.def)}" title="remove it from my wish list">×</button></span>`).join('')}
      ${got.filter(x => groupOfDef(x.def) === g).map(x => `<span class="wtag got" data-wre="${esc(x.def)}" data-wun="${x.units}" title="got it ${day(x.at)} — click to wish it again">${nm(x.def)} ×${x.units}<button type="button" class="x" data-wdel="${esc(x.def)}" title="forget it">×</button></span>`).join('')}
      ${S.wishStage.map((x, i) => [x, i]).filter(([x]) => groupOfDef(x.def.id) === g).map(([x, i]) => `<span class="wtag new" title="not signed yet">${nm(x.def.id)} ×${x.units}<button type="button" class="x" data-wun-stage="${i}" title="not this one">×</button></span>`).join('')}
      ${inGroup(g).length ? `<span class="wadd"><button type="button" class="wplus" data-wplus title="add a ${esc(g)} item">＋</button><span class="wpop hidden"><input data-wfind placeholder="type to filter ${esc(g)}…" autocomplete="off"> <input data-wunits value="1" size="2" inputmode="numeric" title="units"><span class="wlist">${inGroup(g).map(d => `<button type="button" class="witem" data-wpick="${esc(d.repo)}/${esc(d.id)}" data-wname="${esc(d.name.toLowerCase())}">${esc(d.name)} <small class="gl">(≈ ${nf.format(d.ref_value / 100)} gL)</small></button>`).join('')}</span></span></span>` : ''}</div>`;
  const show = wexShow();
  $('#actFields').innerHTML = `<div class="wide wishtags${show.wish ? '' : ' hidden'}"><h4 class="wsec">Wish list</h4>
      ${groups.map(row).join('') || '<div class="muted small">no wishes yet — pick a group below</div>'}
      <div class="wgroup"><span class="wglabel muted">another group</span><select id="wishGroup"><option value="">＋ a group…</option>${allGroups.filter(g => !groups.includes(g)).map(g => `<option>${esc(g)}</option>`).join('')}</select></div>
      <div id="wishOut" class="small"></div>
    </div>${expendableHtml()}`;
  $('#actFields .exptags')?.classList.toggle('hidden', !show.exp);
  $('#actForm [type=submit]')?.classList.toggle('hidden', !show.wish);   // only wishes are signed
  $$('#actTags [data-wex]').forEach(b => { const on = show[b.dataset.wex]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  wireExpendable();
  const box = $('#actFields .wishtags'), out = $('#wishOut');
  const one = async (body, note) => {
    out.className = 'small muted'; out.textContent = note;
    try {
      const r = await post('act', { type: 'wish', body });
      if (r.applied === false) throw new Error(r.why);
      await refresh();
      if ($('#actType').value === 'wish') drawFields('wish');
    } catch (e) { out.className = 'small err'; out.textContent = e.message; }
  };
  const defOf = (id) => { const d = S.catalogById.get(id); return { repo: d?.repo || 'goods', id }; };
  box.addEventListener('click', (ev) => {
    const del = ev.target.closest('[data-wdel]'), re = ev.target.closest('[data-wre]'), un = ev.target.closest('[data-wun-stage]');
    if (del) { ev.stopPropagation(); one({ def: defOf(del.dataset.wdel), units: 0 }, 'removing…'); }
    else if (un) { S.wishStage.splice(Number(un.dataset.wunStage), 1); wishTags(); }
    else if (re) one({ def: defOf(re.dataset.wre), units: Number(re.dataset.wun) || 1 }, 'wishing it again…');
  });
  const stage = (wrap, v) => {
    const units = Math.trunc(Number($('[data-wunits]', wrap).value));
    if (!v) { out.className = 'small err'; out.textContent = 'pick an item of the group'; return; }
    if (!(units >= 1)) { out.className = 'small err'; out.textContent = 'units ≥ 1'; return; }
    const [repo, ...id] = v.split('/');
    S.wishStage = [...S.wishStage.filter(x => x.def.id !== id.join('/')), { def: { repo, id: id.join('/') }, units }];
    out.className = 'small muted'; out.textContent = `${S.wishStage.length} to sign — Sign & append`;
    wishTags();
  };
  $$('.wadd', box).forEach(w => {
    const pop = $('.wpop', w), find = $('[data-wfind]', w);
    $('[data-wplus]', w).onclick = () => { $$('.wpop', box).forEach(p => p !== pop && p.classList.add('hidden')); pop.classList.toggle('hidden'); if (!pop.classList.contains('hidden')) find.focus(); };
    find.oninput = () => { const q = find.value.trim().toLowerCase(); $$('.witem', w).forEach(b => b.classList.toggle('hidden', !!q && !b.dataset.wname.includes(q))); };
    find.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); const b = $$('.witem', w).find(x => !x.classList.contains('hidden')); if (b) stage(w, b.dataset.wpick); } else if (ev.key === 'Escape') pop.classList.add('hidden'); };
    $$('.witem', w).forEach(b => { b.onclick = () => stage(w, b.dataset.wpick); });
  });
  $('#wishGroup').onchange = () => { const g = $('#wishGroup').value; if (!g) return; S.wishOpen = [...new Set([...(S.wishOpen || []), g])]; wishTags(); $(`[data-wgroup="${CSS.escape(g)}"] [data-wplus]`)?.click(); };
}
// the Expendable list (user 2026-12-10: "The expendable list will also have groups and similar interface to the Wish
// list"): my vouchers I can spare, by group; ＋ picks from my vouchers of that group, × takes one off. On this device.
function wireWex() {
  $$('#actTags [data-wex]').forEach(b => { b.onclick = () => { const s = wexShow(); s[b.dataset.wex] = !s[b.dataset.wex]; if (!s.wish && !s.exp) s[b.dataset.wex === 'wish' ? 'exp' : 'wish'] = true; try { localStorage.setItem('ca.wexShow', JSON.stringify(s)); } catch {} if ($('#actType').value === 'wish') wishTags(); }; });
}
function wexShow() { try { return { wish: true, exp: false, ...JSON.parse(localStorage.getItem('ca.wexShow') || '{}') }; } catch { return { wish: true, exp: false }; } }
function expendableHtml() {
  const mine = (actWallet().holdings || []).filter(h => h.units > 0 && !h.obligation), marked = expendableSet();
  const groups = [...new Set([...mine.filter(h => marked.has(h.id)).map(h => groupOfDef(h.def)), ...(S.expOpen || [])])];
  const allGroups = [...new Set(mine.map(h => groupOfDef(h.def)))].sort();
  const row = (g) => { const inG = mine.filter(h => groupOfDef(h.def) === g), free = inG.filter(h => !marked.has(h.id));
    return `<div class="wgroup" data-xgroup="${esc(g)}"><span class="wglabel">${esc(g)}</span>
      ${inG.filter(h => marked.has(h.id)).map(h => `<span class="wtag xp" title="expendable: the 1.7B offers it first">${esc(h.name || defName(h.def))} ×${h.units}<button type="button" class="x" data-xdel="${esc(h.id)}" title="not expendable">×</button></span>`).join('')}
      ${free.length ? `<span class="wadd"><button type="button" class="wplus" data-xplus title="mark one of my ${esc(g)} vouchers expendable">＋</button><span class="wpop hidden"><input data-xfind placeholder="type to filter my ${esc(g)}…" autocomplete="off"><span class="wlist">${free.map(h => `<button type="button" class="witem" data-xpick="${esc(h.id)}" data-xname="${esc(String(h.name || defName(h.def)).toLowerCase())}">${esc(h.name || defName(h.def))} ×${h.units}</button>`).join('')}</span></span></span>` : ''}</div>`; };
  return `<div class="wide exptags"><h4 class="wsec">Expendable list <span class="muted small">— my vouchers I can spare; the 1.7B proposes them first (kept on this device, nothing to sign)</span></h4>
      ${groups.map(row).join('') || '<div class="muted small">nothing marked yet — pick a group below, or ⇄ on a voucher</div>'}
      ${allGroups.some(g => !groups.includes(g)) ? `<div class="wgroup"><span class="wglabel muted">another group</span><select id="expGroup"><option value="">＋ a group…</option>${allGroups.filter(g => !groups.includes(g)).map(g => `<option>${esc(g)}</option>`).join('')}</select></div>` : ''}
    </div>`;
}
function wireExpendable() {
  const box = $('#actFields .exptags');
  if (!box) return;
  const redraw = () => { const old = $('#actFields .exptags'); old.outerHTML = expendableHtml(); $('#actFields .exptags').classList.toggle('hidden', !wexShow().exp); wireExpendable(); };
  const set = (id, on) => { if (expendableSet().has(id) !== on) toggleExpendable(id); };
  box.addEventListener('click', (ev) => { const del = ev.target.closest('[data-xdel]'); if (del) { set(del.dataset.xdel, false); redraw(); } });
  $$('.wadd', box).forEach(w => {
    const pop = $('.wpop', w), find = $('[data-xfind]', w);
    $('[data-xplus]', w).onclick = () => { $$('.wpop', box).forEach(p => p !== pop && p.classList.add('hidden')); pop.classList.toggle('hidden'); if (!pop.classList.contains('hidden')) find.focus(); };
    find.oninput = () => { const q = find.value.trim().toLowerCase(); $$('.witem', w).forEach(b => b.classList.toggle('hidden', !!q && !b.dataset.xname.includes(q))); };
    find.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); const b = $$('.witem', w).find(x => !x.classList.contains('hidden')); if (b) { set(b.dataset.xpick, true); redraw(); } } else if (ev.key === 'Escape') pop.classList.add('hidden'); };
    $$('.witem', w).forEach(b => { b.onclick = () => { set(b.dataset.xpick, true); redraw(); }; });
  });
  const gsel = $('#expGroup', box);
  if (gsel) gsel.onchange = () => { const g = gsel.value; if (!g) return; S.expOpen = [...new Set([...(S.expOpen || []), g])]; redraw(); $(`[data-xgroup="${CSS.escape(g)}"] [data-xplus]`)?.click(); };
}
async function wishSign(out) {
  const staged = S.wishStage || [];
  if (!staged.length) { out.className = 'small err'; out.textContent = '＋ add an item first'; return; }
  out.className = 'small muted'; out.textContent = `signing ${staged.length}…`;
  const bad = [];
  for (const x of staged) {
    try { const r = await post('act', { type: 'wish', body: x }); if (r.applied === false) bad.push(`${defName(x.def.id)}: ${r.why}`); } catch (e) { bad.push(`${defName(x.def.id)}: ${/Failed to fetch|NetworkError|Load failed/.test(e.message) ? 'the node does not answer (is it running? restarted?)' : e.message}`); }
  }
  S.wishStage = [];
  out.className = bad.length ? 'small err' : 'small ok';
  out.textContent = bad.length ? bad.join(' · ') : `${staged.length} wish${staged.length === 1 ? '' : 'es'} appended`;
  if (!bad.length) { toast(`${staged.map(x => `${esc(defName(x.def.id))} ×${x.units}`).join(', ')} wished successfully — appended (${staged.length})`); if ($('#actDialog').open) $('#actDialog').close(); }
  await refresh();
  if ($('#actType').value === 'wish') drawFields('wish');
}
function packScanner() {
  $('#actFields').innerHTML = `<div class="wide scanbox">
      <div class="row"><button type="button" id="pkCam">${canScan() ? '📷 Stop camera' : '📷 no camera scanner in this browser'}</button> <span class="muted small">point it at the customer's pack QR</span></div>
      <video id="pkVideo" class="hidden" playsinline muted></video>
      <div id="pkOut" class="small"></div>
      <details class="small"><summary>no camera? paste the QR text of the pack</summary><textarea id="pkText" rows="2" placeholder="cryptoanarchy:swap:{…} · cryptoanarchy:pickup:{…}"></textarea> <button type="button" id="pkCheck" class="small">Check</button></details>
    </div>`;
  const out = $('#pkOut'), btn = $('#pkCam');
  const run = async () => {
    S.camStop?.(); btn.textContent = '📷 Stop camera';
    S.camStop = await startCamera($('#pkVideo'), /^cryptoanarchy:(swap|pickup):/, (t) => { S.camStop = null; btn.textContent = '📷 Scan the next pack'; stationScan(t, false, out); },
      (e) => { S.camStop = null; btn.textContent = '📷 Scan'; out.innerHTML = `<span class="err">camera: ${esc(e.message)}</span>`; });
  };
  btn.onclick = () => { if (!canScan()) return; if (S.camStop) { S.camStop(); S.camStop = null; btn.textContent = '📷 Scan'; } else run(); };
  $('#pkCheck').onclick = () => stationScan($('#pkText').value, false, out);
  if (canScan()) run();
}
function receiveScanner() {
  const by = $('#actFields').innerHTML;
  $('#actFields').innerHTML = `<div class="wide scanbox">
      <div class="row"><button type="button" id="rcvCam">${canScan() ? '📷 Stop camera' : '📷 no camera scanner in this browser'}</button> <span class="muted small">point it at the delivery QR on the parcel</span></div>
      <video id="rcvVideo" class="hidden" playsinline muted></video>
      <div id="rcvOut" class="small"></div>
      <details class="small"><summary>no camera? paste the QR text</summary><textarea id="rcvText" rows="2" placeholder="cryptoanarchy:delivery:{…}"></textarea> <button type="button" id="rcvCheck" class="small">Check</button></details>
    </div>
    <details class="wide byhand"><summary class="small">or update a delivery by hand</summary><div class="fields">${by}</div></details>`;
  const out = $('#rcvOut'), video = $('#rcvVideo'), btn = $('#rcvCam');
  // Sign & append is off until the parcel's QR is read (user 2026-12-10: it suggested a delivery, then "already picked up")
  const submit = $('#actForm [type=submit]');
  if (submit) submit.disabled = true;
  $('#actFields details.byhand').addEventListener('toggle', (ev) => { if (ev.target.open && submit) submit.disabled = false; });
  const fill = async (text) => {
    await courierScan(text, undefined, out, { buttons: false });
    const r = S.lastCourierScan, c = r?.card, st = r?.delivery?.status || r?.ledger?.status;
    if (!c || !r.ok || !['owed', 'late', 'picked_up'].includes(st)) return;
    const dsel = $('#actFields [name=delivery]'), ssel = $('#actFields [name=status]');
    if (dsel) { if (![...dsel.options].some(o => o.value === c.delivery)) dsel.insertAdjacentHTML('beforeend', `<option value="${esc(c.delivery)}">${esc(c.name)} ×${c.units}</option>`); dsel.value = c.delivery; }
    if (ssel) ssel.value = st === 'picked_up' ? 'delivered' : 'picked_up';
    if (submit) submit.disabled = false;
    out.insertAdjacentHTML('beforeend', ` <span class="muted">→ Sign &amp; append marks it <b>${st === 'picked_up' ? 'delivered' : 'picked up'}</b></span>`);
  };
  const got = (text) => { S.camStop = null; btn.textContent = '📷 Scan again'; fill(text); };
  const run = async () => {
    S.camStop?.(); btn.textContent = '📷 Stop camera';
    S.camStop = await startCamera(video, /^cryptoanarchy:delivery:/, got, (e) => { S.camStop = null; btn.textContent = '📷 Scan'; out.innerHTML = `<span class="err">camera: ${esc(e.message)}</span>`; });
  };
  btn.onclick = () => { if (!canScan()) return; if (S.camStop) { S.camStop(); S.camStop = null; btn.textContent = '📷 Scan'; } else run(); };
  $('#rcvCheck').onclick = () => fill($('#rcvText').value);
  if (canScan()) run();
}

async function prefill(type, values) {
  if (STATIC) { roNote(); return; }
  // the form is built with the wallet (my vouchers fill its selects): build it first, quietly, when not yet
  if (!$('#actType').dataset.ready) {
    if (loaded.wallet) { S.pendingPrefill = [type, values]; return; }
    loaded.wallet = true; S.pendingPrefill = [type, values]; await renderWallet(); return;
  }
  // a button elsewhere opens the act in a modal over the tab I am on — no redirect (user 2026-12-09); closing it puts the
  // form back in its tab
  const home = homeOf(type) || 'wallet', dlg = $('#actDialog');
  mountActs(home, type, $('#actDialogBody'));
  if (!dlg.open) dlg.showModal();
  const sel = $('#actType');
  sel.value = type;
  drawFields(type);
  for (const [k, v] of Object.entries(values)) {
    const box = $(`#actFields [data-rows="${k}"]`);
    if (box && Array.isArray(v)) { $('.rowbox', box).innerHTML = ''; v.forEach(x => addRow($('.rowbox', box), box.dataset.kind, x)); continue; }
    const el = $(`#actFields [name="${k}"]`);
    if (!el) continue;
    if (el.tagName === 'SELECT' && v && ![...el.options].some(o => o.value === v)) el.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(String(v).slice(0, 14))}…</option>`);
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
  }
  drawFairness();
}
// the act modal closed: the form goes back to the tab I am on
function actDialogClosed() { S.camStop?.(); S.camStop = null; const t = (location.hash || '#wallet').slice(1); mountActs(ACT_HOMES[t] ? t : 'wallet'); }

async function refresh() {
  [S.me, S.state] = await Promise.all([api('me'), api('state')]);
  S.marketValue = new Map((S.state.market || []).map(m => [m.id, m.value]));
  for (const k of Object.keys(loaded)) loaded[k] = false;
  loaded.wallet = true;
  drawWallet($('#viewAs').value || null);
}

// =============================================================================================== market
// For my vouchers (user 2026-12-09: "most of the time I lack what it wants"): what I can take now; for the offers I
// cannot take, one of my vouchers offered to that seller instead, worth at least what I get (fair for them: the demo
// people answer it at once); gifts; and my vouchers nobody asks for.
function drawForMine(m, { takeV, isGift, lacks }) {
  const me = S.actAs || S.me.id;
  const unit = (h) => h.value || valueOf(h.def) || 0;
  const mineV = (actWallet().holdings || []).map(h => ({ ...h, units: Math.max(0, freeUnits(h)) })).filter(h => h.units > 0 && !h.obligation && h.gsp !== 'promise' && (h.gsp !== 'good' || h.minted) && unit(h) > 0);
  const forMe = (o) => o.seller !== me && (!o.to || o.to === me) && o.units_left > 0;
  const gets = (o) => `${esc(o.title || defName(o.def))} ×${o.per || 1} ${takeV(o) > 0 ? glb(takeV(o) * (o.per || 1)) : '<small class="gl">(no gL yet)</small>'} <span class="muted small">from ${esc(o.seller_name)}${o.to === me ? ' — <b>to me</b>' : ''}</span>`;
  const wished = new Set([...(m.wishes || []).filter(w => w.who === me).map(w => w.def), ...(actWallet().wishes || []).map(w => w.def)]);
  const exp = expendableSet(), expDefs = new Set(mineV.filter(h => exp.has(h.id)).map(h => h.def));
  const isWish = (o) => wished.has(o.def), paysExp = (o) => (o.want || []).some(x => expDefs.has(x.def));
  const tags = (wish, xp) => `${wish ? '<span class="flag fresh">my wish</span> ' : ''}${xp ? '<span class="flag xp">my expendable</span> ' : ''}`;
  // an offer made to me by name comes first (it may have no gL yet: a gateway resource — it would sort out of sight)
  const toMe = (o) => (o.to === me ? 1 : 0);
  const takeNow = m.offers.filter(o => forMe(o) && !isGift(o) && o.want && !lacks(o)).sort((a, b) => (toMe(b) - toMe(a)) || (isWish(b) - isWish(a)) || (paysExp(b) - paysExp(a)) || takeV(b) - takeV(a));
  const counter = (o) => {
    const k = o.per || 1, V = takeV(o) * k;
    let best = null;
    for (const h of mineV) {
      if (h.def === o.def) continue;
      const n = Math.max(1, Math.ceil(V / unit(h) - 1e-9));
      if (n > h.units) continue;
      const over = (n * unit(h)) / V, xp = exp.has(h.id);
      if (!best || (xp && !best.xp && over <= 1.6) || (xp === best.xp && over < best.over)) best = { h, n, k, over, xp };
    }
    return best;
  };
  const lacking = m.offers.filter(o => forMe(o) && !isGift(o) && o.want && lacks(o))
    .map(o => ({ o, c: counter(o) })).filter(x => x.c && x.c.over <= 1.6)
    .sort((a, b) => (isWish(b.o) - isWish(a.o)) || (!!b.c.xp - !!a.c.xp) || (a.o.at < b.o.at ? 1 : -1)).slice(0, 12);
  const gifts = m.offers.filter(o => forMe(o) && isGift(o)).sort((a, b) => isWish(b) - isWish(a)).slice(0, 6);
  const asked = new Set(m.offers.flatMap(o => (o.want || []).map(x => x.def)));
  const idle = mineV.filter(h => !asked.has(h.def)).sort((a, b) => exp.has(b.id) - exp.has(a.id));
  S.counters = new Map(lacking.map(x => [x.o.id, x]));
  const row = (html) => `<div class="trade">${html}</div>`;
  // its parts toggled on and off, all of them at once if I like (user 2026-12-14: "add buttons: Take Now, Offer mine
  // instead and Gifts (make them all toggable: so I can see them all)"); the choice is kept
  // … and Unwanted: what nobody asks for (user 2026-12-15: "add a toggable button Unwanted that should show this Nobody asks for these")
  const FM = [['take', 'Take now', takeNow.length], ['counter', 'Offer mine instead', lacking.length], ['gifts', 'Gifts', gifts.length], ['idle', 'Unwanted', idle.length]];
  const fmOn = fmShow();
  const part = (k, html) => `<div class="fmpart${fmOn[k] ? '' : ' hidden'}" data-fmpart="${k}">${html}</div>`;
  $('#forMine').innerHTML = (!mineV.length ? '<div class="empty">no vouchers to barter yet — register what you make, do or give (Wallet → gsp_register)</div>' : '')
    + `<div class="chips fmtoggles">${FM.map(([k, label, n]) => `<button type="button" class="chip pick${fmOn[k] ? ' on' : ''}" data-fm="${k}" aria-pressed="${fmOn[k]}">${label} <span class="muted small">${n}</span></button>`).join(' ')}</div>`
    + part('take', `<h4>Take now <span class="muted small">(${takeNow.length}: they want what I hold)</span></h4>`
    + (takeNow.length ? `<div class="scroll short">${takeNow.slice(0, 30).map(o => row(`${tags(isWish(o), paysExp(o))}<span>I give ${o.want.map(x => `${x.units}× ${esc(defName(x.def))}`).join(' + ')}</span> <span class="muted">→</span> <span>I get ${gets(o)}</span> <button class="small" data-take="${esc(o.id)}">take</button>`)).join('')}</div>`
      : '<div class="muted small">nobody asks for what I hold right now — offer mine instead</div>'))
    + part('counter', `<h4>I lack what it wants — offer mine instead <span class="muted small">(to that seller, worth at least what I get${S.demo ? '; the demo person answers at once' : ''})</span></h4>`
    + (lacking.length ? lacking.map(({ o, c }) => row(`${tags(isWish(o), c.xp)}<span>I get ${gets(o)}</span> <span class="muted small">(it wants ${esc(lacks(o))})</span> <span class="muted">⇄</span> <span>I offer ${c.n}× ${esc(c.h.name || defName(c.h.def))} ${glb(unit(c.h) * c.n)}</span> <button class="small" data-counter="${esc(o.id)}">offer mine</button>`)).join('')
      : '<div class="muted small">no counter-offer fits what I hold</div>'))
    + part('gifts', `<h4>Gifts <span class="muted small">(nothing wanted back)</span></h4>${gifts.length ? gifts.map(o => row(`${tags(isWish(o), false)}<span>I get ${gets(o)}</span> <button class="small" data-take="${esc(o.id)}">take</button>`)).join('') : '<div class="muted small">no gifts for me right now</div>'}`)
    + part('idle', `<h4>Nobody asks for these <span class="muted small">— offer them, or find a ring at the <a href="#barter">Station</a></span></h4>${idle.length ? `<div class="small">${idle.map(h => `${tags(false, exp.has(h.id))}${esc(h.name || defName(h.def))} ×${h.units} <button class="small" data-sell="${esc(h.id)}">offer</button>`).join(' · ')}</div>` : '<div class="muted small">every voucher I hold is asked for by someone</div>'}`);
}
// My Offers' toggles (Suggestions, Make an offer, My open offers): each on or off, all at once if I like; the choice is kept
function moShow() { try { return { sug: true, make: true, open: true, ...JSON.parse(localStorage.getItem('ca.myoffers') || '{}') }; } catch { return { sug: true, make: true, open: true }; } }
// (drawn here, not in index.html: a page attribute named as a click action would take every click inside it)
// Make an offer last, the bottom section (user 2026-12-15)
const MO = [['sug', 'Suggestions'], ['open', 'My open offers'], ['make', 'Make an offer']];
function moApply() {
  const s = moShow(), n = S.moN || {};
  $('#moToggles').innerHTML = MO.map(([k, label]) => `<button type="button" class="chip pick${s[k] ? ' on' : ''}" data-mo="${k}" aria-pressed="${!!s[k]}">${label}${n[k] !== undefined ? ` <span class="muted small">${n[k]}</span>` : ''}</button>`).join(' ');
  for (const p of $$('[data-mopart]')) p.classList.toggle('hidden', !s[p.dataset.mopart]);
}
onData('mo', b => {
  const s = moShow();
  s[b.dataset.mo] = !s[b.dataset.mo];
  try { localStorage.setItem('ca.myoffers', JSON.stringify(s)); } catch { /* no storage */ }
  moApply();
});
function fmShow() { try { return { take: true, counter: true, gifts: true, idle: true, ...JSON.parse(localStorage.getItem('ca.formine') || '{}') }; } catch { return { take: true, counter: true, gifts: true, idle: true }; } }
onData('fm', b => {
  const s = fmShow(), k = b.dataset.fm;
  s[k] = !s[k];
  try { localStorage.setItem('ca.formine', JSON.stringify(s)); } catch { /* no storage */ }
  b.classList.toggle('on', s[k]); b.setAttribute('aria-pressed', String(s[k]));
  $(`#forMine [data-fmpart="${k}"]`)?.classList.toggle('hidden', !s[k]);
});
onData('counter', b => {
  const x = S.counters?.get(b.dataset.counter);
  if (!x) return;
  const { o, c } = x, d = S.catalog.find(d => d.id === o.def);
  prefill('offer', { holding: c.h.id, units: c.n, per: c.n, want: [{ def: d ? { repo: d.repo, id: d.id } : o.def, units: c.k }], to: o.seller, days: 7 });
});

async function renderMarket() {
  const m = await api('market');
  const values = new Map(m.values.map(v => [v.id, v]));
  for (const v of m.values) S.marketValue.set(v.id, v.value);
  const hist = new Map((S.state.market || []).map(x => [x.id, x.history]));
  const B = isBarter();
  // barter measure per unit taken: what the offer gives vs what it wants, both in gL
  const takeV = (o) => o.value ?? valueOf(o.def) ?? o.price;
  const wantV = (o) => (o.want || []).reduce((a, x) => a + (valueOf(x.def) || 0) * x.units, 0);
  const isGift = (o) => o.gift || (!o.want && o.price === 0);
  const greedy = (o) => !!o.want && wantV(o) > 1.15 * takeV(o);
  // what the acting wallet is missing to take one bundle of an offer ('' = it can)
  const have = new Map(); for (const h of actWallet().holdings || []) have.set(h.def, (have.get(h.def) || 0) + Math.max(0, freeUnits(h)));
  const lacks = (o) => (o.want || []).filter(x => (have.get(x.def) || 0) < x.units).map(x => `${x.units - (have.get(x.def) || 0)}× ${defName(x.def)}`).join(', ');
  const takeOffer = (o) => {
    const mine = (actWallet().holdings || []).map(h => ({ ...h, units: Math.max(0, freeUnits(h)) })).filter(h => h.units > 0), give = [];
    for (const x of o.want || []) { let n = x.units; for (const h of mine.filter(h => h.def === x.def)) { if (n <= 0) break; const u = Math.min(n, h.units); give.push({ holding: h.id, units: u }); n -= u; } if (n > 0) give.push({ holding: '', units: n }); }
    prefill('accept', { offer: o.id, units: 1, give });
  };
  onData('take', b => takeOffer(m.offers.find(x => x.id === b.dataset.take)));
  // an offer whose wanted vouchers I lack: find them first (user 2026-12-15: "instead of take … find wanted. It will open a
  // Make an Offer modal with wanted item/s … So I may participate this way"): my offer asks for what I am missing
  onData('findwant', b => {
    const o = m.offers.find(x => x.id === b.dataset.findwant);
    if (!o) return;
    const want = (o.want || []).map(x => ({ x, n: x.units - (have.get(x.def) || 0) })).filter(w => w.n > 0)
      .map(({ x, n }) => { const d = S.catalog.find(d => d.id === x.def); return { def: d ? { repo: d.repo, id: d.id } : x.def, units: n }; });
    prefill('offer', { holding: '', want, days: 7 });
  });
  // first: what my vouchers can get (user 2026-12-09: "the market first, to see what I can give for my vouchers")
  if (B) drawForMine(m, { takeV, isGift, lacks });
  else $('#forMine').innerHTML = '<div class="muted small">in the golden Lion layer every offer is bought with gL: see the whole market below</div>';
  $('#onlySpecLabel').lastChild.textContent = B ? ' only lopsided barters (wants > 115 % of what it gives)' : ' only above value +10 %';
  const draw = () => {
    const spec = $('#onlySpec').checked;
    let rows = [...m.offers];
    if (spec) rows = rows.filter(o => (B ? greedy(o) : o.value && o.price > o.value * 1.1));
    rows.sort((a, b) => (a.at < b.at ? 1 : -1));
    $('#offerCount').textContent = `${rows.length} of ${m.offers.length} open offers${rows.length > 400 ? ' (newest 400 shown)' : ''}`;
    if (B) {
      $('#offers').innerHTML = table([
        { h: 'offer', f: o => `<a class="trace" data-tree="${esc(o.holding)}">${esc(o.title || defName(o.def))}</a> ×${o.units_left} ${glb(takeV(o))}<span class="muted small"> per unit</span>${o.made_of || o.project ? ` <button class="small chain" data-tree="${esc(o.holding)}" title="its supply chain: hops, value added, time graph">${o.made_of ? `made of ${o.made_of}` : 'project chain'}</button>` : ''}` },
        { h: 'in exchange', f: o => (isGift(o) ? '<span class="flag passed">gift</span>'
          : `⇄ wants ${o.want.map(x => `${esc(defName(x.def))} ×${x.units}`).join(' + ')} <small class="gl">(≈ ${nf.format(takeV(o) / 100)} ⇄ ≈ ${nf.format(wantV(o) / 100)} gL)</small>${greedy(o) ? ' <span class="flag red" title="asks more than 115 % of what it gives — raises the greedy Param">greedy</span>' : ''}`) },
        { h: 'from', f: o => `${esc(o.seller_name)} <span class="muted small">${esc(o.loc?.region || '')}</span>` },
        { h: 'expires', f: o => day(o.expires_at) },
        { h: '', f: o => { const miss = isGift(o) ? '' : lacks(o); return o.seller === (S.actAs || S.me.id) ? '<span class="muted small">mine</span>'
          : miss ? `<button type="button" class="small" data-findwant="${esc(o.id)}" title="I lack ${esc(miss)}: make an offer that asks for it, then take this one">find wanted</button><div class="muted small">I lack ${esc(miss)}</div>`
          : `<button class="small" data-take="${esc(o.id)}" title="take it: the form is filled with what you give">take</button>`; } },
      ], rows.slice(0, 400), 'no open offers', { group: o => groupOfDef(o.def), key: 'offers-barter' });
      return;
    }
    $('#offers').innerHTML = table([
      { h: 'item', f: o => `${esc(o.title || o.def)}${o.want ? ` <span class="flag fresh" title="barter">+ ${o.want.map(x => `${x.units}× ${esc(defName(x.def))}`).join(', ')}</span>` : ''}` },
      { h: 'seller', f: o => `${esc(o.seller_name)} <span class="muted small">${esc(o.loc?.region || '')}</span>` },
      { h: 'units', n: 1, f: o => o.units_left },
      { h: 'price', n: 1, f: o => gl(o.price) },
      { h: 'vs value', n: 1, f: o => {
        if (!o.value) return '—';
        const pct = Math.round((o.price / o.value - 1) * 100);
        return `<span class="${pct > 10 ? 'err' : 'muted'}" title="${pct > 10 ? 'speculation: the seller pays 50 % of the excess to the pool' : 'within tolerance'}">${pct > 0 ? '+' : ''}${pct} %</span>`;
      } },
      { h: 'expires', f: o => day(o.expires_at) },
      { h: '', f: o => `<button class="small" data-buy="${esc(o.id)}">buy</button>` },
    ], rows.slice(0, 400), 'no open offers', { group: o => groupOfDef(o.def), key: 'offers-lions' });
    onData('buy', b => prefill('accept', { offer: b.dataset.buy, units: 1 }));
  };
  $('#onlySpec').onchange = draw;
  // the whole market is optional: its 400-row table is drawn when it is opened
  let drawn = false;
  const all = $('#marketAll');
  all.ontoggle = () => { if (all.open && !drawn) { drawn = true; draw(); } };
  if (all.open) { drawn = true; draw(); }
  const catName = new Map(S.catalog.map(d => [d.id, d]));
  $('#values').innerHTML = table([
    { h: 'item', f: v => `${esc(catName.get(v.id)?.name || v.id)} <span class="muted small">${esc(v.gsp)}</span>` },
    { h: B ? 'measure' : 'value', n: 1, f: v => (B ? glb(v.value) : gl(v.value)) },
    { h: 'ref', n: 1, f: v => (B ? glb(catName.get(v.id)?.ref_value) : gl(catName.get(v.id)?.ref_value)) },
    { h: 'trend', f: v => spark((hist.get(v.id) || []).map(h => h.value).concat(v.value)) },
  ], [...values.values()].sort((a, b) => a.id.localeCompare(b.id)), 'no market values', { group: v => groupOfDef(v.id) });
  $('#wishes').innerHTML = table([
    { h: 'who', f: w => esc(w.who_name) },
    { h: 'wants', f: w => esc(catName.get(w.def)?.name || w.def) },
    { h: 'units', n: 1, f: w => w.units },
    { h: B ? 'worth at most' : 'max price', n: 1, f: w => (w.max_price ? (B ? glb(w.max_price) : gl(w.max_price)) : '—') },
    { h: 'since', f: w => day(w.at) },
  ], m.wishes.sort((a, b) => (a.at < b.at ? 1 : -1)), 'no wishes', { group: w => groupOfDef(w.def) });
}

function spark(vals) {
  if (vals.length < 2) return '';
  const w = 90, h = 20, lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * (w - 4) + 2},${h - 3 - ((v - lo) / span) * (h - 6)}`).join(' ');
  const up = vals.at(-1) >= vals[0];
  return `<svg width="${w}" height="${h}" role="img" aria-label="value from ${gl(vals[0])} to ${gl(vals.at(-1))}"><title>${vals.map(gl).join(' → ')}</title><polyline points="${pts}" fill="none" stroke="${up ? '#3987e5' : '#d95926'}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

// =============================================================================================== barter rings
// Rings and packed deals as compact lists (user 2026-12-12: "move the package deals before the Rings and sort them in a
// manner of your ability to join them. Add filter and sorts to the rings and make them more compact as list"): one row a
// ring — can I join it, who, what goes around, the balance, km — sortable by any header, 🔍 per column, the circle folded
const joinOf = (r) => {
  const me = S.actAs || S.me.id, hs = new Map((actWallet().holdings || []).map(h => [h.id, h]));
  if (!r.parties.includes(me)) return { n: 0, t: 'between others' };
  if (r.signed?.includes(me)) return { n: 1, t: 'signed by me' };
  const lack = r.legs.filter(l => l.from === me && (!hs.get(l.holding) || freeUnits(hs.get(l.holding)) < l.units));
  return lack.length ? { n: 2, t: `I lack ${lack.map(l => `${defName(l.def)} ×${l.units}`).join(', ')}` } : { n: 3, t: r.signed ? 'waits for my signature' : 'I can join' };
};
const JOIN_FLAG = ['', 'passed', 'yellow', 'fresh'];
// a suggestion already posted (the same legs as an open ring) shows "proposed", not Propose again (user 2026-12-12)
const legsKey = (r) => r.legs.map(l => `${l.from}>${l.to}:${l.holding}×${l.units}`).sort().join('|');
S.proposedRings = S.proposedRings || new Set();
/** Propose = post the ring and sign it as me at once (user 2026-12-12: one step); the button turns into "proposed". */
async function proposeRing(body, btn, out, loc, { direct = false } = {}) {
  if (btn.disabled) return;
  const st = nearestStation();   // "via Station": the goods are brought to one Station, picked up with a QR
  if (st && !direct && body.station === undefined) body = { ...body, station: st.id };
  btn.disabled = true; btn.textContent = 'proposing…';
  const r = await submitAct('ring', body, undefined, out, loc);
  if (!r || r.applied === false) { btn.disabled = false; btn.textContent = 'propose'; return; }
  S.proposedRings.add(legsKey(body));
  const s = await submitAct('ring_sign', { ring: r.event._hash }, r.event._hash, out);
  btn.outerHTML = `<span class="flag passed">proposed${s && s.applied !== false ? ' · signed by me' : ''}</span>`;
  if (s && s.applied !== false) { out.className = 'small ok'; out.textContent = `proposed and signed ${String(r.event._hash).slice(0, 12)} — it waits for the others' signatures (Open rings)`; }
}
function ringRows(list, kind, empty, key) {
  const rows = list.map((r, i) => ({ r, i, j: joinOf(r) })).sort((a, b) => b.j.n - a.j.n || (a.r.imbalance ?? 0) - (b.r.imbalance ?? 0));
  return table([
    { h: 'join?', s: x => -x.j.n, f: x => `<span class="flag ${JOIN_FLAG[x.j.n]}">${esc(x.j.t)}</span>` },
    { h: 'who', f: x => x.r.parties.map(p => esc(nameOf(p))).join(' · ') },
    { h: 'what goes around', f: x => `<details class="ringfold"><summary class="small">${x.r.legs.map(l => `${esc(nameOf(l.from))} → ${esc(defName(l.def))} ×${l.units}`).join(' · ')}</summary>${ringSvg({ ...x.r, names: x.r.parties.map(nameOf) })}${legsList(x.r.legs)}</details>` },
    { h: 'balance', n: 1, s: x => x.r.imbalance ?? 0, f: x => (x.r.imbalance == null ? `<span class="small">${x.r.signed.length}/${x.r.parties.length} signed</span>` : `<span class="flag ${x.r.fair ? 'passed' : 'yellow'}" title="worst party: |gives − gets| / max">${x.r.fair ? 'fair' : 'uneven'} · ${Math.round(x.r.imbalance * 1000) / 10} %</span>`) },
    { h: kind === 'open' ? 'expires' : 'km', n: kind !== 'open', s: x => (kind === 'open' ? x.r.expires_at : x.r.km ?? 1e9), f: x => (kind === 'open' ? day(x.r.expires_at) : x.r.km ?? '—') },
    { h: '', f: x => (kind === 'open' ? (x.j.n === 3 ? `<button class="small" data-sign="${esc(x.r.id)}">sign</button> <span class="small"></span>` : `<span class="muted small">waiting for ${x.r.parties.filter(p => !x.r.signed.includes(p)).map(p => esc(nameOf(p))).join(', ') || '—'}</span>${x.j.n === 0 ? ` <button class="small" data-rext="${kind}:${x.i}" title="join it as one more party: what I want from them, what I give">extend</button>` : ''}`)
      : x.j.n === 0 && (kind === 'propose' || kind === 'pack') ? `<button class="small" data-rext="${kind}:${x.i}" title="join it as one more party: what I want from them, what I give">extend</button>`
      : S.proposedRings.has(legsKey(x.r)) ? '<span class="flag passed">proposed</span>' : `<button class="small" data-${kind}="${x.i}">propose</button> <span class="small"></span>`) },
  ], rows, empty, { key, searchMin: 4 });
}

async function renderBarter() {
  const sel = $('#ringFor');
  const persons = [...S.map.persons].sort((a, b) => a.name.localeCompare(b.name));
  if (!sel.options.length) {
    sel.innerHTML = `<option value="">everyone</option><option value="${esc(S.me.id)}">me (${esc(S.me.profile?.display_name || S.me.profile?.handle || S.me.id.slice(0, 10))})</option>` + persons.filter(p => p.id !== S.me.id).map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.region || '')}</option>`).join('');
    const viewed = $('#viewAs')?.value;
    if (viewed) sel.value = viewed;
    sel.onchange = drawBarter; $('#ringFair').onchange = drawBarter; $('#ringKm').onchange = drawBarter; $('#ringJoin').onchange = drawBarter;
  }
  await drawBarter();
}

async function drawBarter() {
  const forId = $('#ringFor').value;
  const maxKm = Number($('#ringKm').value) || '';
  const d = await api(`barter?limit=20${forId ? `&for=${encodeURIComponent(forId)}` : ''}${maxKm ? `&maxKm=${maxKm}` : ''}`);
  const onlyFair = $('#ringFair').checked, show = $('#ringJoin').value;
  const keep = (r) => (!onlyFair || r.fair) && (!show || (show === 'join' ? joinOf(r).n === 3 : joinOf(r).n > 0));
  for (const r of d.open) S.proposedRings.add(legsKey(r));   // what is posted already, by anyone
  const rings = d.rings.filter(keep), packs = (d.packs || []).filter(keep);
  $('#ringCount').textContent = `${packs.length} of ${(d.packs || []).length} packed deals · ${rings.length} of ${d.rings.length} suggested rings · ${d.open.length} open · settlement ${d.settlement}`;
  $('#packCount').textContent = `${packs.filter(r => joinOf(r).n === 3).length} I can join`;
  $('#packs').innerHTML = ringRows(packs, 'pack', "no packed deal found — a pack closes when people wish for several of each other's vouchers", 'packs');
  $('#rings').innerHTML = ringRows(rings, 'propose', `no ${onlyFair ? 'fair ' : ''}ring found — rings close among wishes (add wishes) and vouchers that other people wish for`, 'rings');
  onData('propose', b => proposeRing(rings[Number(b.dataset.propose)].body, b, b.nextElementSibling));
  onData('pack', b => proposeRing(packs[Number(b.dataset.pack)].body, b, b.nextElementSibling));
  S.extLists = { propose: rings, pack: packs, open: d.open };
  // open rings first: what each waits for, and the one who closes it gets the trade rating bonus
  const meId = S.actAs || S.me.id, mine = (def) => (actWallet().holdings || []).filter(h => h.def === def && freeUnits(h) > 0).sort((a, b) => freeUnits(b) - freeUnits(a))[0];
  const chainHtml = (c, i) => {
    const have = mine(c.missing.give.def);
    return `<div class="ringchain"><div class="small">${c.offers.map(o => `<span class="rc"><b>${esc(o.name)}</b> gives ${esc(defName(o.def))} ×${o.units} <span class="muted">· wants ${esc(defName(o.want.def))} ×${o.want.units}</span></span>`).join('<span class="pfa">→</span>')}
      <span class="pfa">→</span><span class="rc missing">? gives <b>${esc(defName(c.missing.give.def))} ×${c.missing.give.units}</b> · wants <b>${esc(defName(c.missing.want.def))}</b></span></div>
      <div class="row small">${c.offers.some(o => o.seller === meId) ? '<span class="muted">I am in it — waiting for the one who closes it</span>'
        : `<button type="button" class="small" data-rclose="${i}" ${have ? '' : 'title="I hold none of it: offer something else, or get it first"'}>I close it${have ? '' : ' (I hold none)'}</button> <span class="muted">the closer gets the trade rating bonus</span>`}</div></div>`;
  };
  const closedHtml = (d.closed || []).length ? `<h4>Closed lately</h4><div class="small">${d.closed.map(r => `<div>${day(r.done_at)} ${r.names.map(esc).join(' · ')} — closed by <b>${esc(r.closer_name)}</b> (${r.legs.length} legs)</div>`).join('')}</div>` : '';
  $('#ringChains').innerHTML = ((d.chains || []).length ? d.chains.map(chainHtml).join('') : '<div class="empty">no open ring offers — put one of yours in a ring: what I give, and the one thing I want</div>') + closedHtml;
  onData('rclose', b => { const c = d.chains[Number(b.dataset.rclose)], h = mine(c.missing.give.def);
    prefill('offer', { ...(h ? { holding: h.id, units: Math.min(freeUnits(h), c.missing.give.units) } : {}), want: [{ def: S.catalogById.get(c.missing.want.def) ? { repo: S.catalogById.get(c.missing.want.def).repo, id: c.missing.want.def } : c.missing.want.def, units: 1 }], ring: true }); });
  $('#ringNew').onclick = () => prefill('offer', { ring: true });
  if ($('#packNew')) $('#packNew').onclick = () => prefill('pack', {});
  $('#shelfBtn').classList.toggle('hidden', !(d.stations || []).includes(meId));
  $('#shelfBtn').onclick = () => prefill('station_stock', {});
  $('#openRings').innerHTML = ringRows(d.open, 'open', 'no proposed rings waiting for signatures', 'openrings');
  // a packed deal (suggested, or posted and not round) is extended as a packed deal: never into a round deal
  onData('rext', b => { const [k, i] = b.dataset.rext.split(':'), r = S.extLists[k][Number(i)]; openExtend(r, k === 'pack' || (k === 'open' && r && !r.round)); });
  onData('sign', async b => {   // once: then it shows "signed" (user 2026-12-12: no second Sign → "already signed")
    if (b.disabled) return;
    b.disabled = true; b.textContent = 'signing…';
    const r = await submitAct('ring_sign', { ring: b.dataset.sign }, b.dataset.sign, b.nextElementSibling);
    if (r && r.applied !== false) { const fl = b.closest('tr')?.querySelector('td .flag'); if (fl) { fl.className = 'flag passed'; fl.textContent = 'signed by me'; } b.outerHTML = '<span class="flag passed">signed by me</span>'; } else { b.disabled = false; b.textContent = 'sign'; }
  });
}

// Extend a ring between others (user 2026-12-15: "open the modal and extend the ring by putting your I want and I give
// vouchers … multiple people can contract a complex deal with multiple participants that everyone is getting what he
// wants"): POST /api/ring-extend fits the units; Propose & sign posts the bigger ring, the others sign it like any ring.
function openExtend(ring, pack = false) {
  const d = $('#extDialog'), want = $('#extWant'), give = $('#extGive'), out = $('#extOut'), msg = $('#extMsg');
  if (!ring) return;
  $('#extTitle').textContent = pack ? 'Extend the packed deal with me — with ONE of its people (no circles)' : 'Extend the ring with me';
  want.innerHTML = ''; give.innerHTML = ''; out.innerHTML = ''; msg.textContent = ''; $('#extAIOut').innerHTML = ''; $('#extStock').className = 'small extstock';
  $('#extGoBox').innerHTML = '<button id="extGo" type="button" disabled>Propose &amp; sign</button>';   // proposeRing turns it into "proposed"
  const go = $('#extGo');
  $('#extRing').innerHTML = `<b>${ring.parties.map(p => esc(nameOf(p))).join(' · ')}</b> ${legsList(ring.legs)}`;
  const ringLegs = ring.legs.map(({ from, to, holding, units }) => ({ from, to, holding, units }));
  const defRef = (id) => { const c = S.catalogById.get(id); return c ? { repo: c.repo, id: c.id } : id; };
  const addWant = (id) => { const only = want.children.length === 1 && !want.querySelector('[data-r=def]').value; if (only) want.innerHTML = ''; addRow(want, 'wants', { def: defRef(id), units: 1 }); stale(); };
  const setRows = (box, kind, list) => { box.innerHTML = ''; for (const v of list) addRow(box, kind, v); if (!list.length) addRow(box, kind, {}); };
  addRow(want, 'wants', {}); addRow(give, 'gives', {});
  $('#extWantAdd').onclick = () => addRow(want, 'wants', {});
  $('#extGiveAdd').onclick = () => addRow(give, 'gives', {});
  const sts = (S.state?.stations || []).filter(x => x.id !== (S.actAs || S.me.id)), near = nearestStation();
  $('#extStation').innerHTML = sts.map(x => `<option value="${esc(x.id)}">${esc(x.name || nameOf(x.id))}</option>`).join('') + '<option value="">— no station (each hands over directly)</option>';
  $('#extStation').value = near?.id || '';
  const rows = (box, k) => [...box.children].map(r => ({ [k]: r.querySelector(`[data-r=${k}]`).value, units: Math.round(Number(r.querySelector('[data-r=units]').value)) })).filter(x => x[k] && x.units > 0);
  let body = null;
  const stale = () => { body = null; go.disabled = true; $('#extBal').classList.add('hidden'); $('#extProps').innerHTML = ''; $('#extBalOut').innerHTML = ''; };
  // what the others hold beyond the ring: their Expendable lists; nobody lists any → the 1.7B suggests 10 I might need
  const stock = $('#extStock'), tag = (x, from) => `<span class="wtag${x.expendable ? ' xp' : ''}" data-def="${esc(x.def)}" title="${x.expendable ? 'on their Expendable list · ' : ''}${x.units} free · ≈ ${nf.format(x.unit_value / 100)} gL each${from ? ` · ${esc(from)}` : ''}">${x.wish ? '★ ' : ''}${esc(x.name)} ×${x.units}</span>`;
  const wireTags = (el) => el.querySelectorAll('[data-def]').forEach(t => { t.onclick = () => addWant(t.dataset.def); });
  stock.innerHTML = '<span class="muted">what they hold…</span>';
  const suggest = async (btn) => {
    const box = $('#extSuggest');
    try {
      const r = await ask17('ring-draft', { mode: 'suggest', pack, legs: ringLegs, text: $('#extAIText').value.trim(), expendable: [...expendableSet()] }, { out: box, btn, lock: [btn] });
      if (r.error) throw new Error(r.error);
      box.innerHTML = `<span class="muted">${r.source === '1.7b' ? '✨ the 1.7B' : 'by rule'}: ${esc(r.why || '')}${r.llm_error ? ` (1.7B away: ${esc(r.llm_error.slice(0, 50))})` : ''}</span><div class="xs">${r.suggest.map(x => tag(x, (x.from || []).map(nameOf).join(', '))).join(' ')}</div>`;
      wireTags(box);
    } catch (e) { box.className = 'small err'; box.textContent = e.message; }
  };
  const tok = (S.extTok = (S.extTok || 0) + 1);   // a ring opened after this one wins
  post('ring-stock', { legs: ringLegs }).then(st => {
    if (tok !== S.extTok) return;
    const listed = st.parties.filter(p => p.items.some(x => x.expendable));
    stock.innerHTML = (listed.length ? `<div class="muted">their Expendable lists — tap to want it:</div>${listed.map(p => `<div class="xs"><b>${esc(p.name)}</b>: ${p.items.filter(x => x.expendable).map(x => tag(x)).join(' ')}</div>`).join('')}` : '<div class="muted">none of them lists expendable vouchers</div>')
      + `<div class="xs"><button type="button" class="small" id="extSugBtn">✨ 10 I might need (1.7B)</button> <span id="extSuggest" class="small"></span></div>`
      + `<details><summary class="muted">all they hold beyond the ring</summary>${st.parties.map(p => `<div class="xs"><b>${esc(p.name)}</b>: ${p.items.map(x => tag(x)).join(' ') || '<span class="muted">nothing free</span>'}${p.more ? ` <span class="muted">+${p.more} more</span>` : ''}</div>`).join('')}</details>`;
    wireTags(stock);
    $('#extSugBtn').onclick = () => suggest($('#extSugBtn'));
    if (!listed.length) suggest($('#extSugBtn'));
  }).catch(e => { stock.className = 'small err'; stock.textContent = e.message; });
  want.oninput = give.oninput = want.onchange = give.onchange = stale;
  const show = (r) => {
    if (r.problems) { msg.className = 'small err'; msg.textContent = r.problems.join(' · '); out.innerHTML = ''; if (r.problems.some(p => /ONE of its people/.test(p))) $('#extBal').classList.remove('hidden'); return; }   // ✨ balance leaves a want out
    out.innerHTML = `${ringSvg({ ...r, names: r.parties.map(nameOf) })}${legsList(r.legs)}<div>${r.balance.map(b => `<div>${esc(nameOf(b.party))}: gives ${glb(b.gives)} · gets ${glb(b.gets)}</div>`).join('')}</div>${(r.notes || []).length ? `<div class="muted">${r.notes.map(esc).join(' · ')}</div>` : ''}`;
    if (r.round) { msg.className = 'small err'; msg.textContent = '⛔ this closes a circle in the packed deal — you cannot sign it: trade with ONE of its people only, or use ✨ balance it'; $('#extBal').classList.remove('hidden'); return; }
    msg.className = r.fair ? 'small ok' : 'small err';
    msg.textContent = `${r.fair ? 'fair' : 'uneven'} · worst side ${Math.round(r.imbalance * 1000) / 10} % (tolerance ${r.tolerance_pct} %)${r.fair ? '' : ' — change the units or what I give'}`;
    if (r.fair) { body = r.body; go.disabled = false; } else $('#extBal').classList.remove('hidden');
  };
  $('#extCheck').onclick = async () => {
    stale(); msg.className = 'small muted'; msg.textContent = 'fitting…';
    show(await post('ring-extend', { pack, legs: ringLegs, want: rows(want, 'def'), give: rows(give, 'holding'), station: $('#extStation').value || null }).catch(e => ({ problems: [e.message] })));
  };
  // ✨ the 1.7B: what I want and give (help), or the uneven check brought within tolerance (balance); the rows follow it
  const apply = (p) => {
    setRows(want, 'wants', (p.want || []).map(x => ({ def: defRef(x.def), units: x.units })));
    setRows(give, 'gives', (p.give || []).map(x => ({ holding: x.holding, units: x.units })));
  };
  const pct = (x) => `${Math.round(x * 1000) / 10} %`;
  const proposals = (r) => {
    const box = $('#extProps'), list = r.proposals || [];
    box.innerHTML = list.length ? list.map((p, i) => `<div class="${p.recommended ? 'rec' : ''}"><button type="button" class="small" data-i="${i}">use it</button> <span>${p.recommended ? `<b>${r.source === '1.7b' ? '✨ the 1.7B recommends' : 'recommended'}:</b> ` : ''}${esc(p.what)}</span> <span class="flag ${p.fair ? 'passed' : 'yellow'}">${p.fair ? 'fair' : 'uneven'} · ${pct(p.imbalance)}</span></div>`).join('') : '';
    box.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => { const p = list[Number(b.dataset.i)]; apply(p); box.innerHTML = ''; $('#extBalOut').innerHTML = `<span class="muted">used: ${esc(p.what)}</span>`; show(p.result); }; });
  };
  const ai = async (mode, btn) => {
    const aout = mode === 'balance' ? $('#extBalOut') : $('#extAIOut');
    stale();
    try {
      const r = await ask17('ring-draft', { mode, pack, legs: ringLegs, want: rows(want, 'def'), give: rows(give, 'holding'), text: $('#extAIText').value.trim(), expendable: [...expendableSet()] }, { out: aout, btn, lock: [$('#extAIBtn'), $('#extBal'), $('#extCheck')] });
      if (r.error) throw new Error(r.error);
      if (mode === 'balance') {
        aout.className = 'small';
        aout.innerHTML = r.proposals?.length ? `<span class="muted">${r.proposals.some(p => p.fair) ? 'choose a change' : `none of these gets within ±${r.result?.tolerance_pct ?? 15} % — the nearest first${r.stuck ? `. ⚠ ${r.stuck}` : '; then try other vouchers'}`}${r.llm_error ? ` (1.7B away: ${esc(r.llm_error.slice(0, 50))})` : ''}${r.source === '1.7b' && r.why ? ` — ✨ ${esc(r.why)}` : ''}</span>` : `<span class="err">${esc(r.why || 'no small change brings it nearer')}</span>`;
        proposals(r);
        $('#extBal').classList.toggle('hidden', !!r.proposals?.length);
        return;
      }
      apply(r);
      aout.className = 'small';
      aout.innerHTML = `${r.source === '1.7b' ? '✨ the 1.7B' : 'by rule'}: ${esc(r.why || '')}${r.llm_error ? ` <span class="muted" title="${esc(r.llm_error)}">(1.7B away: ${esc(r.llm_error.slice(0, 50))})</span>` : ''}`;
      show(r.result);
      if (r.proposals?.length > 1) proposals(r);   // the other ways it could be balanced
    } catch (e) { aout.className = 'small err'; aout.textContent = e.message; }
  };
  $('#extAIBtn').onclick = () => ai('help', $('#extAIBtn'));
  $('#extBal').onclick = () => ai('balance', $('#extBal'));
  go.onclick = async () => {
    if (!body) return;
    const st = $('#extStation').value, { station, ...rest } = body;
    await proposeRing(st ? { ...rest, station: st } : rest, go, msg, undefined, { direct: !st });
    if (!go.isConnected) { refresh(); setTimeout(() => d.open && d.close(), 1800); }
  };
  $('#extClose').onclick = () => d.close();
  d.showModal();
}

const legsList = (legs) => `<div class="small">${legs.map((l, i) => `<div><span class="legno">${i + 1}</span> ${esc(nameOf(l.from))} → ${esc(nameOf(l.to))}: ${esc(defName(l.def))} ×${l.units} ${glb(l.value)}</div>`).join('')}</div>`;

/** A ring as a circle: parties around it, an arrow per leg with a number badge (= the numbered legs list); hover an arrow for "item ×units (≈ gL)". */
function ringSvg(r) {
  const W = 270, H = 200, cx = W / 2, cy = H / 2, R = 66;
  const parties = r.parties;
  const pos = new Map(parties.map((p, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / parties.length; return [p, { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a), a }]; }));
  const names = r.names || parties.map(nameOf);
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="barter ring among ${esc(names.join(', '))}"><defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3987e5"/></marker></defs>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#383835" stroke-dasharray="2 4"/>`;
  r.legs.forEach((l, i) => {
    const a = pos.get(l.from), b = pos.get(l.to);
    if (!a || !b) return;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    const x1 = a.x + ux * 14, y1 = a.y + uy * 14, x2 = b.x - ux * 16, y2 = b.y - uy * 16;
    // bend the arrow outwards so A→B and B→A of a two-party swap don't overlap
    const k = r.legs.slice(0, i).filter(m => m.from === l.from && m.to === l.to).length, bend = 18 + 14 * k;
    const mx = (x1 + x2) / 2 - uy * bend, my = (y1 + y2) / 2 + ux * bend;
    s += `<path d="M${x1.toFixed(1)},${y1.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}" fill="none" stroke="#3987e5" stroke-width="1.6" marker-end="url(#ah)"><title>${esc(defName(l.def))} ×${l.units} (≈ ${nf.format((l.value || 0) / 100)} gL)</title></path>`;
    // badge on the curve's midpoint (quadratic Bézier at t = ½)
    const bx = 0.25 * x1 + 0.5 * mx + 0.25 * x2, by = 0.25 * y1 + 0.5 * my + 0.25 * y2;
    s += `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="8" fill="#232321" stroke="#3987e5"><title>${esc(defName(l.def))} ×${l.units} (≈ ${nf.format((l.value || 0) / 100)} gL)</title></circle><text x="${bx.toFixed(1)}" y="${(by + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" fill="#ffffff" pointer-events="none">${i + 1}</text>`;
  });
  parties.forEach((p, i) => {
    const q = pos.get(p);
    const c = Math.cos(q.a), anchor = c > 0.3 ? 'start' : c < -0.3 ? 'end' : 'middle';
    const tx = cx + (R + (anchor === 'middle' ? 0 : 13)) * c, ty = cy + (R + (anchor === 'middle' ? 20 : 0)) * Math.sin(q.a);
    s += `<circle cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="9" fill="#ffffff" stroke="#1a1a19" stroke-width="2"/><text x="${tx.toFixed(1)}" y="${(ty + 4).toFixed(1)}" text-anchor="${anchor}" font-size="11" fill="#ffffff" font-weight="600">${esc(String(names[i]).slice(0, 12))}</text>`;
  });
  return s + '</svg>';
}

// =============================================================================================== map
let mapView = null;
const FLOW_KINDS = [
  { key: 'barter', label: 'flow: barter (accept ⇄ want)', color: '#3987e5' },
  { key: 'ring', label: 'flow: ring leg', color: '#9085e9' },
  { key: 'gift', label: 'flow: gift', color: '#199e70' },
  { key: 'trade', label: 'flow: paid trade (lions)', color: '#c98500' },
  { key: 'transfer', label: 'flow: transfer (lions)', color: '#d95926' },
];
const flowColor = (k) => (FLOW_KINDS.find(f => f.key === k) || FLOW_KINDS[0]).color;
const HEAT_RAMP = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95'];

function loadLeaflet(timeoutMs = 4000) {
  if (window.L) return Promise.resolve(true);
  return new Promise((resolve) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    const t = setTimeout(() => resolve(false), timeoutMs);
    s.onload = () => { clearTimeout(t); resolve(!!window.L); };
    s.onerror = () => { clearTimeout(t); resolve(false); };
    document.head.appendChild(s);
  });
}

async function renderMap() {
  const m = S.map;
  $('#legendMap').innerHTML = legendHtml() + FLOW_KINDS.filter(k => isBarter() ? !['trade', 'transfer'].includes(k.key) : true).map(k => `<span><i style="background:${k.color};height:3px;border-radius:0"></i>${esc(k.label)}</span>`).join('') + (isBarter() ? '<span><i style="background:#fff;border-radius:50%"></i>person</span>' : '<span><i style="background:#fff;border-radius:50%"></i>person (size = balance)</span>')+'<span><i style="background:transparent;border:2px solid #e0b44c;border-radius:50%"></i>regional pool</span><span><i style="background:#3987e5;opacity:.5"></i>heat (events per cell)</span>';
  const times = m.points.map(p => Date.parse(p.at)).filter(Number.isFinite);
  const t0 = Math.min(...times), t1 = Math.max(...times);
  const slider = $('#timeSlider');
  const cut = () => t0 + (t1 - t0) * (Number(slider.value) / 1000);
  const label = () => { $('#timeLabel').textContent = new Date(cut()).toISOString().slice(0, 10); };
  label();

  // pool markers at the mean location of the persons in each region
  const centre = new Map();
  for (const p of m.persons) if (p.region) { const c = centre.get(p.region) || centre.set(p.region, { lat: 0, lon: 0, n: 0 }).get(p.region); c.lat += p.lat; c.lon += p.lon; c.n++; }
  const pools = Object.entries(S.state.pools || {}).map(([id, balance]) => { const c = centre.get(id.slice(5)); return c ? { id, balance, lat: c.lat / c.n, lon: c.lon / c.n } : null; }).filter(Boolean);

  const layersOn = () => Object.fromEntries($$('[data-layer]').map(c => [c.dataset.layer, c.checked]));
  const data = () => {
    const tc = cut();
    const pts = m.points.filter(p => Date.parse(p.at) <= tc);
    const fl = m.flows.filter(f => Date.parse(f.at) <= tc);
    return { pts, fl, grid: heatGrid(pts), persons: m.persons, pools };
  };

  const useLeaflet = await loadLeaflet();
  let mode = useLeaflet ? 'leaflet' : 'svg';
  const leaf = useLeaflet ? createLeafletView() : null;
  const svg = createSvgView();
  const btn = $('#mapMode');
  btn.textContent = mode === 'leaflet' ? 'SVG map' : 'OSM map';
  btn.disabled = !useLeaflet;
  if (!useLeaflet) btn.title = 'Leaflet could not be loaded (offline?) — showing the offline SVG map';
  const draw = () => {
    $('#leaflet').classList.toggle('hidden', mode !== 'leaflet');
    $('#svgmap').classList.toggle('hidden', mode !== 'svg');
    (mode === 'leaflet' ? leaf : svg).draw(data(), layersOn());
  };
  btn.onclick = () => { mode = mode === 'leaflet' ? 'svg' : 'leaflet'; btn.textContent = mode === 'leaflet' ? 'SVG map' : 'OSM map'; draw(); if (mode === 'leaflet') leaf.resize(); };
  let pending = 0;
  slider.oninput = () => { label(); cancelAnimationFrame(pending); pending = requestAnimationFrame(draw); };
  $$('[data-layer]').forEach(c => c.onchange = draw);
  mapView = { resize: () => { if (mode === 'leaflet') leaf.resize(); else draw(); }, focus: (f) => { if (leaf && mode === 'leaflet') leaf.focus(f); } };
  window.addEventListener('resize', () => mode === 'svg' && draw());
  draw();
  // opened for a route point: zoom there instead of fitting everything
  if (S.mapFocus) { const f = S.mapFocus; S.mapFocus = null; setTimeout(() => mapView.focus(f), 120); }
  else if (leaf) leaf.fit([...m.persons, ...m.points.slice(0, 2000)]);
}

function heatGrid(pts, cell = 0.05) {
  const cells = new Map();
  for (const p of pts) {
    const k = `${Math.floor(p.lat / cell)}:${Math.floor(p.lon / cell)}`;
    const c = cells.get(k) || cells.set(k, { lat0: Math.floor(p.lat / cell) * cell, lon0: Math.floor(p.lon / cell) * cell, cell, events: 0, volume: 0 }).get(k);
    c.events++; c.volume += p.amount || 0;
  }
  return [...cells.values()];
}
const heatColor = (n, max) => HEAT_RAMP[Math.min(HEAT_RAMP.length - 1, Math.floor((Math.log1p(n) / Math.log1p(max || 1)) * (HEAT_RAMP.length - 1) + 0.0001))];
const personRadius = (bal, max) => (isBarter() ? 6 : 4 + 10 * Math.sqrt(Math.max(0, bal) / (max || 1)));
const pointTip = (p) => `<b>${esc(p.type)}</b> · ${esc(nameOf(p.author))}<br>${esc(p.label)}${p.amount ? `<br>${isBarter() ? glb(p.amount) : gl(p.amount)}` : ''}<br><span class="muted">${esc(String(p.at).replace('T', ' ').slice(0, 16))} · ${esc(p.region || '')}</span>`;
const flowTip = (f) => `<b>${esc(defName(f.def || f.kind))}</b> <span class="muted">${esc(f.kind)}</span><br>${esc(nameOf(f.from))} → ${esc(nameOf(f.to))}<br>${isBarter() ? glb(f.amount) : gl(f.amount)} · ${day(f.at)}`;
const personTip = (p) => `<b>${esc(p.name)}</b> · ${esc(p.region || '')}<br>${isBarter() ? '' : `balance ${gl(p.balance)}<br>`}<span class="muted">seen ${day(p.at)}</span>`;
const poolTip = (p) => `<b>${esc(p.id)}</b><br>${gl(p.balance)}`;

function createLeafletView() {
  const L = window.L;
  const map = L.map('leaflet', { preferCanvas: true, zoomControl: true }).setView([42.7, 25.3], 7);
  window.__caMap = map;     // handy from the console
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  const groups = { heat: L.layerGroup().addTo(map), flows: L.layerGroup().addTo(map), events: L.layerGroup().addTo(map), pools: L.layerGroup().addTo(map), persons: L.layerGroup().addTo(map) };
  const renderer = L.canvas({ padding: 0.3 });
  return {
    resize: () => setTimeout(() => map.invalidateSize(), 30),
    focus({ lat, lon, name }) { map.invalidateSize(); map.setView([lat, lon], 13); L.popup().setLatLng([lat, lon]).setContent(esc(name || '')).openOn(map); },
    fit(pts) {
      if (!pts.length) return;
      const b = L.latLngBounds(pts.map(p => [p.lat, p.lon])).pad(0.1);
      requestAnimationFrame(() => { map.invalidateSize(); map.fitBounds(b); });
    },
    draw(d, on) {
      Object.values(groups).forEach(g => g.clearLayers());
      if (on.heat) {
        const max = Math.max(1, ...d.grid.map(c => c.events));
        for (const c of d.grid) L.rectangle([[c.lat0, c.lon0], [c.lat0 + c.cell, c.lon0 + c.cell]], { renderer, stroke: false, fillColor: heatColor(c.events, max), fillOpacity: 0.45 }).bindTooltip(`${c.events} events · ${isBarter() ? glb(c.volume) : gl(c.volume)}`).addTo(groups.heat);
      }
      if (on.flows) {
        const max = Math.max(1, ...d.fl.map(f => f.amount || 0));
        for (const f of d.fl) L.polyline([f.a, f.b], { renderer, color: flowColor(f.kind), weight: 0.6 + 2.4 * Math.sqrt((f.amount || 0) / max), opacity: f.kind === 'ring' ? 0.7 : 0.35 }).bindTooltip(flowTip(f)).addTo(groups.flows);
      }
      if (on.events) for (const p of d.pts) L.circleMarker([p.lat, p.lon], { renderer, radius: 3, color: '#1a1a19', weight: 1, fillColor: groupOf(p.type).color, fillOpacity: 0.9 }).bindTooltip(pointTip(p)).addTo(groups.events);
      if (on.pools) for (const p of d.pools) L.circleMarker([p.lat, p.lon], { radius: 14, color: '#e0b44c', weight: 3, fill: false }).bindTooltip(poolTip(p), { permanent: false }).addTo(groups.pools);
      if (on.persons) {
        const max = Math.max(1, ...d.persons.map(p => p.balance));
        for (const p of d.persons) L.circleMarker([p.lat, p.lon], { radius: personRadius(p.balance, max), color: '#1a1a19', weight: 2, fillColor: '#ffffff', fillOpacity: 0.85 }).bindTooltip(personTip(p)).addTo(groups.persons);
      }
    },
  };
}

// Offline map: equirectangular SVG, scaled by cos(mid-latitude) so shapes are not squashed.
function createSvgView() {
  const box = $('#svgmap');
  const tip = $('#tip');
  let bounds = null;
  return {
    draw(d, on) {
      const all = [...d.persons, ...d.pts];
      if (!all.length) { box.innerHTML = '<div class="empty">nothing located yet</div>'; return; }
      if (!bounds) {
        const lats = all.map(p => p.lat), lons = all.map(p => p.lon);
        bounds = { lat0: Math.max(...lats) + 0.15, lat1: Math.min(...lats) - 0.15, lon0: Math.min(...lons) - 0.15, lon1: Math.max(...lons) + 0.15 };
      }
      const W = box.clientWidth || 900, H = box.clientHeight || 500;
      const k = Math.cos(((bounds.lat0 + bounds.lat1) / 2) * Math.PI / 180);
      const sx = W / ((bounds.lon1 - bounds.lon0) * k), sy = H / (bounds.lat0 - bounds.lat1), s = Math.min(sx, sy);
      const ox = (W - (bounds.lon1 - bounds.lon0) * k * s) / 2, oy = (H - (bounds.lat0 - bounds.lat1) * s) / 2;
      const X = (lon) => (ox + (lon - bounds.lon0) * k * s).toFixed(1), Y = (lat) => (oy + (bounds.lat0 - lat) * s).toFixed(1);
      const parts = [];
      // graticule
      for (let lat = Math.ceil(bounds.lat1); lat <= bounds.lat0; lat++) parts.push(`<line x1="0" x2="${W}" y1="${Y(lat)}" y2="${Y(lat)}" stroke="#383835" stroke-dasharray="2 4"/><text x="4" y="${Number(Y(lat)) - 3}" fill="#8f8e86" font-size="10">${lat}°N</text>`);
      for (let lon = Math.ceil(bounds.lon0); lon <= bounds.lon1; lon++) parts.push(`<line y1="0" y2="${H}" x1="${X(lon)}" x2="${X(lon)}" stroke="#383835" stroke-dasharray="2 4"/><text y="${H - 4}" x="${Number(X(lon)) + 3}" fill="#8f8e86" font-size="10">${lon}°E</text>`);
      const items = [];
      const add = (html, t) => { items.push(t); return html.replace('<', `<`).replace(/^<(\w+)/, `<$1 data-i="${items.length - 1}"`); };
      if (on.heat) {
        const max = Math.max(1, ...d.grid.map(c => c.events));
        for (const c of d.grid) parts.push(add(`<rect x="${X(c.lon0)}" y="${Y(c.lat0 + c.cell)}" width="${(c.cell * k * s).toFixed(1)}" height="${(c.cell * s).toFixed(1)}" fill="${heatColor(c.events, max)}" fill-opacity="0.45"/>`, `${c.events} events · ${isBarter() ? glb(c.volume) : gl(c.volume)}`));
      }
      if (on.flows) {
        const max = Math.max(1, ...d.fl.map(f => f.amount || 0));
        for (const f of d.fl) parts.push(add(`<line x1="${X(f.a[1])}" y1="${Y(f.a[0])}" x2="${X(f.b[1])}" y2="${Y(f.b[0])}" stroke="${flowColor(f.kind)}" stroke-opacity="${f.kind === 'ring' ? 0.7 : 0.35}" stroke-width="${(0.6 + 2.4 * Math.sqrt((f.amount || 0) / max)).toFixed(1)}"/>`, flowTip(f)));
      }
      if (on.events) for (const p of d.pts) parts.push(add(`<circle cx="${X(p.lon)}" cy="${Y(p.lat)}" r="3" fill="${groupOf(p.type).color}" stroke="#1a1a19" stroke-width="1"/>`, pointTip(p)));
      if (on.pools) for (const p of d.pools) parts.push(add(`<circle cx="${X(p.lon)}" cy="${Y(p.lat)}" r="14" fill="none" stroke="#e0b44c" stroke-width="3"/>`, poolTip(p)), `<text x="${Number(X(p.lon)) + 17}" y="${Number(Y(p.lat)) + 4}" fill="#c3c2b7" font-size="11">${esc(p.id.slice(5))}</text>`);
      if (on.persons) {
        const max = Math.max(1, ...d.persons.map(p => p.balance));
        for (const p of d.persons) parts.push(add(`<circle cx="${X(p.lon)}" cy="${Y(p.lat)}" r="${personRadius(p.balance, max).toFixed(1)}" fill="#ffffff" fill-opacity="0.85" stroke="#1a1a19" stroke-width="2"/>`, personTip(p)));
      }
      box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="map of located events">${parts.join('')}</svg>`;
      const svgEl = box.firstChild;
      svgEl.onmousemove = (ev) => {
        const i = ev.target.dataset?.i;
        if (i === undefined) { tip.classList.add('hidden'); return; }
        tip.innerHTML = items[i];
        tip.classList.remove('hidden');
        const r = $('#mapBox').getBoundingClientRect();
        tip.style.left = `${Math.min(ev.clientX - r.left + 12, r.width - 330)}px`;
        tip.style.top = `${ev.clientY - r.top + 12}px`;
      };
      svgEl.onmouseleave = () => tip.classList.add('hidden');
    },
  };
}

// =============================================================================================== histogram
async function renderHistogram() {
  $('#legendHist').innerHTML = legendHtml();
  $('#volTitle').innerHTML = isBarter() ? 'Measured volume (gL) <span class="muted small">(the gL value of what changed hands in barters, gifts and rings — nothing is paid)</span>' : 'Measured volume (gL) <span class="muted small">(golden Lions moved by accepts, transfers, exits)</span>';
  const sel = $('#histAuthor');
  sel.innerHTML = '<option value="">everyone</option>' + [...S.map.persons].sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  const draw = async () => {
    const h = await api(`histogram?by=${$('#histBy').value}${sel.value ? `&author=${encodeURIComponent(sel.value)}` : ''}`);
    const rows = h.buckets.map(b => {
      const g = Object.fromEntries(GROUPS.map(x => [x.key, 0]));
      for (const [t, n] of Object.entries(b.types)) g[groupOf(t).key] += n;
      return { ...b, g };
    });
    stackedBars($('#histChart'), rows);
    volumeBars($('#volChart'), rows);
    const tb = $('#histTableBox');
    tb.classList.toggle('hidden', !$('#histTable').checked);
    tb.innerHTML = `<div class="scroll">${table([{ h: 'bucket', f: r => r.bucket }, { h: 'events', n: 1, f: r => r.total }, ...GROUPS.map(g => ({ h: g.key, n: 1, f: r => r.g[g.key] || '' })), { h: 'measured volume (gL)', n: 1, f: r => gl(r.volume) }], rows)}</div>`;
  };
  $('#histBy').onchange = draw; sel.onchange = draw; $('#histTable').onchange = draw;
  await draw();
}

function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p / (v / p > 5 ? 2 : 1)) * p * (v / p > 5 ? 2 : 1); }
function axisLeft(H, M, max, fmt) {
  let out = '';
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4, y = H - M.b - ((H - M.t - M.b) * i) / 4;
    out += `<g class="grid"><line x1="${M.l}" x2="100%" y1="${y}" y2="${y}"/></g><g class="axis"><text x="${M.l - 6}" y="${y + 4}" text-anchor="end">${fmt(v)}</text></g>`;
  }
  return out;
}
function xLabels(rows, X, bw, H, M) {
  const every = Math.max(1, Math.ceil(rows.length / 12));
  return rows.map((r, i) => (i % every ? '' : `<g class="axis"><text x="${X(i) + bw / 2}" y="${H - M.b + 14}" text-anchor="middle">${esc(r.bucket.length > 7 ? r.bucket.slice(5) : r.bucket)}</text></g>`)).join('');
}
function chartTip(el, svgEl, items) {
  let tip = el.querySelector('.tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip hidden'; el.appendChild(tip); }
  svgEl.onmousemove = (ev) => {
    const i = ev.target.dataset?.i;
    if (i === undefined) { tip.classList.add('hidden'); return; }
    tip.innerHTML = items[i];
    tip.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    tip.style.left = `${Math.min(ev.clientX - r.left + 12, r.width - 240)}px`;
    tip.style.top = `${Math.max(0, ev.clientY - r.top - 10)}px`;
  };
  svgEl.onmouseleave = () => tip.classList.add('hidden');
}

function stackedBars(el, rows) {
  const W = el.clientWidth || 900, H = el.clientHeight || 340, M = { l: 70, r: 8, t: 10, b: 22 };   // same left margin as the volume chart: buckets line up
  if (!rows.length) { el.innerHTML = '<div class="empty">no events</div>'; return; }
  const max = niceMax(Math.max(...rows.map(r => r.total)));
  const slot = (W - M.l - M.r) / rows.length, bw = Math.max(1, slot - 2);
  const X = (i) => M.l + i * slot + 1, Yh = (v) => ((H - M.t - M.b) * v) / max;
  const items = [];
  let bars = '';
  rows.forEach((r, i) => {
    let y = H - M.b;
    const segs = GROUPS.filter(g => r.g[g.key]);
    segs.forEach((g, si) => {
      const h = Yh(r.g[g.key]);
      const gap = si < segs.length - 1 && h > 3 ? 2 : 0;    // 2px surface gap between stacked fills
      y -= h;
      bars += `<rect x="${X(i)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.5, h - gap).toFixed(1)}" fill="${g.color}" ${si === segs.length - 1 && bw > 6 ? 'rx="2"' : ''}/>`;
    });
    items.push(`<b>${esc(r.bucket)}</b> · ${r.total} events<br>${GROUPS.filter(g => r.g[g.key]).map(g => `<span style="color:${g.color}">■</span> ${esc(g.key)} ${r.g[g.key]}`).join('<br>')}`);
    bars += `<rect data-i="${i}" x="${X(i) - 1}" y="${M.t}" width="${slot.toFixed(1)}" height="${H - M.t - M.b}" fill="transparent"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="events per bucket, stacked by kind">${axisLeft(H, M, max, v => Math.round(v))}${bars}${xLabels(rows, X, bw, H, M)}</svg>`;
  chartTip(el, el.firstChild, items);
}

function volumeBars(el, rows) {
  const W = el.clientWidth || 900, H = el.clientHeight || 200, M = { l: 70, r: 8, t: 10, b: 22 };
  if (!rows.length) { el.innerHTML = '<div class="empty">no volume</div>'; return; }
  const max = niceMax(Math.max(...rows.map(r => r.volume / 100)));
  const slot = (W - M.l - M.r) / rows.length, bw = Math.max(1, slot - 2);
  const X = (i) => M.l + i * slot + 1;
  const items = [];
  let bars = '';
  rows.forEach((r, i) => {
    const h = ((H - M.t - M.b) * (r.volume / 100)) / max;
    if (h > 0) bars += `<rect x="${X(i)}" y="${(H - M.b - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="#3987e5" ${bw > 6 ? 'rx="2"' : ''}/>`;
    items.push(`<b>${esc(r.bucket)}</b><br>${isBarter() ? `measured ${gl(r.volume)} changed hands — nothing paid` : `${gl(r.volume)} moved`}`);
    bars += `<rect data-i="${i}" x="${X(i) - 1}" y="${M.t}" width="${slot.toFixed(1)}" height="${H - M.t - M.b}" fill="transparent"/>`;
  });
  const fmt = (v) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : Math.round(v)) + '';
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="measured volume in golden Lions per bucket">${axisLeft(H, M, max, v => `${fmt(v)} gL`)}${bars}${xLabels(rows, X, bw, H, M)}</svg>`;
  chartTip(el, el.firstChild, items);
}

// =============================================================================================== pools & governance
async function renderPools() {
  const [st, props] = await Promise.all([api('state'), api('proposals')]);
  S.state = st;
  const t = st.totals || {};
  const B = isBarter();
  if (B) return renderPoolsBarter(st, props);
  $('#stateCards').innerHTML = [
    ['Members', `${st.members} / ${st.persons}`], ['Events', st.events], ['Trades', st.trades], ['Open offers', st.open_offers],
    ['Start packs', gl(t.start_packs)], ['Goods minted', gl(t.goods_minted)], ['Speculation fees', gl(t.speculation_fees)], ['Expired to pools', gl(t.expired_to_pool)],
    ['Reprice ± ', `${gl(t.reprice_minted)} / −${gl(t.reprice_burned)}`], ['Burned · exited', `${gl(t.goods_burned)} · ${gl(t.exited)}`],
  ].map(([k, v]) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');

  const pools = Object.entries(st.pools || {}).sort((a, b) => b[1] - a[1]);
  const maxP = Math.max(1, ...pools.map(p => p[1]));
  $('#poolsList').innerHTML = pools.length ? `<div class="kv">${pools.map(([id, v]) => `<span class="k">${esc(id)}</span><div class="vote-row"><div class="bar"><i style="width:${(100 * v) / maxP}%"></i></div><span class="mono">${gl(v)}</span></div>`).join('')}</div>` : '<div class="empty">no pools yet</div>';

  const inv = st.invariant || {};
  $('#invariant').innerHTML = `<div class="kv">
    <span class="k">supply</span><span class="mono">${gl(inv.supply)}</span>
    <span class="k">pool debt</span><span class="mono">${gl(inv.pool_debt)}</span>
    <span class="k">start packs</span><span class="mono">${gl(inv.start_packs)}</span>
    <span class="k">backing (Goods at value)</span><span class="mono">${gl(inv.backing)}</span>
    <span class="k">exited</span><span class="mono">${gl(inv.exited)}</span>
    <span class="k">expected</span><span class="mono">${gl(inv.expected)}</span>
    <span class="k">drift</span><b class="${inv.drift === 0 ? 'ok' : 'err'}">${inv.drift === 0 ? '✓ 0 — every golden Lion is backed' : `✗ ${gl(inv.drift)}`}</b></div>
    ${(st.forks || []).length ? `<p class="err small">forks (equivocation): ${st.forks.length}</p>` : ''}${(st.gaps || []).length ? `<p class="muted small">gaps (missing events): ${st.gaps.length}</p>` : ''}`;

  renderRejected(st);
}

// In the barter economy no money exists: the pools hold donated vouchers (infrastructure participation …), the
// invariant is trivially 0 = 0, and the gL figures are measures of the vouchers that exist.
async function renderPoolsBarter(st, props) {
  const t = st.totals || {};
  const inv = st.invariant || {};
  $('#stateCards').innerHTML = [
    ['Members', `${st.members} / ${st.persons}`], ['Events', st.events], ['Trades (barter + gifts)', st.trades], ['Open offers', st.open_offers],
    ['Vouchers measured', glb(inv.measured_value) || '—'], ['Goods attested', glb(t.goods_minted) || '—'], ['Lopsided barters flagged', t.barter_greedy || 0], ['Burned (measured)', glb(t.goods_burned) || '—'],
  ].map(([k, v]) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  drawPoolStock().catch(e => console.error(e));
  $('#poolsTitle').innerHTML = 'Common pools <span class="muted small">(vouchers given to the pool: road work, clinic hours …; spent by pool_spend votes)</span>';
  // by person, not by place (user 2026-12-09): who gave to a common pool, how much, and to which pool (its city)
  const place = (to) => { const r = String(to).slice(5); return r === 'global' ? 'central pool' : REGION[r] || r; };
  const givers = new Map(), pools = new Map();
  for (const e of (await api('events?limit=2000')).filter(e => e.type === 'give' && String(e.body?.to).startsWith('pool:'))) {
    const g = givers.get(e.author) || givers.set(e.author, { gifts: 0, units: 0, pools: new Map() }).get(e.author);
    g.gifts++; g.units += e.body.units || 0; g.pools.set(place(e.body.to), (g.pools.get(place(e.body.to)) || 0) + (e.body.units || 0));
    pools.set(place(e.body.to), (pools.get(place(e.body.to)) || 0) + (e.body.units || 0));
  }
  $('#poolsList').innerHTML = givers.size ? `<div class="small muted">${[...pools].sort((a, b) => b[1] - a[1]).map(([p, u]) => `${esc(p)} ${u}`).join(' · ')} units</div>` + table([
    { h: 'person', f: ([id]) => who(id) }, { h: 'gifts', n: 1, f: ([, g]) => g.gifts }, { h: 'units given', n: 1, f: ([, g]) => g.units },
    { h: 'to the pool of', f: ([, g]) => [...g.pools].sort((a, b) => b[1] - a[1]).map(([p, u]) => `${esc(p)} <span class="muted small">×${u}</span>`).join(', ') },
  ], [...givers].sort((a, b) => b[1].units - a[1].units)) + '<div class="muted small">(from the newest 2000 events)</div>' : '<div class="empty">nothing given to a pool yet — give vouchers with the Give act</div>';
  $('#invTitle').innerHTML = 'Measure <span class="muted small">no money exists — the golden Lion only measures</span>';
  $('#invariant').innerHTML = `<div class="kv">
    <span class="k">settlement</span><b>barter</b>
    <span class="k">money in existence</span><span class="mono">${gl(inv.supply)}</span>
    <span class="k">vouchers measured</span><span>${glb(inv.measured_value)}</span>
    <span class="k">drift</span><b class="${inv.drift === 0 ? 'ok' : 'err'}">${inv.drift === 0 ? '✓ 0 — nothing is paid, nothing can be inflated' : `✗ ${gl(inv.drift)}`}</b></div>
    ${(st.forks || []).length ? `<p class="err small">forks (equivocation): ${st.forks.length}</p>` : ''}${(st.gaps || []).length ? `<p class="muted small">gaps (missing events): ${st.gaps.length}</p>` : ''}`;
  renderRejected(st);
}

// Proposals with their live tally: positive share against the pass line, votes against the quorum, the mean on the
// −6..+6 scale, how the votes spread, and a vote slider (a minus vote needs a comment) for the open ones.
async function renderGovernanceTab() {
  const [st, props] = await Promise.all([api('state'), api('proposals')]);
  S.state = st;
  const G = S.me.rules.governance || {};
  const by = (s) => props.filter(p => p.status === s).length;
  const votes = props.reduce((a, p) => a + (p.votes || []).length, 0);
  const power = S.me.wallet?.ratings?.voting_power;
  $('#govCards').innerHTML = [
    ['Open', by('open')], ['Passed', by('passed')], ['Rejected', by('rejected')], ['Rework / no quorum', by('rework') + by('not_enough_votes')],
    ['Votes cast', votes], ['My voting power', power == null ? '—' : `${Math.round(power * 100) / 100}×`],
    ['Pass line', `> ${G.pass_pct ?? 60} % weighted positive`], ['Quorum', `${G.min_votes ?? 10} votes`],
  ].map(([k, v]) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  renderGovernance(st, props);
  const waiting = renderDisputes(st);
  if (waiting) $('#govCards').insertAdjacentHTML('afterbegin', `<div class="card"><div class="k">Waiting for my verdict</div><div class="v">⚖ ${waiting}</div></div>`);
  const offMsgs = (st.officer_notes || []).filter(n => n.to === S.me.id).length;
  if (offMsgs) $('#govCards').insertAdjacentHTML('afterbegin', `<div class="card"><div class="k">Messages to me as officer</div><div class="v">✉ ${offMsgs}</div></div>`);
  for (const [k, sec] of [['infrastructure', '#infraPanel'], ['industry', '#industryPanel']]) if (!$(sec)?.classList.contains('secoff')) drawDirections(k).catch(e => console.error(e));
  // a new proposal is made here, in the Governance tab (user 2026-12-09: "dont return me to my wallet in Act")
  $('#govNew').onclick = () => { revealSec($('#govDraft')); $('#govDraft').open = true; $('#govDraft').scrollIntoView({ behavior: 'smooth' }); $('#gdText').focus(); };
  if (!$('#govDraft').dataset.ready) { $('#govDraft').dataset.ready = '1'; setupProposalDraft(); }
}

// ---- the Infrastructure and Industry directions (user 2026-12-13: "rework it as a rating to all any of the Groups and
// Directions and specific GSP into the Industry and Infrastructure list (just the rating star should be priority symbol,
// but no other dropdowns and confirmations)"): groups → directions (each its branch) → generic GSPs and the known GSPs;
// on each the priority symbols ▲: a click signs my priority at once (5 = first, P1); my level again takes it back.
const PRIO_MARK = { P1: 'red', P2: 'yellow', P3: 'fresh', P4: 'open', P5: '' };
const DIR_KIND = { good: 'Goods', service: 'Service', project: 'Project', industry: 'Industry', obligation: 'Obligation', support: 'support', expansion: 'expansion' };
// an icon on each group, direction and item (user 2026-12-15: "Add icons to each Infrastructure and Industry group,
// Direction and list item"): the groups and directions by name; an item by what it is called, else by its kind
const DIR_GROUP_IC = { 'Agro-Food': '🌾', RawMaterials: '⛏️', 'Energy-Utilities': '⚡', Manufacturing: '🏭', Construction: '🏗️', 'Trade-Logistics': '🚚', HealthCare: '🏥', 'Comms-Governance': '🏛️' };
const DIR_DIR_IC = { Crops: '🌱', Livestock: '🐄', Preservation: '🫙', Fisheries: '🐟', Mining: '🪨', Forestry: '🌲', Metallurgy: '⚒️', Chemicals: '⚗️',
  'Power Grid': '🔌', Fuels: '⛽', Waterworks: '💧', Tooling: '🔧', Textiles: '🧵', Materials: '🧱', Salvage: '♻️', 'Civil Works': '🌉', Buildings: '🏘️',
  Freight: '🚂', Clearinghouses: '🏪', Assaying: '⚖️', Warehousing: '📦', Clinics: '🩺', Pharma: '💊', PersonalCare: '🧼', Ledgers: '📡', Guilds: '🎓', Archives: '📚', Assemblies: '🗳️' };
const DIR_KIND_IC = { built: '🏛️', support: '🔧', expansion: '➕', obligation: '📝', industry: '⚙️', machine: '⚙️', good: '📦', service: '🛠️', project: '🧩', gsp: '🌱' };
const DIR_ITEM_IC = [
  [/bicycle|\bbike|wheel|\brims?\b|spoke|tyre|\btire|inner tube|fork|frame|brake/, '🚲'], [/honey|\bbee/, '🍯'], [/fruit press|apple|orchard/, '🍎'],
  [/greenhouse|garden|seeding|tree|park\b|park upkeep/, '🌳'], [/tomato|vegetable|potato/, '🍅'], [/bakery|oven|bread/, '🍞'], [/agricultur/, '🌾'],
  [/3d print/, '🖨️'], [/laser/, '🔦'], [/printing press/, '📰'], [/solar/, '☀️'], [/electronic|inverter|charger|charge controller|usb|circuit|\bboard\b/, '🔌'],
  [/clean|graffiti|repaint|sweep/, '🧹'], [/militia|peace officer|guard|patrol/, '🛡️'], [/pollution/, '🏭'], [/shelter/, '🏠'],
  [/old people|senior|elder|daycare|childcare/, '🤝'], [/building for|community build/, '🏗️'], [/green area|replant|restor/, '🌳'], [/recycl/, '♻️'], [/literacy|tutor|class\b|lesson/, '📚'], [/food bank|kitchen|meal/, '🍲'], [/pro-bono|expert/, '🧑‍🏫'], [/repairing|repair\b(?! \(km)|fixing/, '🛠️'],
  [/\btractor|plow|combine|harvester|seed drill/, '🚜'], [/grain|wheat|flour|silo|elevator|arable/, '🌾'], [/irrigat|canal|ditch|reservoir|aqueduct|water|pump|jetter/, '💧'],
  [/milk|dairy|pasteur/, '🥛'], [/meat|stockyard/, '🥩'], [/graz|pasture|barn|trough|fenc/, '🐄'], [/shear|clipper|barber|groom/, '✂️'], [/vet\b|vet rig/, '🩺'],
  [/fish|trawler|\bnets?\b|sonar|aquacult|harbor|pier|seawall|dry-dock|cargo ship|seaport/, '🐟'], [/ice-maker|cold|refrigerat|cool/, '❄️'], [/can(ning|ned)|dehydrat|smoker|root cellar/, '🫙'],
  [/mine|quarry|\bore|excavat|crusher|drill|gravel|stone/, '🪨'], [/forest|\blog|sawmill|lumber|firewood|firebreak|deadfall|watershed/, '🌲'], [/furnace|foundr|rolling mill|casting|steel|metal|slag|ingot/, '🔥'],
  [/chemical|distill|mixer|centrifug|reactor|salt|lye|evaporation|containment|tank/, '⚗️'], [/power|volt|substation|transformer|insulator|\bline/, '🔌'], [/battery|batteries|coil/, '🔋'],
  [/wind/, '🌬️'], [/solar/, '☀️'], [/\bdam\b|hydro/, '🌊'], [/fuel|pipeline|biodiesel|pellet|gasket|depot|compressor|\boil/, '⛽'], [/filter|chlorinat|treatment|sewage|digester|compost/, '♻️'],
  [/cnc|lathe|press|weld|tool|gear|gantry|crane|machine bay|industrial hall/, '🔧'], [/spin|loom|textile|sew|cloth|mill race|dye/, '🧵'], [/tann|leather/, '👞'],
  [/kiln|brick|cement|glass|asphalt|aggregate|masonry|\broof|\btile/, '🧱'], [/salvage|scrap|shredder|spare|sandblast|alternator|fastener|diagnostic|\blift/, '♻️'],
  [/highway|road|grader|paver|pothole/, '🛣️'], [/bridge|girder|tunnel|embankment|pass\b|pile driver/, '🌉'], [/housing|residential|\bhall|square|plaza|scaffold|truss|cabinet|earthmover|panel saw|concrete/, '🏘️'],
  [/rail|train|track|ballast|freight/, '🚂'], [/truck|weigh|weighbridge|bike|pallet|tarp|forklift|conveyor/, '🚚'], [/market|kiosk|dock|canopy|crate|gazette|\bseal/, '🏪'],
  [/\blab|\btest|spectromet|purity|moisture|scale|weight|\bstamp|calibrat|reference/, '⚖️'], [/warehouse|vault|storage|dehumidif|barcode|desiccant|repellent|fumigat/, '📦'],
  [/hospital|clinic|surgical|quarantine|x-ray|mri|autoclave|ambulance|splint|gauze|hvac|generator/, '🏥'], [/pharma|cleanroom|bio-ferment|pill|\bstill|antibiotic|antiseptic|greenhouse|medicin|botanical/, '💊'],
  [/bath|\bspa\b|laundry|soap|uv steril|water heater|boiler/, '🧼'], [/fiber|radio|tower|ground station|server|network|terminal|cable|splic/, '📡'],
  [/school|apprentice|training|workshop|workbench|practice|badge|simulator|\brig\b/, '🎓'], [/library|research|blueprint|archiv|printing|book|scanner|manual|notebook|paper/, '📚'],
  [/town hall|civic|voting|ballot/, '🗳️'], [/fire|siren|emergency|dispatch/, '🚒'], [/\bmap/, '🗺️'],
];
const dirIcon = (x, kind) => (DIR_ITEM_IC.find(([re]) => re.test(String(x.name || '').toLowerCase())) || [null, DIR_KIND_IC[kind] || DIR_KIND_IC[x.kind] || '•'])[1];
const resvBar = (pct, line = 20, days = 30) => (pct == null ? '<span class="muted small">—</span>' : `<span class="resv${pct < line ? ' low' : ''}" title="monthly reserve: left / (left + used in ${days} days); the line is ${line} %"><i style="width:${Math.max(2, Math.min(100, pct))}%"></i><b style="left:${line}%"></b></span><span class="mono small${pct < line ? ' err' : ''}">${pct} %</span>`);
const dic = (e) => `<span class="dic" aria-hidden="true">${e}</span>`;
const prioOf = (p) => (p.shortage ? `<span class="flag red" title="a passed shortage vote: P1 until ${day(p.until)}">🔺 P1</span>${p.people ? `<span class="muted small">${p.people}</span>` : ''}`
  : p.people ? `<span class="flag ${PRIO_MARK[p.marker] || ''}">${p.marker}</span><span class="muted small">${p.people}</span>` : '');
const prioHtml = (t, p) => `<span class="prio" data-target="${esc(t)}" data-mine="${p.mine}" title="${p.people ? `everyone: ${p.marker} (${p.avg} ▲ of 5 from ${p.people})` : 'no priority yet'}${p.mine ? ` · mine: ${p.mine} ▲` : ''} — click: my priority (5 = first; the same again: take it back)">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="psym${n <= p.mine ? ' on' : ''}" data-prioset="${n}" aria-label="priority ${n}">▲&#xFE0E;</button>`).join('')}<span class="pagg">${prioOf(p)}</span></span>`;
S.dirOpen = new Set();
const DIR_VIEW_PARTS = { votes: 'Votes', prov: 'Prov', tree: 'Dirs' };
function dirView(id) {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(`ca.dirview.${id}`) || 'null'); } catch { /* no storage */ }
  return { votes: true, prov: true, tree: true, ...(v || {}) };
}
function applyDirView(id) {
  const v = dirView(id);
  for (const [k, part] of Object.entries(DIR_VIEW_PARTS)) $(`#${id}${part}`)?.classList.toggle('hidden', !v[k]);
  $$(`#${id}Toggles .dtog`).forEach(b => { const on = v[b.dataset.dtog.split('|')[1]]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
}
// a Provisioned row's group / direction → that direction in Groups & directions, expanded, the item's row lit up
// (user 2026-12-18: "redirect you to the Groups & directions tab item expanded")
onData('dirgo', b => {
  const [id, gkey, dkey, name] = b.dataset.dirgo.split('|'), box = $(`#${id}Dirs`);
  const v = dirView(id);
  if (!v.tree) { v.tree = true; try { localStorage.setItem(`ca.dirview.${id}`, JSON.stringify(v)); } catch { /* no storage */ } applyDirView(id); }
  const find = $(`#${id}Find`);
  if (find?.value) { find.value = ''; find.oninput?.(); }
  const g = [...$$('details.dirgroup', box)].find(x => x.dataset.key === gkey);
  if (!g) return;
  g.open = true; S.dirShut.delete(gkey);
  const d = dkey ? [...$$('details.dirdir', g)].find(x => x.dataset.key === dkey) : null;
  if (d) { d.open = true; S.dirOpen.add(dkey); }
  const scope = d || g;
  let tr = [...$$('tbody tr', scope)].find(r => r.cells[0]?.textContent.trim().includes(name));
  if (!tr) { $('tr.tmore', scope)?.click(); tr = [...$$('tbody tr', scope)].find(r => r.cells[0]?.textContent.trim().includes(name)); }
  (tr || scope).scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (tr) { tr.classList.remove('rowlit'); void tr.offsetWidth; tr.classList.add('rowlit'); }
});
onData('dtog', b => {
  const [id, k] = b.dataset.dtog.split('|'), v = dirView(id);
  v[k] = !v[k];
  try { localStorage.setItem(`ca.dirview.${id}`, JSON.stringify(v)); } catch { /* no storage */ }
  applyDirView(id);
});
S.dirShut = new Set();   // the groups open one level by default (user 2026-12-14: "expand one level"): the ones I closed
async function drawDirections(repo) {
  const id = repo === 'industry' ? 'industry' : 'infra', box = $(`#${id}Dirs`);
  if (!box) return;
  const r = await api(`directions?repo=${repo}&${asQ()}`).catch(e => ({ error: e.message }));
  if (r.error) { box.innerHTML = `<div class="err small">${esc(r.error)}</div>`; return; }
  if (!r.groups.length) { box.innerHTML = `<div class="empty">no direction branches on this node — tools/directions/build.mjs writes them; a Radicle fetch brings others'</div>`; return; }
  const line = r.reserve_below_pct ?? 20, days = r.window_days ?? 30;
  const resBar = (pct) => resvBar(pct, line, days);
  // every item of a direction as a row (built, machines, generic GSPs, known GSPs), the same columns as Provisioned
  const placeOf = (g, d) => `${g.group} / ${d.direction}`;
  const itemsOf = (g, d) => [
    ...(d.built || []).map(x => ({ ...x, k: 'built', icon: dirIcon(x, 'built') })),
    ...(d.machines || []).map(x => ({ ...x, k: 'machine', icon: dirIcon(x, 'machine') })),
    ...(d.generic || []).map(x => ({ ...x, k: `${x.kind} · generic`, icon: dirIcon(x, x.kind) })),
    ...(d.gsps || []).map(x => ({ ...x, k: `${x.kind || 'mixed'} · GSP`, icon: dirIcon(x, x.kind) })),
  ].map(x => ({ ...x, place: g ? placeOf(g, d) : 'not placed yet', gkey: g ? g.target : `unplaced:${id}`, dkey: g ? d.target : null }))
    .map((x, i) => ({ x, i })).sort((a, b) => (b.x.capacity != null) - (a.x.capacity != null) || a.i - b.i).map(o => o.x);   // the ones with vouchers first
  const nameCell = (x) => { const known = x.repo && x.id && !String(x.target).startsWith('gen:');
    const nm = known && (x.kind === 'good' || x.kind === 'service') && !STATIC ? `<a class="trace" data-dirmake="${esc(x.kind)}|${esc(x.id)}" title="make it / offer it (New GSP)">${esc(x.name)}</a>`
      : known && (x.kind === 'industry' || x.kind === 'obligation') && !STATIC ? `<a class="trace" data-dirprov="${esc(x.repo)}/${esc(x.id)}" title="${x.kind === 'obligation' ? 'do the work' : 'provide it'}: register its vouchers">${esc(x.name)}</a>` : esc(x.name);
    return `${dic(x.icon)}${nm}${x.ledger ? ' <span class="muted small" title="defined in the ledger">✦</span>' : ''}${x.gsp_phase ? ` <span class="flag ${PHASE_FLAG[x.gsp_phase] || ''}">${esc(x.gsp_phase)}</span>` : ''}${x.prio?.shortage ? ' <span class="flag red" title="a passed shortage vote: P1">🔺 shortage</span>' : ''}`; };
  // next month's capacity: this month's (left + used) × its priority ÷ the mean of the others' (user 2026-12-18)
  const planCell = (x) => { if (x.plan == null) return '<span class="muted small">—</span>';
    const f = x.plan_factor ?? 1, cls = f > 1 ? 'ok' : f < 1 ? 'warn' : 'muted';
    return `<b class="mono">${x.plan}</b> <span class="small ${cls}" title="${x.capacity + x.used} this month × ${f}${x.plan_mean != null ? ` (its priority ÷ the others' mean ${x.plan_mean})` : ' (no priority to compare)'}">×${f}</span>`; };
  const cols = (withPlace) => [
    { h: 'item', s: x => x.name, f: nameCell },
    ...(withPlace ? [{ h: 'group / direction', s: x => x.place, f: x => `<a class="trace small" data-dirgo="${esc(id)}|${esc(x.gkey)}|${esc(x.dkey || '')}|${esc(x.name)}" title="open it in Groups & directions">${esc(x.place)}</a>` }] : []),
    { h: 'kind', s: x => x.k, f: x => `<span class="chip">${dic(DIR_KIND_IC[x.k.split(' ')[0]] || '•')}${esc(x.k)}</span>` },
    { h: 'value', n: 1, s: x => x.value ?? -1, f: x => (x.value ? glb(x.value) : '<span class="muted small">—</span>') },
    { h: 'capacity', n: 1, s: x => x.capacity ?? -1, f: x => (x.capacity == null ? '<span class="muted small">—</span>' : `<b class="mono">${x.capacity}</b>${x.unit ? ` <span class="muted small">${esc(x.unit)}</span>` : ''}`) },
    { h: `used ${days} d`, n: 1, s: x => x.used ?? -1, f: x => (x.used == null ? '<span class="muted small">—</span>' : `<span class="mono">${x.used}</span>`) },
    { h: 'reserve %', n: 1, s: x => x.reserve_pct ?? 1e9, f: x => resBar(x.reserve_pct) },
    { h: 'next month', n: 1, s: x => x.plan ?? -1, f: planCell },
    { h: 'priority', s: x => (x.prio?.marker ? Number(x.prio.marker.slice(1)) : 9), f: x => (x.target ? prioHtml(x.target, x.prio || { mine: 0 }) : prioOf(x.prio || {}) || '<span class="muted small">—</span>') },
  ];
  // the find box filters the rows of every table here (and hides the directions with none left)
  S.dirQ = S.dirQ || {};
  const hay = (x) => `${x.name} ${x.k} ${x.place}`.toLowerCase();
  const filter = (x) => !S.dirQ[id] || hay(x).includes(S.dirQ[id]);
  const dirRows = new Map();
  const open = (k) => (S.dirOpen.has(k) ? ' open' : ''), openG = (k) => (S.dirShut.has(k) ? '' : ' open');
  const unplaced = itemsOf(null, { gsps: r.unplaced || [] });
  box.innerHTML = r.groups.map(g => `<details class="dirgroup" data-key="${esc(g.target)}"${openG(g.target)}><summary><b>${dic(DIR_GROUP_IC[g.group] || '🗂️')}${esc(g.group)}</b> ${prioHtml(g.target, g.prio)} <span class="muted small">${g.directions.length} directions · ${g.directions.reduce((a, d) => a + d.gsps.length, 0)} known GSPs</span></summary>
    ${g.directions.map(d => { const rows = itemsOf(g, d); dirRows.set(d.target, rows); const held = rows.filter(x => x.capacity != null).length;
      return `<details class="dirdir" data-key="${esc(d.target)}"${open(d.target)}><summary><b>${dic(DIR_DIR_IC[d.direction] || '🧭')}${esc(d.direction)}</b> ${prioHtml(d.target, d.prio)} <span class="muted small">${rows.length} items${held ? ` · ${held} with vouchers` : ''} · ${d.gsps.length} known · <code>${esc(d.branch)}</code></span></summary><div class="dirlist">
      ${table(cols(false), rows, 'nothing here yet', { key: `dir-${d.target}`, searchMin: 12, limit: 25, filter })}</div></details>`; }).join('')}</details>`).join('')
    + (unplaced.length ? `<details class="dirgroup" data-key="unplaced:${id}"${openG(`unplaced:${id}`)}><summary><b>${dic('📍')}Not placed yet</b> <span class="muted small">${unplaced.length} — new ones whose group has no direction</span></summary><div class="dirlist">${table(cols(false), unplaced, 'none', { key: `dir-unplaced-${id}`, searchMin: 12, limit: 25, filter })}</div></details>` : '');
  for (const d of $$('details[data-key]', box)) d.addEventListener('toggle', () => {
    if (d.classList.contains('dirgroup')) { if (d.open) S.dirShut.delete(d.dataset.key); else S.dirShut.add(d.dataset.key); }
    else if (d.open) S.dirOpen.add(d.dataset.key); else S.dirOpen.delete(d.dataset.key);
  });
  // everything provisioned here in one list, sortable by capacity (units), monthly reserve %, kind (user 2026-12-16)
  const prov = [...[...dirRows.values()].flat(), ...unplaced];
  // the first priorities: everyone's, the highest first
  const top = [...r.groups.flatMap(g => [g, ...g.directions.map(d => ({ ...d, name: `${g.group} / ${d.direction}` }))]).map(x => ({ ...x, name: x.name || x.group })), ...prov].filter(x => x.prio?.people).sort((a, b) => b.prio.avg - a.prio.avg || b.prio.people - a.prio.people).slice(0, 8);
  $(`#${id}Top`).innerHTML = top.length ? `<span class="muted">first:</span> ${top.map(x => `${esc(x.name)} ${prioOf(x.prio)}`).join(' · ')}` : '<span class="muted">no priorities yet — the ▲ on any group, direction or GSP</span>';
  // the votes the shortages triggered (user 2026-12-16: "Under the Infrastructure and under the Industry the triggered
  // votes should be shown"): open first, each with its reserve and whether I voted
  const votes = r.votes || [];
  $(`#${id}Votes`).innerHTML = votes.length ? `<div class="capvh">🔺 <b>Shortage votes</b> <span class="muted small">${votes.filter(v => v.status === 'open').length} open · the ledger opens one when an item's monthly reserve falls under ${line} %; passed, it is P1</span></div>`
    + votes.map((v, i) => `${i === votes.findIndex(x => x.status !== 'open') ? `<details class="small capold"><summary class="muted">${votes.filter(x => x.status !== 'open').length} closed</summary>` : ''}<div class="capv ${esc(v.status)}"><span class="flag ${v.status === 'open' ? 'red' : v.status === 'passed' ? 'passed' : 'fresh'}">${v.status === 'open' ? '● open' : esc(String(v.status).replace(/_/g, ' '))}</span>
      <a href="#governance" data-goprop="${esc(v.id)}" class="capt">${esc(v.name || v.title)}</a> ${resBar(v.reserve_pct)}
      <span class="muted small">${v.capacity ?? '—'} left · ${v.used ?? '—'} used · ${v.votes} vote${v.votes === 1 ? '' : 's'} · ${v.status === 'open' ? `closes ${day(v.closes_at)}` : day(v.closes_at)}</span>
      ${v.status === 'open' ? (v.mine != null ? `<span class="ok small">✓ voted ${v.mine > 0 ? '+' : ''}${v.mine}</span>` : `<button class="small" data-goprop="${esc(v.id)}">🗳️ vote</button>`) : ''}</div>`).join('') + (votes.some(x => x.status !== 'open') ? '</details>' : '') : `<div class="capvh">🔺 <b>Shortage votes</b> <span class="muted small">none yet — the ledger opens one when an item's monthly reserve falls under ${line} %; passed, it is P1</span></div>`;
  // the ones with vouchers in the ledger first, the lowest reserve on top (a header click sorts otherwise)
  const provSorted = [...prov].sort((x, y) => (y.capacity != null) - (x.capacity != null) || (x.reserve_pct ?? 1e9) - (y.reserve_pct ?? 1e9) || (y.capacity ?? 0) - (x.capacity ?? 0));
  const held = prov.filter(x => x.capacity != null).length;
  $(`#${id}Prov`).innerHTML = `<div class="provfold"><div class="muted small">📊 ${prov.length} items · ${held} with vouchers in the ledger — sort by capacity, monthly reserve %, kind or priority (click a header); ▲ signs my priority</div>${table(cols(true), provSorted, 'nothing provisioned yet', { key: `prov-${id}`, searchMin: 8, limit: 15 })}</div>`;
  // three toggle buttons (user 2026-12-16): the shortage votes, the Provisioned list, the groups → directions tree
  const view = dirView(id), nOpen = votes.filter(v => v.status === 'open').length;
  let bar = $(`#${id}Toggles`);
  if (!bar) { $(`#${id}Votes`).insertAdjacentHTML('beforebegin', `<div class="dirtoggles" id="${id}Toggles"></div>`); bar = $(`#${id}Toggles`); }
  bar.innerHTML = [['votes', `🔺 Shortage votes`, nOpen ? `${nOpen} open` : votes.length ? `${votes.length} closed` : '0'], ['prov', '📊 Provisioned', `${held}/${prov.length}`], ['tree', '🗂️ Groups & directions', `${r.groups.length}`]]
    .map(([k, label, n]) => `<button type="button" class="dtog${view[k] ? ' on' : ''}" data-dtog="${id}|${k}" aria-pressed="${view[k]}">${label} <span class="ocount">${n}</span></button>`).join('');
  applyDirView(id);
  const find = $(`#${id}Find`);
  find.oninput = () => {
    const q = find.value.trim().toLowerCase();
    S.dirQ[id] = q;
    for (const t of $$('.tbl', box)) redraw(t);
    for (const d of $$('details.dirdir', box)) { const hit = !q || (dirRows.get(d.dataset.key) || []).some(x => hay(x).includes(q)) || d.querySelector('summary').textContent.toLowerCase().includes(q); d.classList.toggle('hidden', !hit); if (q && hit) d.open = true; }
    for (const g of $$('details.dirgroup', box)) { const hit = !q || $$('details.dirdir:not(.hidden)', g).length || g.querySelector('summary').textContent.toLowerCase().includes(q) || (g.dataset.key?.startsWith('unplaced:') && unplaced.some(x => hay(x).includes(q))); g.classList.toggle('hidden', !hit); if (q && hit) g.open = true; }
  };
  if (find.value) find.oninput();
}
onData('prioset', async (b) => {
  const box = b.closest('.prio'), target = box.dataset.target, n = Number(b.dataset.prioset), mine = Number(box.dataset.mine) || 0;
  if (STATIC) { roNote(); return; }
  const value = n === mine ? 0 : n, paint = (v) => $$('.psym', box).forEach((x, i) => x.classList.toggle('on', i < v));
  paint(value); box.classList.add('busy'); box.classList.remove('err');
  try {
    const r = await post('act', { type: 'priority', body: { target, value } });
    if (r.applied === false) throw new Error(r.why);
    box.dataset.mine = String(value);
    clearTimeout(S.dirRedraw);   // everyone's markers again, once the clicks settle
    S.dirRedraw = setTimeout(() => { for (const k of ['infrastructure', 'industry']) if (!$(`#${k === 'industry' ? 'industry' : 'infra'}Panel`)?.classList.contains('secoff')) drawDirections(k).catch(() => {}); }, 900);
  } catch (e) { paint(mine); box.classList.add('err'); box.title = e.message; }
  finally { box.classList.remove('busy'); }
});
onData('dirmake', b => { const [gsp, def] = b.dataset.dirmake.split('|'); openNewGsp(gsp, def, `pool:${S.me.wallet?.region || 'global'}`); });
onData('dirprov', b => prefill('gsp_register', { def: b.dataset.dirprov, units: 1 }));

// ---- a governance proposal drafted by the 8B (user 2026-12-09: "use 8B to analyze the market and the person needs …
// the proposal for governance change is a deeper analysis required that takes my text and analysis he made and show
// the proposal"): the ledger facts, the 8B's analysis, then the proposal — edited and signed in this tab
function setupProposalDraft() {
  const out = $('#gdOut'), box = $('#gdAnalysis'), form = $('#gdForm');
  const ask = async (noLlm) => {
    const t0 = Date.now();
    out.className = 'small muted'; out.textContent = noLlm ? 'reading the ledger…' : 'the 8B is analysing… (the OCI gate takes minutes)';
    const tick = noLlm ? null : setInterval(() => { out.textContent = `the 8B is analysing… ${Math.round((Date.now() - t0) / 1000)} s (the OCI gate takes minutes; up to 30)`; }, 1000);
    // the button shows it is working and what the 8B has found so far shows as it writes (user 2026-12-09: "should be like
    // the project 8B flow")
    const btn = noLlm ? $('#gdFacts') : $('#gdAsk'), label = btn.textContent;
    $('#gdAsk').disabled = $('#gdFacts').disabled = true;
    btn.classList.add('busy'); btn.textContent = noLlm ? 'reading the ledger…' : '⏳ the 8B is analysing…';
    form.innerHTML = '';
    box.innerHTML = noLlm ? '' : '<div class="live small"><div class="muted">✍ the 8B is reading the market facts and your text — its findings show here as it writes</div></div>';
    try {
      const body = { text: $('#gdText').value.trim(), ...(noLlm ? { no_llm: true } : {}) };
      const r = noLlm ? await post('proposal-draft', body) : await postStream('proposal-draft', body, (pj) => {
        form.innerHTML = '';
        box.innerHTML = liveView(pj, [['analysis', 'the 8B’s analysis'], ['kind', 'kind'], ['title', 'title'], ['text', 'the proposal'], ['path', 'rule'], ['value', 'new value'], ['items', 'each member gets'], ['risks', 'risks'], ['needs', 'it would need to know'], ['questions', 'it asks you']]);
      });
      out.className = 'small muted';
      out.textContent = r.source === '8b' ? `the 8B's analysis and proposal, checked (${Math.round(r.ms / 1000)} s)` : `from the ledger facts${r.llm_error && !noLlm ? ` — ${r.llm_error}` : ''}`;
      drawProposalDraft(r);
    } catch (e) {
      out.className = 'small err';
      out.textContent = /failed to fetch|networkerror|load failed/i.test(e.message) ? `lost the connection to this node after ${Math.round((Date.now() - t0) / 1000)} s — is it still running?` : e.message;
    } finally { if (tick) clearInterval(tick); btn.classList.remove('busy'); btn.textContent = label; $('#gdAsk').disabled = $('#gdFacts').disabled = false; }
  };
  $('#gdAsk').onclick = () => ask(false);
  $('#gdFacts').onclick = () => ask(true);
  const li = (xs, cls = '') => xs?.length ? `<ul class="small ${cls}">${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  function drawProposalDraft(r) {
    const f = r.facts, d = r.draft;
    box.innerHTML = `<details class="small"><summary>the facts (${f.members} members, ${f.trades_30d} trades in 30 days, average trade rating ${f.avg_trade})</summary>
        <table class="mini"><thead><tr><th>wanted more than offered</th><th>wished</th><th>by</th><th>offered</th><th>pool</th></tr></thead><tbody>
        ${f.scarce.map(x => `<tr><td>${esc(x.name)}</td><td>${x.wished}</td><td>${x.wishers}</td><td>${x.offered}</td><td>${x.pool}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">none</td></tr>'}</tbody></table>
        <div>little wished: ${f.idle.map(x => `${esc(x.name)} (offered ${x.offered}, pool ${x.pool})`).join(', ') || '—'}</div>
        <div>🏗️ priorities (Infrastructure · Industry): ${(f.priorities || []).map(p => `${esc(p.name)} ${p.shortage ? '<span class="flag red">🔺 P1</span>' : `<span class="flag ${PRIO_MARK[p.marker] || ''}">${p.marker}</span>`}`).join(' · ') || '—'}</div>
        <div>📉 shortages (monthly reserve under 20 %): ${(f.shortages || []).map(x => `${esc(x.name)} <b class="err">${x.reserve_pct} %</b> (${x.capacity} left, ${x.used} used)`).join(' · ') || 'none'}</div>
        <div>monthly package: ${f.package?.items?.map(x => `${esc(x.id)} ×${x.units}${x.short ? ` <span class="flag yellow">short ${x.short}</span>` : ''}`).join(', ') || '—'} · obligations ${f.obligations.pct ?? '—'} % done</div>
      </details>
      ${r.analysis?.length ? `<h4>${r.source === '8b' ? 'The 8B’s analysis' : 'What the ledger shows'}</h4>${li(r.analysis)}` : ''}
      ${r.why ? `<div class="muted small">${esc(r.why)}</div>` : ''}
      ${r.risks?.length ? `<h4>Risks</h4>${li(r.risks, 'muted')}` : ''}
      ${r.needs?.length ? `<h4>It would need to know</h4>${li(r.needs, 'muted')}` : ''}
      ${r.questions?.length ? `<h4>It asks you</h4><div class="small">${r.questions.map((q, i) => `<label class="wide">${esc(q)} <input data-gdq="${i}" placeholder="my answer"></label>`).join('')}<div class="row"><button type="button" class="small" id="gdReask">answer &amp; draft again (8B)</button></div></div>` : ''}
      ${r.problems?.length ? `<div class="small">checked: ${r.problems.map(esc).join(' · ')}</div>` : ''}`;
    $('#gdReask')?.addEventListener('click', () => {
      const qa = r.questions.map((q, i) => [q, $(`[data-gdq="${i}"]`, box).value.trim()]).filter(([, a]) => a);
      if (qa.length) $('#gdText').value = `${$('#gdText').value.trim()}\n${qa.map(([q, a]) => `${q} — ${a}`).join('\n')}`.trim();
      ask(false);
    });
    const rules = r.rules || [];
    form.innerHTML = `<h4>The proposal</h4><div class="kv">
      <span class="k">kind</span><select name="gd_kind">${['text', 'rule_change', 'monthly_package', 'capacity_increase'].map(k => `<option ${k === d.kind ? 'selected' : ''}>${k}</option>`).join('')}</select>
      <span class="k gd-cap">item short of capacity</span><select name="gd_def" class="gd-cap"><option value=""></option>${defOptions()}</select>
      <span class="k">title</span><input name="gd_title" value="${esc(d.title || '')}" maxlength="100">
      <span class="k gd-rule">rule</span><select name="gd_path" class="gd-rule"><option value=""></option>${rules.map(x => `<option value="${esc(x.path)}" ${x.path === d.path ? 'selected' : ''}>${esc(x.path)} = ${esc(String(x.value))}${x.bounds ? ` [${x.bounds[0]}..${x.bounds[1]}]` : ''}</option>`).join('')}</select>
      <span class="k gd-rule">new value</span><input name="gd_value" class="gd-rule" value="${d.value === undefined ? '' : esc(String(d.value))}" size="8">
      <span class="k gd-pkg">each member gets</span><div class="gd-pkg" data-rows="gd_items"><div class="rowbox"></div><button type="button" class="small" id="gdAdd">+ add</button></div>
      <span class="k">voting days</span><input name="gd_days" value="${d.vote_days || 14}" size="4" inputmode="numeric">
      <span class="k">text</span><textarea name="gd_text" rows="6">${esc(d.text || '')}</textarea>
    </div>
    <div class="row"><button type="submit">Sign the proposal</button> <span id="gdRes" class="small"></span></div>`;
    const ibox = $('[data-rows="gd_items"] .rowbox', form);
    (d.items || []).forEach(x => addRow(ibox, 'wants', { def: x.def, units: x.units }));
    $('#gdAdd').onclick = () => addRow(ibox, 'wants', {});
    const show = () => { const k = $('[name=gd_kind]', form).value; $$('.gd-rule', form).forEach(e => e.classList.toggle('hidden', k !== 'rule_change')); $$('.gd-pkg', form).forEach(e => e.classList.toggle('hidden', k !== 'monthly_package')); $$('.gd-cap', form).forEach(e => e.classList.toggle('hidden', k !== 'capacity_increase')); };
    if (d.def) { const sel = $('[name=gd_def]', form), v = `${d.def.repo}/${d.def.id}`; if (![...sel.options].some(o => o.value === v)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(defName(d.def.id))}</option>`); sel.value = v; }
    $('[name=gd_kind]', form).onchange = show; show();
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const res = $('#gdRes'), kind = $('[name=gd_kind]', form).value, v = $('[name=gd_value]', form).value.trim();
      const body = { kind, title: $('[name=gd_title]', form).value.trim(), text: $('[name=gd_text]', form).value.trim(), vote_days: Number($('[name=gd_days]', form).value) || 14 };
      if (kind === 'rule_change') Object.assign(body, { path: $('[name=gd_path]', form).value, value: v === 'true' ? true : v === 'false' ? false : Number(v) });
      if (kind === 'capacity_increase') { const v2 = $('[name=gd_def]', form).value; if (!v2) { res.className = 'small err'; res.textContent = 'which item is short?'; return; } const [repo, ...id] = v2.split('/'); body.def = { repo, id: id.join('/') }; }
      if (kind === 'monthly_package') body.items = $$('.rowpair', ibox).map(r => { const [repo, ...id] = r.querySelector('[data-r=def]').value.split('/'); return { def: { repo, id: id.join('/') }, units: Math.trunc(Number(r.querySelector('[data-r=units]').value)) }; }).filter(x => x.def.id && x.units >= 1);
      if (!body.title) { res.className = 'small err'; res.textContent = 'a title, please'; return; }
      res.className = 'small muted'; res.textContent = 'signing…';
      try {
        const a = await post('act', { type: 'proposal', body });
        if (a.applied === false) throw new Error(a.why);
        res.className = 'small ok'; res.textContent = `proposed — open for votes for ${body.vote_days} days${a.sandbox ? ' (sandbox)' : ''}`;
        S.focusProp = a.event?._hash;
        loaded.governance = false;
        setTimeout(() => renderGovernanceTab().then(() => focusProp?.()).catch(e => console.error(e)), 300);
      } catch (e) { res.className = 'small err'; res.textContent = e.message; }
    };
  }
}

// how the votes spread over −6..+6 (power-weighted heights, minus red)
function voteSpread(votes) {
  const W = 260, H = 46, bw = W / 13, cnt = new Map();
  for (const v of votes) cnt.set(v.value, (cnt.get(v.value) || 0) + (v.power || 1));
  const max = Math.max(1, ...cnt.values());
  let s = `<svg width="${W}" height="${H + 12}" viewBox="0 0 ${W} ${H + 12}" role="img" aria-label="vote spread">`;
  for (let x = -6; x <= 6; x++) {
    const h = ((cnt.get(x) || 0) / max) * H, i = x + 6;
    s += `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="${x < 0 ? '#d95926' : x === 0 ? '#888' : '#3fae6a'}"><title>${x > 0 ? '+' : ''}${x}: ${Math.round((cnt.get(x) || 0) * 10) / 10} (power-weighted)</title></rect>`;
    if (x % 3 === 0) s += `<text x="${(i * bw + bw / 2).toFixed(1)}" y="${H + 11}" font-size="9" text-anchor="middle" fill="#999">${x > 0 ? '+' : ''}${x}</text>`;
  }
  return s + '</svg>';
}

// Disputes and their juries (user 2026-12-16: exception-only officers): a dispute is the trigger — it wakes a jury drawn
// from its region's dispute officers (the genesis officers before any election); quorum of them agreeing decides. A
// juror sees "waiting for my verdict" and gives it here, once.
function renderDisputes(st) {
  const list = Array.isArray(st.disputes) ? st.disputes : [], me = S.actAs || S.me.id;
  const flag = { open: 'yellow', upheld: 'red', dismissed: 'passed', hung: 'fresh' };
  const mineOpen = (d) => d.status === 'open' && d.jury.some(j => j.id === me && !j.spoke);
  const juryHtml = (d) => d.jury.length ? d.jury.map(j => `<span class="chip${j.id === me ? ' me' : ''}" title="${j.spoke ? 'gave a verdict' : 'not yet'}">${j.spoke ? '✓' : '…'} ${esc(j.name)}</span>`).join(' ') + ` <span class="muted small">${d.quorum} of ${d.jury.length} decide${d.genesis ? ' · genesis officers (no dispute officer elected in the region)' : ''}</span>` : '<span class="muted small">no jury: no dispute officer in the region</span>';
  const verdictsHtml = (d) => (d.verdicts || []).map(v => `<div class="small"><b>${esc(v.name)}</b>: ${v.upheld ? `upheld${v.action ? ` · ${esc(v.action.replace(/_/g, ' '))}` : ''}${Number.isInteger(v.amount) ? ` ${v.amount}` : ''}` : 'dismissed'}${v.note ? ` — ${esc(v.note)}` : ''} <span class="muted">${day(v.at)}</span></div>`).join('');
  const form = (d) => `<div class="row jform" data-jd="${esc(d.id)}"><b class="small">my verdict:</b>
    <select data-jr="verdict"><option value="dismissed">dismiss</option><option value="upheld">uphold</option></select>
    <select data-jr="action"><option value="">— no action (ratings only)</option>${d.about_name ? '<option value="revoke_good">revoke the voucher</option>' : ''}<option value="sybil">a fake person (sybil)</option>${isBarter() ? '' : '<option value="refund">refund (gL)</option>'}</select>
    ${isBarter() ? '' : '<input data-jr="amount" size="6" inputmode="numeric" placeholder="amount">'}
    <input data-jr="note" size="30" placeholder="why (the others see it)">
    <button type="button" class="small" data-jgo="${esc(d.id)}">sign my verdict</button> <span class="small"></span></div>`;
  const waiting = list.filter(mineOpen);
  $('#disputes').innerHTML = (waiting.length ? `<div class="jwait">⚖ <b>${waiting.length} dispute${waiting.length === 1 ? '' : 's'} wait${waiting.length === 1 ? 's' : ''} for my verdict</b> <span class="muted small">— I am on the jury</span></div>` : '')
    + (list.length ? list.map(d => `<div class="prop dispute" id="disp-${esc(d.id)}">
      <div class="row"><span class="flag ${flag[d.status] || ''}">${esc(d.status)}</span> <b>${esc(d.claim.replace(/_/g, ' '))}</b>${d.about_name ? ` · ${esc(d.about_name)}${d.accused_name ? ` <span class="muted small">of ${esc(d.accused_name)}</span>` : ''}` : ''}
        <span class="muted small" style="margin-left:auto">${esc(d.region)} · opened by ${esc(d.by_name)} · ${day(d.at)}</span></div>
      ${d.evidence ? `<div class="small muted">${esc(d.evidence.slice(0, 300))}</div>` : ''}
      <div class="small">jury: ${juryHtml(d)}</div>${verdictsHtml(d)}
      ${mineOpen(d) ? form(d) : ''}</div>`).join('') : '<div class="empty">no disputes — officers stay asleep: they act only when a member opens a dispute or the ledger finds an equivocation</div>');
  onData('jgo', async b => {
    const f = b.closest('.jform'), up = f.querySelector('[data-jr=verdict]').value === 'upheld', action = f.querySelector('[data-jr=action]').value, amount = Number(f.querySelector('[data-jr=amount]')?.value);
    const note = f.querySelector('[data-jr=note]').value.trim();
    const verdict = up ? { upheld: true, ...(action ? { action } : {}), ...(action === 'refund' && Number.isInteger(amount) && amount > 0 ? { amount: Math.round(amount * 100) } : {}), ...(note ? { note } : {}) } : { upheld: false, ...(note ? { note } : {}) };
    b.disabled = true;
    const r = await submitAct('resolve', { dispute: b.dataset.jgo, verdict }, b.dataset.jgo, b.nextElementSibling);
    if (!r || r.applied === false) b.disabled = false; else setTimeout(() => renderGovernanceTab().catch(() => {}), 600);
  });
  return waiting.length;
}

// an election for an empty office (the ledger opens it, user 2026-12-18): the yes per candidate, the most first
function candTally(p) {
  const m = new Map((p.body?.candidates || []).map(c => [c, 0]));
  for (const v of p.votes || []) if (v.value > 0 && v.candidate) m.set(v.candidate, (m.get(v.candidate) || 0) + v.value);
  return [...m].sort((a, b) => b[1] - a[1]);
}
// its ballot: the suggested (the region's best rated), then any other member of the region (me too: I can stand)
function candOptions(p) {
  const sug = p.body?.candidates || [], reg = p.region;
  const others = (S.choices?.persons || []).filter(x => x.g === 'members' && !sug.includes(x.v) && (reg === 'global' || x.l.includes(` · ${reg}`)));
  return `<option value="">— who —</option><optgroup label="suggested (the best rated)">${sug.map(c => `<option value="${esc(c)}">${esc(nameOf(c))}${c === S.me.id ? ' (me)' : ''}</option>`).join('')}</optgroup>`
    + (others.length ? `<optgroup label="another member of ${esc(reg)}">${others.map(x => `<option value="${esc(x.v)}">${esc(x.l)}</option>`).join('')}</optgroup>` : '');
}
function renderGovernance(st, props) {
  const G = S.me.rules.governance || {};
  const passPct = G.pass_pct ?? 60, quorum = G.min_votes ?? 10;
  const rank = (p) => (p.status === 'open' ? 0 : 1);
  $('#proposals').innerHTML = props.length ? props.sort((a, b) => rank(a) - rank(b) || (a.at < b.at ? 1 : -1)).map(p => {
    const L = p.live || p.tally || {};
    const status = p.status === 'open' ? 'open' : p.status;
    const votes = [...(p.votes || [])].sort((a, b) => a.value - b.value);
    const minus = votes.filter(v => v.value < 0);
    const need = Math.max(quorum, p.min_votes || 0);
    const left = p.status === 'open' ? Math.max(0, (Date.parse(p.closes_at) - Date.parse(st.as_of)) / 864e5) : 0;
    const mine = votes.find(v => v.who === S.me.id);
    return `<div class="prop" id="prop-${esc(p.id)}">
      <div class="row"><span class="flag ${esc(status)}">${esc(String(status).replace(/_/g, ' '))}</span><span class="title">${esc(p.body?.title || p.kind)}</span><span class="muted small">${esc(p.kind.replace(/_/g, ' '))} · ${esc(p.region || '')} · by ${who(p.author)} · ${day(p.at)} → ${day(p.closes_at)}${p.status === 'open' ? ` · <b>closes in ${left < 1 ? `${Math.round(left * 24)} h` : `${Math.round(left * 10) / 10} days`}</b>` : ''}</span></div>
      <div class="gov">
        <div class="kv">
          <span class="k">positive share</span><div class="vote-row"><div class="bar pass" title="passes above ${passPct} % weighted positive"><i style="width:${L.positive_pct || 0}%"></i><b style="left:${passPct}%"></b></div><span class="mono">${L.positive_pct ?? 0} %</span></div>
          <span class="k">votes / quorum</span><div class="vote-row"><div class="bar" title="needs ${need} votes"><i style="width:${Math.min(100, (100 * (L.n || 0)) / need)}%"></i></div><span class="mono">${L.n ?? 0} / ${need}</span></div>
          <span class="k">mean (−6..+6)</span><div class="vote-row"><div class="bar mean" title="rework when the mean is ≤ ${G.rework_mean ?? -3}"><b style="left:${((Number(L.mean) || 0) + 6) / 12 * 100}%"></b></div><span class="mono">${L.mean ?? '—'}</span></div>
          <span class="k">${p.status === 'open' ? 'heading for' : 'result'}</span><b>${esc(String(L.verdict || '').replace(/_/g, ' '))}</b>
          ${p.body?.amount ? `<span class="k">amount</span><span>${gl(p.body.amount)} → ${who(p.body.to)}${p.paid ? ' <span class="ok">paid</span>' : ''}</span>` : ''}
          ${p.body?.holding && p.body?.units ? `<span class="k">pool vouchers</span><span>${p.body.units} × ${shortHash(p.body.holding)} → ${who(p.body.to)}${p.paid ? ' <span class="ok">handed over</span>' : ''}</span>` : ''}
          ${p.kind === 'rule_change' ? `<span class="k">rule</span><span><code>${esc(p.body?.path)}</code> → ${esc(JSON.stringify(p.body?.value))}</span>` : ''}
          ${p.kind === 'monthly_package' ? `<span class="k">package / person</span><span>${(p.body?.items || []).map(i => `${esc(defName(i.def?.id || i.def))} ×${i.units}${i.obligation ? ' <span class="flag yellow">obligation</span>' : ''}`).join(' · ')}</span>` : ''}
          ${p.body?.role ? `<span class="k">role</span><span>${p.body.new_role ? `🆕 a new kind: <b>${esc(p.body.new_role)}</b> · ` : ''}${esc(p.body.role.replace(/_/g, ' '))}${p.body.vacancy ? '' : ` · ${who(p.body.person)}`}</span>` : ''}
          ${p.body?.vacancy ? `<span class="k">candidates</span><span>${candTally(p).map(([c, n]) => `${who(c)} <b class="mono">${n}</b>`).join(' · ') || '—'}${p.elected ? ` · <span class="ok">elected ${who(p.elected)}</span>` : ''} <span class="muted small">— opened by the ledger: no ${esc(p.body.role.replace(/_/g, ' '))} in ${esc(p.region)}; a yes names who, the most yes wins</span></span>` : ''}
          ${p.body?.days ? `<span class="k">${p.kind === 'militia_mandate' ? 'mandate' : 'term'}</span><span>${p.body.days} days</span>` : ''}
          ${p.body?.mandate ? `<span class="k">mandate</span><span>${esc(p.body.mandate)}</span>` : ''}
          ${p.kind === 'capacity_increase' ? `<span class="k">item</span><span>🔺 ${esc(p.body?.name || defName(p.body?.def?.id || p.body?.def || ''))}${p.body?.reserve_pct != null ? ` · <b class="err">${p.body.reserve_pct} %</b> of its monthly reserve (${p.body.capacity} left, ${p.body.used} used in ${p.body.window_days || 30} days)` : ''}${p.body?.auto ? ' — opened by the ledger: if it passes, it is P1' : ''}</span>` : ''}
          ${p.body?.auto && p.kind === 'officer_recall' ? `<span class="k">why</span><span class="err">the officer's feedback fell to ${p.body.score?.pct} % (${p.body.score?.n} ratings): the ledger opened this vote itself — if it passes, the office is vacant and the region elects a new one</span>` : ''}
          ${p.body?.text ? `<span class="k">text</span><span>${esc(p.body.text)}</span>` : ''}
        </div>
        <div>${voteSpread(votes)}</div>
      </div>
      <details class="small"><summary class="muted">${votes.length} votes${minus.length ? ` · ${minus.length} minus, with comments` : ''}</summary>
        ${votes.map(v => `<div><span class="mono ${v.value < 0 ? 'err' : 'ok'}">${v.value > 0 ? '+' : ''}${v.value}</span> ${who(v.who)} <span class="muted">power ${Math.round((v.power || 1) * 100) / 100} · ${day(v.at)}</span>${v.comment ? ` — ${esc(v.comment)}` : ''}</div>`).join('')}</details>
      ${p.status === 'open' && mine ? `<div class="row small ok voted">✓ Already voted with <b class="mono">${mine.value > 0 ? '+' : ''}${mine.value}</b> <span class="muted">· ${day(mine.at)}</span>${mine.comment ? ` — ${esc(mine.comment)}` : ''}</div>`
      : p.status === 'open' ? `<div class="row voteform" data-prop="${esc(p.id)}">
        <label>my vote <input type="range" min="${G.vote_min ?? -6}" max="${G.vote_max ?? 6}" step="1" value="${mine ? mine.value : 3}"> <b class="mono vval">${mine ? mine.value : 3}</b></label>
        ${p.body?.vacancy ? `<label class="small">for <select class="vcand">${candOptions(p)}</select></label>` : ''}
        <input class="vcomment" placeholder="comment (needed for a minus vote)" size="34" value="${esc(mine?.comment || '')}">
        <button class="small vbtn">${mine ? 'change vote' : 'vote'}</button> <span class="vout small"></span>
        ${p.author === S.me.id ? '<span class="muted small">(your own proposal: you cannot vote on it)</span>' : ''}</div>` : ''}
    </div>`;
  }).join('') : '<div class="empty">no proposals yet — make one with “New proposal”</div>';
  setTimeout(focusProp, 0);
  for (const f of $$('#proposals .voteform')) {
    const r = f.querySelector('input[type=range]'), out = f.querySelector('.vout');
    r.oninput = () => { f.querySelector('.vval').textContent = (r.value > 0 ? '+' : '') + r.value; };
    f.querySelector('.vbtn').onclick = async () => {
      const value = Number(r.value), comment = f.querySelector('.vcomment').value.trim(), candidate = f.querySelector('.vcand')?.value || '';
      if (value < 0 && !comment) { out.className = 'vout small err'; out.textContent = 'a minus vote needs a comment'; return; }
      if (value > 0 && f.querySelector('.vcand') && !candidate) { out.className = 'vout small err'; out.textContent = 'a yes names who: pick the candidate'; return; }
      await submitAct('vote', { proposal: f.dataset.prop, value, ...(value > 0 && candidate ? { candidate } : {}), ...(comment ? { comment } : {}) }, f.dataset.prop, out);
    };
  }

  const offList = Array.isArray(st.officers) ? st.officers : [];
  const mand = Array.isArray(st.mandates) ? st.mandates : [];
  const genesisOff = S.me.rules.governance?.genesis_officers || [];
  const active = (x) => x.from <= st.as_of && st.as_of <= x.until;
  // every kind of officer (user 2026-12-13: "the 'Officers & mandate' (for all kind of officers)"), as compact cards with
  // an icon per role (user 2026-12-16: "Beautify the Officers & mandates with more icons and make it more compact")
  // every officer has a mandate, takes messages and feedback stars (user 2026-12-16: "post a message to the officer …
  // a rating on the officer as feedback … under 50% the voting for new officer is triggered")
  const terms = Array.isArray(st.officer_terms) ? st.officer_terms : [];
  const FB = st.officer_feedback_rules || {};
  const termOf = (o) => terms.find(t => (o.genesis ? t.id === `genesis:${o.person}` : t.id === o.proposal));
  S.offTerms = new Map(terms.map(t => [t.id, t]));
  const ROLE = {
    genesis: { icon: '🌱', cls: 'gen', title: 'Genesis officers', note: 'the founding members — the jury of a dispute only where no dispute officer is elected; they sunset region by region' },
    dispute_officer: { icon: '⚖️', cls: 'dis', title: 'Dispute officers', note: 'elected, recallable — a dispute draws 3 of them as its jury, 2 agreeing decide' },
    district_officer: { icon: '🛡️', cls: 'dst', title: 'District officers', note: 'elected, recallable — the peace officer; convenes a militia mandate' },
    militia: { icon: '🚩', cls: 'mil', title: 'Militia mandates', note: 'voted, 1..30 days, never renewed while one runs; they expire by themselves' },
    station: { icon: '🏪', cls: 'stk', title: 'Station keepers', note: 'whoever scans swaps and pick-ups at a station' },
  };
  const head = (r, n, extra = '') => `<div class="offhead ${r.cls}"><span class="oico">${r.icon}</span><b>${r.title}</b>${n ? `<span class="ocount">${n}</span>` : ''}<span class="muted small onote" title="${esc(r.note)}">${esc(r.note)}</span>${extra}</div>`;
  const stars = (m) => { const k = Math.round(m); return `<span class="ostars" title="${m}★ mean">${'★'.repeat(k)}<i>${'☆'.repeat(5 - k)}</i></span>`; };
  const card = (o, r) => {
    const t = termOf(o), f = t?.feedback, me = o.person === S.me.id;
    const live = !o.recalled && (o.genesis || active(o));
    const low = f && f.n >= (FB.min_raters ?? 3) && f.pct < (FB.recall_below_pct ?? 50);
    const mineR = t?.ratings?.find(x => x.who === S.me.id);
    const tip = esc((t?.ratings || []).map(x => `${x.name}: ${'★'.repeat(x.stars)}${x.comment ? ` — ${x.comment}` : ''}`).join('\n') || 'no ratings yet');
    const mandate = t?.mandate || o.mandate || '';
    return `<div class="ocard ${r.cls}${live ? '' : ' off'}${low ? ' low' : ''}">
      <div class="otop"><span class="oav">${r.icon}</span><div class="oname"><b>${who(o.person)}</b>${me ? ' <span class="chip me">me</span>' : ''}
        <div class="ometa"><span title="region">📍 ${esc(regionName(o.region === 'global' ? '' : o.region))}</span><span title="term">${o.genesis ? '♾️ genesis' : `🗓️ ${day(o.from)} → ${day(o.until)}`}</span>${o.recalled ? '<span class="flag yellow">recalled</span>' : live ? '' : '<span class="flag fresh">ended</span>'}</div></div>
        ${live && t && !me ? `<div class="oact"><button class="ib" data-offmsg="${esc(t.id)}" title="✉ message: something that needs attending">✉️</button><button class="ib" data-offrate="${esc(t.id)}" title="★ rate this officer${mineR ? ` (mine: ${mineR.stars}★ — again changes it)` : ''}">⭐</button></div>` : ''}</div>
      ${mandate ? `<div class="omand" title="${esc(mandate)}">📜 ${esc(mandate)}</div>` : ''}
      ${f ? `<div class="ofb" title="${tip}"><div class="ometer"><i style="width:${f.pct}%"></i><b style="left:${FB.recall_below_pct ?? 50}%"></b></div><span class="mono">${f.pct} %</span>${stars(f.mean)}<span class="muted small">${f.n ? `${f.n} 👤` : 'no ratings'}${mineR ? ` · mine ${mineR.stars}★` : ''}</span>${low ? '<span class="flag red">⚠ recall vote</span>' : ''}</div>` : ''}
    </div>`;
  };
  const group = (r, rows, empty, render = (o) => card(o, r)) => `<div class="offsec ${r.cls}">${head(r, rows.length)}${rows.length ? `<div class="ogrid">${rows.map(render).join('')}</div>` : `<div class="oempty muted small">${empty}</div>`}</div>`;
  const stations = Array.isArray(st.stations) ? st.stations : [];
  // the messages to officers: the ones to me first (what needs my attention), then the ones I sent
  const notes = Array.isArray(st.officer_notes) ? st.officer_notes : [];
  const toMe = notes.filter(n => n.to === S.me.id).reverse(), fromMe = notes.filter(n => n.from === S.me.id).reverse();
  const noteRow = (n, mine) => `<div class="offnote"><span class="oico">${mine ? '📤' : '📥'}</span><div><div class="small">${mine ? `to <b>${esc(n.to_name)}</b>` : `from <b>${esc(n.from_name)}</b>`} <span class="chip">${ROLE[n.officer]?.icon || (n.officer === 'genesis_officer' ? '🌱' : '👮')} ${esc(String(n.officer).replace(/_/g, ' '))}</span>${n.about ? ` <span class="chip">🏷️ ${esc(n.about_name || n.about.slice(0, 12))}</span>` : ''} <span class="muted">${day(n.at)}</span></div><div>${esc(n.text)}</div></div>${mine ? '' : `<button class="ib" data-offreply="${esc(n.from)}" title="reply">↩️</button>`}</div>`;
  const recallOpen = props.filter(p => p.kind === 'officer_recall' && p.status === 'open' && p.body?.auto);
  // every kind of elected officer (the built-in ones, then the members' own); an empty office: the ledger's open election
  // for it in my region (user 2026-12-18: "when no officer is ellected start a vote"), with its candidates and a vote
  const kinds = Array.isArray(st.officer_roles) && st.officer_roles.length ? st.officer_roles : [{ role: 'dispute_officer' }, { role: 'district_officer' }];
  const VAC = S.me.rules.governance?.officers?.vacancy || {};
  S.offKinds = kinds.map(k => k.role);   // the New proposal form's officer roles
  const roleMeta = (k) => ROLE[k.role] || { icon: '👮', cls: 'cus', title: `${k.name || k.role.replace(/_/g, ' ')}s`, note: `${k.mandate || ''} — a kind the members made${k.region && k.region !== 'global' ? ` in ${regionName(k.region)}` : ''}; elected, recallable` };
  const myReg = S.me.wallet?.region || 'global';
  const vacOf = (role) => props.filter(p => p.kind === 'officer_election' && p.body?.vacancy && p.status === 'open' && p.body.role === role && (p.region === myReg || myReg === 'global'));
  const lastVac = (role) => props.filter(p => p.kind === 'officer_election' && p.body?.vacancy && p.status !== 'open' && p.body.role === role && p.region === myReg).sort((a, b) => (a.closes_at < b.closes_at ? 1 : -1))[0] || null;
  const vacCard = (p) => { const mine = (p.votes || []).find(v => v.who === S.me.id), t = candTally(p);
    return `<div class="ovac"><span class="oico">🗳️</span><div><b>${esc(p.body.title)}</b> <span class="muted small">· ${(p.votes || []).length} vote${(p.votes || []).length === 1 ? '' : 's'} · closes ${day(p.closes_at)}</span>
      <div class="small">${t.map(([c, n], i) => `<span class="ochip">${i === 0 && n > 0 ? '🥇' : '👤'} ${who(c)} <b class="mono">${n}</b></span>`).join(' ')}</div></div>
      ${mine ? `<span class="ok small">✓ voted${mine.candidate ? ` for ${esc(nameOf(mine.candidate))}` : ''}</span>` : `<button class="small" data-goprop="${esc(p.id)}">🗳️ vote</button>`}</div>`; };
  $('#officers').innerHTML = `<div id="offForm" class="offform hidden"></div>`
    + (recallOpen.length ? `<div class="orecall">🗳️ ${recallOpen.map(p => `<a href="#governance" data-goprop="${esc(p.id)}">${esc(nameOf(p.body.person))}: ${esc(p.body.title)}</a>`).join(' · ')}</div>` : '')
    + (toMe.length ? `<div class="offsec inb">${head({ icon: '📥', cls: 'inb', title: 'Messages to me as an officer', note: 'activity members asked me to attend' }, toMe.length)}${toMe.map(n => noteRow(n, false)).join('')}</div>` : '')
    + (fromMe.length ? `<details class="small osent"><summary class="muted">📤 ${fromMe.length} message${fromMe.length === 1 ? '' : 's'} I sent to officers</summary>${fromMe.map(n => noteRow(n, true)).join('')}</details>` : '')
    + `<details class="small ohow"><summary class="muted">ℹ️ how feedback works</summary>1..5 ⭐ per term (again = changed), shown as % with a ${FB.prior_stars ?? 3}★ prior · at ${FB.min_raters ?? 3}+ ratings under ${FB.recall_below_pct ?? 50} % the ledger itself opens a ${FB.vote_days ?? 14}-day 🗳️ recall vote — if it passes, the region elects a new officer · genesis officers are not voted out: they go when the region elects its own.</details>`
    + group(ROLE.genesis, genesisOff.map(p => ({ person: p, region: 'global', genesis: true })), 'none')
    + kinds.map(k => { const r = roleMeta(k), vac = vacOf(k.role);
      return `<div class="offsec ${r.cls}">${head(r, offList.filter(o => o.role === k.role).length)}${vac.length ? vac.map(vacCard).join('') : ''}${offList.some(o => o.role === k.role) ? `<div class="ogrid">${offList.filter(o => o.role === k.role).map(o => card(o, r)).join('')}</div>` : vac.length ? '' : `<div class="oempty muted small">none elected${S.me.wallet?.region ? ` in ${esc(regionName(S.me.wallet.region))}` : ''} — ${lastVac(k.role) ? `the ledger's last election for it closed ${esc(String(lastVac(k.role).status).replace(/_/g, ' '))} (<a href="#governance" data-goprop="${esc(lastVac(k.role).id)}">${day(lastVac(k.role).closes_at)}</a>); the next one opens ${day(new Date(Date.parse(lastVac(k.role).closes_at) + (VAC.cooldown_days ?? 30) * 864e5).toISOString())}` : `the ledger opens an election by itself once a day (a region of ${VAC.min_members ?? 3}+ members)`}</div>`}</div>`; }).join('')
    + group(ROLE.militia, mand, 'none — ＋ New proposal: militia_mandate', m => `<div class="ocard mil${active(m) ? '' : ' off'}"><div class="otop"><span class="oav">🚩</span><div class="oname"><b>${esc(m.purpose || 'militia')}</b> <span class="flag ${active(m) ? 'red' : 'fresh'}">${active(m) ? '● active' : 'ended'}</span><div class="ometa"><span>📍 ${esc(regionName(m.region))}</span><span>🗓️ ${day(m.from)} → ${day(m.until)}</span></div></div></div></div>`)
    + `<div class="offsec stk">${head(ROLE.station, stations.length)}${stations.length ? `<div class="ochips">${stations.map(x => `<span class="ochip">🏪 <b>${who(x.id)}</b> <span class="muted">📍 ${esc(regionName(x.region))}</span> <span class="mono" title="scans">🔍 ${x.acks || 0}</span></span>`).join('')}</div>` : '<div class="oempty muted small">no station yet</div>'}</div>`
    // a new kind of officer (user 2026-12-18: "at the bottom add an option to elect a new kind of officer")
    + `<div class="offnew"><button type="button" class="small" data-offnewkind>🆕 elect a new kind of officer</button> <span class="muted small">its name, its mandate (what they attend to), the first one to hold it — the region votes on it</span></div>`;
}
// a new kind of officer: officer_election with new_role (its name → its role), its mandate and its first holder
const roleSlugOf = (name) => { const s = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40); return /_officer$/.test(s) ? s : `${s}_officer`; };
onData('offnewkind', () => {
  const reg = S.me.wallet?.region || 'global', T = S.me.rules.governance?.officers || {};
  const people = (S.choices?.persons || []).filter(x => x.g === 'members');
  offForm(`<div><b>🆕 a new kind of officer</b> <span class="muted small">— an election in ${esc(regionName(reg === 'global' ? '' : reg))}; passed, the kind exists from then on, and when nobody holds it the ledger opens its election by itself</span></div>
    <div class="row"><label class="small">name <input class="nkname" size="26" maxlength="40" placeholder="e.g. Water warden"></label> <span class="muted small nkrole"></span></div>
    <textarea class="nkmand" rows="2" cols="60" maxlength="500" placeholder="its mandate: what they attend to (and what not) — e.g. watch the wells and pipes of the district, call the repairs"></textarea>
    <div class="row"><label class="small">the first to hold it <select class="nkwho"><option value="">— who —</option>${people.map(x => `<option value="${esc(x.v)}">${esc(x.l)}</option>`).join('')}</select></label>
      <label class="small">term (days) <input class="nkdays" type="number" min="${T.term_min_days ?? 30}" max="${T.term_max_days ?? 365}" value="${T.term_days ?? 180}" style="width:5em"></label></div>`, (box, out) => {
    const name = box.querySelector('.nkname').value.trim(), mandate = box.querySelector('.nkmand').value.trim(), person = box.querySelector('.nkwho').value, days = Number(box.querySelector('.nkdays').value);
    const bad = name.length < 3 ? 'its name (3..40 characters)' : mandate.length < 10 ? 'its mandate (what they attend to)' : !person ? 'who holds it first' : '';
    if (bad) { out.className = 'small err'; out.textContent = `write ${bad}`; return; }
    const role = roleSlugOf(name);
    return submitAct('proposal', { kind: 'officer_election', new_role: name, role, mandate, person, region: reg, title: `A new kind of officer: ${name} — ${nameOf(person)} first`, ...(days ? { days } : {}) }, undefined, out);
  });
  const nm = $('#offForm .nkname');
  nm.oninput = () => { $('#offForm .nkrole').textContent = nm.value.trim().length >= 3 ? `role: ${roleSlugOf(nm.value)}` : ''; };
});
// ✉ a message to an officer about something that needs attending (optionally about a voucher of mine), ★ feedback on
// their term (1..5 + a comment), a reply to whoever wrote to me as an officer: one small form above the officer lists
function offForm(html, go) {
  const box = $('#offForm');
  box.innerHTML = `${html}<div class="row"><button class="small" data-offsend>sign</button> <button class="small" data-offclose>×</button> <span class="offoutbox"><span class="small"></span></span></div>`;
  box.classList.remove('hidden');
  revealSec(box);
  box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  box.querySelector('textarea, select')?.focus();
  box.querySelector('[data-offsend]').onclick = async () => {
    const r = await go(box, box.querySelector('.offoutbox > span'));
    if (r && r.applied !== false) setTimeout(() => renderGovernanceTab().catch(() => {}), 600);   // the new % / the message shows
  };
}
onData('offclose', () => $('#offForm')?.classList.add('hidden'));
onData('offmsg', b => {
  const t = S.offTerms?.get(b.dataset.offmsg);
  if (!t) return;
  offForm(`<div><b>✉ to ${esc(t.name)}</b> <span class="muted small">(${esc(t.role.replace(/_/g, ' '))}) — what needs attending</span></div>
    <textarea class="offtext" rows="3" cols="60" placeholder="what happened, where, who — the officer sees it in their messages"></textarea>
    <div><label class="small">about <select class="offabout"><option value="">— nothing specific</option>${myHoldingOptions()}</select></label></div>`, (box, out) => {
    const text = box.querySelector('.offtext').value.trim(), about = box.querySelector('.offabout').value;
    if (!text) { out.className = 'small err'; out.textContent = 'write what needs attending'; return; }
    return submitAct('gsp_note', { to: t.person, officer: t.role, text, ...(about ? { about } : {}) }, undefined, out);
  });
});
onData('offrate', b => {
  const t = S.offTerms?.get(b.dataset.offrate);
  if (!t) return;
  const mine = t.ratings?.find(r => r.who === S.me.id);
  offForm(`<div><b>★ feedback on ${esc(t.name)}</b> <span class="muted small">(${esc(t.role.replace(/_/g, ' '))}, now ${t.feedback?.pct ?? 50} % from ${t.feedback?.n ?? 0} ratings${mine ? `; mine ${'★'.repeat(mine.stars)} — signing again changes it` : ''})</span></div>
    <label class="small">stars <select class="offstars">${[5, 4, 3, 2, 1].map(s => `<option value="${s}"${s === (mine?.stars ?? 3) ? ' selected' : ''}>${'★'.repeat(s)}${'☆'.repeat(5 - s)} ${s}</option>`).join('')}</select></label>
    <input class="offcomment" size="50" placeholder="comment (optional)" value="${esc(mine?.comment || '')}">`, (box, out) => {
    const comment = box.querySelector('.offcomment').value.trim();
    return submitAct('rate', { trade: t.id, stars: Number(box.querySelector('.offstars').value), officer: true, ...(comment ? { comment } : {}) }, undefined, out);
  });
});
onData('offreply', b => {
  const to = b.dataset.offreply;
  offForm(`<div><b>reply to ${esc(nameOf(to))}</b></div><textarea class="offtext" rows="3" cols="60"></textarea>`, (box, out) => {
    const text = box.querySelector('.offtext').value.trim();
    if (text) return submitAct('gsp_note', { to, text }, undefined, out);
  });
});
// a rating reason → its proposal in Governance
function focusProp() {
  const el = S.focusProp && document.getElementById(`prop-${S.focusProp}`);
  if (!el) return;
  S.focusProp = null;
  revealSec(el);
  el.scrollIntoView({ block: 'center' });
  el.classList.add('focus');
  setTimeout(() => el.classList.remove('focus'), 2500);
}
// a point of a route map → the Map tab, there
onData('mapgo', b => {
  const [lat, lon] = b.dataset.mapgo.split(',').map(Number), f = { lat, lon, name: b.dataset.mapname };
  if ($('#treeDialog')?.open) $('#treeDialog').close();
  if (loaded.map && mapView) { location.hash = '#map'; setTimeout(() => mapView.focus(f), 120); } else { S.mapFocus = f; location.hash = '#map'; }
});
onData('goprop', b => { S.focusProp = b.dataset.goprop; if (location.hash === '#governance' || loaded.governance) { location.hash = '#governance'; setTimeout(focusProp, 50); } else location.hash = '#governance'; });
function renderRejected(st) {
  $('#rejected').innerHTML = table([
    { h: 'at', f: r => day(r.at) }, { h: 'type', f: r => esc(r.type) }, { h: 'author', f: r => who(r.author) }, { h: 'why', f: r => esc(r.why) },
  ], [...(st.rejected || [])].reverse(), 'nothing rejected');
}

// =============================================================================================== network
// =============================================================================================== hashgraph
// the regional HashGraph each one holds (user 2026-12-10): not only Radicle keeps it — every person holds their own
// events, the other side of each trade and the info of the vouchers they hold; imaginary boxes of each trade between
// the participants, one lane per person
const regionName = (r) => REGION[r] || r || 'global';
async function hgShareBadge() {
  const a = $('#myHg');
  if (!a) return;
  try {
    const h = await api(`hashgraph?for=${encodeURIComponent(S.me.id)}`);
    S.hg = h;
    if (!h.share.total) { a.classList.add('hidden'); return; }   // outside the demo: nothing of a region yet
    const pc = h.piece;
    a.textContent = `🧩 ${h.share.pct} % of ${regionName(h.share.region)}'s HashGraph${pc ? (pc.pct >= h.share.pct ? ' · stored' : ` · ${pc.pct} % stored`) : ''}`;
    a.title = `I hold ${h.share.held} of the ${h.share.total} events of ${regionName(h.share.region)}: ${h.share.own} my own, ${h.share.linked} of the people I traded with, ${h.share.vouchers} of my vouchers' history${pc ? `\non this drive: ${pc.stored} events (${pc.verified} signatures verified), updated ${String(pc.updated_at || '—').replace('T', ' ').slice(0, 16)}` : '\nnot stored on this node'}`;
    a.classList.remove('hidden');
  } catch { a.classList.add('hidden'); }
}
// my piece of the regional HashGraph (user 2026-12-10): what I keep, in parts; one board — a lane per person (me, the
// people I traded with, the others), along it their events as boxes with their text, each joined to what it names.
// Click a box: the history of the vouchers that event involves. By month: my vouchers' history (its part box), a
// partner's voucher info (that part box, or double-click a name)
const PIECE = [
  { k: 'own', c: '#e0b44c', t: 'my own events', d: 'everything I signed' },
  { k: 'linked', c: '#3987e5', t: 'the other side of my trades', d: 'offers I took, takes of my offers, station acks' },
  { k: 'vouchers', c: '#3fb27f', t: 'my vouchers’ history', d: 'registration and every move of what I hold — click: by month' },
  { k: 'partners', c: '#a77be0', t: 'my partners’ voucher info', d: 'what the people I traded with hold — click: by month' },
];
const PIECE_C = Object.fromEntries(PIECE.map(p => [p.k, p.c]));
const EV_LABEL = { gsp_register: 'registers', offer: 'offers', accept: 'takes', take: 'takes', give: 'gives', ring: 'ring', ring_sign: 'signs ring', swap: 'swaps', swap_ack: 'station ack', station_stock: 'stocks', pickup: 'picks up', redeem: 'uses', burn: 'burns', move: 'moves', produce: 'produces', attest: 'attests', wish: 'wishes', vote: 'votes', proposal: 'proposes', delivery: 'delivers', rate: 'rates', start_pack: 'joins', join: 'joins' };
const evLabel = (t) => EV_LABEL[t] || String(t || '').replace(/_/g, ' ');
function pieceSummary(share, piece) {
  const cake = share.cake || {};
  const boxes = PIECE.map(L => `<div class="cbox${L.k === 'vouchers' || L.k === 'partners' ? ' click' : ''}" data-part="${L.k}" style="border-color:${L.c}"><i style="background:${L.c}"></i><b>${cake[L.k] || 0}</b> ${esc(L.t)}<div class="muted">${esc(L.d)}</div></div>`).join('');
  const stored = piece?.stored ? `<div class="cbox stored"><b>💾 ${piece.stored}</b> on this drive<div class="muted">${piece.verified === piece.stored ? 'all signatures verified' : `${piece.verified} verified`} · ${esc(String(piece.updated_at || '').replace('T', ' ').slice(5, 16))}</div></div>` : '';
  return `<div class="cboxes"><div class="cbox head"><b>${share.held}</b> of ${share.total} events of ${esc(regionName(share.region))} · <b>${share.pct} %</b><div class="muted">my piece of its HashGraph</div></div>${boxes}${stored}</div>`;
}
const qty = (n, u, unit) => `<b>${esc(n)}</b>${u != null ? ` ×${u}${unit ? ` ${esc(unit)}` : ''}` : ''}`;
function evText(e) {
  const main = e.what ? qty(e.what, e.units, e.unit) : e.units != null ? `×${e.units}` : '';
  const items = e.items.map(i => qty(i.name, i.units, i.unit)).join(', ') + (e.more ? ` <span class="muted">+${e.more}</span>` : '');
  const sub = e.type === 'vote' && e.value != null ? `vote ${e.value > 0 ? '+' : ''}${e.value}`
    : e.items.length ? `${{ give: '⇄', want: 'wants', inputs: 'from' }[e.list] || '·'} ${items}`
    : e.to ? `→ ${esc(nameOf(e.to))}` : '';
  return { main, sub };
}
function pieceBoardHtml(g, wallets, me) {
  if (!g?.events?.length) return '<div class="empty">no events in my piece yet</div>';
  // a lane per author: me, the people I traded with, then the others by how many of their events are here
  const partners = new Set((wallets || []).filter(w => !w.me).map(w => w.id));
  const MAXL = 14, lanes = [...g.lanes].sort((a, b) => (b.id === me) - (a.id === me) || partners.has(b.id) - partners.has(a.id) || b.events - a.events);
  const top = lanes.slice(0, MAXL), restN = lanes.length - top.length, li = new Map(top.map((l, i) => [l.id, i]));
  const laneOf = (a) => (li.has(a) ? li.get(a) : top.length), rows = top.length + (restN ? 1 : 0);
  // my lane has two rows of boxes, the others one; laneY: where each lane starts
  const BW = 150, BH = 52, GAP = 6, CW = BW + 14, T = 16;
  const slotsOf = (ln) => (top[ln]?.id === me ? 2 : 1), LHs = [...Array(rows).keys()].map(ln => slotsOf(ln) * (BH + GAP) + GAP);
  const laneY = LHs.reduce((a, h, i) => (a.push(i ? a[i - 1] + LHs[i - 1] : T), a), []);
  // the columns, in time order: an event joins the current column while its lane has a free slot and what it names is
  // already in an earlier column
  const cols = [], pos = new Map();
  for (const e of g.events) {
    const ln = laneOf(e.author);
    let c = cols.at(-1);
    const free = c ? [...Array(slotsOf(ln)).keys()].find(s => !c.used.has(`${ln}:${s}`)) : undefined;
    if (!c || free === undefined || e.refs.some(r => c.hs.has(r))) { c = { used: new Set(), hs: new Set() }; cols.push(c); }
    const slot = [...Array(slotsOf(ln)).keys()].find(s => !c.used.has(`${ln}:${s}`));
    c.used.add(`${ln}:${slot}`); c.hs.add(e.h);
    pos.set(e.h, { x: 8 + (cols.length - 1) * CW, y: laneY[ln] + GAP + slot * (BH + GAP) });
  }
  const W = 16 + cols.length * CW, H = laneY[rows - 1] + LHs[rows - 1];
  let edges = '', boxes = '', month = '', ci = -1;
  for (const e of g.events) {
    const p = pos.get(e.h), m = String(e.at).slice(0, 7), col = (p.x - 8) / CW;
    if (col !== ci) { ci = col; if (m !== month) { month = m; boxes += `<div class="tcm" style="left:${p.x - 5}px">${m}</div>`; } }
    for (const r of e.refs) {
      const q = pos.get(r);
      if (!q) continue;
      const x0 = q.x + BW, y0 = q.y + BH / 2, x1 = p.x, y1 = p.y + BH / 2, mx = (x0 + x1) / 2;
      edges += `<path d="M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}" class="pe" data-a="${e.h}" data-b="${r}" stroke="${PIECE_C[e.cat] || '#888'}"/>`;
    }
    const { main, sub } = evText(e), mine = e.author === me;
    const tip = `${String(e.at).replace('T', ' ').slice(0, 16)} · ${nameOf(e.author)} ${evLabel(e.type)}${e.what ? ` ${e.what}` : ''}${e.units != null ? ` ×${e.units}` : ''} — click: the history of its vouchers`;
    boxes += `<div class="eb${mine ? ' me' : partners.has(e.author) ? ' pa' : ''}" data-h="${e.h}" style="left:${p.x}px;top:${p.y}px;width:${BW}px;height:${BH}px;border-left-color:${PIECE_C[e.cat] || '#888'}" title="${esc(tip)}">
      <div class="ebh">${esc(day(e.at).slice(5))} · ${!li.has(e.author) ? `<b>${esc(nameOf(e.author))}</b> ` : ''}${esc(evLabel(e.type))}</div><div class="ebt">${main || '&nbsp;'}</div>${sub ? `<div class="ebs">${sub}</div>` : ''}</div>`;
  }
  const names = [...top, ...(restN ? [{ id: '', name: `+${restN} more`, events: null }] : [])].map((l, i) => {
    const c = l.id === me ? ' me' : partners.has(l.id) ? ' pa' : '';
    return `<div class="tln${c}" style="top:${laneY[i]}px;height:${LHs[i]}px"${l.id ? ` data-who="${esc(l.id)}" title="double-click: ${esc(l.name)}’s vouchers by month"` : ''}>${esc(l.name)}${l.id === me ? ' (me)' : ''}<span class="muted">${l.events == null ? 'people' : `${l.events} event${l.events === 1 ? '' : 's'}${partners.has(l.id) ? ' · traded with me' : ''}`}</span></div>`;
  }).join('');
  const bands = [...top, ...(restN ? [{}] : [])].map((l, i) => `<div class="tlb${l.id === me ? ' me' : partners.has(l.id) ? ' pa' : ''}" style="top:${laneY[i]}px;height:${LHs[i]}px;width:${W}px"></div>`).join('');
  return `<div class="pbwrap"><div class="tcnames" style="height:${H}px">${names}</div><div class="pgscroll"><div class="tcboard pboard" style="width:${W}px;height:${H}px">${bands}<svg class="pgraph" width="${W}" height="${H}">${edges}</svg>${boxes}</div></div></div>
    <div class="muted small">${g.shown < g.total ? `the latest ${g.shown} of the ${g.total} events of my piece` : `all ${g.total} events of my piece`}, oldest left — scroll sideways · the colour of a box is the part of my piece it belongs to · each line joins an event to what it names · click a box for the history of its vouchers · double-click a name for that person’s vouchers by month</div>
    <div id="pgDetail" class="small pgdetail muted">click an event</div>`;
}
function wirePieceBoard(g, me) {
  const board = $('.pboard');
  if (!board) return;
  const byH = new Map(g.events.map(e => [e.h, e]));
  board.addEventListener('click', (ev) => {
    const b = ev.target.closest('.eb');
    if (!b) return;
    const e = byH.get(b.dataset.h);
    board.querySelectorAll('.on').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    board.querySelectorAll(`.pe[data-a="${e.h}"], .pe[data-b="${e.h}"]`).forEach(x => x.classList.add('on'));
    const linked = g.events.filter(x => x.refs.includes(e.h) || e.refs.includes(x.h));
    linked.forEach(x => board.querySelector(`.eb[data-h="${x.h}"]`)?.classList.add('on'));
    const L = PIECE.find(p => p.k === e.cat), { main, sub } = evText(e);
    $('#pgDetail').classList.remove('muted');
    $('#pgDetail').innerHTML = `${who(e.author)} <b>${esc(evLabel(e.type))}</b> ${main} ${sub} · ${esc(String(e.at).replace('T', ' ').slice(0, 16))} · <span style="color:${L?.c}">${esc(L?.t || '')}</span> · ${shortHash(e.h)}
      ${linked.length ? `<br>linked: ${linked.map(x => `${esc(nameOf(x.author))} ${esc(evLabel(x.type))}${x.what ? ` ${esc(x.what)}` : ''}`).join(' · ')}` : ''}`;
    eventVoucherModal(e.h);
  });
  $('.tcnames')?.addEventListener('dblclick', (ev) => { const l = ev.target.closest('[data-who]'); if (l) voucherModal({ who: l.dataset.who, me }); });
  $('.pgscroll').scrollLeft = 1e6;
}
function wirePieceSummary(h, me) {
  $$('#hgHead .cbox.click').forEach(b => b.addEventListener('click', () => {
    const partners = (h.wallets || []).filter(w => !w.me).map(w => w.id);
    if (b.dataset.part === 'vouchers') voucherModal({ who: me, me });
    else if (partners.length) voucherModal({ who: partners[0], me, people: partners });
  }));
}
/** the history of the vouchers one event involves (click a box): each voucher, who holds it now, every event naming it */
async function eventVoucherModal(hash) {
  let dlg = $('#hgModal');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'hgModal'; dlg.className = 'hgmodal'; document.body.appendChild(dlg); dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); }
  dlg.innerHTML = '<div class="muted">loading…</div>';
  if (!dlg.open) dlg.showModal();
  let v;
  try { v = await api(`hashgraph/vouchers?event=${encodeURIComponent(hash)}`); }
  catch (e) { dlg.innerHTML = `<div class="err">${esc(e.message)}</div><div class="row"><button id="hgmClose">close</button></div>`; $('#hgmClose').onclick = () => dlg.close(); return; }
  const ev = v.event;
  const body = v.vouchers.length ? v.vouchers.map(it => `<div class="hgmv"><div class="hgmvh"><b>${esc(it.title)}</b> <span class="muted small">${esc(it.group)} · registered by ${esc(it.issuer)}</span></div>
      <div class="small">held now: ${it.holders.length ? it.holders.map(x => `${esc(x.name)} ×${x.units}${it.unit ? ` ${esc(it.unit)}` : ''}`).join(', ') : '<span class="muted">nobody (used up)</span>'}</div>
      ${it.events.map(e => `<div class="hgme${e.this ? ' this' : ''}"><span>${esc(String(e.at).slice(0, 16).replace('T', ' '))}</span> <b>${esc(e.author_name)}</b> ${esc(evLabel(e.type))}${e.units != null ? ` ×${e.units}` : ''}${e.to ? ` → ${esc(e.to)}` : ''}${e.this ? ' ◂ this' : ''}</div>`).join('')}</div>`).join('')
    : '<div class="empty">this event names no voucher</div>';
  dlg.innerHTML = `<div class="row"><h3 style="margin:0">The vouchers of this event <span class="muted small">— ${ev ? `${esc(ev.author_name)} ${esc(evLabel(ev.type))} · ${esc(String(ev.at).replace('T', ' ').slice(0, 16))}` : ''}</span></h3><button id="hgmClose" style="margin-left:auto">✕</button></div>
    <div class="muted small">${v.vouchers.length} voucher${v.vouchers.length === 1 ? '' : 's'} involved — each with its whole history, oldest first</div><div class="hgmbody">${body}</div>`;
  $('#hgmClose').onclick = () => dlg.close();
}
/** a person's vouchers that had activity in one month, grouped; month chips to move, person chips for my partners */
async function voucherModal({ who: id, month = null, me, people = null }) {
  let dlg = $('#hgModal');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'hgModal'; dlg.className = 'hgmodal'; document.body.appendChild(dlg); dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); }
  dlg.innerHTML = '<div class="muted">loading…</div>';
  if (!dlg.open) dlg.showModal();
  let v;
  try { v = await api(`hashgraph/vouchers?who=${encodeURIComponent(id)}${month ? `&month=${encodeURIComponent(month)}` : ''}`); }
  catch (e) { dlg.innerHTML = `<div class="err">${esc(e.message)}</div><div class="row"><button id="hgmClose">close</button></div>`; $('#hgmClose').onclick = () => dlg.close(); return; }
  const mine = id === me, title = mine ? 'My vouchers’ history' : `${esc(nameOf(id))}’s voucher info`;
  const peopleChips = people ? `<div class="hgmchips">${people.map(p => `<button class="chip${p === id ? ' on' : ''}" data-p="${esc(p)}">${esc(nameOf(p))}</button>`).join('')}</div>` : '';
  const monthChips = `<div class="hgmchips">${v.months.slice(0, 14).map(m => `<button class="chip${m.month === v.month ? ' on' : ''}" data-m="${m.month}">${m.month} <small>${m.events}</small></button>`).join('')}</div>`;
  const body = v.groups.length ? v.groups.map(g => `<div class="hgmg"><div class="wbgt">${esc(g.group)}</div>${g.items.map(it => `<div class="hgmv"><div class="hgmvh">${qty(it.title, it.units, it.unit)} <span class="muted small">held now</span></div>
      ${it.events.map(e => `<div class="hgme"><span>${esc(String(e.at).slice(5, 16).replace('T', ' '))}</span> <b>${esc(e.author_name)}</b> ${esc(evLabel(e.type))}${e.units != null ? ` ×${e.units}` : ''}${e.to ? ` → ${esc(e.to)}` : ''}</div>`).join('')}</div>`).join('')}</div>`).join('')
    : `<div class="empty">no voucher of ${mine ? 'mine' : esc(nameOf(id))} had activity in ${esc(v.month || 'this period')}</div>`;
  dlg.innerHTML = `<div class="row"><h3 style="margin:0">${title} <span class="muted small">— ${v.active} of ${v.held} vouchers ${mine ? 'I' : 'they'} hold had activity in <b>${esc(v.month || '—')}</b></span></h3><button id="hgmClose" style="margin-left:auto">✕</button></div>
    ${peopleChips}${monthChips}<div class="hgmbody">${body}</div>`;
  $('#hgmClose').onclick = () => dlg.close();
  dlg.querySelectorAll('[data-m]').forEach(b => b.onclick = () => voucherModal({ who: id, month: b.dataset.m, me, people }));
  dlg.querySelectorAll('[data-p]').forEach(b => b.onclick = () => voucherModal({ who: b.dataset.p, month: v.month, me, people }));
}
/** what this node keeps of my piece on its drive: events, verified signatures, when it was brought up to date */
function pieceHtml(h) {
  const pc = h.piece;
  if (!pc) return `<div class="muted small">${STATIC ? 'a snapshot: nothing is stored here' : 'this node keeps no piece (ca serve keeps one)'}</div>`;
  if (!pc.stored) return '<div class="muted small">nothing stored yet <button id="hgPieceNow" class="small">⟳ store it now</button></div>';
  const okAll = pc.verified === pc.stored;
  return `<div class="small hgpiece">💾 on this drive: <b>${pc.stored}</b> events — <span class="${okAll ? 'ok' : 'err'}">${pc.verified} of ${pc.stored} signatures verified</span>, ${pc.regional} of ${esc(regionName(pc.region))}'s ${pc.total} (<b>${pc.pct} %</b>) · updated ${esc(String(pc.updated_at || '').replace('T', ' ').slice(0, 16))}, every 10 min <button id="hgPieceNow" class="small">⟳ update now</button> <code class="muted">${esc(pc.file)}</code></div>${radicleHtml(pc)}`;
}
/** where the piece came from: Radicle, only its authors' branches, each single-branch at depth 1 (src/piece-sync.mjs) */
function radicleHtml(pc) {
  return radicleFetchHtml(pc) + radicleNodeHtml(pc.radicle_node);
}
/** this device's own Radicle node (src/radicle-node.mjs): its NID, its peers, what it last put on my branch */
function radicleNodeHtml(n) {
  if (!n) return '';
  if (!n.running) return `<div class="muted small">🛰 my Radicle node: not running${n.error ? ` (${esc(n.error)})` : ''}</div>`;
  const peers = (n.sessions || []).filter(s => s.connected);
  const l = n.last?.ledger;
  return `<div class="small hgpiece">🛰 my Radicle node <code>${esc(String(n.nid).slice(0, 14))}…</code> — ${peers.length} peer${peers.length === 1 ? '' : 's'} connected${peers.length ? ` (${peers.map(s => esc(s.nid === 'z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT' ? 'OCI seed' : String(s.addr))).join(', ')})` : ''}, ${n.doors} Door${n.doors === 1 ? '' : 's'} seen${n.demo ? ' · demo: reading only' : l ? ` · my branch at #${l.seq ?? '—'}${l.appended ? ` (+${l.appended} now)` : ''}` : ''}${n.error ? ` · <span class="err">${esc(n.error)}</span>` : ''}</div>`;
}
function radicleFetchHtml(pc) {
  if (!pc.radicle_on) return '<div class="muted small">📡 not fetched from Radicle (ca serve --no-piece-sync)</div>';
  const r = pc.radicle;
  if (pc.radicle_running && !r) return '<div class="muted small">📡 fetching my piece from Radicle…</div>';
  if (!r) return `<div class="small ${pc.radicle_error ? 'err' : 'muted'}">📡 ${pc.radicle_error ? `Radicle not reached: ${esc(pc.radicle_error)}` : 'not fetched from Radicle yet'}</div>`;
  const all = r.covered === r.of;
  return `<div class="small hgpiece">📡 from Radicle: <b class="${all ? 'ok' : ''}">${r.covered} of ${r.of}</b> events of my piece${r.local_only ? ` (<span title="my acts not pushed to Radicle yet">${r.local_only} only here</span>)` : ''} — <b>${r.branches}</b> of ${r.remote_branches} branches, ${r.via === 'node' ? `through my own Radicle node (${r.followed} namespace${r.followed === 1 ? '' : 's'} followed, not the whole HashGraph)` : 'each <code>--single-branch --depth 1</code>'}, ${(r.bytes / 1048576).toFixed(1)} MB, ${r.fetched} changed this time, ${(r.ms / 1000).toFixed(1)} s · ${esc(String(r.at).replace('T', ' ').slice(0, 16))}${pc.radicle_running ? ' · fetching…' : ''}${pc.radicle_error ? ` · <span class="err">last try: ${esc(pc.radicle_error)}</span>` : ''}</div>`;
}
async function renderHashgraph(region) {
  const me = S.me.id;
  const h = region && region !== S.hg?.region ? await api(`hashgraph?for=${encodeURIComponent(me)}&region=${encodeURIComponent(region)}`) : S.hg || await api(`hashgraph?for=${encodeURIComponent(me)}`);
  if (!region) S.hg = h;
  const regs = [...new Set([h.share.region, h.region, ...Object.keys(REGION)])];
  $('#hgHead').innerHTML = `${pieceSummary(h.share, h.piece)}${pieceHtml(h)}`;
  $('#hgGraph').innerHTML = pieceBoardHtml(h.graph, h.wallets, me);
  wirePieceBoard(h.graph, me);
  wirePieceSummary(h, me);
  $('#hgSel').innerHTML = `<select id="hgRegion">${regs.map(r => `<option value="${esc(r)}"${r === h.region ? ' selected' : ''}>${esc(regionName(r))} · ${esc(r)}</option>`).join('')}</select>`;
  $('#hgPieceNow')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = '⟳ updating…';
    try { await post('hashgraph/piece', {}); S.hg = null; await hgShareBadge(); await renderHashgraph(); } catch (err) { e.target.textContent = `not updated: ${err.message}`; }
  });
  $('#hgRegion').onchange = (e) => renderHashgraph(e.target.value).catch(err => { $('#hgPeople').innerHTML = `<div class="empty">${esc(err.message)}</div>`; });
  $('#hgPeople').innerHTML = table([
    { h: 'who', f: p => `${p.id === me ? '<b>' : ''}${who(p.id)}${p.id === me ? '</b> <span class="flag">me</span>' : ''}` },
    { h: 'holds', f: p => `<span class="hgbar"><i style="width:${Math.min(100, p.pct)}%"></i></span> <b>${p.pct} %</b>` },
    { h: 'events', n: 1, f: p => p.held }, { h: 'own', n: 1, f: p => p.own }, { h: 'other side', n: 1, f: p => p.linked }, { h: 'vouchers’ history', n: 1, f: p => p.vouchers }, { h: 'partners’ vouchers', n: 1, f: p => p.partners },
  ], h.people, 'nobody lives here yet');
}

async function renderNetwork() {
  const n = await api('network');
  const live = n.live;
  $('#live').innerHTML = live ? `<div class="kv">${Object.entries(live.tiers || {}).map(([k, v]) => `<span class="k">${esc(k)}</span><span class="${String(v).startsWith('on') ? 'ok' : 'muted'}">${esc(v)}</span>`).join('')}
    <span class="k">received · accepted · rejected</span><span>${live.received} · ${live.accepted} · ${live.rejected}</span>
    <span class="k">published</span><span>${live.published}</span><span class="k">events in digest</span><span>${live.events}</span>
    <span class="k">digest root</span><code>${esc(String(live.root || '').slice(0, 24))}</code>
    ${live.sync ? `<span class="k">set-sync</span><code>${esc(JSON.stringify(live.sync))}</code>` : ''}</div>`
    : `<div class="empty">live tiers are off${S.demo ? ' in demo mode' : ' (ca serve --no-live)'} — libp2p gossip, Nostr bus and Gun start with ca serve</div>`;
  $('#sources').innerHTML = table([
    { h: 'branch', f: s => `<code>${esc(s.branch)}</code>` }, { h: 'namespace', f: s => (s.namespace ? `<code title="${esc(s.namespace)}">${esc(String(s.namespace).slice(0, 14))}…</code>` : '—') }, { h: 'events', n: 1, f: s => s.new_events ?? s.events ?? '' },
  ], n.sources || [], 'no ledger branches read yet');
  $('#repos').innerHTML = `<div class="kv">${Object.entries(n.repos || {}).map(([k, v]) => `<span class="k">${esc(k)}</span><code>${esc(v)}</code>`).join('')}</div>`;
  $('#profileProblems').innerHTML = (n.profile_problems || []).length ? n.profile_problems.map(p => `<div class="err small">${esc(typeof p === 'string' ? p : JSON.stringify(p))}</div>`).join('') : '<div class="empty">none</div>';
  $('#activity').innerHTML = table([
    { h: 'who', f: a => `${who(a.id)}${a.group ? ' <span class="muted small">group</span>' : ''}` }, { h: 'events', n: 1, f: a => a.events }, { h: 'first', f: a => day(a.first) }, { h: 'last', f: a => day(a.last) },
  ], n.activity || []);
  $('#syncBtn').disabled = S.demo;
  if (S.demo) $('#syncResult').textContent = 'demo mode: nothing to sync';
  $('#syncBtn').onclick = async () => {
    $('#syncResult').className = 'small muted'; $('#syncResult').textContent = 'syncing with the Radicle seed…';
    try { const r = await post('sync', { push: true }); $('#syncResult').className = 'small ok'; $('#syncResult').textContent = JSON.stringify(r).slice(0, 300); }
    catch (e) { $('#syncResult').className = 'small err'; $('#syncResult').textContent = e.message; }
  };
}

// the bottom navigation on a phone, always on screen (user 2026-12-11: "hidden until scroll up. Pin it"): out of the sticky
// header, straight under body, so no ancestor can carry it away; back into the header on a wide screen
{
  const tabs = document.getElementById('tabs'), header = document.querySelector('header'), after = header?.querySelector('.who');
  const mq = matchMedia('(max-width: 640px)');
  const place = () => { if (!tabs || !header) return; if (mq.matches) { if (tabs.parentNode !== document.body) document.body.appendChild(tabs); } else if (tabs.parentNode !== header) header.insertBefore(tabs, after || null); };
  place(); mq.addEventListener?.('change', place);
}
boot().catch(e => { document.querySelector('main').innerHTML = `<div class="panel err">Cannot reach the node API: ${esc(e.message)}. Start it with <code>node bin/ca.mjs serve</code>.</div>`; });
