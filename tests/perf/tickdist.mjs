// Distribución de duración de ticks (percentiles) y reparto por fase.
//
//   node tests/perf/tickdist.mjs
import { openEngine } from './lib.mjs';

const { browser, page } = await openEngine();

const out = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const t = { cascade: 0, layout: 0, paint: 0, anim: 0, sticky: 0 };
  const wrap = (o, k, s) => { const f = o[k].bind(o); o[k] = function (...a) { const st = performance.now(); const r = f(...a); t[s] += performance.now() - st; return r; }; return f; };
  const orig = [wrap(E, 'computeAllStyles', 'cascade'), wrap(E, 'layoutDocument', 'layout'), wrap(E, 'paint', 'paint'), wrap(E.animationEngine, 'applyAt', 'anim'), wrap(E, 'computeSticky', 'sticky')];
  const tick = E.tick.bind(E);
  const durs = [];
  const sums = { cascade: 0, layout: 0, paint: 0, anim: 0, sticky: 0 };
  E.tick = function (x) {
    for (const k in t) t[k] = 0;
    const s = performance.now();
    const r = tick(x);
    const d = performance.now() - s;
    durs.push(d);
    for (const k in sums) sums[k] += t[k];
    return r;
  };
  return new Promise((res) => {
    setTimeout(() => {
      E.tick = tick; E.computeAllStyles = orig[0]; E.layoutDocument = orig[1]; E.paint = orig[2]; E.animationEngine.applyAt = orig[3]; E.computeSticky = orig[4];
      const sorted = [...durs].sort((a, b) => a - b);
      const pct = (p) => +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(0);
      const n = Math.max(1, durs.length);
      res({
        frames: durs.length,
        p50: pct(0.5), p90: pct(0.9), p99: pct(0.99), max: +sorted[sorted.length - 1].toFixed(0),
        avgPerFrame: Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, +(v / n).toFixed(1)])),
      });
    }, 5000);
  });
});

console.log(JSON.stringify(out, null, 1));
await browser.close();
