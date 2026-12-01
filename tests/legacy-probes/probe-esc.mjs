import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(600);
const out = await page.evaluate(async () => {
  const E = window.__ENGINE__;
  const log = [];
  E.document.addEventListener('keydown', (ev) => log.push('doc keydown key=' + ev.key));
  E.document.body.addEventListener('keydown', (ev) => log.push('body keydown'));
  const btn = E.document.querySelector('#openModal');
  btn.click();
  await new Promise(r => setTimeout(r, 300));
  const opened = !E.document.querySelector('#modalOverlay').hidden;
  // simular el dispatch interno igual que InputController
  const ev = new (Object.getPrototypeOf(E.document).constructor && Object.constructor)();
  // usar la API interna: dispatchEvent no está expuesta; usar foco + evento host
  const focused = E.focusedElement;
  log.push('focused=' + (focused ? focused.tagName + '#' + (focused.getAttribute('id') ?? '') : 'null'));
  const canvas = document.querySelector('canvas');
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  return { opened, focused: focused ? focused.tagName + '#' + (focused.getAttribute('id') ?? '') : null, closedAfterEsc: E.document.querySelector('#modalOverlay').hidden, log };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
