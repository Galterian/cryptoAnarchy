// A desktop node's trace (user 2026-12-10: "do you have logs … make some on desktop only"): every API request with its
// status and time in <home>/serve-trace.log; POSTs, slow requests and requests closed without an answer also on the
// console; a watchdog that says when the event loop was blocked, and which requests and background jobs were running.
//   const tr = makeTrace({ file, log });   tr.request(req, res, what)   tr.job(label, fn) → fn's result, timed
import fs from 'node:fs';

const SLOW_MS = 2_000, LAG_EVERY_MS = 500, LAG_REPORT_MS = 1_500, MAX_BYTES = 8 << 20;

export function makeTrace({ file, log = console.log } = {}) {
  const inflight = new Map(), jobs = new Map();
  let n = 0;
  const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 23);
  function write(line, show = false) {
    if (show) log(`[trace] ${line}`);
    if (!file) return;
    try {
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) > MAX_BYTES) fs.renameSync(file, `${file}.1`);
      fs.appendFileSync(file, `${stamp()} ${line}\n`);
    } catch { /* the trace never takes the node down */ }
  }
  // the watchdog: a timer that fires late = the loop was busy that long
  let expected = Date.now() + LAG_EVERY_MS;
  const watchdog = setInterval(() => {
    const lag = Date.now() - expected;
    expected = Date.now() + LAG_EVERY_MS;
    if (lag < LAG_REPORT_MS) return;
    const reqs = [...inflight.values()].map(r => `${r.what} (${Date.now() - r.t0} ms)`);
    write(`!! event loop blocked ${lag} ms — requests: ${reqs.join(', ') || 'none'}; jobs: ${[...jobs.keys()].join(', ') || 'none'}`, true);
  }, LAG_EVERY_MS);
  watchdog.unref?.();

  return {
    file,
    /** one request: logged when it is answered (or closed without an answer) */
    request(req, res) {
      const id = ++n, t0 = Date.now();
      const r = { what: `${req.method} ${req.url.split('?')[0]}`, t0 };
      inflight.set(id, r);
      let answered = false;
      res.on('finish', () => {
        answered = true; inflight.delete(id);
        const ms = Date.now() - t0;
        write(`${r.what} → ${res.statusCode} ${ms} ms`, req.method === 'POST' || ms >= SLOW_MS);
      });
      res.on('close', () => { if (!answered) { inflight.delete(id); write(`!! ${r.what} closed without an answer after ${Date.now() - t0} ms`, true); } });
      return { name(what) { r.what = `${r.what} ${what}`; } };
    },
    /** a background job (piece sync, Radicle loop, demo publish): timed, and named by the watchdog while it runs */
    async job(label, fn) {
      const t0 = Date.now();
      jobs.set(label, t0);
      try { return await fn(); } finally {
        jobs.delete(label);
        const ms = Date.now() - t0;
        write(`job ${label}: ${ms} ms`, ms >= SLOW_MS * 5);
      }
    },
    note: (line) => write(line, true),
    stop() { clearInterval(watchdog); },
  };
}
