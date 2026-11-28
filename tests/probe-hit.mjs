import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(2400);
const res = await page.evaluate(() => {
  const E = window.__ENGINE__;
  E.setRootScroll(0, 435);
  const probe = (vx, vy) => {
    const h = E.input.hit({ clientX: vx, clientY: vy, docX: vx + E.rootScroll.x, docY: vy + E.rootScroll.y });
    return h?.element ? h.element.tagName + '.' + (h.element.getAttribute('class') ?? '') + '#' + (h.element.getAttribute('id') ?? '') : null;
  };
  const canvas = document.querySelector('canvas');
  const rect = canvas.getBoundingClientRect();
  return {
    canvasRect: { left: Math.round(rect.left), top: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
    canvasW: canvas.width, canvasH: canvas.height,
    viewport: { ...E.viewport }, scrollY: Math.round(E.rootScroll.y),
    hits: {
      p_433_80: probe(433.5, 80),
      p_250_80: probe(250, 80),
      p_433_60: probe(433.5, 60),
      p_433_515_doc: probe(433.5, 515 - 435),
    },
  };
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
