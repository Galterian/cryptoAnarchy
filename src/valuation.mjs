// The Resource Gateway's gL values (user 2026-12-26: "an external system on the same PC wants to register some resource as
// cryptoAnarchy good to get this resource anchor gL value as the resource acquisition time that was needed to acquire it
// … If this anchor cannot be provided or is missing the value should be formed when making at least 10 trades with a
// resource that already has some registered gL reference. Still that gL reference should vary with the next 10 trades,
// and then with the next 10 trades until we have some stable value with some tolerance"). Pure: the fold calls it.
//
//   anchored     the system gave the hours it took to acquire it: hours × the labour hour (+ its inputs' gL) — trades at
//                once like any catalog good; its trade windows only flag an anchor the trades disagree with (disputed)
//   discovering  no anchor: no gL yet (0). Only two-party barters against goods WITH a gL count, each one observation:
//                what the other side gave, measured, per unit. 10 of them (≤ 2 per counterparty, ≥ 5 counterparties)
//                close a window: its median is the value
//   provisional  every further window of 10 sets the value again (its median); a window within ±tolerance of the value
//                before it counts towards stable, one outside starts the count again
//   stable       2 windows in a row within tolerance: an ordinary good from then on (the monthly reprice, the matcher)
export const GW_DEFAULTS = { window_trades: 10, max_per_counterparty: 2, min_counterparties: 5, stable_tolerance_pct: 10, stable_windows: 2, anchor_dispute_pct: 15, intake_cap_units: 100 };
const HOUR_DEFAULT = 1369;   // one labour hour (start pack / 168 h)

/** The gateway rules: rules.gateway.discovery over the defaults; the hour is the ratings' point value (one labour hour). */
export function gwRules(R) {
  const hour = R?.ratings?.point_value || (R?.start_pack?.amount ? Math.round(R.start_pack.amount / 168) : HOUR_DEFAULT);
  return { ...GW_DEFAULTS, hour_value: hour, ...(R?.gateway?.discovery || {}), ...(R?.gateway?.intake_cap_units ? { intake_cap_units: R.gateway.intake_cap_units } : {}) };
}

export const median = (xs) => {
  const a = [...xs].sort((x, y) => x - y), n = a.length;
  return !n ? 0 : n % 2 ? a[(n - 1) / 2] : Math.round((a[n / 2 - 1] + a[n / 2]) / 2);
};

/**
 * The anchor's gL: hours × hourValue + Σ input units × the input's gL. resolveValue(def) → its gL (minor units) when it
 * has one, else null — an input without a gL cannot be part of an anchor. → { value, hours, inputs } | { why }
 */
export function anchorValue(anchor, resolveValue, hourValue = HOUR_DEFAULT) {
  if (!anchor || typeof anchor !== 'object') return { why: 'anchor: { hours, inputs?, evidence? }' };
  const hours = Number(anchor.hours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 100000) return { why: 'anchor: hours 0 … 100000 (the time it took to acquire it)' };
  const inputs = [];
  let value = hours * hourValue;
  for (const x of Array.isArray(anchor.inputs) ? anchor.inputs : []) {
    if (inputs.length >= 20) return { why: 'anchor: at most 20 inputs' };
    const units = Number(x?.units);
    if (!x?.def || !Number.isFinite(units) || units <= 0) return { why: 'anchor: an input is { def, units }' };
    const v = resolveValue(x.def);
    if (!Number.isFinite(v) || v <= 0) return { why: `anchor: ${typeof x.def === 'string' ? x.def : x.def.id} has no gL reference yet` };
    inputs.push({ def: typeof x.def === 'string' ? x.def : `${x.def.repo}/${x.def.id}`, units, value: Math.round(v * units) });
    value += v * units;
  }
  return { value: Math.max(1, Math.round(value)), hours: Math.round(hours * 1000) / 1000, inputs };
}

/** A new valuation (a definition's first registration). */
export function newValuation(anchor = null) {
  return { status: anchor ? 'anchored' : 'discovering', method: anchor ? 'anchor' : 'discovered', value: anchor ? anchor.value : 0, anchors: anchor ? [anchor.value] : [],
    windows: [], obs: [], run: 0, disputed: null, sponsors: [] };
}
/** Another registration of the same definition: an anchor joins (the value = the anchors' median); one of an undiscovered
 *  definition anchors it. → the valuation */
export function addAnchor(v, anchor) {
  if (!anchor) return v;
  v.anchors.push(anchor.value);
  if (v.status === 'discovering' || v.status === 'provisional' || v.status === 'anchored') { v.status = 'anchored'; v.method = 'anchor'; v.value = median(v.anchors); }
  return v;
}

/** No gL to measure with yet: kept out of rings of 3+, swaps and the matcher. */
export const unpriced = (v) => !!v && v.status === 'discovering';
/** Still forming (no value, or a provisional one): kept out of the matcher and the monthly reprice. */
export const forming = (v) => !!v && (v.status === 'discovering' || v.status === 'provisional');
/** Good to measure an observation with: a catalog good (no valuation), an anchored or a stable one. */
export const referenced = (v) => !v || v.status === 'anchored' || v.status === 'stable';

/**
 * One trade of a gateway definition against referenced goods: `value` = what the other side gave per unit (minor units),
 * `counterparty` = the other side. Mutates v. → { counted: false, why } | { counted: true, window? } (window: the one it closed)
 */
export function observe(v, { value, counterparty, at, trade }, G = GW_DEFAULTS) {
  if (!v || v.status === 'stable') return { counted: false, why: 'stable' };
  if (!Number.isFinite(value) || value <= 0) return { counted: false, why: 'nothing measured' };
  if (v.sponsors.includes(counterparty)) return { counted: false, why: 'a registrant of it' };
  if (v.obs.filter(o => o.counterparty === counterparty).length >= G.max_per_counterparty) return { counted: false, why: `at most ${G.max_per_counterparty} per counterparty in a window` };
  v.obs.push({ value: Math.round(value), counterparty, at, trade });
  if (v.obs.length < G.window_trades || new Set(v.obs.map(o => o.counterparty)).size < G.min_counterparties) return { counted: true };
  const med = median(v.obs.map(o => o.value)), prev = v.value;
  const change = prev > 0 ? Math.round(((med - prev) / prev) * 1000) / 10 : null;
  const w = { n: v.windows.length + 1, median: med, before: prev || null, change_pct: change, at, trades: v.obs.length, counterparties: new Set(v.obs.map(o => o.counterparty)).size };
  if (v.status === 'anchored') {
    // only a flag: the anchor stays (people may look at it, and the monthly reprice moves it as for every good)
    w.disputed = change !== null && Math.abs(change) > G.anchor_dispute_pct;
    v.disputed = w.disputed ? { median: med, change_pct: change, window: w.n, at } : null;
  } else if (v.status === 'discovering') {
    v.status = 'provisional'; v.value = med; v.run = 0;
  } else {
    v.run = change !== null && Math.abs(change) <= G.stable_tolerance_pct ? v.run + 1 : 0;
    v.value = med;
    if (v.run >= G.stable_windows) { v.status = 'stable'; w.stable = true; }
  }
  w.status = v.status;
  v.windows.push(w);
  v.obs = [];
  return { counted: true, window: w };
}

/** What the wallet shows of it. */
export function valuationView(v, G = GW_DEFAULTS) {
  if (!v) return null;
  const last = v.windows.at(-1) || null;
  return { status: v.status, method: v.method, value: v.value, window: v.windows.length + (v.status === 'stable' ? 0 : 1), trades_in_window: v.obs.length, window_trades: G.window_trades,
    run: v.run, stable_windows: G.stable_windows, tolerance_pct: G.stable_tolerance_pct, last: last && { n: last.n, median: last.median, change_pct: last.change_pct }, disputed: v.disputed, anchors: v.anchors.length };
}
