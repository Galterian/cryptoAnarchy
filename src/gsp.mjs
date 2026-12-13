// A GSP's life (user 2026-12-12): its creator adds people as pending, then pushes it into preparation — its own Radicle
// branch, where the participants add a description, change the supply chain and add prerequisites; a chat for its
// people; it may be opened to people who meet requirements; once started only its people see it until it is finished;
// after enough made, its people may agree to save it as a template. Pure helpers shared by the fold and the server.
//   draft → preparation → started → finished
import { DATA_REPOS } from './radicle-links.mjs';

export const GSP_KINDS = { good: 'goods', service: 'services', project: 'projects', industry: 'industry' };
export const PHASES = ['draft', 'preparation', 'started', 'finished'];
export const NEXT_PHASE = { draft: 'preparation', preparation: 'started', started: 'finished' };
export const GSP_ID = /^[a-z][a-z0-9_]{2,63}$/;

/** "personal_care" / "Personal care" → "Personal-care" (one path part of a branch name). */
export const groupPart = (g) => {
  const s = String(g || 'other').replace(/[_\s]+/g, ' ').trim().replace(/[^A-Za-z0-9 -]/g, '').replace(/\s+/g, '-');
  return (s.charAt(0).toUpperCase() + s.slice(1)) || 'Other';
};
/** A branch path part: "Power Grid" → "Power-Grid" (git names have no spaces). */
export const partOf = (s) => String(s).trim().replace(/&/g, 'and').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'Other';
/** A direction "Group/Direction" (the Industry / Infrastructure directions, src/directions.mjs), or null. */
export const DIRECTION_RE = /^[A-Za-z0-9&' -]{1,40}\/[A-Za-z0-9&' -]{1,40}$/;
/** The GSP's branch in its repo (user 2026-12-13): under its direction, cryptoAnarchy-Goods/<Group>/<Direction>/<id>
 *  ("the real branch path /<group>/<direction>/demo-<GSP>"), cryptoAnarchy-Services/…, cryptoAnarchy-Projects/…; a GSP
 *  made before the directions: cryptoAnarchy-Goods/<Group>/<id>. prefix: the demo's (demo-<id>). Branch names are permanent. */
export function gspBranch(g, prefix = '') {
  const repo = DATA_REPOS[g.repo || GSP_KINDS[g.kind]];
  const at = g.direction ? g.direction.split('/').map(partOf).join('/') : groupPart(g.group);
  return { repo: g.repo || GSP_KINDS[g.kind], dir: repo, name: `${repo}/${at}/${prefix}${g.id}`, shown: `${repo}/${at}/${g.id}` };
}

export const isIn = (g, id) => g.people.get(id)?.status === 'involved';
export const isPending = (g, id) => g.people.get(id)?.status === 'pending';

/** The GSPs a person has been involved in (all, or of one group): "participated in the Group GSP creation". */
export function gspsOf(S, id, group = null, except = null) {
  let n = 0;
  for (const g of S.gsps?.values() || []) if (g.id !== except && isIn(g, id) && (!group || g.group === group)) n++;
  return n;
}
/** '' when `id` meets an open GSP's requirements, else why not. score = the person's rating 0..100. */
export function openProblem(S, g, id, score) {
  const o = g.open;
  if (!o) return 'the GSP is not open: ask its creator to add you';
  if (o.min_rating && score < o.min_rating) return `a rating of ${o.min_rating} or more (yours ${Math.round(score)})`;
  if (o.group_gsps && gspsOf(S, id, g.group, g.id) < o.group_gsps) return `${o.group_gsps} GSP(s) of the group ${g.group} behind you`;
  if (o.min_gsps && gspsOf(S, id, null, g.id) < o.min_gsps) return `${o.min_gsps} GSP(s) behind you`;
  return '';
}
/** Who sees a GSP: its people in draft; its people (and, when open, everyone) in preparation; only its involved
 *  people once started; everyone when finished. (The ledger is public: this is what the pages show.) */
export function gspVisible(g, id, eligible = false) {
  if (g.phase === 'finished') return true;
  if (g.phase === 'started') return isIn(g, id);
  if (g.people.has(id)) return true;
  return g.phase === 'preparation' && !!g.open && eligible;
}
/** Enough made to save it as a template: goods / services ≥ rules.gsp.template_units made; a project delivered. */
export function templateReady(S, g) {
  const need = S.rules.gsp?.template_units ?? 10;
  if (g.kind === 'project') return g.holdings.some(h => S.holdings.get(h)?.fulfilled || S.holdings.get(h)?.plan?.steps?.every(s => s.status === 'done'));
  return g.made >= need;
}
