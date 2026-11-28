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
  const L = E.layoutEngine;
  const el = E.document.querySelector('.theme-toggle');
  L.intrinsicCache.clear();
  const w = Math.round(L.measureIntrinsicWidth(el));
  const L2 = E.layoutEngine;
  const el2 = E.document.querySelector('.dropdown-trigger');
  const cs2 = el2._computedStyle;
  const font = L2.fontStyleOf(cs2);
  const ws = L2.whiteSpaceMode(cs2);
  const tn = el2.childNodes.filter(n => n.nodeType === 3).map(n => n.data);
  const seg0 = tn[0] ? JSON.stringify(L2.__seg ? null : null) : null;
  // segmentText expuesto? medir vía un elemento temporal
  const results = tn.map(d => {
    // medir el texto crudo con canvas del host
    const c = document.createElement('canvas').getContext('2d');
    c.font = font.weight + ' ' + font.size + 'px ' + font.family;
    const raw = c.measureText(d).width;
    return { data: JSON.stringify(d.slice(0, 30)), rawCanvas: Math.round(raw) };
  });
  return { w, dbg: (window).__dbgBtn?.slice(0, 1), ws, font, tnCount: tn.length, results };;
});
console.log(JSON.stringify(data, null, 1).slice(0, 3000));
await browser.close();
