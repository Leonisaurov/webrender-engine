// Aciertos/fallos de la caché de medidas intrínsecas y tamaño del mapa.
//
//   node tests/perf/intrinsic.mjs
import { openEngine } from './lib.mjs';

const { browser, page } = await openEngine();

const out = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const LE = E.layoutEngine;
  let hits = 0, misses = 0, reentrant = 0;
  const orig = LE.measureIntrinsicWidth.bind(LE);
  LE.measureIntrinsicWidth = function (el) {
    const cs = el._computedStyle;
    const v = el._styleVersion ?? LE.layoutVersion;
    const c = LE.intrinsicCache.get(el.uid);
    if (c && c.version === v) hits++; else misses++;
    if (LE.measuring.has(el.uid)) reentrant++;
    return orig(el);
  };
  const t0 = performance.now();
  E.dirtyLayout = true;
  E.layoutDocument();
  const ms = performance.now() - t0;
  LE.measureIntrinsicWidth = orig;
  return {
    ms: +ms.toFixed(0), hits, misses, reentrant,
    cacheSize: LE.intrinsicCache.size,
    noStyleVersion: [...LE.intrinsicCache.keys()].length,
  };
});

console.log(JSON.stringify(out, null, 1));
await browser.close();
