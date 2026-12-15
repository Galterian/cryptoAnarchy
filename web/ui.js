// The look (user 2026-12-09: "beautify the App, make it use icons, colors and stuff"): line icons on the tabs, the cards
// and the panel headings, and a colour per section. Pure decoration — it reads only the page's text, never the state, so
// app.js works the same without it. Icons: 24×24 strokes, drawn here (no icon font, nothing fetched: works offline).
const P = {
  wallet: '<path d="M3 7a2 2 0 0 1 2-2h12v4"/><path d="M3 7v11a2 2 0 0 0 2 2h14V9H5a2 2 0 0 1-2-2z"/><circle cx="16" cy="14.5" r="1.3"/>',
  market: '<path d="M4 10h16l-1.5-5h-13z"/><path d="M5 10v9h14v-9"/><path d="M9 19v-5h6v5"/>',
  rings: '<path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  histogram: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  pools: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/><path d="M9 15a3 3 0 0 0 3 3"/>',
  projects: '<path d="M12 21v-8"/><path d="M12 13c0-4 3-7 8-7 0 4-3 7-8 7z"/><path d="M12 15c0-3-2.5-5.5-7-5.5 0 3.5 2.5 5.5 7 5.5z"/>',
  governance: '<path d="M12 3v18M5 7h14"/><path d="M5 7l-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z"/><path d="M8 21h8"/>',
  network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6H3z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  scale: '<path d="M12 4v16M6 20h12M4 8h16"/><path d="M7 8l-3 6h6zM17 8l-3 6h6z"/>',
  pie: '<path d="M12 3v9h9a9 9 0 1 1-9-9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>',
  hourglass: '<path d="M6 3h12M6 21h12"/><path d="M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  pin: '<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  vote: '<path d="M4 13h16v8H4z"/><path d="m8 9 3 3 5-6"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0"/><circle cx="17" cy="8" r="2.5"/><path d="M17 13.5a5 5 0 0 1 5 5"/>',
  truck: '<path d="M2 6h12v10H2zM14 10h4l3 3v3h-7"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  tag: '<path d="M3 12V3h9l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
  heart: '<path d="M12 20s-8-4.8-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.2 12 20 12 20z"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  gift: '<path d="M3 9h18v4H3zM5 13v8h14v-8M12 9v12"/><path d="M12 9c-2-4-6-4-6-1.5S9 9 12 9zM12 9c2-4 6-4 6-1.5S15 9 12 9z"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  chain: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  // the buttons' (user 2026-12-14: "Make all the buttons style with icons")
  plus: '<path d="M12 5v14M5 12h14"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  send: '<path d="M21 3 10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
  bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2h-2"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  copy: '<path d="M8 8h11v12H8z"/><path d="M16 8V4H5v12h3"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  upload: '<path d="M12 16V5M7 10l5-5 5 5"/><path d="M4 19h16"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v6H4V6h6"/>',
  arrowL: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  arrowR: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  chevL: '<path d="m15 5-7 7 7 7"/>',
  chevR: '<path d="m9 5 7 7-7 7"/>',
  forward: '<path d="m4 6 7 6-7 6zM13 6l7 6-7 6z"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  flame: '<path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-3-2 2-3 4-3 7a6 6 0 0 0 6 6z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h1M4 12h1M4 18h1"/>',
  mail: '<path d="M3 6h18v12H3z"/><path d="m3 7 9 6 9-6"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  building: '<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-6h6v6M8 11h2M14 11h2"/>',
  factory: '<path d="M3 21V10l6 4V10l6 4V6l6-2v17z"/><path d="M7 18h2M12 18h2M17 18h1"/>',
  git: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="9" r="2"/><path d="M6 7v10M18 11c0 4-6 3-11.5 6.5"/>',
  message: '<path d="M4 5h16v11H9l-5 4z"/>',
  userplus: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0"/><path d="M19 8v6M16 11h6"/>',
  login: '<path d="M10 17l5-5-5-5M15 12H3"/><path d="M14 4h6v16h-6"/>',
  flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  dot: '<circle cx="12" cy="12" r="3"/>',
};
export const icon = (name, cls = '') => P[name] ? `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name]}</svg>` : '';

// the tabs: an icon and a colour each
const TABS = { wallet: ['wallet', '#e0b44c'], market: ['market', '#3987e5'], barter: ['rings', '#9b6ee8'], map: ['map', '#2bb3a3'], histogram: ['histogram', '#e57a39'],
  stats: ['histogram', '#3fa7e5'], pools: ['pools', '#3fa7e5'], projects: ['projects', '#3fae6a'], governance: ['governance', '#d95926'], network: ['network', '#8f8e86'] };
for (const a of document.querySelectorAll('#tabs a')) {
  const k = a.getAttribute('href').slice(1), t = TABS[k];
  if (!t) continue;
  a.style.setProperty('--tc', t[1]);
  const badge = a.querySelector('.navbadge');   // a count on the tab (New GSP), kept
  a.innerHTML = `${icon(t[0])}<span>${a.textContent.trim()}</span>`;
  if (badge) a.append(badge);
}
const section = () => (location.hash || '#wallet').slice(1);
const paint = () => document.documentElement.style.setProperty('--sec', (TABS[section()] || TABS.wallet)[1]);
addEventListener('hashchange', paint); paint();

// cards and headings: an icon by what they say
const BY_WORD = [
  [/voucher|holding/i, 'ticket', '#e0b44c'], [/measured|value|balance|lots?\b/i, 'scale', '#3987e5'], [/wealth|share/i, 'pie', '#9b6ee8'],
  [/expir|yellow/i, 'hourglass', '#ec835a'], [/ring|barter|trade/i, 'rings', '#9b6ee8'], [/score|rating|power/i, 'star', '#e0b44c'],
  [/member|person|backer|giver|officer/i, 'user', '#3fae6a'], [/region|where|station/i, 'pin', '#2bb3a3'], [/vote|proposal|pass|quorum|reject|rework/i, 'vote', '#d95926'],
  [/event|network|peer|source/i, 'network', '#8f8e86'], [/pool/i, 'pools', '#3fa7e5'], [/project|fund|deliver/i, 'projects', '#3fae6a'],
  [/open offer|offer|market/i, 'tag', '#3987e5'], [/notice/i, 'bell', '#fab219'], [/package/i, 'box', '#3fa7e5'], [/deliver|courier/i, 'truck', '#2bb3a3'],
  [/gift/i, 'gift', '#e86e9b'], [/burn|drift|invariant|measure/i, 'shield', '#3fae6a'], [/suggest|take now|for my/i, 'sparkle', '#e0b44c'],
  [/work|hour|effort/i, 'clock', '#e57a39'], [/chain|supply/i, 'chain', '#2bb3a3'], [/attest|good/i, 'check', '#3fae6a'],
];
const pick = (text) => BY_WORD.find(([re]) => re.test(text)) || null;
function decorate(root = document) {
  for (const c of root.querySelectorAll('.card:not([data-ic])')) {
    c.dataset.ic = '1';
    const k = c.querySelector('.k'), m = k && pick(k.textContent);
    if (!m) continue;
    c.style.setProperty('--cc', m[2]);
    k.insertAdjacentHTML('afterbegin', icon(m[1], 'k-ic'));
  }
  for (const h of root.querySelectorAll('.panel > h3, .panel > summary > b, #forMine h4')) {
    if (h.querySelector(':scope > svg.h-ic')) continue;   // (a heading the app rewrites gets its icon again)
    const m = pick(h.firstChild?.textContent || h.textContent);
    if (m) h.insertAdjacentHTML('afterbegin', icon(m[1], 'h-ic'));
  }
}
// The buttons (user 2026-12-14: "Make all the buttons style with icons. Beautify the UI, but do not make it less
// compact"): each gets the line icon of what it does, read from its label; a glyph it starts with (＋ ✨ ⟳ ✉ …) gives way to
// its icon. The ★ / ▲ ones, the 🧪 test buttons and the list items keep what they are.
const GLYPH = [['＋', 'plus'], ['+', 'plus'], ['✨', 'sparkle'], ['⟳', 'refresh'], ['⏩', 'forward'], ['✉', 'mail'], ['🔍', 'search'], ['📷', 'camera'],
  ['←', 'arrowL'], ['⇄', 'rings'], ['✕', 'x'], ['×', 'x'], ['◀', 'chevL'], ['▶', 'chevR']];
const BY_LABEL = [
  [/close it|close|cancel|discard/i, 'x'], [/decline|disagree|reject/i, 'x'], [/^← ?back|^back\b(?! it)/i, 'arrowL'],
  [/sign|propose|proposal/i, 'pen'], [/^send|^answer/i, 'send'], [/save .*svg|svg map|download|save/i, 'download'], [/push|publish/i, 'upload'],
  [/radicle sync|update now|store it now|retry|refresh|again/i, 'refresh'], [/8b|1\.7b|help me|fit the units|define it|plan it/i, 'sparkle'],
  [/create the gsp with others|invite/i, 'userplus'], [/^join/i, 'login'], [/start/i, 'play'], [/finish/i, 'flag'], [/template/i, 'bookmark'],
  [/take|buy/i, 'bag'], [/withdraw/i, 'undo'], [/offer|sell/i, 'tag'], [/back it|wish/i, 'heart'], [/expendable/i, 'layers'],
  [/scan|camera/i, 'camera'], [/qr/i, 'qr'], [/copy/i, 'copy'], [/share/i, 'share'], [/open|clone/i, 'external'],
  [/supply chain|chain/i, 'chain'], [/trade|ring|swap|barter|shopping/i, 'rings'], [/^vote|voting/i, 'vote'], [/give|gift/i, 'gift'], [/use\/burn|burn|redeem|used vouchers/i, 'flame'],
  [/remove|delete/i, 'trash'], [/unpack|pack|package|shelf/i, 'box'], [/station|location|pick ?up/i, 'pin'], [/deliver|courier|picked up|checkpoint/i, 'truck'],
  [/register|^add|add the|new|create|machine|step/i, 'plus'], [/agree|accept|done|check|all \/ none/i, 'check'], [/without the 8b|facts only|lots/i, 'list'],
  [/jump|next/i, 'forward'], [/continue/i, 'arrowR'], [/profile/i, 'user'], [/chat|write/i, 'message'], [/search|find/i, 'search'],
  // the sections and sub-tabs
  [/notification/i, 'bell'], [/suggestion|for my vouchers/i, 'sparkle'], [/trend/i, 'trend'], [/whole market|market/i, 'market'], [/goods/i, 'box'],
  [/services/i, 'clock'], [/projects?|gsp/i, 'projects'], [/infrastructure/i, 'building'], [/industry/i, 'factory'], [/officer|mandate/i, 'shield'],
  [/map/i, 'map'], [/histogram/i, 'histogram'], [/pools?/i, 'pools'], [/hashgraph/i, 'git'], [/network|peer/i, 'network'], [/vouchers/i, 'ticket'],
];
const SKIP = '.psym, .rater button, .witem, .wplus, .testbtn, .scrollhint, [data-noicon], .stars button, [data-tag]';   // (the tag pills stay plain)
function iconButtons(root) {
  for (const b of root.querySelectorAll('button')) {
    if (b.firstElementChild?.classList.contains('b-ic') || b.matches(SKIP)) continue;
    const t = b.firstChild?.nodeType === 3 ? b.firstChild : null, raw = (b.textContent || '').trim();
    if (!raw && !b.title) continue;
    let name = null;
    const g = t && GLYPH.find(([ch]) => t.textContent.trimStart().startsWith(ch));
    if (g) { name = g[1]; t.textContent = t.textContent.trimStart().slice(g[0].length).replace(/^\s+/, ''); }
    else if (/^\p{Extended_Pictographic}/u.test(raw)) continue;   // an emoji of its own (🧪 …): already an icon
    const label = (b.textContent || '').trim();
    if (!name) name = (BY_LABEL.find(([re]) => re.test(label || b.title || '')) || [null, 'dot'])[1];
    // a label that only names its icon (QR) gives way to it: the icon says it, the row stays one line
    if (/^qr$/i.test(label) && t) { t.textContent = ''; if (!b.title) b.title = 'QR code'; b.setAttribute('aria-label', 'QR code'); }
    if (!(b.textContent || '').trim()) { b.classList.add('b-only'); if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', b.title || name); }
    b.insertAdjacentHTML('afterbegin', icon(name, 'b-ic'));
  }
}
// A bar of tabs that runs off the screen (the phone's tab bar, the sections, the sub-tabs): a styled arrow on the side
// where there are more (user 2026-12-14: "In case there are more tabs on mobile add the styled arrow -> to inform the
// users that there are more tabs"); a tap scrolls to them
const bars = new Set();
function hint(bar) {
  if (bar.dataset.hint) return;
  bar.dataset.hint = '1';
  bar.insertAdjacentHTML('afterbegin', `<button type="button" class="scrollhint left" tabindex="-1" aria-label="more tabs to the left">${icon('chevL')}</button>`);
  bar.insertAdjacentHTML('beforeend', `<button type="button" class="scrollhint right" tabindex="-1" aria-label="more tabs to the right">${icon('chevR')}</button>`);
  const upd = () => { const max = bar.scrollWidth - bar.clientWidth; bar.classList.toggle('more-l', max > 4 && bar.scrollLeft > 4); bar.classList.toggle('more-r', max > 4 && bar.scrollLeft < max - 4); };
  bar._hint = upd;
  bar.addEventListener('scroll', upd, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(upd).observe(bar);
  for (const [side, k] of [['left', -1], ['right', 1]]) bar.querySelector(`.scrollhint.${side}`).addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); bar.scrollBy({ left: k * bar.clientWidth * 0.7, behavior: 'smooth' }); });
  bars.add(bar);
  upd();
}
function hints(root = document) {
  for (const bar of root.querySelectorAll('nav#tabs, .subtabs')) hint(bar);
  for (const bar of bars) if (bar.isConnected) bar._hint(); else bars.delete(bar);
}
addEventListener('resize', () => hints());
addEventListener('hashchange', () => requestAnimationFrame(() => hints()));

let queued = false;
new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; decorate(); iconButtons(document.querySelector('main')); hints(); }); })
  .observe(document.querySelector('main'), { childList: true, subtree: true });
decorate();
iconButtons(document.querySelector('main'));
hints();
