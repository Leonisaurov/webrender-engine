import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html%3Fstatic%3D1', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.evaluate(() => { const e = window.__ENGINE__; e.setViewport(1440, 900); e.document.body.className = 'static'; e.invalidate('style'); });
await page.waitForTimeout(600);
const data = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const dump = (el, depth = 0, maxDepth = 3) => {
    const b = el._primaryBox;
    const cs = el._computedStyle;
    const line = '  '.repeat(depth) + `${el.tagName}.${(el.getAttribute('class') ?? '')}` +
      ` display=${cs?.get('display')} w=${b ? Math.round(b.width) : '?'} h=${b ? Math.round(b.height) : '?'}` +
      ` x=${b ? Math.round(b.x) : '?'} pad=${cs?.get('padding')} fs=${cs?.fontSizePx}`;
    const out = [line];
    if (depth < maxDepth) for (const c of el.children) out.push(...dump(c, depth + 1, maxDepth));
    return out;
  };
  const E2 = {};
  for (const sel of ['.theme-toggle', '.nav-link', '.brand', '.btn-primary', '.eyebrow', '.header-actions', '.main-nav']) {
    const els = E.document.querySelectorAll(sel);
    E2[sel] = els.slice(0, 2).flatMap(el => dump(el, 0, 2));
  }
  // textos: palabras medidas
  const L = E.layoutEngine;
  const measureInfo = {};
  try {
    const btn = E.document.querySelector('.btn-primary');
    measureInfo.btnText = JSON.stringify((btn.textContent ?? '').slice(0, 30));
    const chev = E.document.querySelector('.chevron');
    const chevBox = chev?._primaryBox;
    measureInfo.chevronBox = chevBox ? { w: chevBox.width, h: chevBox.height } : null;
    measureInfo.chevronAttr = { w: chev?.getAttribute('width'), h: chev?.getAttribute('height') };
    const search = E.document.querySelector('.header-search');
    measureInfo.searchBox = search._primaryBox ? { w: search._primaryBox.width, h: search._primaryBox.height } : null;
  } catch (e) { measureInfo.err = String(e); }
  return { tree: E2, measureInfo };
});
console.log(data.tree['.theme-toggle'].join('\n'));
console.log('---');
console.log(data.tree['.nav-link'].join('\n'));
console.log('---');
console.log(data.tree['.brand'].join('\n'));
console.log('---');
console.log(data.tree['.btn-primary'].join('\n'));
console.log('---');
console.log(data.tree['.eyebrow'].join('\n'));
console.log('--- extras:', JSON.stringify(data.measureInfo));
await browser.close();
