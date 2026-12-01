// Coste del pintado por frame y de sus partes (fondo/borde, texto propio,
// hijos, sombras). Sirve para comparar antes/después de tocar el pintor.
//
//   node tests/perf/paint.mjs
//   PERF_SECONDS=4 node tests/perf/paint.mjs
import { openEngine } from './lib.mjs';

const seconds = Number(process.env.PERF_SECONDS || 4);
const { browser, page } = await openEngine();

const out = await page.evaluate((secs) => {
  const E = window.__ENGINE__;
  const PE = E.paintEngine;
  const parts = ['paintBackgroundAndBorders', 'paintOwnInlineContent', 'paintFragment', 'paintImage', 'rebuildPaintBounds', 'paintStackingContext'];
  const t = {};
  const orig = {};
  for (const name of parts) {
    if (typeof PE[name] !== 'function') continue;
    const fn = PE[name].bind(PE);
    orig[name] = fn;
    t[name] = 0;
    PE[name] = function (...a) {
      const s = performance.now();
      const r = fn(...a);
      t[name] += performance.now() - s;
      return r;
    };
  }
  const paint = E.paint.bind(E);
  let frames = 0;
  let total = 0;
  let runs = 0;
  let boxes = 0;
  E.paint = function (...a) {
    const s = performance.now();
    const r = paint(...a);
    total += performance.now() - s;
    frames++;
    runs += PE.stats.runs;
    boxes += PE.stats.boxes;
    return r;
  };
  return new Promise((res) => {
    setTimeout(() => {
      E.paint = paint;
      for (const k in orig) PE[k] = orig[k];
      const n = Math.max(1, frames);
      const r = {
        frames,
        avgPaintMs: +(total / n).toFixed(1),
        runsPerFrame: Math.round(runs / n),
        boxesPerFrame: Math.round(boxes / n),
      };
      for (const k in t) r[k] = +(t[k] / n).toFixed(1);
      res(r);
    }, secs * 1000);
  });
}, seconds);

console.log(JSON.stringify(out, null, 1));
await browser.close();
