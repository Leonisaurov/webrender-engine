// Descompone el coste de layoutDocument: llama 20 veces y mide;
// también cuenta llamadas por frame y sub-mide con Performance API.
import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
page.on('console', (m) => { if (m.text().startsWith('[LAY]')) console.log(m.text()); });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 30000 });
await page.waitForTimeout(2500); // contadores terminan
const out = await page.evaluate(() => {
  const E = window.__ENGINE__;
  // medir layoutDocument puro
  const t0 = performance.now();
  const N = 20;
  for (let i = 0; i < N; i++) E.layoutDocument();
  const avg = (performance.now() - t0) / N;
  // simular un tick del reloj: textContent (ruta real de las páginas) + layout
  const clock = E.document.querySelector('#serverClock') || E.document.querySelector('.stat-value') || E.document.body;
  const old = clock.textContent;
  const t1 = performance.now();
  for (let i = 0; i < 10; i++) {
    clock.textContent = '10:' + (10 + i) + ':00';
    E.flushLayout();
  }
  const tickAvg = (performance.now() - t1) / 10;
  clock.textContent = old;
  E.flushLayout();
  return { layoutAvgMs: Math.round(avg * 100) / 100, tickLayoutMs: Math.round(tickAvg * 100) / 100, boxes: E.paintEngine?.stats?.boxes };
});
console.log('[LAY]', JSON.stringify(out));
await browser.close();
