// The Architecture page of the Firebase site (user 2026-12-14: "make it much more colorized with diagrams and flows"):
// inline SVG diagrams — no library, the site is static — on the site's dark theme, one colour per part of the system,
// animated flow lines (off for prefers-reduced-motion), the layers and nodes as coloured cards.
//   archBody({ T, RIDS, explorer, esc, repoList }) → the page's HTML;  archCss → its styles (added to ca.css)

const C = { gold: '#e0b44c', blue: '#3987e5', green: '#3fae6a', purple: '#9b6ee8', teal: '#2bb3a3', orange: '#e57a39', pink: '#e86e9b', grey: '#8f8e86' };

export function archBody({ T, RIDS, explorer, esc, repoList }) {
  const tol = T.barter_tolerance_pct ?? 15, st = T.station_tolerance_pct ?? 10, legs = T.ring_max_legs ?? 6;

  // ---- the drawing kit
  const defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${Object.entries(C).map(([k, c]) =>
    `<marker id="ca-ah-${k}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${c}"/></marker>`).join('')}</defs></svg>`;
  const fig = (w, h, inner, caption, label) => `    <figure class="diag"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">${inner}</svg><figcaption>${caption}</figcaption></figure>`;
  /** a box: a title and lines under it, centred; o: { fill, dash, rx, top } */
  const box = (x, y, w, h, c, title, sub = '', o = {}) => {
    const col = C[c], sl = sub ? String(sub).split('\n') : [], cx = x + w / 2;
    let ty = o.top ? y + 22 : y + h / 2 - ((title ? 16 : 0) + sl.length * 14) / 2 + 12;
    let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 10}" fill="${col}" fill-opacity="${o.fill ?? 0.14}" stroke="${col}" stroke-width="1.6"${o.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
    if (title) { s += `<text x="${cx}" y="${ty}" text-anchor="middle" class="t" fill="${col}">${esc(title)}</text>`; ty += 16; }
    for (const l of sl) { s += `<text x="${cx}" y="${ty}" text-anchor="middle" class="s">${esc(l)}</text>`; ty += 14; }
    return s;
  };
  /** an arrow along a path; o: { label, lx, ly, anchor, flow, dash, both } */
  const arrow = (d, c, o = {}) => `<path d="${d}" fill="none" stroke="${C[c]}" stroke-width="2"${o.flow ? ' class="flow"' : o.dash ? ' stroke-dasharray="4 4"' : ''} marker-end="url(#ca-ah-${c})"${o.both ? ` marker-start="url(#ca-ah-${c})"` : ''}/>`
    + (o.label ? `<text x="${o.lx}" y="${o.ly}" text-anchor="${o.anchor || 'middle'}" class="lbl" fill="${C[c]}">${esc(o.label)}</text>` : '');
  const text = (x, y, s, c = 'grey', o = {}) => String(s).split('\n').map((l, i) => `<text x="${x}" y="${y + i * 14}" text-anchor="${o.anchor || 'middle'}" class="${o.cls || 's'}"${c !== 'grey' || o.cls ? ` fill="${C[c]}"` : ''}>${esc(l)}</text>`).join('');
  const num = (x, y, n, c) => `<circle cx="${x}" cy="${y}" r="11" fill="${C[c]}"/><text x="${x}" y="${y + 4}" text-anchor="middle" class="n">${n}</text>`;

  // ---- 1. the whole system: four kinds of node, the live tiers, the Radicle network
  const devices = [
    { x: 20, c: 'blue', t: 'Desktop node', rows: [['Web UI', '127.0.0.1:7457'], ['Node', 'key · ledger · fold'], ['Radicle node', 'rad · its own NID']] },
    { x: 245, c: 'green', t: 'Android app', rows: [['WebView UI', 'full screen'], ['Node', 'nodejs-mobile'], ['Radicle node', 'in-app · NID = my key']] },
    { x: 470, c: 'purple', t: 'iPhone app', rows: [['WKWebView UI', 'safe area · native QR'], ['Node', 'nodejs-mobile · Node 18'], ['On the device', 'no child processes']], last: { dash: true } },
    { x: 695, c: 'orange', t: 'OCI peer', rows: [['radicle-httpd', 'seeds the 8 repos'], ['Model gateway', '8B · 1.7B'], ['Always online', 'no authority']] },
  ];
  let sys = '';
  for (const d of devices) {
    const cx = d.x + 92.5;
    sys += box(d.x, 14, 185, 228, d.c, d.t, '', { top: true, fill: 0.07 });
    d.rows.forEach(([a, b], i) => {
      const y = 46 + i * 64;
      sys += box(d.x + 12, y, 161, 50, d.c, a, b, i === 2 && d.last ? { ...d.last, fill: 0.05 } : { fill: 0.18 });
      if (i < 2) sys += arrow(`M${cx} ${y + 51} L${cx} ${y + 62}`, d.c);
    });
    if (d.c === 'purple') sys += arrow(`M${cx} 244 L${cx} 286`, 'grey', { dash: true, label: 'plays the demo on its own', lx: cx + 6, ly: 270, anchor: 'start' });
    else {
      sys += arrow(`M${cx - 40} 244 L${cx - 40} 288`, 'teal', { flow: true, both: true });
      sys += arrow(`M${cx + 40} 244 L${cx + 40} 390`, 'gold', { flow: true, both: true });
    }
  }
  sys += text(66, 270, 'live', 'teal', { anchor: 'end', cls: 'lbl' }) + text(158, 270, 'push · fetch', 'gold', { anchor: 'start', cls: 'lbl' });
  // the live tiers over the Radicle lines: they pass behind it
  sys += '<rect x="20" y="290" width="860" height="46" rx="10" fill="#0d1219"/>' + box(20, 290, 860, 46, 'teal', 'Live tiers — libp2p gossipsub · Nostr kind 29518 · GunDB', 'events arrive live, before Radicle brings them · every node\'s signed Door says where its Radicle node is', { fill: 0.2 });
  sys += box(20, 392, 860, 56, 'gold', 'Radicle network — signed branches, replicated node to node', 'HashGraph (one branch per person) · Profiles · Goods · Services · Projects · Industry · Infrastructure', { fill: 0.2 });

  // ---- 2. an act, from the tap to every screen
  const chain = [['pink', 'Act', 'a tap: offer, take,\nvote, give…'], ['purple', 'Signed event', 'ca.event/1 · ed25519\nauthor · seq · loc'], ['gold', 'HashGraph', 'self_parent +\nother_parent links'],
    ['blue', 'Fold', 'pure · deterministic\nno clock, no network'], ['green', 'State', 'holdings · offers ·\ntrades · rings · pools'], ['teal', 'Every screen', 'wallet · market ·\nstation · governance']];
  let flow = '';
  chain.forEach(([c, t, s], i) => {
    const x = 5 + i * 152;
    flow += box(x, 30, 130, 76, c, t, s, { fill: 0.18 });
    if (i < chain.length - 1) flow += arrow(`M${x + 132} 68 L${x + 150} 68`, chain[i + 1][0], { flow: true });
  });
  flow += `<path d="M222 122 L222 132 L678 132 L678 122" fill="none" stroke="${C.gold}" stroke-width="1.5"/>`;
  flow += text(450, 152, 'every peer folds the same events into the same state — the invariant: drift 0', 'gold', { cls: 'lbl' });

  // ---- 3. barter: offer ↔ wish, a ring, a station
  let bar = box(8, 10, 284, 300, 'blue', 'Offer ↔ wish', '', { top: true, fill: 0.05 }) + box(308, 10, 284, 300, 'purple', 'Ring', '', { top: true, fill: 0.05 }) + box(608, 10, 284, 300, 'teal', 'Station', '', { top: true, fill: 0.05 });
  bar += box(24, 52, 100, 72, 'blue', 'Ana', 'offers 6 kg\nwheat, wants\n1 soap') + box(176, 52, 100, 72, 'green', 'Boris', 'wishes wheat,\nholds soap');
  bar += arrow('M126 76 L174 76', 'blue', { flow: true, label: 'wheat', lx: 150, ly: 70 }) + arrow('M174 104 L126 104', 'green', { flow: true, label: 'soap', lx: 150, ly: 122 });
  bar += arrow('M74 126 L120 158', 'blue') + arrow('M226 126 L180 158', 'green');
  bar += box(24, 160, 252, 50, 'gold', 'Trade', `both sides within ±${tol} % of the measure`, { fill: 0.2 });
  bar += arrow('M150 212 L150 236', 'gold') + box(24, 238, 252, 50, 'pink', 'Ratings', 'each side rates the other');
  const ring = [[450, 92, 'pink', 'A'], [540, 222, 'gold', 'B'], [360, 222, 'green', 'C']];
  bar += arrow('M478 104 Q536 132 542 190', 'pink', { flow: true, label: 'bread', lx: 532, ly: 140, anchor: 'start' });
  bar += arrow('M512 236 Q450 262 390 236', 'gold', { flow: true, label: 'repair hour', lx: 450, ly: 270 });
  bar += arrow('M358 190 Q364 132 422 104', 'green', { flow: true, label: 'honey', lx: 368, ly: 140, anchor: 'end' });
  for (const [x, y, c, l] of ring) bar += `<circle cx="${x}" cy="${y}" r="28" fill="${C[c]}" fill-opacity=".2" stroke="${C[c]}" stroke-width="1.8"/><text x="${x}" y="${y + 6}" text-anchor="middle" class="big" fill="${C[c]}">${l}</text>`;
  bar += text(450, 160, `up to ${legs} parties`, 'purple', { cls: 'lbl' }) + text(450, 290, 'every giver signs; the last signature\nswaps every voucher at once — or nothing', 'grey');
  bar += box(668, 50, 160, 54, 'blue', 'Me', 'give 3 honey, take soap') + box(668, 162, 160, 54, 'teal', 'Station pool', `within ±${st} % · a shelf`, { fill: 0.2 });
  bar += arrow('M722 106 L722 160', 'blue', { flow: true, label: 'give', lx: 716, ly: 138, anchor: 'end' }) + arrow('M774 160 L774 106', 'teal', { flow: true, label: 'take', lx: 780, ly: 138, anchor: 'start' });
  bar += arrow('M748 218 L748 238', 'gold') + box(668, 240, 160, 54, 'gold', 'QR scanned', 'the goods change hands', { fill: 0.2 });

  // ---- 4. how devices find and sync each other
  const steps = [['teal', 'Door', 'signed record of my\nRadicle addresses,\nevery 5 minutes'], ['blue', 'Discovery', 'over libp2p · Nostr ·\nGun — discovery only'], ['gold', 'Radicle connect', 'dial the peer\'s node\nand follow it'],
    ['green', 'Fetch + announce', 'each repo,\nnode to node'], ['orange', 'Selective', 'only followed spaces:\nmine, my partners\',\nthe seed\'s']];
  let sync = '';
  steps.forEach(([c, t, s], i) => {
    const x = 8 + i * 178;
    sync += box(x, 26, 160, 84, c, t, s, { fill: 0.18 }) + num(x + 4, 26, i + 1, c);
    if (i < steps.length - 1) sync += arrow(`M${x + 162} 68 L${x + 176} 68`, steps[i + 1][0], { flow: true });
  });
  sync += text(450, 146, 'the order of fetching', 'grey', { cls: 'lbl' });
  [['purple', 'my other devices'], ['pink', 'the people of my piece'], ['grey', 'everybody else']].forEach(([c, t], i) => {
    const x = 170 + i * 200;
    sync += box(x, 158, 160, 34, c, t, '', { rx: 17, fill: 0.2 });
    if (i < 2) sync += arrow(`M${x + 162} 175 L${x + 198} 175`, c, { flow: true });
  });

  // ---- 5. the first start (demo phase)
  let first = box(10, 120, 120, 60, 'pink', 'Install', 'first start') + arrow('M132 150 L158 150', 'purple', { flow: true });
  first += box(160, 116, 140, 68, 'purple', 'Name + region', 'the location picks the\nnearest (else BG-22)') + arrow('M302 150 L318 150', 'gold', { flow: true });
  first += `<polygon points="380,100 442,150 380,200 318,150" fill="${C.gold}" fill-opacity=".18" stroke="${C.gold}" stroke-width="1.6"/>` + text(380, 146, 'a free member\nin my region?', 'gold', { cls: 't' });
  first += arrow('M380 100 L380 67 L478 67', 'green', { flow: true, label: 'yes', lx: 388, ly: 88, anchor: 'start' }) + arrow('M380 200 L380 241 L478 241', 'blue', { flow: true, label: 'no', lx: 388, ly: 220, anchor: 'start' });
  first += box(480, 26, 200, 82, 'green', 'Take them over', 'under my name: their\nvouchers, ratings, history\ntopped up to ≈ 5,000 gL', { fill: 0.18 });
  first += box(480, 186, 200, 110, 'blue', 'A new member', 'a whole signed history:\njoined · vouched · package\nvouchers · wishes · trades\nratings · gift · votes\n≈ 5,000 gL', { fill: 0.18 });
  first += text(300, 52, 'not a station,\nnot played by a human', 'grey');
  first += arrow('M682 67 Q706 67 716 132', 'green', { flow: true }) + arrow('M682 241 Q706 241 716 168', 'blue', { flow: true });
  first += box(718, 120, 84, 60, 'teal', 'Waiting', 'its steps live') + arrow('M804 150 L818 150', 'gold', { flow: true }) + box(820, 120, 72, 60, 'gold', 'Wallet', 'I am in', { fill: 0.22 });

  // ---- 6. the models only propose
  let ai = text(275, 12, 'local first, else the OCI gateway', 'orange', { cls: 'lbl' });
  ai += box(10, 80, 130, 64, 'pink', 'I write', 'my offer, a swap,\na project, a proposal');
  ai += box(190, 22, 170, 62, 'orange', '1.7B (Qwen3-1.7B)', 'picks the items of\nmy offer · my swap', { fill: 0.18 }) + box(190, 140, 170, 62, 'orange', '8B (Qwen3-8B)', 'plans projects,\ndrafts proposals', { fill: 0.18 });
  ai += arrow('M142 100 L188 56', 'orange', { flow: true }) + arrow('M142 124 L188 170', 'orange', { flow: true });
  ai += arrow('M362 54 L418 100', 'gold', { flow: true }) + arrow('M362 170 L418 124', 'gold', { flow: true });
  ai += arrow('M75 146 Q75 220 300 220 Q505 220 505 146', 'grey', { dash: true, label: 'no model: the matcher alone', lx: 300, ly: 236 });
  ai += box(420, 80, 170, 64, 'gold', 'Validated', 'against the ledger: the\nnode computes the units', { fill: 0.2 }) + arrow('M592 112 L638 112', 'purple', { flow: true });
  ai += box(640, 80, 110, 64, 'purple', 'I sign', 'ed25519, my key') + arrow('M752 112 L788 112', 'blue', { flow: true }) + box(790, 80, 100, 64, 'blue', 'Event', 'on the HashGraph');

  // ---- 7. a supply chain: the solar charger
  const raw = ['Silicon', 'Lithium', 'Copper', 'Plastic', 'Aluminium'], parts = ['Cell', 'Battery', 'Board', 'Cable', 'Housing'];
  const edges = [[0, 0], [1, 1], [2, 2], [2, 3], [3, 4], [4, 4]];
  let sc = text(95, 14, 'raw materials', 'teal', { cls: 'lbl' }) + text(405, 14, 'parts', 'blue', { cls: 'lbl' }) + text(775, 14, 'the product', 'gold', { cls: 'lbl' });
  for (const [r, p] of edges) { const y1 = 46 + r * 56, y2 = 46 + p * 56; sc += arrow(`M172 ${y1} C250 ${y1} 250 ${y2} 328 ${y2}`, 'teal', { flow: true }); }
  parts.forEach((_, i) => { const y = 46 + i * 56; sc += arrow(`M482 ${y} C580 ${y} 580 158 678 158`, 'blue', { flow: true }); });
  raw.forEach((t, i) => { sc += box(20, 26 + i * 56, 150, 40, 'teal', t, '', { fill: 0.18 }); });
  parts.forEach((t, i) => { sc += box(330, 26 + i * 56, 150, 40, 'blue', t, '', { fill: 0.18 }); });
  sc += box(680, 118, 190, 80, 'gold', 'Solar charger', 'each part: who made it,\nwhere, when, the trips,\nthe value it added', { fill: 0.22 });

  // ---- 8. my piece of the HashGraph
  let piece = '';
  const rings = [[100, 'blue', 'my partners\' voucher info'], [78, 'green', 'the full history of the vouchers I hold'], [54, 'gold', 'the other side of my trades'], [30, 'pink', 'my own events']];
  rings.forEach(([r, c, t], i) => {
    piece += `<circle cx="150" cy="112" r="${r}" fill="${C[c]}" fill-opacity=".16" stroke="${C[c]}" stroke-width="1.6"/>`;
    const y = 36 + i * 46;
    piece += `<path d="M${150 + r * 0.7} ${112 - r * 0.7 + (i === 3 ? 30 : 0)} L300 ${y}" stroke="${C[c]}" stroke-width="1.2" fill="none"/><circle cx="300" cy="${y}" r="3" fill="${C[c]}"/>`;
    piece += text(310, y + 4, t, c, { anchor: 'start', cls: 't' });
  });
  piece += box(600, 40, 290, 144, 'purple', 'Kept as signed, verified events', 'refreshed every 10 minutes\nguaranteed by Radicle and by each person\nthe app shows how much of my region\'s\nHashGraph I hold', { fill: 0.12 });

  // ---- 9. other ecosystems (user 2026-12-30: "the other eco systems option to be added as cryptoAnarchy assets"): the
  // Resource Gateway — a program on the device registers its resources as my goods; their gL; the hand-over
  const reg = [[10, 160, 'pink', 'External system', 'chaosD6, a game, a tool…\nits own ed25519 key'], [196, 170, 'orange', 'SDK request', 'ca-gateway-client.mjs\nsigns every request'],
    [392, 170, 'teal', 'Gateway', 'loopback · node port + 1\nsignature · nonce · ±10 min'], [588, 150, 'purple', 'My event', 'gsp_register with\nthe system\'s signed\nrequest inside'], [764, 126, 'gold', 'Voucher', 'a good in my\nwallet, one per\nresource ref']];
  let eco = '';
  reg.forEach(([x, w, c, t, s], i) => {
    eco += box(x, 20, w, 92, c, t, s, { fill: 0.18 });
    if (i < reg.length - 1) eco += arrow(`M${x + w + 2} 66 L${reg[i + 1][0] - 2} 66`, reg[i + 1][2], { flow: true });
  });
  eco += box(392, 140, 170, 62, 'blue', 'Pair once', 'the wallet shows a code,\nI approve: gateway_key') + arrow('M477 138 L477 114', 'blue', { dash: true, both: true });
  eco += box(588, 140, 150, 80, 'green', 'Anchor', 'acquisition time\n× the labour hour\n→ its gL at once', { fill: 0.18 });
  eco += box(764, 140, 126, 80, 'gold', 'No anchor', '10 barters a window,\nits median the value,\nstable: 2 × ±10 %', { fill: 0.12, dash: true });
  eco += arrow('M663 138 L800 114', 'green', { label: 'its gL', lx: 716, ly: 132, anchor: 'end' }) + arrow('M827 138 L840 114', 'gold');
  eco += text(190, 150, 'any program on this device —\nchaosD6 is just one of them;\nthe goods stay the person\'s,\nthe system is their issuer', 'grey');
  eco += text(450, 252, 'the hand-over: a resource changes hands for real', 'grey', { cls: 'lbl' });
  const hand = [['blue', 'Barter', 'another person gets\nthe voucher'], ['pink', 'Collect', 'they redeem it:\nowed'], ['orange', 'Deliver', 'the issuer\'s system\nsends the payload'],
    ['teal', 'Take in', 'their system:\ninbox → received'], ['green', 'In their system', 'e.g. the card in\ntheir chaosD6 archive']];
  hand.forEach(([c, t, s], i) => {
    const x = 10 + i * 178;
    eco += box(x, 264, 160, 70, c, t, s, { fill: 0.18 }) + num(x + 4, 264, i + 1, c);
    if (i < hand.length - 1) eco += arrow(`M${x + 162} 299 L${x + 176} 299`, hand[i + 1][0], { flow: true });
  });
  // only the ecosystem's own people trade its resources (user 2026-12-30: "only the users that are part of the same
  // external ecosystem may trade those GSP from that external system")
  eco += box(10, 352, 880, 56, 'purple', '🔒 Within the ecosystem only', 'a chaosD6 card goes only to someone who paired a chaosD6 system in their wallet — person to person, never into a pool, a station swap or a promise;\nthe wallet (Systems) lists the ecosystem\'s other people', { fill: 0.12, dash: true });
  eco += arrow('M90 336 L90 350', 'purple', { dash: true });

  // ---- the cards
  const card = (c, icon, t, body, where = '') => `      <div class="layer" style="--c:${C[c]}"><h3>${icon} ${t}</h3><p>${body}</p>${where ? `<span class="where">${where}</span>` : ''}</div>`;
  const layers = [
    card('pink', '✍️', 'Events', 'Every act is a signed, located event (<code>ca.event/1</code>: type, author, seq, self_parent, other_parent, at, loc, body, ed25519 sig) — a HashGraph: each author\'s own chain plus links to the events it answers.', '<code>src/events.mjs</code>'),
    card('blue', '⚙️', 'Fold', 'A pure, deterministic function from all events to the state: holdings, offers, trades, rings, packs, pools, stations, deliveries, ratings, proposals. No clock, no randomness, no network inside. Invariant: drift 0.', '<code>src/economy.mjs</code>'),
    card('gold', '⚖️', 'Barter', `Nothing is traded in any currency (<code>settlement: ${esc(T.settlement || 'barter')}</code>). Vouchers — goods, services, project, industry and infrastructure effort — are bartered by offers and wishes, rings of up to ${legs} parties and packs, or given. The golden Lion only measures, shown in small brackets; a barter is within ±${tol} %.`, '<code>rules/economy.json</code>'),
    card('teal', '📦', 'Stations', `Shopping: at a station I give vouchers to a pool and take others, within ±${st} %. Nothing moves until the station scans the signed QR; online barters are delivered by courier or by hand within ${T.delivery_days ?? 1}–${T.delivery_max_days ?? 7} days.`, '<code>src/economy.mjs</code>'),
    card('purple', '🗄️', 'Durable store', 'Radicle repos: the HashGraph (one branch per person), Profiles and five data repos of definitions. Each node signs and pushes its own branches to its own Radicle node, which announces them.', `<a href="${explorer(RIDS['cryptoAnarchy-HashGraph'])}">the HashGraph in the explorer</a>`),
    card('green', '📡', 'Live tiers', 'libp2p gossipsub between nodes, Nostr (kind 29518) through relays, GunDB as a cache: events arrive live before Radicle brings them, and each node\'s signed <b>Door</b> (its Radicle addresses, 1 h) lets peers find each other.', '<code>src/live.mjs</code>'),
    card('orange', '🤖', 'Matching', 'The matcher pairs offers and wishes and finds rings and packs. The 8B plans projects and proposals; the 1.7B drafts my offer and my station swap. They only propose: the node validates every proposal against the ledger and computes the units.', '<code>src/matcher.mjs</code> · <code>src/assistant.mjs</code>'),
    card('teal', '🔌', 'Resource Gateway', 'Other ecosystems add their resources as cryptoAnarchy goods: a program on the device (chaosD6 is one) signs with its own key, the person pairs it once, and each registration becomes the person\'s own signed event — a voucher of theirs, the system its issuer. Its gL is the acquisition time, or formed by trades; only people who run the same system may trade it, and whoever gets it in a barter has it handed over into their own system.', '<code>src/gateway.mjs</code> · <code>src/valuation.mjs</code> · <code>sdk/ca-gateway-client.mjs</code>'),
    card('blue', '📱', 'Clients','The web UI every node serves (wallet, market, stations, rings, map, supply chains, projects, governance, stats), the Godot client, the Android app and the iPhone app.', '<code>web/</code> · <code>godot/</code> · <code>ios/</code>'),
  ].join('\n');
  const nodes = [
    card('blue', '🖥️', 'Desktop node', '<code>node bin/ca.mjs serve</code> — your key (<code>identity.pem</code>), your ledger branch and the web UI on 127.0.0.1:7457, next to the stock Radicle node. A fresh desktop in one go: <code>bash tools/desktop/fresh-start.sh</code>.'),
    card('green', '🤖', 'Android app', '<code>net.cryptoanarchy.app</code>, release-signed: the same node under nodejs-mobile, its web UI full screen, its own in-app Radicle node (radicle-node 1.10, its NID is the person\'s key) and git. Godot 4.5 with three plugins of its own; it tells you when a newer release is out.'),
    card('purple', '📱', 'iPhone app', 'The same node under nodejs-mobile\'s Node 18 in a WKWebView shell, with a native QR scanner. iOS runs no child processes: no Radicle node or git on the phone, so it plays the demo on its own and keeps GSP documents on the device. <a href="/crypto-anarchy/ios">Try its screens</a>.'),
    card('orange', '☁️', 'Always-online peer (OCI)', 'Seeds the Radicle repos (radicle-httpd) and gateways the 8B and the 1.7B. It is just one more peer, with no authority over the state.'),
  ].join('\n');
  const nav = [['system', 'The system', 'blue'], ['layers', 'Layers', 'pink'], ['nodes', 'Nodes', 'green'], ['act', 'An act', 'purple'], ['barter', 'Barter', 'gold'], ['sync', 'Sync', 'teal'], ['first', 'First start', 'green'],
    ['models', 'The models', 'orange'], ['piece', 'My piece', 'pink'], ['trace', 'Supply chains', 'teal'], ['eco', 'Other ecosystems', 'pink'], ['repos', 'Repositories', 'grey']]
    .map(([id, t, c]) => `<a href="#${id}" style="--c:${C[c]}">${t}</a>`).join('');

  return `${defs}
    <h1 class="page-title">Architecture</h1>
    <p class="page-sub">No server owns the economy. Every node keeps the events, verifies their signatures and folds them into the same state;
      the transports only carry events. Every device is a node of its own; the always-online node on OCI is one more peer: it seeds the repos
      and hosts the gateways to the models. Other ecosystems — a game, a workshop tool — join through the Resource Gateway: their
      resources become the person's tradeable goods, traded among the people of that ecosystem.</p>
    <nav class="arch-nav">${nav}</nav>

    <h2 class="page-title lvl2" id="system">The system</h2>
${fig(900, 460, sys, 'Four kinds of node run the same cryptoAnarchy node. Live tiers carry events and Doors at once; Radicle keeps every signed branch, replicated from node to node. The iPhone runs no child processes, so it has no Radicle node of its own.', 'the system: desktop, Android, iPhone and OCI nodes over the live tiers and the Radicle network')}

    <h2 class="page-title lvl2" id="layers">Layers</h2>
    <div class="layer-grid">
${layers}
    </div>

    <h2 class="page-title lvl2" id="nodes">Nodes</h2>
    <div class="layer-grid">
${nodes}
    </div>

    <h2 class="page-title lvl2" id="act">An act, from the tap to every screen</h2>
${fig(900, 165, flow, 'The fold is pure: no clock, no randomness, no network inside — so every peer that holds the same events computes the same state.', 'an act: signed, linked into the HashGraph, folded into the state, shown')}

    <h2 class="page-title lvl2" id="barter">Barter</h2>
${fig(900, 320, bar, `Nothing is paid: vouchers change hands. A direct trade, a ring (A gives B, B gives C, C gives A) when no single offer meets the wishes, and a station's pool, where the signed QR moves the goods.`, 'barter: an offer meeting a wish, a ring of three, a station swap')}

    <h2 class="page-title lvl2" id="sync">How devices sync</h2>
${fig(900, 205, sync, 'Libp2p, Nostr and Gun only find the peers; the repos travel node to node over Radicle, and a node seeds only the namespaces it follows.', 'device sync: Door, discovery, Radicle connect, fetch and announce, selective replication')}

    <h2 class="page-title lvl2" id="first">The first start (demo phase)</h2>
${fig(900, 304, first, 'The node does it as a job while a waiting screen follows its steps; the device plays that person from then on. A desktop does the same with <code>tools/desktop/fresh-start.sh</code>.', 'the first start: name and region, then a free member taken over or a new one made, then the wallet')}

    <h2 class="page-title lvl2" id="models">The models only propose</h2>
${fig(900, 244, ai, 'Both models show their steps live. Whatever they suggest, the node checks it against the ledger and computes the units within the tolerance; nothing is signed without me.', 'the models: the 1.7B and the 8B propose, the ledger validates, I sign')}

    <h2 class="page-title lvl2" id="piece">My piece of the HashGraph</h2>
${fig(900, 224, piece, 'The HashGraph is guaranteed by Radicle and by each person: everyone keeps the part that concerns them.', 'my piece of the HashGraph: my events, the other side of my trades, my vouchers\' history, my partners\' voucher info')}

    <h2 class="page-title lvl2" id="trace">Supply chains</h2>
${fig(900, 300, sc, '<code>produce</code> uses up actual holdings, so every voucher has its provenance tree down to the raw materials. Bread ← flour ← wheat works the same way.', 'a supply chain: raw materials into parts into a solar charger')}

    <h2 class="page-title lvl2" id="eco">Other ecosystems as cryptoAnarchy goods</h2>
${fig(900, 418, eco, 'The Resource Gateway listens on the node\'s own device only. The system never acts for the person on its own: pairing is approved in the wallet, every registration is the person\'s signed event, and a resource without an anchor is traded only between two people until its gL is formed. An ecosystem keeps its resources to its own people: only someone who paired a system of the same realm (another chaosD6 player) can take one, and the wallet lists who they are. Collecting it moves the resource itself — the card leaves one chaosD6 profile and enters the other.', 'other ecosystems: an external system signs a request, the gateway checks it, the person\'s event makes a voucher; its gL from an anchor or from trades; the hand-over into the other person\'s system')}

    <h2 class="page-title lvl2" id="repos">Repositories</h2>
    <ul class="repo-list">
${repoList}
    </ul>
`;
}

export const archCss = `/* the Architecture page: diagrams and cards */
.arch-nav { display: flex; flex-wrap: wrap; gap: 6px; margin: .4em 0 1.4em; }
.arch-nav a { padding: 4px 11px; border-radius: 999px; border: 1px solid var(--c); color: var(--c); background: color-mix(in srgb, var(--c) 12%, transparent); text-decoration: none; font-size: 13px; font-weight: 600; }
.arch-nav a:hover { background: color-mix(in srgb, var(--c) 24%, transparent); }
.diag { margin: .6em 0 1.6em; padding: 14px; border: 1px solid rgba(127,127,127,.22); border-radius: 14px; background: radial-gradient(120% 140% at 0% 0%, #131a24 0%, #0b0f14 70%); overflow-x: auto; }
.diag svg { display: block; width: 100%; min-width: 660px; height: auto; }
.diag figcaption { margin-top: 8px; font-size: 12.5px; color: var(--muted); line-height: 1.5; }
.diag text { font-family: inherit; }
.diag .t { font-size: 13px; font-weight: 700; }
.diag .s { font-size: 11px; fill: #c9d1d9; }
.diag .n { font-size: 12px; font-weight: 800; fill: #0b0f14; }
.diag .big { font-size: 20px; font-weight: 800; }
.diag .lbl { font-size: 11.5px; font-weight: 700; paint-order: stroke; stroke: #0b0f14; stroke-width: 4px; stroke-linejoin: round; }
.diag .flow { stroke-dasharray: 7 6; animation: ca-flow 1.1s linear infinite; }
@keyframes ca-flow { to { stroke-dashoffset: -13; } }
@media (prefers-reduced-motion: reduce) { .diag .flow { animation: none; } }
.layer-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; margin: .6em 0 1.4em; }
.layer { padding: 10px 13px; border: 1px solid rgba(127,127,127,.2); border-left: 4px solid var(--c); border-radius: 10px; background: color-mix(in srgb, var(--c) 8%, #0d1117); }
.layer h3 { margin: 0 0 5px; font-size: 15px; color: var(--c); }
.layer p { margin: 0; font-size: 13px; line-height: 1.55; }
.layer .where { display: block; margin-top: 7px; font-size: 12px; opacity: .75; }
`;
