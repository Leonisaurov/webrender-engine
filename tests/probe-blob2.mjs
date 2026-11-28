import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html%3Fstatic%3D1', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.evaluate(() => { const e = window.__ENGINE__; e.setViewport(1440, 900); e.document.body.className = 'static'; e.invalidate('style'); });
await page.waitForTimeout(500);
const data = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const P = E.paintEngine;
  P.probeHits = [];
  P.probePoint = { x: 120, y: 470 };
  E.paint();
  const hits = [...P.probeHits];
  // estilos del blob
  const blob = E.document.querySelector('.blob-a');
  const cs = blob._computedStyle;
  const b = blob._primaryBox;
  return {
    hits,
    blobBox: b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), radii: b.borderRadius.map(r => r[0]) } : null,
    blobBg: cs?.get('background'),
    blobImages: JSON.stringify(cs?.backgroundImages ?? []),
    blobFilter: cs?.get('filter'),
    blobOpacity: cs?.get('opacity'),
    blobTransform: cs?.get('transform'),
    heroBg: E.document.querySelector('.hero')._computedStyle?.get('background'),
  };
});
console.log(JSON.stringify(data, null, 1).slice(0, 2200));
await browser.close();
