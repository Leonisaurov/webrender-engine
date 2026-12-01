import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html%3Fstatic%3D1', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
const trace = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const L = E.layoutEngine;
  const logs = [];
  const origFlex = L._flexImpl;
  L._flexImpl = function (el, cs, cb, absX, absY, display) {
    const cls = el.getAttribute('class') ?? el.tagName;
    const traceTargets = ['price-card', 'contact-grid', 'contact-form', 'contact-copy'];
    const doTrace = traceTargets.some(t => cls.includes(t));
    if (doTrace) {
      logs.push(`FLEX ${cls} display=${display} cb.width=${Math.round(cb.width)} knownMain=${Math.round(cb.knownMain ?? -1)}`);
    }
    const box = origFlex.call(this, el, cs, cb, absX, absY, display);
    if (doTrace) {
      logs.push(`   -> w=${Math.round(box.width)} h=${Math.round(box.height)} boxSizing=${cs.boxSizing}`);
    }
    return box;
  };
  E.setViewport(1440, 900);
  E.document.body.className = 'static';
  E.invalidate('style');
  E.flushLayout();
  L._flexImpl = origFlex;
  return logs.slice(0, 80);
});
console.log(trace.join('\n'));
await browser.close();
