// Profile rating Params (essay §3.3, paper §6: "each person rating as a set of numbers … like a hotels booking rate").
//   promise      kept / broken promises           ("Promissing rating Param")
//   social       services given away              ("Social service Param")
//   common_good  pool gifts, pool projects ("Common good rating Param")
//   infrastructure  infrastructure effort given to the common pool (road-work hours …), points bound to its gL value
//   governance   votes, passed proposals, elected officers (rules.ratings.governance)
//   trade        counterparty stars 1..5 (Bayesian, prior trade_prior_stars × trade_prior_weight); each fair barter with
//                another person counts as a virtual rating of fair_barter.stars at fair_barter.weight (a station swap does not)
//   greedy       expired hoards, large raw-material holdings (paper §6 "greedy Param") — counts against you
//   honesty      forks, upheld disputes, fake attests/vouches — counts against you
//   aggression   upheld violence disputes (Prezi criterion "aggression") — counts against you
//   disputes     activity in dispute resolution (Prezi criterion)
// Positive social / common_good gains are damped for the rich (essay §3.6: "Profile Params should gain slower").
// Rich = wealth over rich_multiple × start_pack.amount: Lions held under 'lions', the gL measure of the vouchers held
// under 'barter' (where nobody holds money).
// Gifts and infrastructure effort earn points bound to their gL value (economy.mjs valuePoints).
// Every change is logged with its reason, when, and the event / proposal / trade behind it (the wallet shows them per
// Param when its value is clicked).
// score() is 0..100 (weights: rules.ratings.score_weights); votingPower() is bounded (governance.voting_power) so no rating buys a majority alone.

export const SCORE_WEIGHTS = { trade: 0.25, promise: 0.2, social: 0.15, common_good: 0.15, infrastructure: 0.1, governance: 0.1, disputes: 0.05 };

export function createRatings(R, S) {
  const raw = new Map();
  const get = (id) => raw.get(id) || raw.set(id, { promise_kept: 0, promise_broken: 0, social: 0, common_good: 0, infrastructure: 0, governance: 0, stars: 0, rated: 0, fair: 0, closer: 0, greedy: 0, honesty: 0, aggression: 0, disputes: 0, log: [] }).get(id);
  const richness = (id) => {
    let bal = 0;
    if ((R.trade?.settlement || 'lions') === 'barter') {
      for (const h of S.holdings.values()) { const u = h.owners.get(id); if (u && !h.revoked && (h.gsp !== 'good' || h.minted)) bal += (S.market.get(h.def.id)?.value || 0) * u; }
    } else for (const l of S.lots.values()) if (l.owner === id) bal += l.amount;
    return bal / Math.max(1, R.expiry.rich_multiple * R.start_pack.amount);
  };

  // the event being folded (or the timer firing): stamped on each log entry
  let now = null;
  const at = (x) => { now = x; };
  const stamp = () => (now ? { at: now.at, ...(now._hash ? { event: now._hash } : {}) } : {});

  function bump(id, param, delta, reason, ref = {}) {
    if (!id || String(id).startsWith('pool:')) return;
    const r = get(id);
    let d = delta;
    if ((param === 'social' || param === 'common_good' || param === 'infrastructure') && d > 0) d = d / (1 + richness(id));
    if (param === 'promise') { if (d > 0) r.promise_kept += d; else r.promise_broken += -d; }
    else r[param] = (r[param] || 0) + d;
    r.log.push({ param, delta: Math.round(d * 1000) / 1000, reason, ...stamp(), ...ref });
    if (r.log.length > 600) r.log.shift();
  }

  function trade(id, stars, ref = {}) { const r = get(id); r.stars += stars; r.rated += 1; r.log.push({ param: 'trade', stars, reason: `rated ${'★'.repeat(stars)}${'☆'.repeat(5 - stars)} by the other side`, ...stamp(), ...ref }); if (r.log.length > 600) r.log.shift(); }

  function fair(id, ref = {}) { if (!id || String(id).startsWith('pool:')) return; const r = get(id); r.fair += 1; r.log.push({ param: 'trade', fair: 1, reason: 'a fair barter with another person', ...stamp(), ...ref }); if (r.log.length > 600) r.log.shift(); }

  function closer(id, ref = {}) { if (!id || String(id).startsWith('pool:')) return; const r = get(id); r.closer += 1; r.log.push({ param: 'trade', closer: 1, reason: `closed a barter ring of ${ref.parties || '?'} — everyone got what they wanted`, ...stamp(), ...ref }); if (r.log.length > 600) r.log.shift(); }

  function parts(id) {
    const r = get(id);
    const P = R.ratings;
    const fb = P.fair_barter || { stars: 0, weight: 0 }, fw = (fb.weight || 0) * r.fair;
    const rc = P.ring_closer || { stars: 0, weight: 0 }, cw = (rc.weight || 0) * r.closer;   // closing a ring: a bonus rating
    const tradeStars = (P.trade_prior_stars * P.trade_prior_weight + r.stars + fw * (fb.stars || 0) + cw * (rc.stars || 0)) / (P.trade_prior_weight + r.rated + fw + cw);
    return {
      trade: Math.round(((tradeStars - 1) / 4) * 100),
      promise: Math.round(((r.promise_kept + 1) / (r.promise_kept + r.promise_broken + 2)) * 100),
      social: Math.round(100 * (1 - Math.exp(-r.social / 10))),
      common_good: Math.round(100 * (1 - Math.exp(-r.common_good / 10))),
      infrastructure: Math.round(100 * (1 - Math.exp(-r.infrastructure / 10))),
      governance: Math.round(100 * (1 - Math.exp(-r.governance / 5))),
      disputes: Math.round(100 * (1 - Math.exp(-r.disputes / 5))),
      greedy: r.greedy, honesty: r.honesty, aggression: r.aggression,
    };
  }

  function score(id) {
    const p = parts(id);
    const w = { ...SCORE_WEIGHTS, ...(R.ratings?.score_weights || {}) };
    const base = Object.keys(SCORE_WEIGHTS).reduce((a, k) => a + w[k] * p[k], 0);
    return Math.max(0, Math.min(100, Math.round(base - 3 * p.greedy - 10 * p.aggression + 8 * Math.min(0, p.honesty))));
  }

  function votingPower(id) {
    const { min, max } = R.governance.voting_power;
    return Math.round((min + (max - min) * (score(id) / 100)) * 1000) / 1000;
  }

  const view = (id) => { const r = get(id); return { ...parts(id), score: score(id), voting_power: votingPower(id), log: r.log,
    points: { social: r.social, common_good: r.common_good, infrastructure: r.infrastructure, governance: r.governance, disputes: r.disputes, promise_kept: r.promise_kept, promise_broken: r.promise_broken, stars: r.stars, rated: r.rated, fair_barters: r.fair, rings_closed: r.closer } }; };
  return { bump, trade, fair, closer, score, votingPower, view, raw, at };
}
