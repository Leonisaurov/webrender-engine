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
  const dump = (sel, depth = 1) => {
    const el = E.document.querySelector(sel);
    if (!el) return null;
    const b = el._primaryBox;
    const cs = el._computedStyle;
    const out = { sel, display: cs?.get('display'), w: b && Math.round(b.width), h: b && Math.round(b.height),
      hRaw: cs?.get('height'), minH: cs?.get('min-height'), pad: cs?.get('padding-top') + '/' + cs?.get('padding-bottom'),
      lh: cs?.lineHeight, fs: cs?.fontSizePx,
      children: undefined, lines: (b?.lines?.length ?? 0) };
    if (depth > 0) {
      out.children = el.children.slice(0, 8).map(c => {
        const cb = c._primaryBox;
        const ccs = c._computedStyle;
        return { tag: c.tagName + '.' + (c.getAttribute('class') ?? ''), display: ccs?.get('display'),
          w: cb && Math.round(cb.width), h: cb && Math.round(cb.height), text: (c.textContent ?? '').slice(0, 20) };
      });
    }
    return out;
  };
  const hcs = E.document.querySelector('.header-inner')._computedStyle;
  const L = E.layoutEngine;
  const r100 = L.resolveLen(hcs, 'calc(92vh - 64px)', undefined, 900, 'y');
  const r100x = L.resolveLen(hcs, 'calc(50% - 10px)', 1180, undefined, 'x');
  return { r100, r100x,
    headerInner: dump('.header-inner', 0),
    siteHeader: dump('.site-header', 1),
    heroTitle: dump('.hero-title', 0),
    heroInner: dump('.hero-inner', 1),
    faqQuestion: dump('.faq-question', 1),
    faqItem: dump('.faq-item', 1),
    containerNarrow: dump('.container-narrow', 1),
    priceCard: dump('.price-card', 1),
    priceList: dump('.price-card ul', 1),
    featureGrid: dump('.features-grid', 0),
    wideCard: dump('.feature-card-wide', 0),
  };
});
console.log(JSON.stringify(data, null, 1));
await browser.close();
