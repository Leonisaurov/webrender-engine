import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(500);

// replicar arnés: click en FAQ (como el harness), luego modal
const clickAt = async (x, y) => {
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('canvas');
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
  }, { x, y });
};
const centerOf = sel => page.evaluate(sel => {
  const e = window.__ENGINE__;
  const el = e.document.querySelector(sel);
  const b = el._primaryBox;
  if (!b) return null;
  const scroll = e.rootScroll;
  return { x: b.x + b.width / 2 - scroll.x, y: b.y + Math.min(b.height / 2, 20) - scroll.y };
}, sel);

// FAQ click primero
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('.faq-item:first-child .faq-question')));
await page.waitForTimeout(450);
const c1 = await centerOf('.faq-item:first-child .faq-question');
await clickAt(c1.x, c1.y);
await page.waitForTimeout(300);

// ahora modal
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#openModal')));
await page.waitForTimeout(450);
const c2 = await centerOf('#openModal');
const pre = await page.evaluate(({ x, y }) => {
  const E = window.__ENGINE__;
  const hit = E.input.hit({ clientX: x, clientY: y, docX: x + E.rootScroll.x, docY: y + E.rootScroll.y });
  return {
    scrollY: Math.round(E.rootScroll.y),
    hit: hit?.element ? hit.element.tagName + '#' + (hit.element.getAttribute('id') ?? '') : null,
  };
}, c2);
await clickAt(c2.x, c2.y);
await page.waitForTimeout(400);
const visible = await page.evaluate(() => !window.__ENGINE__.document.querySelector('#modalOverlay').hidden);
console.log('pre:', JSON.stringify(pre));
console.log('modal visible tras click de canvas:', visible);
await browser.close();
