import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(500);
const diag = await page.evaluate(() => {
  const E = window.__ENGINE__;
  E.scrollElementIntoView(E.document.querySelector('#openModal'));
  return new Promise(res => setTimeout(() => {
    const btn = E.document.querySelector('#openModal');
    const b = btn._primaryBox;
    const cx = b ? b.x + b.width / 2 - E.rootScroll.x : -1;
    const cy = b ? b.y + b.height / 2 - E.rootScroll.y : -1;
    // hit test manual en ese punto
    const hit = E.input ? E.input.hitTest ? null : null : null;
    // simulamos el click interno del InputController
    const before = !E.document.querySelector('#modalOverlay').hidden;
    // click del engine público
    btn.click();
    return setTimeout(() => {
      const afterBtnClick = !E.document.querySelector('#modalOverlay').hidden;
      // reset y probar click sintético en el canvas
      E.document.querySelector('#modalOverlay').hidden = true;
      const evs = [];
      // hit test real:
      const hitEl = E.input ? E.input.hitTestAt ? null : null : null;
      res({
        box: b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : null,
        view: { cx: Math.round(cx), cy: Math.round(cy), scrollY: Math.round(E.rootScroll.y) },
        before, afterBtnClick,
      });
    }, 300);
  }, 500));
});
console.log(JSON.stringify(diag, null, 1));
await browser.close();
