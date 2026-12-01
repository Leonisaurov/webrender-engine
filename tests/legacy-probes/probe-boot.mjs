// Comprobación directa por CDP del arranque del motor.
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const logs = [];
page.on('console', (m) => logs.push(m.type + ': ' + m.text));

await page.goto(`${BASE}/`, { timeout: 30000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 30000 });
await page.waitForTimeout(500);
const info = await page.evaluate(() => ({
  ready: window.__ENGINE__.ready,
  height: Math.round(window.__ENGINE__.documentHeight),
  title: window.__ENGINE__.document.title,
  status: document.querySelector('#status').textContent,
}));
console.log(JSON.stringify(info));
console.log('errores', errors.length, errors.slice(0, 3).join(' | '));
console.log('consola', logs.slice(0, 6).join(' | '));
await page.screenshot({ path: '/tmp/cdp-boot.png' });
await browser.close();
