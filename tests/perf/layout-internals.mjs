// Desglose del layout: cuántas cajas se crean, cuántas veces se recorre el
// árbol y qué métodos del motor de layout consumen más tiempo.
//
//   node tests/perf/layout-internals.mjs
import { openEngine } from './lib.mjs';

const { browser, page } = await openEngine();

const out = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const LE = E.layoutEngine;
  const counts = { layoutElement: 0, layoutBlock: 0, layoutFlex: 0, layoutGrid: 0,
    layoutInline: 0, layoutAtomic: 0, layoutAbsolute: 0, measureIntrinsic: 0, flowItemsOf: 0 };
  const wrap = (key, slot) => {
    const fn = LE[key].bind(LE);
    LE[key] = function (...a) { counts[slot]++; return fn(...a); };
  };
  wrap('layoutElement', 'layoutElement');
  wrap('layoutBlock', 'layoutBlock');
  wrap('layoutFlex', 'layoutFlex');
  wrap('layoutGridBox', 'layoutGrid');
  wrap('layoutInlineElement', 'layoutInline');
  wrap('layoutAtomic', 'layoutAtomic');
  wrap('layoutAbsolute', 'layoutAbsolute');
  wrap('measureIntrinsicWidth', 'measureIntrinsic');
  wrap('flowItemsOf', 'flowItemsOf');

  const t0 = performance.now();
  E.dirtyLayout = true;
  E.layoutDocument();
  const total = performance.now() - t0;

  // segunda pasada con las cachés calientes
  const t1 = performance.now();
  E.dirtyLayout = true;
  E.layoutDocument();
  const warm = performance.now() - t1;

  return { totalMs: +total.toFixed(0), warmMs: +warm.toFixed(0), counts };
});

console.log(JSON.stringify(out, null, 1));
await browser.close();
