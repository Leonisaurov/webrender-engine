import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(600);

const result = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const log = [];
  // listeners de diagnóstico
  const btn = E.document.querySelector('#openModal');
  const overlay = E.document.querySelector('#modalOverlay');
  btn.addEventListener('click', () => log.push('click→openModal'));
  overlay.addEventListener('click', () => log.push('click→overlay'));
  E.document.addEventListener('click', (e) => log.push('doc-click: ' + (e.target?.tagName ?? '?') + '#' + (e.target?.getAttribute?.('id') ?? '') + '.' + (e.target?.getAttribute?.('class') ?? '')), false);
  window.__modalLog = log;
  return { ok: true };
});

// paso 1: abrir FAQ como el arnés
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('.faq-item:first-child .faq-question')));
await page.waitForTimeout(450);
const c1 = await page.evaluate(() => {
  const e = window.__ENGINE__;
  const b = e.document.querySelector('.faq-item:first-child .faq-question')._primaryBox;
  return { x: b.x + b.width / 2 - e.rootScroll.x, y: b.y + Math.min(b.height / 2, 20) - e.rootScroll.y };
});
await page.evaluate(({ x, y }) => {
  const canvas = document.querySelector('canvas');
  const rect = canvas.getBoundingClientRect();
  canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
  canvas.dispatchEvent(new MouseEvent('mouseup', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
}, c1);
await page.waitForTimeout(350);

// paso 2: modal
await page.evaluate(() => window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.querySelector('#openModal')));
await page.waitForTimeout(450);
const c2 = await page.evaluate(() => {
  const e = window.__ENGINE__;
  const b = e.document.querySelector('#openModal')._primaryBox;
  return { x: b.x + b.width / 2 - e.rootScroll.x, y: b.y + Math.min(b.height / 2, 20) - e.rootScroll.y };
});
const pre = await page.evaluate(({ x, y }) => {
  const E = window.__ENGINE__;
  const hit = E.input.hit({ clientX: x, clientY: y, docX: x + E.rootScroll.x, docY: y + E.rootScroll.y });
  return { scrollY: Math.round(E.rootScroll.y), hitEl: hit?.element ? hit.element.tagName + '#' + (hit.element.getAttribute('id') ?? '') + '.' + (hit.element.getAttribute('class') ?? '') : null };
}, c2);
await page.evaluate(({ x, y }) => {
  const canvas = document.querySelector('canvas');
  const rect = canvas.getBoundingClientRect();
  canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
  canvas.dispatchEvent(new MouseEvent('mouseup', { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
}, c2);
await page.waitForTimeout(400);
const state = await page.evaluate(() => ({
  visible: !window.__ENGINE__.document.querySelector('#modalOverlay').hidden,
  log: window.__modalLog,
}));
console.log('pre:', JSON.stringify(pre));
console.log('visible:', state.visible, '\nlog:', state.log.join('\n  '));
await browser.close();
