// Which community obligations suit a person (user 2026-12-09: "add the obligations there as well as infrastructure
// effort … and propose obligations that are suitable for your profile (include in your profile: age, gender,
// interests, strong expertise)"). The obligations are the infrastructure-participation defs (voucher
// infrastructure_participation): community service, civic service hours, and the institutional ones a group owes.
// Pure: a ranking with its reasons, never an event. Gender is never used to rank.
//   suitedObligations({ profile, catalog, year, limit }) → [{ def, name, kind, unit, value, score, why: [...] }]

// a few everyday words → the tags the defs carry
const SYN = {
  programmer: ['software', 'it'], developer: ['software', 'it'], programming: ['software', 'it'], coding: ['software', 'it'], computers: ['it', 'software'],
  engineer: ['engineering'], teacher: ['teaching'], tutor: ['teaching'], teach: ['teaching'], maths: ['math'], mathematics: ['math'],
  nurse: ['nursing', 'care', 'health'], doctor: ['nursing', 'health'], medicine: ['nursing', 'health'], cook: ['cooking'], chef: ['cooking'], baking: ['cooking'],
  garden: ['gardening'], plants: ['gardening'], farming: ['gardening'], accountant: ['accounting'], finance: ['accounting'], bookkeeping: ['accounting'],
  lawyer: ['law'], legal: ['law'], carpenter: ['carpentry'], woodwork: ['carpentry'], painter: ['painting'], art: ['painting', 'design'],
  kids: ['children'], youth: ['children'], seniors: ['elderly'], elders: ['elderly'], old: ['elderly'], nature: ['outdoors', 'environment'],
  hiking: ['outdoors'], sport: ['physical'], sports: ['physical'], fitness: ['physical'], ecology: ['environment'], climate: ['environment'],
  books: ['reading'], literature: ['reading'], language: ['languages'], english: ['languages'], admin: ['admin'], organising: ['logistics', 'admin'],
  driving: ['logistics'], warehouse: ['logistics'], music: ['music'], games: ['games'], chess: ['games'], social: ['social'], volunteering: ['social'],
  economics: ['accounting'], crypto: ['software', 'it'], blockchain: ['software', 'it'], design: ['design'],
};
const words = (x) => (Array.isArray(x) ? x.join(' ') : String(x || '')).toLowerCase().split(/[^a-zа-я0-9]+/).filter(w => w.length > 1);
const expand = (ws) => [...new Set(ws.flatMap(w => [w, ...(SYN[w] || []), ...(w.endsWith('s') ? [w.slice(0, -1)] : [])]))];
const KIND_OF = (tags) => (tags.includes('institutional') ? 'institutional' : tags.includes('civic_service') ? 'civic_service' : 'community_service');

export function obligationDefs(catalog) {
  return (catalog?.list?.() || []).filter(d => (d.raw?.voucher || d.voucher) === 'infrastructure_participation');
}

export function suitedObligations({ profile = null, catalog, year = null, limit = 6, group = false } = {}) {
  const P = profile || {};
  const mine = [
    [expand(words(P.expertise)), 3, 'expertise'],
    [expand(words(P.interests)), 2, 'interest'],
    [expand(words(P.offers_services)), 2, 'service'],
    [expand(words(P.bio)), 1, 'bio'],
  ];
  const age = Number.isInteger(P.birth_year) && Number.isInteger(year) ? year - P.birth_year : null;
  const out = [];
  for (const d of obligationDefs(catalog)) {
    const raw = d.raw || d, tags = (raw.tags || []).map(String);
    if (tags.includes('group') !== group) continue;          // institutional obligations are a company's, not a person's
    const hay = new Set([...tags, ...words(raw.name), ...words(raw.domain), ...words(raw.text)]);
    let score = 0;
    const why = [];
    for (const [ws, weight, label] of mine) {
      const hit = ws.filter(w => tags.includes(w) || (weight >= 2 && hay.has(w)));
      if (!hit.length) continue;
      score += weight * Math.min(3, hit.length);
      why.push(`${label}: ${[...new Set(hit)].slice(0, 3).join(', ')}`);
    }
    if (tags.includes('expert') && mine[0][0].some(w => tags.includes(w))) { score += 3; why.push('your trade, pro bono'); }
    if (age !== null) {
      if (age >= 65 && tags.includes('physical')) { score -= 3; why.push('lighter work suits better at 65+'); }
      if (age >= 60 && tags.includes('elderly')) { score += 1; why.push('peers'); }
      if (age < 26 && KIND_OF(tags) === 'civic_service') { score += 1; why.push('civic service hours'); }
    }
    out.push({ def: { repo: d.repo, id: d.id }, name: raw.name, kind: KIND_OF(tags), unit: raw.unit, value: raw.ref_value, score, why });
  }
  return out.sort((a, b) => (b.score - a.score) || (a.def.id < b.def.id ? -1 : 1)).slice(0, limit);
}
