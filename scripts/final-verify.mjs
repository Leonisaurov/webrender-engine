// Verificación final: la app renderiza, es interactiva y no hay errores
import pw from 'playwright-core';
import { writeFileSync } from 'fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const problems = [];
page.on('pageerror', e => problems.push('PAGEERROR: ' + e.message.slice(0, 150)));
page.on('console', m => { if (m.type() === 'error') problems.push('CONSOLE: ' + m.text().slice(0, 150)); });
await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(2500);
// verificación de la UI de la app: tabs del panel
await page.click('text=Elementos');
await page.waitForTimeout(400);
const treeVisible = await page.evaluate(() => !!document.querySelector('.font-mono'));
await page.click('text=Estilos');
await page.waitForTimeout(300);
await page.click('text=Consola');
await page.waitForTimeout(300);
// cambiar viewport
await page.selectOption('select', 'Móvil 375×812');
await page.waitForTimeout(900);
const vpChanged = await page.evaluate(() => window.__ENGINE__.viewport.width === 375);
await page.selectOption('select', 'Escritorio 1440×900');
await page.waitForTimeout(900);
// usar el inspector sobre el canvas
await page.click('text=Inspeccionar');
await page.waitForTimeout(300);
const inspectOn = await page.evaluate(() => window.__ENGINE__.inspectMode === true);
await page.click('text=Inspeccionar');
// capturas finales
const app = await page.screenshot({ path: 'tests/comparisons/app-final.png' });
const canvasOk = await page.evaluate(() => {
  const c = window.__ENGINE__.canvas;
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(Math.round(c.width / 2), 200, 1, 1).data;
  return { w: c.width, h: c.height, sample: Array.from(d.slice(0, 3)) };
});
console.log(JSON.stringify({
  treeVisible, vpChanged, inspectOn, canvasOk,
  problems: problems.slice(0, 5),
}, null, 2));
await browser.close();
