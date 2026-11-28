// Encuentra quién marca dirtyStyle cada frame: intercepta invalidate() con stack.
import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
page.on('console', (m) => console.log(m.text().slice(0, 400)));
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 30000 });
await page.waitForTimeout(1000);
const out = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const counts = {};
  let log = [];
  const orig = E.invalidate.bind(E);
  E.invalidate = (kind) => {
    counts[kind] = (counts[kind] || 0) + 1;
    if (log.length < 12) {
      const st = new Error().stack.split('\n').slice(2, 7).map(s => s.trim().replace(/^at /, '').replace(/:\d+:\d+\)?$/, '')).join(' <- ');
      log.push(`[${kind}] ${st}`);
    }
    return orig(kind);
  };
  const t0 = performance.now();
  return new Promise((res) => setTimeout(() => {
    res({ ms: Math.round(performance.now() - t0), counts, log, fps: E.fps });
  }, 4000));
});
console.log('invalidate counts (4s):', JSON.stringify(out.counts));
console.log('fps:', out.fps);
out.log.forEach((l) => console.log(l));
await browser.close();
