#!/usr/bin/env node
// The regional HashGraph each one holds (src/hashgraph-share.mjs, user 2026-12-10): every person keeps their own events,
// the other side of each trade and the info of the vouchers they hold; the share is of their region's events.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { simulate } from './simulate.mjs';
import { openNode } from '../src/node.mjs';
import { views } from '../src/server.mjs';
import { hashgraphShare, tradeBoxes, pieceOf, pieceGraph, voucherBoxes, voucherActivity, eventVouchers } from '../src/hashgraph-share.mjs';
import { makePieceStore } from '../src/hashgraph-piece.mjs';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log(`FAIL ${m}`); } };

const d = simulate({ persons: 14, days: 46, seed: 3, players: ['phone'] });
const node = openNode({ events: d.events, profiles: d.profiles, rules: d.rules, keySeed: d.key_seed, players: d.players, home: fs.mkdtempSync(path.join(os.tmpdir(), 'ca-hg-')), as: 'phone', answers: false });
const { S, events, profiles } = node.state();
const ctx = { S, events, profiles };
const phone = node.selfId(), region = S.persons.get(phone)?.region || profiles.get(phone)?.region;

const s = hashgraphShare(ctx, phone);
ok(s.region === region && s.total > 0, `the share is of my region's events (${s.region}: ${s.total})`);
ok(s.own === events.filter(e => e.author === phone).length, 'my own events are all held');
ok(s.linked > 0 && s.vouchers >= 0, `I hold the other side of my trades too (${s.linked} linked, ${s.vouchers} voucher info)`);
ok(s.held <= s.total && s.pct === Math.round((s.held / s.total) * 1000) / 10 && s.pct > 0 && s.pct <= 100, `a percentage of the region (${s.pct} %)`);

// the other side of a trade: a taker holds the offer it took
const take = events.find(e => e.author === phone && e.type === 'take' && e.body?.offer);
if (take) {
  const offerAuthor = events.find(e => e._hash === take.body.offer)?.author;
  ok(offerAuthor && offerAuthor !== phone, 'a trade has two sides');
}

const v = views(node).hashgraph({});
const people = v.people.filter(p => p.region === region);
ok(v.share.pct === s.pct && v.region === region && people.length === v.people.length && v.people.some(p => p.id === phone), 'the view: my share, everybody of my region');
ok(v.people.every((p, i, a) => i === 0 || a[i - 1].pct >= p.pct), 'sorted by the share they hold');
const sum = v.people.reduce((n, p) => n + p.pct, 0);
ok(sum >= 100 - 1e-6, `together the region's people hold all of it, many times over (${sum.toFixed(1)} %)`);

const b = tradeBoxes(ctx, { region, limit: 30 });
ok(b.trades.length > 0 && b.trades.length <= 30, `trade boxes (${b.trades.length})`);
ok(b.trades.every((t, i, a) => t.a && t.b && t.a !== t.b && (i === 0 || a[i - 1].at <= t.at)), 'each box joins two participants, oldest first');
ok(b.trades.every(t => !String(t.a).startsWith('pool:') && !String(t.b).startsWith('pool:')), 'only trades between people');
const laneIds = new Set(b.lanes.map(l => l.id));
ok(b.trades.every(t => laneIds.has(t.a) && laneIds.has(t.b)), 'every participant has a lane');
ok(b.lanes.every((l, i, a) => i === 0 || a[i - 1].trades >= l.trades), 'the busiest lanes first');

// a new act raises my share (my own event is mine)
const before = hashgraphShare(node.state(), phone).own;
node.act('wish', { def: { repo: 'goods', id: 'good_honey_jar' }, units: 1 });
ok(hashgraphShare(node.state(), phone).own === before + 1, 'a new act of mine is held by me at once');

// my vouchers' history and my partners' voucher info ("the vouchers of the people I am trading with only")
{
  const ctx2 = node.state(), p = pieceOf(ctx2, phone), sh = hashgraphShare(ctx2, phone);
  const partnersOf = new Set([...ctx2.S.trades.values()].flatMap(t => (t.seller === phone ? [t.buyer] : t.buyer === phone ? [t.seller] : [])).filter(x => !String(x).startsWith('pool:')));
  ok(sh.partner_list.length > 0 && sh.partner_list.every(x => partnersOf.has(x.id) && x.trades > 0), `my partners are the people I traded with (${sh.partner_list.length})`);
  const regs = [...p.partners].map(h => p.byHash.get(h));
  // a registration, a product, or a station's own re-issued voucher (a good taken home off its shelf: its station_ack)
  ok(regs.length > 0 && regs.every(e => e.type === 'gsp_register' || e.type === 'produce' || e.type === 'station_ack'), `their voucher info: registrations only (${regs.length})`);
  const held = new Set([...ctx2.S.holdings.values()].filter(hd => [...hd.owners].some(([o, u]) => u > 0 && partnersOf.has(o))).map(hd => String(hd.id).split(':')[0]));
  ok([...p.partners].every(h => held.has(h)), 'only vouchers my partners hold');
  ok(sh.cake.own + sh.cake.linked + sh.cake.vouchers + sh.cake.partners === sh.held, 'the cake layers add up to my piece');
  ok([p.own, p.linked, p.vouchers, p.partners].every((a, i, all) => all.every((b, j) => i === j || [...a].every(h => !b.has(h)))), 'no event counted twice');
}

// my piece as a graph of events, and the vouchers of me and my partners in groups
{
  const ctx2 = node.state(), p = pieceOf(ctx2, phone), g = pieceGraph(ctx2, phone, { limit: 80 });
  ok(g.total === p.own.size + p.linked.size + p.vouchers.size + p.partners.size && g.shown === Math.min(80, g.total), `the graph shows the latest of my piece (${g.shown} of ${g.total})`);
  const hs = new Set(g.events.map(e => e.h));
  ok(g.events.every((e, i, a) => (i === 0 || a[i - 1].at <= e.at) && e.refs.every(r => hs.has(r) && r !== e.h)), 'oldest first; every edge joins two shown events');
  ok(g.events.some(e => e.refs.length) && g.lanes[0]?.id === phone && g.lanes[0].me, 'edges exist; my lane first');
  ok(g.lanes.reduce((n, l) => n + l.events, 0) === g.shown, 'every shown event is on its author’s lane');
  const ws = voucherBoxes(ctx2, phone, { catalog: node.catalog() });
  ok(ws[0].me && ws[0].id === phone && ws.slice(1).every(w => partnersOfPhone().has(w.id)), `boxes: me, then my partners (${ws.length})`);
  const units = (id) => [...ctx2.S.holdings.values()].reduce((n, hd) => n + Math.max(0, hd.owners.get(id) || 0), 0);
  ok(ws.every(w => w.units === units(w.id) && w.groups.reduce((n, gr) => n + gr.items.reduce((m, it) => m + it.units, 0), 0) === w.units), 'each box lists all their vouchers, in groups');
  ok(ws.every(w => w.groups.every(gr => / · /.test(gr.group))), 'groups are catalog groups (Goods · Food …)');
  function partnersOfPhone() { return new Set([...ctx2.S.trades.values()].flatMap(t => (t.seller === phone ? [t.buyer] : t.buyer === phone ? [t.seller] : []))); }
}

// the vouchers behind the board, one month at a time ("show only the vouchers with activity for this period")
{
  const ctx3 = node.state(), va = voucherActivity(ctx3, phone, { catalog: node.catalog() });
  ok(va.months.length > 0 && va.month === va.months[0].month && va.months.every((m, i, a) => i === 0 || a[i - 1].month > m.month), `months newest first, the latest by default (${va.month})`);
  const items = va.groups.flatMap(g => g.items);
  ok(items.length === va.active && items.every(it => it.events.length && it.events.every(e => e.at.slice(0, 7) === va.month)), 'only vouchers with activity that month, only that month’s events');
  const heldRoots = new Set([...ctx3.S.holdings.values()].filter(hd => (hd.owners.get(phone) || 0) > 0).map(hd => String(hd.id).split(':')[0]));
  ok(items.every(it => heldRoots.has(it.root)) && va.held === heldRoots.size, 'vouchers I hold now');
  const old = va.months.at(-1).month, vo = voucherActivity(ctx3, phone, { month: old, catalog: node.catalog() });
  ok(vo.month === old && vo.groups.flatMap(g => g.items).every(it => it.events.every(e => e.at.startsWith(old))), `another month on request (${old})`);
}

// click a box: the history of the vouchers that event involves, only those
{
  const ctx4 = node.state();
  const offer = ctx4.events.find(e => e.type === 'offer' && e.body?.holding);
  const ev = eventVouchers(ctx4, offer._hash, { catalog: node.catalog() });
  const root = String(offer.body.holding).split(':')[0];
  ok(ev.event?.h === offer._hash && ev.vouchers.some(v => v.root === root), 'an offer: its voucher');
  const take = ctx4.events.find(e => (e.type === 'accept' || e.type === 'take') && e.body?.offer === offer._hash && Array.isArray(e.body?.give) && e.body.give.length);
  if (take) ok(take.body.give.every(g => ev.vouchers.some(v => v.root === String(g.holding).split(':')[0])), 'taken in barter: what was given back too');
  const v0 = ev.vouchers.find(v => v.root === root);
  ok(v0.events[0].type === 'gsp_register' && v0.events.every((x, i, a) => i === 0 || a[i - 1].at <= x.at) && v0.events.some(x => x.this), 'each with its whole history from the registration, this event marked');
  const others = new Set(ctx4.events.filter(e => e.type === 'offer' && e.body?.holding && String(e.body.holding).split(':')[0] !== root).map(e => String(e.body.holding).split(':')[0]));
  ok(ev.vouchers.every(v => !others.has(v.root) || v.root === root || (take && take.body.give.some(g => String(g.holding).split(':')[0] === v.root))), 'and no other voucher');
}

// the piece on the drive: written, verified, only rewritten when it changed, a tampered event is caught
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-hg-piece-'));
  const store = makePieceStore({ home, node, log: () => {} });
  const s1 = store.update(), p = pieceOf(node.state(), phone);
  const file = path.join(home, 'hashgraph-piece.json');
  ok(fs.existsSync(file) && s1.stored === p.own.size + p.linked.size + p.vouchers.size + p.partners.size, `stored on the drive (${s1.stored} events)`);
  ok(s1.verified === s1.stored && s1.for === phone, 'every stored signature verifies');
  ok(s1.pct === hashgraphShare(node.state(), phone).pct, `the stored piece is my share (${s1.pct} %)`);
  const t1 = fs.statSync(file).mtimeMs;
  await new Promise(r => setTimeout(r, 30));
  ok(store.update().updated_at === s1.updated_at && fs.statSync(file).mtimeMs === t1, 'nothing changed: not rewritten');
  node.act('wish', { def: { repo: 'goods', id: 'good_bread_loaf' }, units: 1 });
  const s2 = store.update();
  ok(s2.stored === s1.stored + 1, 'a new act: the piece is brought up to date');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  j.events[0].body = { ...j.events[0].body, tampered: true };
  fs.writeFileSync(file, JSON.stringify(j));
  store.load();
  ok(store.status().verified === s2.stored - 1, 'a changed event on the drive fails its signature');
}

// the views that name a GSP's people (the GSP, its chat, my GSPs): their shown names (user 2026-12-14: "profiles is not defined")
{
  const V = views(node), g = [...(S.gsps?.values() || [])][0];
  const shownOf = (id) => profiles.get(id)?.display_name || profiles.get(id)?.handle;
  if (!g) ok(false, 'the simulation has a GSP');
  else {
    let gv, ch, list, err = null;
    try { gv = V.gsp(g.id, { as: g.by }); ch = V.chat({ as: g.by, thread: `gsp:${g.id}` }); list = V.gspList({ as: g.by }); } catch (e) { err = e.message; }
    ok(!err && gv?.by_name === shownOf(g.by) && gv.people.every(p => p.name === (shownOf(p.id) || p.id.slice(0, 10))) && Array.isArray(ch?.messages) && Array.isArray(list),
      `a GSP, its chat and my GSPs name their people (${err || gv?.by_name})`);
  }
}

console.log(fails ? `${fails}/${checks} hashgraph checks FAILED` : `all hashgraph checks passed (${checks})`);
process.exit(fails ? 1 : 0);
