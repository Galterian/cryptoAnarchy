// The cryptoAnarchy section of the Firebase site (https://dimensions-4e9ae.web.app/crypto-anarchy; user 2026-12-09):
// a landing page, the rules and the architecture, with the same header (Rules · Architecture · Radicle Explorer) and
// "Get the app" footer as the chaosD6 root, and the site's own /style.css. Generated from rules/economy.json and
// tools/publish/rids.json into dist/firebase/ (the APK is only a link). tools/firebase/publish.mjs adds these files to
// the live release without touching anything else on the site.
//   node tools/firebase/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldLedger } from '../../src/economy.mjs';
import { loadCatalog } from '../../src/catalog.mjs';
import { demoBranch, branchHead, linkConfig, DATA_REPOS } from '../../src/radicle-links.mjs';
import { demoRecords } from '../publish/demo-publish.mjs';
import { buildAppSnapshot } from './app-snapshot.mjs';
import { archBody, archCss } from './arch-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'dist', 'firebase');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', 'economy.json'), 'utf8'));
const R = rules.versions.filter(v => v.status === 'canonical').at(-1);
const D = R.data;
const RIDS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'publish', 'rids.json'), 'utf8'));
const SEED = '92-5-138-121.sslip.io';
const explorer = (rid) => `/nodes/${SEED}/${rid}`;
// the APK is not on Firebase (the Spark plan refuses executables, 2026-12-09): it is a link to cryptoAnarchy's own
// server, uploaded there by tools/android/publish-apk.sh
// — the release APK, never the debug one (user 2026-12-11), with the version last built here
const APK_URL = process.env.CA_APK_URL || 'https://ca.92-5-138-121.sslip.io/apk/cryptoanarchy-release.apk';
const APK_V = (() => { try { const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'android', 'version.json'), 'utf8')); return v.mode === 'release' ? v : null; } catch { return null; } })();
const PLAY = 'https://play.google.com/store/apps/details?id=net.cryptoanarchy.app';
// the Windows installer (user 2026-12-15: "add to the webpage the windows installation package"): beside the APK on
// cryptoAnarchy's own server (tools/windows/publish-msi.sh); its button shows once an MSI was built here (build-msi.mjs)
const MSI_URL = process.env.CA_MSI_URL || 'https://ca.92-5-138-121.sslip.io/apk/cryptoanarchy-windows-x64.msi';
const MSI_V = (() => { try { const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'windows', 'version.json'), 'utf8')); return v.platform === 'windows' && v.file ? v : null; } catch { return null; } })();
// the iPhone app's simulator build (user 2026-12-15: "prepare the iOS package so it could be downloaded"): the macOS
// runner's artifact, packaged by tools/ios/package-ios.mjs and put beside the APK by tools/ios/publish-ios.sh; no signed
// .ipa until there is an Apple developer account
const IOS_URL = process.env.CA_IOS_URL || 'https://ca.92-5-138-121.sslip.io/apk/cryptoanarchy-ios-simulator.zip';
const IOS_V = (() => { try { const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'ios', 'version.json'), 'utf8')); return v.platform === 'ios' && v.file ? v : null; } catch { return null; } })();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const gl = (minor) => `${(minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} gL`;

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(title)}</title>
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/crypto-anarchy/ca.css">
</head>
<body>
  <header class="site">
    <a class="brand" href="/crypto-anarchy">
      <span class="logo">gL</span>
      <span class="name">cryptoAnarchy</span>
    </a>
    <nav class="site-nav">
      <a href="/crypto-anarchy/rules">Rules</a>
      <a href="/crypto-anarchy/architecture">Architecture</a>
      <a href="/crypto-anarchy/demo">Demo</a>
      <a href="/crypto-anarchy/app/">Demo app</a>
      <a href="/crypto-anarchy/install">Install</a>
      <a href="${explorer(RIDS.cryptoAnarchy)}">Radicle Explorer</a>
    </nav>
  </header>

  <main class="container">
${body}
  </main>

  <footer class="site-footer">
    <div class="footer-inner">
      <div class="get-the-app">
        <strong>Get the app</strong>
        <span class="get-sub">Your own cryptoAnarchy node on your phone or Windows PC: the wallet, the market, barter rings, the map, governance.</span>
      </div>
      <div class="app-buttons">
        <a class="btn-app apk" href="${APK_URL}" download>
          <span class="btn-ico">⬇</span>
          <span class="btn-txt">
            <span class="btn-lead">Download APK</span>
            <span class="btn-sub">Direct install (sideload) · release${APK_V ? ` v${esc(APK_V.name)}` : ''}</span>
          </span>
        </a>
${MSI_V ? `<a class="btn-app win" href="${MSI_URL}" download>
          <span class="btn-ico">⊞</span>
          <span class="btn-txt">
            <span class="btn-lead">Windows</span>
            <span class="btn-sub">Installer (MSI, 64-bit) · v${esc(MSI_V.name)} · ${Math.round(MSI_V.size / 1048576)} MB</span>
          </span>
        </a>
        ` : ''}<a class="btn-app ios" href="/crypto-anarchy/ios">
          <span class="btn-ico">📱</span>
          <span class="btn-txt">
            <span class="btn-lead">iPhone app</span>
            <span class="btn-sub">${IOS_V ? `Simulator build v${esc(IOS_V.name)} · try it in the browser` : 'Try it in the browser · App Store soon'}</span>
          </span>
        </a>
        <a class="btn-app play" href="${PLAY}" target="_blank" rel="noreferrer noopener">
          <span class="btn-ico">▶</span>
          <span class="btn-txt">
            <span class="btn-lead">Google Play</span>
            <span class="btn-sub">Coming soon</span>
          </span>
        </a>
      </div>
    </div>
    <div class="footer-fine">
      The APK (net.cryptoanarchy.app, Android 7+, arm64) is the release build, signed with cryptoAnarchy's own key; the app tells you when
      a newer one is out. Installing from untrusted sources must be enabled once in Android settings. An earlier debug build
      must be uninstalled once (another signing key). The iPhone app (iOS 15+) is the same node in a native shell, built on a Mac;
      until it is in the App Store its screens can be tried in the browser${IOS_V ? ', and its simulator build downloaded from its page' : ''}.${MSI_V ? ` The Windows installer (Windows 10/11, x64) needs no administrator: it
      installs for you only, with Node.js and Radicle inside, and adds cryptoAnarchy to the Start menu and the desktop — it opens in your browser
      (sha256 <code>${esc(MSI_V.sha256.slice(0, 16))}…</code>). Windows may warn about an unknown publisher (the MSI is not code-signed yet): More info → Run anyway.` : ''} The app runs its own cryptoAnarchy node on 127.0.0.1 with its own key: no account, no telemetry.
      cryptoAnarchy is a separate project from chaosD6 and shares only this site.
    </div>
  </footer>
</body>
</html>
`;

const REPOS = [
  ['cryptoAnarchy', 'the core: the rules, the fold, the node, the matcher, the 8B assistant, the web and Godot clients, the Android and iPhone apps'],
  ['cryptoAnarchy-HashGraph', 'the ledger: one branch per person (ledger/persons/&lt;id&gt;) and group, every act a signed, located event'],
  ['cryptoAnarchy-Profiles', 'who is who: persons/&lt;id&gt; and groups/&lt;slug&gt;, signed profiles, devices, homes'],
  ['cryptoAnarchy-Goods', 'definitions of Goods: food, raw materials, art, vehicles…'],
  ['cryptoAnarchy-Services', 'definitions of Services: care, repair, craft and project work hours…'],
  ['cryptoAnarchy-Projects', 'projects as promises: backers pay with vouchers, get a share of what is delivered'],
  ['cryptoAnarchy-Infrastructure', 'long-term common works: roads, wells, clinics, with budget, zone and governance'],
  ['cryptoAnarchy-Industry', 'industries, factories and products, with their recipes (inputs + labour hours)'],
];
const repoList = REPOS.map(([name, text]) => `      <li><a class="ri-name" href="${explorer(RIDS[name])}">${name}</a> <span class="ri-meta"><code>${RIDS[name]}</code></span><div class="ri-sub">${text}</div></li>`).join('\n');

// ---- landing
const landing = page('cryptoAnarchy — barter of vouchers on a HashGraph', `    <h1 class="page-title">cryptoAnarchy</h1>
    <p class="page-sub">An economy without a currency. Everything you have to offer — a Good, a Service, effort on a project or in an industry,
      participation in infrastructure — is a <b>voucher</b>, and vouchers are <b>bartered</b> for vouchers, directly, in rings of several people,
      or with the common pool. The <b>golden Lion</b> (gL) is only a measure, shown in small brackets, so you can see whether a deal is fair.
      Every act is a signed event on a HashGraph stored in Radicle repositories; every node folds the same events into the same state.</p>

    <h2 class="page-title lvl2">How it works</h2>
    <div class="arch-cards">
      <a class="arch-card c-overview" href="/crypto-anarchy/rules#barter">
        <span class="ac-kicker">Barter</span>
        <span class="ac-title">Vouchers for vouchers</span>
        <span class="ac-text">Offers, accepts, barter rings and packed deals; the 8B assistant proposes, the ledger checks. Lopsided deals mark the side they favour greedy.</span>
      </a>
      <a class="arch-card c-repos" href="/crypto-anarchy/rules#expiry">
        <span class="ac-kicker">Expiry</span>
        <span class="ac-title">Use it or pool it</span>
        <span class="ac-text">Unbartered vouchers go to the common pool after ${D.vouchers?.expire_days_short ?? 30} / ${D.vouchers?.expire_days_long ?? 365} days; gold and art practically never. The previous holder still delivers.</span>
      </a>
      <a class="arch-card c-workflows" href="/crypto-anarchy/rules#pool">
        <span class="ac-kicker">Common pool</span>
        <span class="ac-title">A package each month</span>
        <span class="ac-text">Each region votes what its members get from the pool. Above the average wealth you get exponentially less; the poorest are served first.</span>
      </a>
      <a class="arch-card c-round" href="/crypto-anarchy/architecture">
        <span class="ac-kicker">Architecture</span>
        <span class="ac-title">No server owns it</span>
        <span class="ac-text">Radicle repos, libp2p gossip, Nostr and GunDB carry the events; any node, desktop or phone, computes the state.</span>
      </a>
    </div>

    <h2 class="page-title lvl2">Repositories</h2>
    <p class="page-sub">Seeded on <code>${SEED}</code>. Simulated demo people live only on <code>demo-&lt;name&gt;</code> branches of the data repos; real nodes read only <code>ledger/</code> and <code>persons/</code>.</p>
    <ul class="repo-list">
${repoList}
    </ul>

    <h2 class="page-title lvl2">Try it</h2>
    <p class="page-sub">On a desktop: <code>node bin/ca.mjs simulate --out demo/demo-events.json</code>, then <code>node bin/ca.mjs serve --demo demo/demo-events.json</code>
      and open <code>http://127.0.0.1:7457</code> — a demo world of 40 people where you can barter as yourself or as any of them. On a phone: the APK below
      (Android) or the <a href="/crypto-anarchy/ios">iPhone app</a> runs the same node and the same demo${MSI_V ? '; on Windows, the installer below' : ''}. A fresh desktop in one go — full clones, the Radicle node, your place in the demo, the node:
      <code>bash tools/desktop/fresh-start.sh</code> (it asks your name and location; Enter = Sofia, BG-22).</p>
`);

// ---- rules
const param = (k, v, what) => `<tr><td><code>${esc(k)}</code></td><td class="num">${esc(v)}</td><td>${what}</td></tr>`;
const T = D.trade, G = D.governance;
const rulesPage = page('cryptoAnarchy — the rules', `    <h1 class="page-title">The rules</h1>
    <p class="page-sub">The rulebook is <code>rules/economy.json</code> in the core repo, version <b>${esc(R.version)}</b>. Versions are appended, never edited;
      a <code>rule_change</code> proposal that passes adds a new version on the network, within bounds, and a few founding leaves are protected.
      Every rule has an oracle in <code>tools/check-all.mjs</code>, and the fold (<code>src/economy.mjs</code>) is pure: no clock, no randomness, no network.</p>

    <h2 class="page-title lvl2" id="barter">Barter, not money</h2>
    <ul class="ca-list">
      <li>Holdings are vouchers: a <b>Good</b>, a <b>Service</b>, <b>project effort</b>, <b>industry effort</b>, <b>infrastructure participation</b>. Nothing is traded in any currency (<code>trade.settlement = "${esc(T.settlement)}"</code>).</li>
      <li>An <b>offer</b> names what it wants (<code>want</code>, in bundles <code>per</code>); an <b>accept</b> gives exactly that. A <b>ring</b> closes a cycle of up to ${T.ring_max_legs} people who each sign; a <b>pack</b> lets each party give several vouchers (up to ${T.pack_max_legs} legs). A <b>swap</b> tries people first, then the pool. Gifts are offers with price 0.</li>
      <li>The <b>golden Lion</b> measures: every definition has a reference value and a market value repriced monthly from real barters. It is shown in small brackets and used by the matcher and the 8B to balance deals.</li>
      <li><b>Fairness:</b> the side a deal favours past its tolerance (±${T.barter_tolerance_pct} %) gets <i>greedy</i> +0.5. Above the average wealth the tolerance shrinks with your wealth share; a well-rated provider's grows (up to 2× at 5★).</li>
      <li>Goods bartered online are delivered within ${T.delivery_days} day(s) by hand or by courier (QR codes); late or failed deliveries cost <i>promise</i> rating.</li>
    </ul>

    <h2 class="page-title lvl2" id="membership">Membership</h2>
    <ul class="ca-list">
      <li>A person joins with <code>person_join</code> and becomes a member after ${D.start_pack.vouches_required} vouches from members. The founding member${D.start_pack.genesis.length === 1 ? '' : 's'} (<code>start_pack.genesis</code>): ${D.start_pack.genesis.map(g => `<code>${g.slice(0, 12)}…</code>`).join(', ') || 'none'}.</li>
      <li>A new Good counts once ${D.goods.attest_required} other members attest it exists (anti-fraud).</li>
      <li>Keys are ed25519; devices listed in a profile sign for the person. Leaving (<code>person_leave</code>) hands the leaver's vouchers to their regional pool.</li>
    </ul>

    <h2 class="page-title lvl2" id="expiry">Expiry: use it or pool it</h2>
    <ul class="ca-list">
      <li>A person's units of a voucher expire ${D.vouchers?.expire_days_short ?? 30} days (short lifespan: food, an hour of work) or ${D.vouchers?.expire_days_long ?? 365} days (long: a bicycle, tools) after they got them. Any barter, gift or swap starts the receiver's clock again.</li>
      <li>Lasting stores of value — gold, art — expire only after ${Math.round((D.vouchers?.expire_days_lasting ?? 36500) / 365)} years: "practically not in your lifetime".</li>
      <li>Expired units go to the regional pool; their holder's open offers on them close; for a Good the previous holder still owes its delivery to whoever the pool hands it to.</li>
      <li>The rich can't refresh vouchers between themselves: a receiver holding twice the average wealth or more keeps the giver's clock.</li>
    </ul>

    <h2 class="page-title lvl2" id="pool">The common pool</h2>
    <ul class="ca-list">
      <li>Regional pools and a central one fill with gifts, expired vouchers and participation hours (${D.pools.central_share_pct} % of new Goods' value to the central pool in the money layer).</li>
      <li><b>The monthly package:</b> a region votes what each member gets each month (pooled goods and services, and obligations such as an hour of care work). Up to the members' average wealth you get all of it; above it, half for every average more (share = 0.5<sup>(wealth − mean) / mean</sup>); the poorest are served first when the pool is short.</li>
      <li><code>pool_spend</code> and <code>project_funding</code> proposals hand pooled vouchers to a project or its runner by vote.</li>
    </ul>

    <h2 class="page-title lvl2" id="ratings">Ratings</h2>
    <ul class="ca-list">
      <li>Parameters: trade (Bayesian stars, prior ${D.ratings.trade_prior_weight} × ${D.ratings.trade_prior_stars}★), promise kept / broken, social, common good, infrastructure, governance, disputes; and the marks greedy, honesty, aggression. Every change is logged with its reason, its event and what it was about.</li>
      <li>The score (0–100) weighs them; voting power is ${G.voting_power.min}–${G.voting_power.max} by score, so neither wealth nor rating alone buys a majority. Holding twice the average wealth or more raises greedy monthly.</li>
    </ul>

    <h2 class="page-title lvl2" id="governance">Governance</h2>
    <ul class="ca-list">
      <li>Proposals (text, monthly package, pool spend, project funding, officers, militia mandates, rule changes) are voted ${G.vote_min}…+${G.vote_max}; a minus vote needs a comment. A proposal passes with at least ${G.min_votes} votes and more than ${G.pass_pct} % weighted positive, after ${G.default_days} days by default.</li>
      <li>Officers (district, dispute) are elected and temporary; the founding officer${G.genesis_officers.length === 1 ? '' : 's'}: ${G.genesis_officers.map(g => `<code>${g.slice(0, 12)}…</code>`).join(', ') || 'none'}, until elections.</li>
      <li>Projects have no bosses: backers hold shares and their effort hours, the lead is a role, delivery is per share; a missed deadline refunds the backers.</li>
    </ul>

    <h2 class="page-title lvl2">Key parameters (${esc(R.version)})</h2>
    <table class="ca-table"><thead><tr><th>rule</th><th>value</th><th>meaning</th></tr></thead><tbody>
      ${param('trade.barter_tolerance_pct', `±${T.barter_tolerance_pct} %`, 'how lopsided a deal may be before the favoured side is marked greedy')}
      ${param('trade.station_tolerance_pct', `+${T.station_tolerance_pct ?? T.barter_tolerance_pct} %`, 'the most a pool / station gives over what it gets (it proposes the swap)')}
      ${param('ratings.fair_barter', D.ratings.fair_barter ? `${D.ratings.fair_barter.stars}★ × ${D.ratings.fair_barter.weight}, once per ${D.ratings.fair_barter.pair_days} days a pair` : 'off', 'a fair barter with a person raises both trade ratings; a station swap does not')}
      ${param('trade.ring_max_legs', T.ring_max_legs, 'the most people in one barter ring')}
      ${param('trade.delivery_days', T.delivery_days, 'days to deliver a Good bartered online')}
      ${param('vouchers.expire_days_short / long / lasting', `${D.vouchers?.expire_days_short ?? 30} / ${D.vouchers?.expire_days_long ?? 365} / ${D.vouchers?.expire_days_lasting ?? 36500}`, 'days until an unbartered voucher goes to the pool')}
      ${param('wealth.halving', D.wealth?.halving ?? 1, 'the package and the tolerance halve per this many averages above the average wealth')}
      ${param('start_pack.vouches_required', D.start_pack.vouches_required, 'vouches to become a member')}
      ${param('goods.attest_required', D.goods.attest_required, 'attests before a new Good counts')}
      ${param('governance.min_votes / pass_pct', `${G.min_votes} / ${G.pass_pct} %`, 'quorum and threshold of a proposal')}
      ${param('governance.voting_power', `${G.voting_power.min}–${G.voting_power.max}`, 'bounds of a vote\'s weight')}
      ${param('pools.central_share_pct', `${D.pools.central_share_pct} %`, 'the central pool\'s share')}
    </tbody></table>
    <p class="page-sub">The full mapping of the paper and the discussions to code, parameters and oracles: <a href="${explorer(RIDS.cryptoAnarchy)}/tree/main/docs/ECONOMY.md">docs/ECONOMY.md</a> ·
      the critiques and their answers: <a href="${explorer(RIDS.cryptoAnarchy)}/tree/main/docs/SOLUTIONS.md">docs/SOLUTIONS.md</a>.</p>
`);

// ---- architecture (user 2026-12-14: "much more colorized with diagrams and flows"): tools/firebase/arch-page.mjs
const arch = page('cryptoAnarchy — architecture', archBody({ T, RIDS, explorer, esc, repoList }));

// ---- the demo people (user 2026-12-09: "I want to be able to see demo-* wallets and profiles as a link"): each one's
// signed profile, events and wallet (one wallet.json per data repo) on their demo-<name> branches, opened in the
// explorer at the branch's commit (the explorer resolves a branch name by prefix: demo-filip2 → demo-filip)
const demoPage = (() => {
  const file = path.join(ROOT, 'demo', 'demo-events.json');
  if (!fs.existsSync(file)) return null;
  const demo = JSON.parse(fs.readFileSync(file, 'utf8'));
  const catalog = loadCatalog(path.resolve(ROOT, '..'));
  const S = foldLedger(demo.events, { rules: demo.rules, catalog, asOf: demo.events.at(-1)?.at });
  const recs = demoRecords(demo, catalog);
  const { nid } = linkConfig();
  const stations = new Set(demo.events.filter(e => e.type === 'station_ack').map(e => e.author));
  const link = (repo, branch, f, label) => {
    const sha = branchHead(path.join(ROOT, '..', repo), branch);
    if (!sha) return `<span class="muted" title="not published yet: node tools/publish/demo-publish.mjs --push">${esc(label)}</span>`;
    return `<a href="${explorer(RIDS[repo])}/remotes/${nid}/tree/${sha}${f ? `/${f}` : ''}">${esc(label)}</a>`;
  };
  const rows = [...demo.profiles].sort((a, b) => (a.handle < b.handle ? -1 : 1)).map(p => {
    const br = demoBranch(p.handle);
    let n = 0, value = 0;
    for (const h of S.holdings.values()) { const u = h.owners.get(p.id) || 0; if (u > 0 && !h.revoked) { n++; value += (S.market.get(h.def.id)?.value || 0) * u; } }
    const r = S.ratings.view(p.id);
    const wallets = Object.entries(DATA_REPOS).filter(([, repo]) => JSON.parse(recs.get(repo)?.get(br)?.files?.['wallet.json'] || '{"holdings":[]}').holdings.length)
      .map(([kind, repo]) => link(repo, br, 'wallet.json', kind)).join(' · ');
    const who = (demo.players || []).includes(p.id) ? ' <span class="muted">(played by a person)</span>' : stations.has(p.id) ? ' <span class="muted">(station)</span>' : '';
    return `      <tr><td><b><a href="/crypto-anarchy/app/?view=${encodeURIComponent(p.id)}#wallet" title="open their wallet in the app, read-only">${esc(p.display_name || p.handle)}</a></b>${who}<br><code>${esc(br)}</code></td><td>${esc(p.region || '')}</td><td class="num">${n} · ${gl(value)}</td><td class="num">${r.trade} / ${r.score}</td>
        <td>${link('cryptoAnarchy-Profiles', br, 'profile.json', 'profile')} · ${link('cryptoAnarchy-HashGraph', br, '', 'events')}</td><td>${wallets || '<span class="muted">—</span>'}</td></tr>`;
  }).join('\n');
  return page('cryptoAnarchy — the demo people', `    <h1 class="page-title">The demo people</h1>
    <p class="page-sub">${demo.profiles.length} simulated people of the cryptoAnarchy demo, ${demo.events.length} signed events up to ${esc(String(demo.events.at(-1)?.at || '').slice(0, 10))}.
      Each one's records are on their own <code>demo-&lt;name&gt;</code> branch in the data repos (never in the real <code>ledger/…</code> / <code>persons/…</code> branches):
      the signed profile (Profiles), the signed events (HashGraph), and per data repo a <code>wallet.json</code> of what they hold and the vouchers they issued, each with its provenance.
      Clone one alone: <code>git clone --single-branch --depth 1 --branch demo-ana https://${SEED}/&lt;rid&gt;.git/&lt;nid&gt;</code>.</p>
    <p><a href="/crypto-anarchy/app/"><b>Open the demo in the app</b></a> — every tab (wallet, market, station, projects, governance, stats) for any demo person, read-only. Click a name to open their wallet.</p>
    <table class="ca-table"><thead><tr><th>person</th><th>region</th><th>vouchers · measure</th><th>trade / score</th><th>profile · events</th><th>wallet</th></tr></thead><tbody>
${rows}
    </tbody></table>
`);
})();

// the iPhone app (user 2026-12-14: "next to the android app show you the iOS app"): not in the App Store yet, so its
// screens — the same web UI the app shows full screen — in an iPhone frame, on the read-only demo app
const iosPage = page('cryptoAnarchy — the iPhone app', `    <h1 class="page-title">The iPhone app</h1>
    <p class="page-sub">The same cryptoAnarchy node as the Android app, in a native iOS shell: your own node on 127.0.0.1 with your own key,
      the demo world of 40 people, the wallet, the market, stations, projects and governance. Not in the App Store yet — below, its screens in the browser${IOS_V ? ' and its simulator build to download' : ''}.</p>
    <div class="ios-try">
      <div class="iphone"><div class="iphone-island"></div>
        ${demoPage ? '<iframe class="iphone-screen" src="/crypto-anarchy/app/" title="cryptoAnarchy on an iPhone (the demo, read-only)" loading="lazy"></iframe>' : '<div class="iphone-screen iphone-none">the demo app is not on the site yet</div>'}
      </div>
      <div class="ios-about">
        <h2 class="page-title lvl2">What you see</h2>
        <ul class="ca-list">
          <li>The app's screens on the demo ledger, as on a 390 × 844 iPhone: tap a tab (Wallet, Market, Station, Projects, Governance, Stats), open a voucher's supply chain, pick another demo person in <b>View</b>.</li>
          <li>Read-only, like the <a href="/crypto-anarchy/app/">demo app</a>: nothing is signed here. The app itself asks your name and location on its first start and gives you a demo person of your region with about 5,000 gL of vouchers.</li>
          <li><a href="/crypto-anarchy/app/" target="_blank">Open it full screen</a> — on an iPhone, Safari → Share → <i>Add to Home Screen</i> keeps it a tap away.</li>
        </ul>
        <h2 class="page-title lvl2">The app</h2>
        <table class="ca-table">
          <tr><td>Bundle</td><td><code>net.cryptoanarchy.app</code>, iOS 15+, iPhone and iPad</td></tr>
          <tr><td>Inside</td><td>nodejs-mobile's Node 18 running the cryptoAnarchy node, a WKWebView with its web UI, a native QR scanner (AVFoundation)</td></tr>
          <tr><td>Differs from Android</td><td>iOS runs no child processes: no Radicle node or git on the phone; it plays the demo on its own and keeps GSP documents on the device</td></tr>
          <tr><td>Built</td><td>on a Mac with Xcode (<code>bash tools/ios/build.sh</code>); every change is compiled and run in an iPhone simulator on GitHub's macOS runner</td></tr>
          <tr><td>Status</td><td>simulator builds${IOS_V ? ` (the download: v${esc(IOS_V.name)}, code ${IOS_V.code}, built ${esc(IOS_V.built_at.slice(0, 10))})` : ''}; App Store and TestFlight come with an Apple developer account</td></tr>
        </table>
        <h2 class="page-title lvl2">The real app, today</h2>
${IOS_V ? `        <p><a class="btn-app ios" href="${IOS_URL}" download>
          <span class="btn-ico">⬇</span>
          <span class="btn-txt">
            <span class="btn-lead">Download for the iPhone simulator</span>
            <span class="btn-sub">CryptoAnarchy-simulator.app, zipped · v${esc(IOS_V.name)} (${IOS_V.code}) · ${Math.round(IOS_V.size / 1048576)} MB</span>
          </span>
        </a></p>
        <p class="small muted">sha256 <code>${esc(IOS_V.sha256.slice(0, 16))}…</code>${IOS_V.tested ? ' · started and onboarded in an iPhone simulator on the macOS runner' : ''}. A simulator build runs on a Mac or a cloud simulator, not on a phone: the iPhone itself needs the App Store or TestFlight build.</p>
` : ''}        <ul class="ca-list">
          <li><b>A Mac with Xcode:</b> ${IOS_V ? 'unzip the download, start a simulator (<code>open -a Simulator</code>), then <code>xcrun simctl install booted CryptoAnarchy-simulator.app</code> and <code>xcrun simctl launch booted net.cryptoanarchy.app</code>; or build it yourself: ' : ''}<code>bash tools/ios/build.sh --run</code> builds it and starts it in the iPhone simulator.</li>
          <li><b>No Mac:</b> the simulator build (${IOS_V ? `<a href="${IOS_URL}" download>the zip above</a>` : '<code>CryptoAnarchy-simulator.app</code>, zipped'}) runs in the browser on a cloud iPhone simulator such as appetize.io.</li>
          <li><b>Windows / Linux:</b> <code>bash tools/ios/emulate.sh</code> runs the app's node as the iPhone does; open <code>http://127.0.0.1:7471</code> in Chrome's iPhone view (F12 → Ctrl+Shift+M).</li>
        </ul>
      </div>
    </div>
`);

const css = `/* cryptoAnarchy pages: on top of the site's /style.css */
.brand .logo { font-weight: 800; }
.ca-list { line-height: 1.6; padding-left: 1.2em; }
.ca-list li { margin: .35em 0; }
.ca-table { border-collapse: collapse; width: 100%; margin: .6em 0 1em; font-size: .95em; }
.ca-table th, .ca-table td { text-align: left; vertical-align: top; padding: .45em .6em; border-bottom: 1px solid rgba(127,127,127,.25); }
.ca-table td.num { white-space: nowrap; font-variant-numeric: tabular-nums; }
.repo-list .ri-meta code { font-size: .85em; opacity: .75; }
.muted { opacity: .65; }
.btn-app.ios .btn-sub { color: #d59a3f; }
.btn-app.win .btn-sub { color: #4fa3e0; }
/* the iPhone page: the app in a 390 × 844 iPhone frame; on a phone, the frame gives way to the screen itself */
.ios-try { display: flex; gap: 32px; align-items: flex-start; flex-wrap: wrap; margin: 1em 0 2em; }
.iphone { position: relative; flex: none; width: 390px; height: 844px; padding: 12px; border-radius: 56px; background: #1b1f24; box-shadow: 0 0 0 2px #3a4048, 0 18px 50px rgba(0,0,0,.45); }
.iphone-island { position: absolute; top: 23px; left: 50%; width: 120px; height: 34px; margin-left: -60px; border-radius: 20px; background: #000; z-index: 2; pointer-events: none; }
.iphone-screen { display: block; width: 100%; height: 100%; border: 0; border-radius: 44px; background: #0d1117; padding-top: 47px; box-sizing: border-box; }
.iphone-none { display: flex; align-items: center; justify-content: center; color: var(--muted); }
.ios-about { flex: 1 1 320px; min-width: 0; }
@media (max-width: 480px) {
  .iphone { width: 100%; height: 80vh; padding: 0; border-radius: 12px; box-shadow: none; }
  .iphone-island { display: none; }
  .iphone-screen { border-radius: 12px; padding-top: 0; }
}
`;


// the install instructions (user 2026-12-18: "a script that will clone and install everything on a new WSL ubuntu
// instance + 1.7B … one script that will install a new OCI … and put an install instructions on the firebase"): the WSL
// script itself is served as text (/crypto-anarchy/install/wsl-install.txt: curl … | bash), the OCI one runs from a clone
const INSTALL_URL = 'https://dimensions-4e9ae.web.app/crypto-anarchy/install/wsl-install.txt';
const wslScript = fs.readFileSync(path.join(ROOT, 'tools', 'desktop', 'wsl-install.sh'), 'utf8');
const installPage = page('cryptoAnarchy — install', `    <h1 class="page-title">Install</h1>
    <p class="page-sub">Your own cryptoAnarchy node: on Windows in WSL (with the 1.7B on your machine), or an always-online peer on an OCI VM
      (the seed, the 1.7B and the 8B, the gate, the relay and the public demo). Phones: the Android app in the footer.</p>

    <h2>A desktop: Windows (WSL Ubuntu), Linux or macOS</h2>
    <ol>
      <li>Windows only — in PowerShell as administrator: <code>wsl --install -d Ubuntu-24.04</code>, restart if asked, open <b>Ubuntu</b> and pick a user name.</li>
      <li>In the Ubuntu terminal, as your normal user:
        <pre><code>curl -fsSL ${INSTALL_URL} | bash</code></pre></li>
      <li>It asks for your password once (the packages), makes your Radicle identity (<code>rad auth</code>: your own key,
        it stays in <code>~/.radicle</code>), then your name and your region (Enter = Sofia, BG-22), and starts your node.</li>
      <li>Open <a href="http://127.0.0.1:7457">http://127.0.0.1:7457</a> in Windows' browser.</li>
    </ol>
    <table class="ca-table">
      <thead><tr><th>step</th><th>what it installs</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>git, curl, the build tools, python3 (apt)</td></tr>
        <tr><td>2</td><td>Node 22 with nvm, in your home (a Node 22 you have is kept)</td></tr>
        <tr><td>3</td><td>Radicle: the CLI, your identity, your node — connected to the seed <code>92-5-138-121.sslip.io:8776</code></td></tr>
        <tr><td>4</td><td>the eight repos, full clones, in <code>~/crypto-anarchy</code></td></tr>
        <tr><td>5</td><td>the optional modules (libp2p, Nostr, Gun) and the demo everybody plays</td></tr>
        <tr><td>6</td><td>the <b>1.7B</b>: llama.cpp + Qwen3-1.7B (1.1 GB, sha256-pinned) as the user service <code>cryptoanarchy-llm</code> on 127.0.0.1:8095 — it starts with WSL</td></tr>
        <tr><td>7</td><td>your place in the demo (you take over a free member of your region, or a new one with its whole history) and the node on 127.0.0.1:7457</td></tr>
      </tbody>
    </table>
    <p>Options after <code>| bash -s --</code>: <code>--big</code> also the 8B on :8096 (5 GB; give WSL ≥ 12 GB of RAM) ·
      <code>--no-llm</code> no local model (the app uses the OCI gate's) · <code>--no-radicle</code> plain read-only git clones ·
      <code>--dir ~/elsewhere</code> · <code>--name "Ivan Petrov" --region BG-22 --yes</code> no questions · <code>--no-start</code>.
      Run it again any time to update. <a href="/crypto-anarchy/install/wsl-install.txt">Read the script</a> first if you like.</p>
    <p>Already have the repos? <code>bash ~/crypto-anarchy/cryptoAnarchy/tools/desktop/wsl-install.sh</code> does the same from the clone.</p>

    <h2>An always-online peer: a new OCI VM</h2>
    <p>Three steps: the OCI sign-up, the prerequisites (once), then the install script — it makes the VM (terraform) and installs everything on it (ssh).</p>
    <h3>1. The OCI sign-up: an Oracle Cloud Always Free account</h3>
    <ol>
      <li>Sign up at <a href="https://signup.oraclecloud.com/"><b>signup.oraclecloud.com</b></a> (the Always Free tier). One account per person;
        a card in your own name is checked (nothing is charged on Always Free).</li>
      <li><b>Pick the home region with care</b> — it cannot be changed later, and the free Ampere VM (A1) is only free there.
        Close to you, e.g. <i>Germany Central (Frankfurt)</i> = <code>eu-frankfurt-1</code>.</li>
      <li>Wait for the mail “Your account is ready” (minutes up to a day), then sign in at <a href="https://cloud.oracle.com">cloud.oracle.com</a>.</li>
    </ol>
    <h3>2. The prerequisites</h3>
    <ol>
      <li>Your desktop with the repos: the WSL install above (<code>~/crypto-anarchy/cryptoAnarchy</code>, Node 22).</li>
    </ol>
    <p><b>The API key</b> (so the script may create the VM in your account):</p>
    <ol>
      <li>In the console: the <b>profile icon</b> (top right) → <b>My profile</b> → <b>API keys</b> (left, under Resources) → <b>Add API key</b>.</li>
      <li>Choose <b>Generate API key pair</b> → <b>Download private key</b>. In your WSL Ubuntu save it as <code>~/.oci/oci_api_key.pem</code>:
        <pre><code>mkdir -p ~/.oci && cp "/mnt/c/Users/&lt;you&gt;/Downloads/&lt;the-downloaded&gt;.pem" ~/.oci/oci_api_key.pem && chmod 600 ~/.oci/oci_api_key.pem</code></pre></li>
      <li>Click <b>Add</b>. The console shows a <b>Configuration file preview</b> (user, fingerprint, tenancy, region, key_file): copy it into
        <code>~/.oci/config</code> (<code>nano ~/.oci/config</code>, paste) and change its last line to <code>key_file=~/.oci/oci_api_key.pem</code>.</li>
    </ol>
    <p class="muted"><b>Everything is your own:</b> your Oracle account and its Always Free share, your API key (it stays in <code>~/.oci</code> on your machine; the script reads only the tenancy and the region from the config and hands the key to terraform), your VM and its ssh key (<code>infra/oci/terraform/keys/</code>, made on your machine, never in the repo), and the identities made on the VM itself (its Radicle seed key, its peer key). Nobody else's key is used, and yours is never shared: the repos keep none of it. The only thing in common is the data: your seed fetches the public cryptoAnarchy repos from the network (<code>--upstream none</code>: only by gossip).</p>
    <h3>3. The install script: <code>install-oci.sh</code></h3>
    <ol>
      <li>From your desktop (the WSL install above), in <code>~/crypto-anarchy/cryptoAnarchy</code>:
        <pre><code>bash infra/oci/install-oci.sh</code></pre></li>
      <li>It installs the Terraform CLI (asks for your password), makes the VM's ssh key <code>infra/oci/terraform/keys/oci_seeder</code>
        (keep it: it is how you reach the VM), and creates the VM: <b>A1.Flex 4 OCPU / 24 GB</b> (all of the free Ampere share; the 8B needs ≥ 20 GB),
        Ubuntu 22.04, 50 GB, its own network with 22, 80, 443, 8776 and 4001 open.</li>
      <li>“Out of host capacity” is common for the free A1: it tries the region's other availability domains; still full — run it again later, or
        <code>--tf-rounds 12</code> keeps trying for two hours.</li>
      <li>Then, over ssh, everything below (about 30–40 min, most of it the two models' download), the eight repos fetched first from the current seed.
        Run it again any time: it keeps the same VM and updates the code, the demo and the services.</li>
    </ol>
    <p>Made the VM yourself in the console (same shape, a public IP, those ports open in its subnet's security list, your ssh key)? Then:
      <code>bash infra/oci/install-oci.sh ubuntu@&lt;public-ip&gt; --key ~/.ssh/&lt;your-oci-key&gt;</code>. <code>--dry-run</code> shows the plan first.</p>
    <table class="ca-table">
      <thead><tr><th>on the VM</th><th>where</th></tr></thead>
      <tbody>
        <tr><td>Radicle seed + radicle-httpd, seeding the eight repos</td><td><code>&lt;ip-dashed&gt;.sslip.io:8776</code>, <code>https://&lt;host&gt;/api/v1</code></td></tr>
        <tr><td>Caddy with Let's Encrypt, the firewall</td><td><code>https://&lt;ip-dashed&gt;.sslip.io</code></td></tr>
        <tr><td>the <b>1.7B</b> (Qwen3-1.7B) and the <b>8B</b> (Qwen3-8B), llama.cpp</td><td>127.0.0.1:8095 / :8096, public as <code>/llm</code>, <code>/llm-big</code> through the gate</td></tr>
        <tr><td>the LLM gate: cryptoAnarchy persons only (device signatures), the read API</td><td>:8099 — <code>/llm</code>, <code>/llm-big</code>, <code>/ca/api/…</code></td></tr>
        <tr><td>the always-on peer: holds the HashGraph, the live tiers (libp2p :4001, Nostr, Gun)</td><td><code>cryptoanarchy-peer.service</code>, 127.0.0.1:7457</td></tr>
        <tr><td>the Nostr fast relay (kind 29518)</td><td><code>wss://&lt;host&gt;/nostr</code></td></tr>
        <tr><td>the public demo, read-only (nothing is signed there)</td><td><code>https://demo.&lt;ip-dashed&gt;.sslip.io</code></td></tr>
      </tbody>
    </table>
    <p>At the end it prints the client settings: point a desktop or a phone to the new peer with <code>CA_OCI_HOST=&lt;host&gt;</code>.
      Options: <code>--no-big</code> (a smaller VM: only the 1.7B), <code>--no-demo</code>, <code>--region</code>, <code>--hostname</code>, <code>--upstream &lt;nid@host:port&gt;|none</code>. To remove the VM again: <code>bash infra/oci/terraform/deploy.sh destroy</code>.
      The details: <a href="${explorer(RIDS.cryptoAnarchy)}">infra/oci/README.md</a> in the cryptoAnarchy repo.</p>`);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'crypto-anarchy'), { recursive: true });
// the demo HashGraph everybody plays (demo/ is not in the repo): a fresh desktop and the iOS build download it (tools/demo-fetch.sh)
const demoFile = (() => { try { return fs.readFileSync(path.join(ROOT, 'demo', 'demo-events.json'), 'utf8'); } catch { return null; } })();
if (demoFile) fs.mkdirSync(path.join(OUT, 'crypto-anarchy', 'demo'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'crypto-anarchy', 'install'), { recursive: true });
const files = { ...(demoFile ? { 'crypto-anarchy/demo/demo-events.json': demoFile } : {}), 'crypto-anarchy.html': landing, 'crypto-anarchy/rules.html': rulesPage, 'crypto-anarchy/architecture.html': arch, 'crypto-anarchy/ios.html': iosPage, 'crypto-anarchy/install.html': installPage, 'crypto-anarchy/install/wsl-install.txt': wslScript, ...(demoPage ? { 'crypto-anarchy/demo.html': demoPage } : {}), 'crypto-anarchy/ca.css': css };
files['crypto-anarchy/ca.css'] += archCss;
for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), s);
// the web app itself, read-only, on the demo ledger (user 2026-12-09: "see the demo-* users as readonly menus")
if (demoPage) { const r = await buildAppSnapshot({ root: path.resolve(ROOT, '..'), out: path.join(OUT, 'crypto-anarchy', 'app'), log: (m) => console.log(m) }); console.log(`app snapshot: ${r.paths} answers in ${r.shards} shards, ${(r.bytes / 1e6).toFixed(1)} MB`); }
for (const f of fs.readdirSync(OUT, { recursive: true })) { const p = path.join(OUT, f); if (fs.statSync(p).isFile()) console.log(`${String(fs.statSync(p).size).padStart(10)}  /${f.replace(/\\/g, '/')}`); }
