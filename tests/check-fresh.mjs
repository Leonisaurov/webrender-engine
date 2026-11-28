import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage();
const scripts = [];
page.on('response', async res => {
  if (res.url().endsWith('.js')) {
    try {
      const body = await res.text();
      scripts.push({ url: res.url().slice(-70), hasNew: body.includes('hasRunningAnimations') || body.includes('blockifyStyle') });
    } catch { /* ignore */ }
  }
});
await page.goto('http://localhost:3000/?doc=/target/index.html%3Fstatic%3D1', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3000);
const stale = scripts.filter(s => !s.hasNew).length;
const fresh = scripts.filter(s => s.hasNew).length;
console.log('scripts cargados:', scripts.length, '| con código nuevo:', fresh, '| sin código nuevo:', stale);
for (const s of scripts) if (s.hasNew) console.log('  NUEVO:', s.url);
// comprobar runtime
const check = await page.evaluate(() => {
  const E = window.__ENGINE__;
  return {
    ready: E?.ready,
    hasClearAll: typeof E?.animationEngine?.clearAll === 'function',
    hasHasRunning: typeof E?.animationEngine?.hasRunningAnimations === 'function',
    blockify: typeof E?.layoutEngine?.blockifyStyle === 'function',
  };
});
console.log('runtime:', JSON.stringify(check));
await browser.close();
