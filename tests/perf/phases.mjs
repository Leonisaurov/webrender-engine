// Coste de las fases de una pasada completa: recascada completa, recascada
// incremental, layout y pintado. Útil para comparar antes/después de optimizar.
//
//   node tests/perf/phases.mjs
import { openEngine } from './lib.mjs';

const { browser, page } = await openEngine();

const out = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const r = {};
  let s = performance.now();
  E.fullCascade = true;
  E.dirtyStyle = true;
  E.computeAllStyles();
  r.fullCascadeMs = +(performance.now() - s).toFixed(0);

  s = performance.now();
  E.computeAllStyles();
  r.incrementalCascadeMs = +(performance.now() - s).toFixed(0);

  s = performance.now();
  E.dirtyLayout = true;
  E.layoutDocument();
  r.layoutMs = +(performance.now() - s).toFixed(0);

  s = performance.now();
  E.paint();
  r.paintMs = +(performance.now() - s).toFixed(0);

  // recascadas acotadas (foco, clase, hidden) tras las cachés
  r.scoped = [];
  return r;
});

console.log(JSON.stringify(out, null, 1));
await browser.close();
