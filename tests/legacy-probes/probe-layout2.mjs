// Descompone layoutDocument: mide tiempo por método del LayoutEngine.
import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
page.on('console', (m) => { if (m.text().startsWith('[LAY]')) console.log(m.text()); });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 30000 });
await page.waitForTimeout(2500);
const out = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const L = E.layoutEngine;
  const names = ['layoutElement', 'layoutInlineRun', 'layoutBlockContent', 'flexMaxContent', 'flexMinContent', 'flexItemBounds', 'measureMinContentWidth', 'layoutAtomic', 'resolveLen'];
  const acc = {};
  const counts = {};
  for (const n of names) {
    if (typeof L[n] !== 'function') continue;
    const orig = L[n].bind(L);
    acc[n] = 0; counts[n] = 0;
    L[n] = (...a) => {
      const t = performance.now();
      const r = orig(...a);
      acc[n] += performance.now() - t;
      counts[n]++;
      return r;
    };
  }
  // flex/grid impl
  const fx = L._flexImpl;
  const gr = L._gridImpl;
  const wrap = (obj, tag) => {
    if (!obj) return;
    const proto = Object.getPrototypeOf(obj);
    const keys = Object.getOwnPropertyNames(proto).filter((k) => {
      try { return typeof obj[k] === 'function' && k !== 'constructor'; } catch { return false; }
    });
    for (const k of keys) {
      const orig = obj[k].bind(obj);
      acc[tag + '.' + k] = 0; counts[tag + '.' + k] = 0;
      obj[k] = (...a) => { const t = performance.now(); const r = orig(...a); acc[tag + '.' + k] += performance.now() - t; counts[tag + '.' + k]++; return r; };
    }
  };
  wrap(fx, 'flex'); wrap(gr, 'grid');
  const t0 = performance.now();
  E.layoutDocument();
  const total = performance.now() - t0;
  const rows = Object.entries(acc).filter(([, v]) => v > 0.3).sort((a, b) => b[1] - a[1]).slice(0, 14)
    .map(([k, v]) => `${k}=${Math.round(v * 10) / 10}ms x${counts[k]}`);
  return { total: Math.round(total * 10) / 10, rows };
});
console.log('[LAY] total=' + out.total + 'ms');
out.rows.forEach((r) => console.log('[LAY]  ', r));
await browser.close();
