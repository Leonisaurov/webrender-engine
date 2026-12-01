import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(600);
await page.evaluate(() => { window.__ENGINE__.document.__marker = 'ORIGINAL'; });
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
  const b = e.document.querySelector(sel)._primaryBox;
  if (!b) return null;
  return { x: b.x + b.width / 2 - e.rootScroll.x, y: b.y + Math.min(b.height / 2, 20) - e.rootScroll.y };
}, sel);

// secuencia del arnés: dropdown → tema → pestañas → faq → modal/Esc → formulario → precios
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('.has-dropdown .nav-link')));
await page.waitForTimeout(400);
const c = await centerOf('.has-dropdown .nav-link');
await clickAt(c.x, c.y);
await page.waitForTimeout(250);
await page.evaluate(() => window.__ENGINE__.document.getElementById('themeToggle').click());
await page.waitForTimeout(250);
await page.evaluate(() => window.__ENGINE__.document.querySelector('[data-tab="tab-tools"]').click());
await page.waitForTimeout(250);
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('.faq-item:first-child .faq-question')));
await page.waitForTimeout(400);
const c1 = await centerOf('.faq-item:first-child .faq-question');
await clickAt(c1.x, c1.y);
await page.waitForTimeout(300);
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#openModal')));
await page.waitForTimeout(400);
const c2 = await centerOf('#openModal');
await clickAt(c2.x, c2.y);
await page.waitForTimeout(350);
await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});
await page.waitForTimeout(300);
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#contactForm')));
await page.waitForTimeout(400);
const c3 = await centerOf('#submitBtn');
await clickAt(c3.x, c3.y);
await page.waitForTimeout(300);
await page.evaluate(() => {
  const t = window.__ENGINE__.document.getElementById('terms');
  if (t) t.checked = true;
});
const c4 = await centerOf('#submitBtn');
await clickAt(c4.x, c4.y);
await page.waitForTimeout(300);
// ahora precios
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#pricing')));
await page.waitForTimeout(450);
const before = await page.evaluate(() => window.__ENGINE__.document.querySelector('.price-featured .price-amount').textContent);
await page.evaluate(() => window.__ENGINE__.document.querySelector('[data-cycle="yearly"]').click());
await page.waitForTimeout(300);
const after = await page.evaluate(() => window.__ENGINE__.document.querySelector('.price-featured .price-amount').textContent);
const diag = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const btn = E.document.querySelector('[data-cycle="yearly"]');
  const log = [];
  btn.addEventListener('click', () => log.push('fired'));
  const all = E.document.querySelectorAll('[data-cycle]');
  btn.click();
  return {
    marker: E.document.__marker ?? 'REEPARSED',
    total: all.length,
    uids: all.map(b => b.uid),
    thisUid: btn.uid,
    hasListeners: !!btn._listeners && btn._listeners.size,
    log,
    after2: E.document.querySelector('.price-featured .price-amount').textContent,
    cls: btn.getAttribute('class'),
  };
});
console.log(JSON.stringify({ before, after, diag }, null, 1));
await browser.close();
