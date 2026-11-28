import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(700);
const out = await page.evaluate(async () => {
  const E = window.__ENGINE__;
  const btn = E.document.querySelector('[data-cycle="yearly"]');
  const log = [];
  btn.addEventListener('click', () => log.push('probe listener fired'));
  const before = E.document.querySelector('.price-featured .price-amount').textContent;
  btn.click();
  await new Promise(r => setTimeout(r, 250));
  const after = E.document.querySelector('.price-featured .price-amount').textContent;
  return {
    found: !!btn,
    btnClass: btn.getAttribute('class'),
    before, after,
    log,
    amountCount: E.document.querySelectorAll('.price-amount').length,
    billingCount: E.document.querySelectorAll('.billing-btn').length,
  };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
