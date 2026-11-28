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
  const kids = (sel, n = 10) => {
    const el = E.document.querySelector(sel);
    if (!el || !el._primaryBox) return { box: null };
    const b = el._primaryBox;
    return {
      w: Math.round(b.width), h: Math.round(b.height),
      boxSizing: el._computedStyle?.boxSizing,
      kids: el.children.slice(0, n).map(c => {
        const cb = c._primaryBox;
        return {
          tag: c.tagName + '.' + (c.getAttribute('class') ?? ''),
          display: c._computedStyle?.get('display'),
          boxSizing: c._computedStyle?.boxSizing,
          h: c._computedStyle?.get('height'),
          mt: c._computedStyle?.get('margin-top'),
          w: cb && Math.round(cb.width), h2: cb && Math.round(cb.height),
        };
      }),
    };
  };
  return {
    priceCard: kids('.price-card', 10),
    contactForm: kids('.contact-form', 6),
    showcase: kids('#showcase .showcase-grid', 4),
  };
});
console.log(JSON.stringify(data, null, 1).slice(0, 3800));
await browser.close();
