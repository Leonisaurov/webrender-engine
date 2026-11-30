import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(2200); // dejar terminar fadeUp (0.7s+delay)
const d1 = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const fq = E.document.querySelector('.faq-item:first-child .faq-question');
  const fl = E.document.querySelector('.faq-list');
  const sec = E.document.querySelector('#faq');
  const copy = E.document.querySelector('.hero-copy');
  return {
    docH: Math.round(E.documentHeight),
    fqBox: fq._primaryBox ? { x: Math.round(fq._primaryBox.x), y: Math.round(fq._primaryBox.y) } : null,
    flBox: fl._primaryBox ? { y: Math.round(fl._primaryBox.y), h: Math.round(fl._primaryBox.height) } : null,
    faqSecBox: sec._primaryBox ? { y: Math.round(sec._primaryBox.y), h: Math.round(sec._primaryBox.height) } : null,
    copyBox: copy._primaryBox ? { y: Math.round(copy._primaryBox.y), h: Math.round(copy._primaryBox.height) } : null,
    copyTransform: copy._computedStyle.get('transform'),
  };
});
console.log('live t+2.2s:', JSON.stringify(d1));
await browser.close();
