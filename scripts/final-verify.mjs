// Verificación final: la app renderiza, es interactiva y no hay errores.
import pw from '../tests/cdp.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
mkdirSync('tests/comparisons', { recursive: true });

const browser = await pw.chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const problems = [];
page.on('pageerror', (e) => problems.push('PAGEERROR: ' + e.message.slice(0, 150)));
page.on('console', (m) => { if (m.type === 'error') problems.push('CONSOLE: ' + m.text.slice(0, 150)); });

await page.goto(`${BASE}/?vw=1440&vh=900`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(2500);

// UI: pestañas del panel
const clickTab = (tab) => page.evaluate((t) => {
  document.querySelector(`[data-tab="${t}"]`)?.click();
}, tab);

await clickTab('elements');
await page.waitForTimeout(400);
const treeVisible = await page.evaluate(() => document.querySelector('#dom-tree')?.children.length > 0);
await clickTab('styles');
await page.waitForTimeout(300);
await clickTab('console');
await page.waitForTimeout(300);
const consoleVisible = await page.evaluate(() => {
  const panel = document.querySelector('#tab-console');
  return !!panel && !panel.hasAttribute('hidden');
});

// Cambiar viewport desde la selección de presets
await page.evaluate(() => {
  const select = document.querySelector('#viewport-preset');
  select.value = '375x812';
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.waitForTimeout(900);
const vpChanged = await page.evaluate(() => window.__ENGINE__.viewport.width === 375);
await page.evaluate(() => {
  const select = document.querySelector('#viewport-preset');
  select.value = '1440x900';
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.waitForTimeout(900);

// Modo inspección sobre el canvas
await page.evaluate(() => document.querySelector('#inspect-button').click());
await page.waitForTimeout(300);
const inspectOn = await page.evaluate(() => window.__ENGINE__.inspectMode === true);
await page.evaluate(() => document.querySelector('#inspect-button').click());

// Capturas finales
const app = await page.screenshot({ path: 'tests/comparisons/app-final.png' });
const canvasOk = await page.evaluate(() => {
  const c = window.__ENGINE__.canvas;
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(Math.round(c.width / 2), 200, 1, 1).data;
  return { w: c.width, h: c.height, sample: Array.from(d.slice(0, 3)) };
});

const report = { treeVisible, consoleVisible, vpChanged, inspectOn, canvasOk, problems: problems.slice(0, 5) };
console.log(JSON.stringify(report, null, 2));
writeFileSync('tests/comparisons/final-verify.json', JSON.stringify(report, null, 2));
writeFileSync('tests/comparisons/app-final.png', app);
await browser.close();
process.exit(problems.length === 0 && treeVisible && vpChanged && inspectOn ? 0 : 1);
