// Standard JsonLogic (jsonlogic.com operators) with no dependency, plus the chaosD6-GameModels `{"cond":"<name>"}`
// macro that expands to a named condition (rules/conditions.json and each data repo's lib/conditions.json).
// Deterministic and bounded: an op budget and a depth limit, so a hostile rule in a data repo cannot hang a peer.

const MAX_OPS = 50_000, MAX_DEPTH = 64;

const truthy = (v) => (Array.isArray(v) ? v.length > 0 : !!v);
const num = (v) => (typeof v === 'number' ? v : Number(v));

function getVar(data, path, dflt) {
  if (path === undefined || path === null || path === '') return data;
  let cur = data;
  for (const part of String(path).split('.')) {
    if (cur === null || cur === undefined) return dflt;
    cur = cur[part];
  }
  return cur === undefined ? dflt : cur;
}

export function isLogic(x) {
  return !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === 1;
}

/** apply(rule, data, { conditions }) → value. Throws on an unknown operator or when the budget runs out. */
export function apply(rule, data = {}, { conditions = {}, maxOps = MAX_OPS } = {}) {
  const st = { ops: 0 };
  const run = (r, d, depth) => {
    if (++st.ops > maxOps) throw new Error('jsonlogic: op budget exceeded');
    if (depth > MAX_DEPTH) throw new Error('jsonlogic: too deep');
    if (Array.isArray(r)) return r.map(x => run(x, d, depth + 1));
    if (!isLogic(r)) return r;
    const op = Object.keys(r)[0];
    let args = r[op];
    if (!Array.isArray(args)) args = [args];
    const ev = (i) => run(args[i], d, depth + 1);
    const all = () => args.map((_, i) => ev(i));
    switch (op) {
      case 'var': { const [p, df] = [ev(0), args.length > 1 ? ev(1) : null]; return getVar(d, p, df); }
      case 'missing': { const keys = Array.isArray(ev(0)) ? ev(0) : all(); return keys.filter(k => { const v = getVar(d, k, null); return v === null || v === ''; }); }
      case 'cond': {
        const name = ev(0);
        if (!Object.prototype.hasOwnProperty.call(conditions, name)) throw new Error(`jsonlogic: unknown condition ${name}`);
        return run(conditions[name], d, depth + 1);
      }
      case 'if': case '?:': {
        let i = 0;
        for (; i + 1 < args.length; i += 2) if (truthy(ev(i))) return ev(i + 1);
        return i < args.length ? ev(i) : null;
      }
      case 'and': { let v = true; for (let i = 0; i < args.length; i++) { v = ev(i); if (!truthy(v)) return v; } return v; }
      case 'or': { let v = false; for (let i = 0; i < args.length; i++) { v = ev(i); if (truthy(v)) return v; } return v; }
      case '!': return !truthy(ev(0));
      case '!!': return truthy(ev(0));
      // eslint-disable-next-line eqeqeq
      case '==': return ev(0) == ev(1);
      case '===': return ev(0) === ev(1);
      // eslint-disable-next-line eqeqeq
      case '!=': return ev(0) != ev(1);
      case '!==': return ev(0) !== ev(1);
      case '>': return num(ev(0)) > num(ev(1));
      case '>=': return num(ev(0)) >= num(ev(1));
      case '<': { const a = num(ev(0)), b = num(ev(1)); return args.length === 3 ? a < b && b < num(ev(2)) : a < b; }
      case '<=': { const a = num(ev(0)), b = num(ev(1)); return args.length === 3 ? a <= b && b <= num(ev(2)) : a <= b; }
      case '+': return all().reduce((a, b) => a + num(b), 0);
      case '*': return all().reduce((a, b) => a * num(b), 1);
      case '-': return args.length === 1 ? -num(ev(0)) : num(ev(0)) - num(ev(1));
      case '/': return num(ev(0)) / num(ev(1));
      case '%': return num(ev(0)) % num(ev(1));
      case 'min': return Math.min(...all().map(num));
      case 'max': return Math.max(...all().map(num));
      case 'floor': return Math.floor(num(ev(0)));
      case 'round': return Math.round(num(ev(0)));
      case 'cat': return all().map(v => (v === null || v === undefined ? '' : String(v))).join('');
      case 'substr': { const s = String(ev(0)), a = num(ev(1)), b = args.length > 2 ? num(ev(2)) : undefined; return b === undefined ? s.substr(a) : (b < 0 ? s.substr(a).slice(0, b) : s.substr(a, b)); }
      case 'in': { const a = ev(0), b = ev(1); return Array.isArray(b) ? b.includes(a) : typeof b === 'string' ? b.includes(String(a)) : false; }
      case 'merge': return all().flat();
      case 'map': { const arr = ev(0); return Array.isArray(arr) ? arr.map(x => run(args[1], x, depth + 1)) : []; }
      case 'filter': { const arr = ev(0); return Array.isArray(arr) ? arr.filter(x => truthy(run(args[1], x, depth + 1))) : []; }
      case 'reduce': {
        const arr = ev(0); let acc = ev(2);
        if (!Array.isArray(arr)) return acc;
        for (const x of arr) acc = run(args[1], { current: x, accumulator: acc }, depth + 1);
        return acc;
      }
      case 'all': { const arr = ev(0); return Array.isArray(arr) && arr.length > 0 && arr.every(x => truthy(run(args[1], x, depth + 1))); }
      case 'some': { const arr = ev(0); return Array.isArray(arr) && arr.some(x => truthy(run(args[1], x, depth + 1))); }
      case 'none': { const arr = ev(0); return !Array.isArray(arr) || !arr.some(x => truthy(run(args[1], x, depth + 1))); }
      default: throw new Error(`jsonlogic: unknown operator ${op}`);
    }
  };
  return run(rule, data, 0);
}

/** Every `var` root and `cond` name a rule uses — checks restrict them (chaosD6 GameModels CONTEXT_ROOTS idea). */
export function scan(rule, out = { vars: new Set(), conds: new Set(), ops: new Set() }) {
  if (Array.isArray(rule)) { for (const r of rule) scan(r, out); return out; }
  if (!isLogic(rule)) return out;
  const op = Object.keys(rule)[0];
  out.ops.add(op);
  const a = rule[op];
  if (op === 'var') { const p = Array.isArray(a) ? a[0] : a; if (typeof p === 'string' && p) out.vars.add(p.split('.')[0]); }
  if (op === 'cond') { const n = Array.isArray(a) ? a[0] : a; if (typeof n === 'string') out.conds.add(n); }
  scan(a, out);
  return out;
}
