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
    const el = E.document.querySelector('#openModal');
    const b = el._primaryBox;
    const scroll = E.rootScroll;
    const vx = b.x + Math.min(b.width / 2, 20 * 2);
    const vy = b.y + Math.min(b.height / 2, 20) - scroll.y;
    const hit = E.input.hit({ clientX: vx, clientY: vy, docX: vx + scroll.x, docY: vy + scroll.y });
    const target = hit?.element;
    res({
      point: { vx, vy, scrollY: scroll.y },
      hit: target ? target.tagName + '.' + (target.getAttribute('class') ?? '') + '#' + (target.getAttribute('id') ?? '') : null,
      isOpenModal: target === el,
      hitBox: hit && hit.box ? { x: Math.round(hit.box.x), y: Math.round(hit.box.y), w: Math.round(hit.box.width), h: Math.round(hit.box.height) } : null,
    });
  }, 500));
});
console.log(JSON.stringify(diag, null, 1));
await browser.close();
