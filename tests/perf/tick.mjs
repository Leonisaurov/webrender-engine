// Mide el coste de las fases del motor por fotograma: cascada, layout,
// pintado, animaciones y sticky. Imprime el tick medio, el peor y los lentos.
//
//   node tests/perf/tick.mjs
//   AURORA_VW=375 AURORA_VH=812 node tests/perf/tick.mjs
import { openEngine } from './lib.mjs';

const seconds = Number(process.env.PERF_SECONDS || 5);
const { browser, page } = await openEngine();

const result = await page.evaluate((secs) => {
  const E = window.__ENGINE__;
  const t = { cascade: 0, layout: 0, paint: 0, anim: 0, sticky: 0 };
  const wrap = (obj, key, slot) => {
    const fn = obj[key].bind(obj);
    obj[key] = function (...args) {
      const s = performance.now();
      const r = fn(...args);
      t[slot] += performance.now() - s;
      return r;
    };
    return fn;
  };
  const orig = {
    cascade: wrap(E, 'computeAllStyles', 'cascade'),
    layout: wrap(E, 'layoutDocument', 'layout'),
    paint: wrap(E, 'paint', 'paint'),
    anim: wrap(E.animationEngine, 'applyAt', 'anim'),
    sticky: wrap(E, 'computeSticky', 'sticky'),
  };
  const tick = E.tick.bind(E);
  let frames = 0;
  let busy = 0;
  let worst = 0;
  const slow = [];
  E.tick = function (x) {
    for (const k in t) t[k] = 0;
    const s = performance.now();
    const r = tick(x);
    const d = performance.now() - s;
    frames++;
    busy += d;
    if (d > worst) worst = d;
    if (d > 50) {
      slow.push({
        ms: +d.toFixed(0), cascade: +t.cascade.toFixed(0), layout: +t.layout.toFixed(0),
        paint: +t.paint.toFixed(0), anim: +t.anim.toFixed(0), sticky: +t.sticky.toFixed(0),
      });
    }
    return r;
  };
  return new Promise((res) => {
    setTimeout(() => {
      E.tick = tick;
      E.computeAllStyles = orig.cascade;
      E.layoutDocument = orig.layout;
      E.paint = orig.paint;
      E.animationEngine.applyAt = orig.anim;
      E.computeSticky = orig.sticky;
      res({
        frames,
        avgMs: +(busy / Math.max(1, frames)).toFixed(1),
        worstMs: +worst.toFixed(0),
        fps: E.fps,
        slow: slow.slice(0, 10),
      });
    }, secs * 1000);
  });
}, seconds);

console.log(JSON.stringify(result, null, 1));
await browser.close();
