// Perf probe: instrumenta computeAllStyles/layoutDocument/paint/computeSticky
// y mide tiempos por frame durante 6 s con animaciones activas.
import { chromium } from 'playwright-core';

const URL = process.env.URL || 'http://localhost:3000/?doc=/target/index.html';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
page.on('console', (m) => { if (m.text().startsWith('[PERF]')) console.log(m.text()); });
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 30000 });
await page.waitForTimeout(1200);

const report = await page.evaluate(async () => {
  const E = window.__ENGINE__;
  const acc = { cascade: 0, layout: 0, paint: 0, sticky: 0, frames: 0, paintFrames: 0, cascadeFrames: 0, layoutFrames: 0, applyAt: 0, blurMiss: 0, shadowMiss: 0 };
  const orig = {
    cascade: E.computeAllStyles.bind(E),
    layout: E.layoutDocument.bind(E),
    sticky: E.computeSticky.bind(E),
    paint: E.paint.bind(E),
  };
  // painter internals for cache stats
  const pe = E.paintEngine;
  const origPaint = pe.paint.bind(pe);
  let blurMiss = 0, shadowMiss = 0;
  pe.blurLayerCache.clear(); pe.shadowCache.clear();
  const origGet = Map.prototype.get;
  // monkeypatch cache get to count misses
  const bGet = pe.blurLayerCache.get.bind(pe.blurLayerCache);
  pe.blurLayerCache.get = (k) => { const v = bGet(k); if (!v) blurMiss++; return v; };
  const sGet = pe.shadowCache.get.bind(pe.shadowCache);
  pe.shadowCache.get = (k) => { const v = sGet(k); if (!v) shadowMiss++; return v; };

  let c0 = 0, l0 = 0, p0 = 0, s0 = 0, a0 = 0;
  E.computeAllStyles = (...a) => { const t = performance.now(); const r = orig.cascade(...a); c0 += performance.now() - t; return r; };
  E.layoutDocument = (...a) => { const t = performance.now(); const r = orig.layout(...a); l0 += performance.now() - t; return r; };
  E.computeSticky = (...a) => { const t = performance.now(); const r = orig.sticky(...a); s0 += performance.now() - t; return r; };
  E.paint = (...a) => { const t = performance.now(); const r = orig.paint(...a); p0 += performance.now() - t; return r; };
  const anim = E.animationEngine;
  const origApply = anim.applyAt.bind(anim);
  anim.applyAt = (...a) => { const t = performance.now(); const r = origApply(...a); a0 += performance.now() - t; return r; };

  await new Promise((res) => {
    const start = performance.now();
    const loop = () => {
      acc.frames++;
      if (performance.now() - start >= 6000) return res();
      E.ensureLoop && (E.__rafSeen = true);
      requestAnimationFrame(loop);
    };
    // engine loop already runs; just observe counters each second
    const iv = setInterval(() => {
      acc.cascade = c0; acc.layout = l0; acc.paint = p0; acc.sticky = s0; acc.applyAt = a0;
      acc.paintFrames = Math.round((p0 / Math.max(1, acc.paint)) * 0) ; // noop
      acc.blurMiss = blurMiss; acc.shadowMiss = shadowMiss;
    }, 1000);
    setTimeout(() => { clearInterval(iv); res(); }, 6000);
    (function spin(){ requestAnimationFrame(() => { acc.frames++; if (performance.now() - start < 6000) spin(); }); })();
  });
  acc.cascade = c0; acc.layout = l0; acc.paint = p0; acc.sticky = s0; acc.applyAt = a0;
  acc.blurMiss = blurMiss; acc.shadowMiss = shadowMiss;
  acc.fps = E.fps;
  acc.paintStats = pe.stats;
  return acc;
});
console.log('[PERF] 6s aggregate:', JSON.stringify(report, null, 1));
await browser.close();
