// The HashGraph map as a Tiled JSON map (TMJ) — the chaosD6 map format, so Tiled, the Godot client (and the chaosD6
// tooling) open the economy map like any other map. Equirectangular: x = (lon − lon0) · ppd, y = (lat0 − lat) · ppd.
//   layer "heat"     objectgroup  one rectangle per grid cell (events, volume)
//   layer "flows"    objectgroup  polyline buyer → seller per trade (amount, def, at)
//   layer "events"   objectgroup  point per located, applied event (type, author, at, amount)
//   layer "persons"  objectgroup  point per person at the last known location (handle, balance, region)
//   layer "pools"    objectgroup  point per regional pool at the mean location of its region (balance)
// Like chaosD6 autosave: only flat properties (Tiled rejects nested values); anything structured is a *_json string.
import { points, flows, grid, whereIs } from './stats.mjs';
import { personView, poolsView } from './economy.mjs';

export const TMJ_SCHEMA = 'cryptoanarchy-tmj-1';
const prop = (name, value) => ({ name, type: Number.isInteger(value) ? 'int' : typeof value === 'number' ? 'float' : typeof value === 'boolean' ? 'bool' : 'string', value: typeof value === 'object' && value !== null ? JSON.stringify(value) : value ?? '' });
const props = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => prop(k, v));

/** toTmj({ S, events, profiles }, { ppd: pixels per degree, tile: tile px, cell: heat cell in degrees, limit }) → TMJ object. */
export function toTmj({ S, events, profiles = new Map() }, { ppd = 2000, tile = 32, cell = 0.05, limit = 20000 } = {}) {
  const pts = points(events, S).slice(-limit);
  const where = whereIs(events, profiles);
  const all = [...pts.map(p => [p.lat, p.lon]), ...[...where.values()].map(w => [w.lat, w.lon])];
  const pad = 0.1;
  const lat0 = (all.length ? Math.max(...all.map(a => a[0])) : 0) + pad, lat1 = (all.length ? Math.min(...all.map(a => a[0])) : 0) - pad;
  const lon0 = (all.length ? Math.min(...all.map(a => a[1])) : 0) - pad, lon1 = (all.length ? Math.max(...all.map(a => a[1])) : 0) + pad;
  const X = (lon) => Math.round((lon - lon0) * ppd * 10) / 10, Y = (lat) => Math.round((lat0 - lat) * ppd * 10) / 10;
  let nextId = 1;
  const obj = (o) => ({ id: nextId++, rotation: 0, visible: true, width: 0, height: 0, ...o });
  const name = (id) => profiles.get(id)?.handle || id.slice(0, 12);

  const heat = grid(pts, cell).map(c => obj({ name: `${c.events}`, type: 'heat', x: X(c.lon - cell / 2), y: Y(c.lat + cell / 2), width: cell * ppd, height: cell * ppd, properties: props({ events: c.events, volume: c.volume, lat: c.lat, lon: c.lon }) }));
  const fl = flows(events, S, profiles).map(f => {
    const x = X(f.a[1]), y = Y(f.a[0]);
    return obj({ name: f.def || f.kind, type: f.kind, x, y, polyline: [{ x: 0, y: 0 }, { x: Math.round((X(f.b[1]) - x) * 10) / 10, y: Math.round((Y(f.b[0]) - y) * 10) / 10 }], properties: props({ from: f.from, to: f.to, amount: f.amount, def: f.def, at: f.at }) });
  });
  const ev = pts.map(p => obj({ name: p.label, type: p.type, point: true, x: X(p.lon), y: Y(p.lat), properties: props({ hash: p.hash, author: p.author, at: p.at, region: p.region, amount: p.amount }) }));
  const pe = [...where].map(([id, w]) => obj({ name: name(id), type: 'person', point: true, x: X(w.lon), y: Y(w.lat), properties: props({ id, region: w.region, balance: personView(S, id).balance, seen_at: w.at }) }));
  const centre = new Map();
  for (const w of where.values()) if (w.region) { const c = centre.get(w.region) || centre.set(w.region, { lat: 0, lon: 0, n: 0 }).get(w.region); c.lat += w.lat; c.lon += w.lon; c.n++; }
  const po = Object.entries(poolsView(S)).map(([pool, balance]) => {
    const c = centre.get(pool.slice(5));
    return c ? obj({ name: pool, type: 'pool', point: true, x: X(c.lon / c.n), y: Y(c.lat / c.n), properties: props({ pool, balance }) }) : null;
  }).filter(Boolean);

  const layer = (id, nm, objects, extra = {}) => ({ id, name: nm, type: 'objectgroup', draworder: 'topdown', opacity: 1, visible: true, x: 0, y: 0, objects, ...extra });
  const widthPx = (lon1 - lon0) * ppd, heightPx = (lat0 - lat1) * ppd;
  return {
    type: 'map', version: '1.10', tiledversion: '1.10.2', orientation: 'orthogonal', renderorder: 'right-down', infinite: false,
    width: Math.ceil(widthPx / tile), height: Math.ceil(heightPx / tile), tilewidth: tile, tileheight: tile,
    nextlayerid: 6, nextobjectid: nextId, tilesets: [],
    properties: props({ schema_version: TMJ_SCHEMA, projection: 'equirectangular', origin_lat: lat0, origin_lon: lon0, px_per_degree: ppd, as_of: S.as_of, events: events.length, currency: S.rules?.currency?.name || 'golden Lion' }),
    layers: [layer(1, 'heat', heat, { opacity: 0.6 }), layer(2, 'flows', fl), layer(3, 'events', ev), layer(4, 'pools', po), layer(5, 'persons', pe)],
  };
}

/** Back from a TMJ pixel position to { lat, lon } (for clients that place things on the map). */
export function tmjToLatLon(map, x, y) {
  const p = Object.fromEntries(map.properties.map(q => [q.name, q.value]));
  return { lat: p.origin_lat - y / p.px_per_degree, lon: p.origin_lon + x / p.px_per_degree };
}
