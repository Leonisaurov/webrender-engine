import pw from 'playwright-core';
import { writeFileSync } from 'fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
await page.goto('http://localhost:3000/?doc=about:blank', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__ !== undefined, null, { timeout: 60000 });
await page.waitForTimeout(1000);
await page.evaluate(async () => {
  const E = window.__ENGINE__;
  const html = `<html><body style="margin:0;background:#0b1220;height:700px;position:relative">
    <span style="position:absolute;left:60px;top:60px;width:490px;height:490px;border-radius:50%;filter:blur(60px);opacity:0.55;background:radial-gradient(circle, rgba(20,184,166,0.8), transparent 70%)"></span>
  </body></html>`;
  await E.loadDocument(html, 'about:blank');
});
await page.waitForTimeout(800);
const shot = await page.evaluate(() => window.__ENGINE__.canvas.toDataURL('image/png'));
writeFileSync('/tmp/render/blob-test.png', Buffer.from(shot.split(',')[1], 'base64'));
console.log('saved');
await browser.close();
