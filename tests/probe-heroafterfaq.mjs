import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(500);

const snap = () => page.evaluate(() => {
  const E = window.__ENGINE__;
  const p = E.document.querySelector('.btn-primary');
  const g = E.document.querySelector('#openModal');
  const pb = p._primaryBox, gb = g._primaryBox;
  return {
    primary: pb ? { x: Math.round(pb.x), y: Math.round(pb.y), w: Math.round(pb.width), h: Math.round(pb.height) } : null,
    ghost: gb ? { x: Math.round(gb.x), y: Math.round(gb.y), w: Math.round(gb.width), h: Math.round(gb.height) } : null,
    scrollY: Math.round(E.rootScroll.y),
  };
});

console.log('ANTES:', JSON.stringify(await snap()));
// abrir FAQ (como el arnés)
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('.faq-item:first-child .faq-question')));
await page.waitForTimeout(450);
const c1 = await page.evaluate(() => {
  const e = window.__ENGINE__;
  const b = e.document.querySelector('.faq-item:first-child .faq-question')._primaryBox;
  return { x: b.x + b.width / 2 - e.rootScroll.x, y: b.y + 20 - e.rootScroll.y };
});
await page.evaluate(({ x, y }) => {
  const canvas = document.querySelector('canvas');
  const rect = canvas.getBoundingClientRect();
  canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
  canvas.dispatchEvent(new MouseEvent('mouseup', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
}, c1);
await page.waitForTimeout(400);
console.log('TRAS FAQ:', JSON.stringify(await snap()));
await browser.close();
