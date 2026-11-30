import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { writeFileSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { launchChromium } from './cdp.mjs';

const port = 4175;
const baseURL = `http://127.0.0.1:${port}`;
const artifacts = new URL('./artifacts/', import.meta.url).pathname;
await mkdir(artifacts, { recursive: true });

const server = spawn('npm', ['run', 'dev', '--', '--port', String(port), '--strictPort'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
let serverOutput = '';
server.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { const response = await fetch(baseURL); if (response.ok) return; } catch { /* Starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Vite no arrancó: ${serverOutput}`);
}

async function reloadReducedMotion(session) {
  await session.client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const loaded = new Promise((resolve) => session.client.on('Page.loadEventFired', resolve));
  await session.client.send('Page.reload', { ignoreCache: true });
  await loaded;
  await session.client.waitFor('Boolean(window.__webrender?.document && window.__webrender?.runtime)', 60000);
  await session.client.evaluate('window.__webrender.loadPromise');
  await session.client.waitFor('document.querySelector("#loading-layer").hidden', 30000);
}

async function scrollToSelector(client, selector) {
  await client.evaluate(`(() => { const e=window.__webrender; const r=e.layout.getBoundingClientRect(e.document.querySelector(${JSON.stringify(selector)})); e.scrollTo(e.scrollX, Math.max(0, r.y + e.scrollY - (e.viewport.height-r.height)/2)); })()`);
  await new Promise((resolve) => setTimeout(resolve, 120));
}

async function clickSelector(client, selector) {
  await scrollToSelector(client, selector);
  const rect = await client.evaluate(`(() => { const r = window.__webrender.layout.getBoundingClientRect(window.__webrender.document.querySelector(${JSON.stringify(selector)})); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()`);
  assert.ok(rect.width > 0 && rect.height > 0, `${selector} debe tener geometría`);
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  assert.ok(x >= 0 && y >= 0 && x <= 1440 && y <= 900, `${selector} debe estar visible para el clic: ${JSON.stringify(rect)}`);
  await client.click(x, y);
  await new Promise((resolve) => setTimeout(resolve, 120));
}

function compareImages(referencePath, enginePath, diffPath) {
  const reference = PNG.sync.read(readFileSync(referencePath));
  const engine = PNG.sync.read(readFileSync(enginePath));
  assert.equal(reference.width, engine.width, 'ancho de captura');
  assert.equal(reference.height, engine.height, 'alto de captura');
  const width = reference.width;
  const height = reference.height;
  const diff = new Uint8ClampedArray(width * height * 4);
  const changed = pixelmatch(reference.data, engine.data, diff, width, height, { threshold: 0.12, includeAA: true });
  let absoluteError = 0;
  const regions = Array.from({ length: 9 }, () => ({ changed: 0, total: 0 }));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) absoluteError += Math.abs(reference.data[index + channel] - engine.data[index + channel]);
      const region = Math.floor(y / (height / 3)) * 3 + Math.floor(x / (width / 3));
      regions[region].total++;
      const pixelChanged = Math.max(Math.abs(reference.data[index] - engine.data[index]), Math.abs(reference.data[index + 1] - engine.data[index + 1]), Math.abs(reference.data[index + 2] - engine.data[index + 2])) > 12;
      if (pixelChanged) regions[region].changed++;
    }
  }
  const visual = new PNG({ width, height });
  for (let index = 0; index < diff.length; index += 4) {
    const pixelChanged = Math.max(Math.abs(reference.data[index] - engine.data[index]), Math.abs(reference.data[index + 1] - engine.data[index + 1]), Math.abs(reference.data[index + 2] - engine.data[index + 2])) > 12;
    visual.data[index] = pixelChanged ? 255 : reference.data[index];
    visual.data[index + 1] = pixelChanged ? 40 : reference.data[index + 1];
    visual.data[index + 2] = pixelChanged ? 170 : reference.data[index + 2];
    visual.data[index + 3] = 255;
  }
  writeFileSync(diffPath, PNG.sync.write(visual));
  return {
    width, height,
    changedPixels: changed,
    changedRatio: changed / (width * height),
    meanAbsoluteError: absoluteError / (width * height * 3),
    regions: regions.map((region, index) => ({ row: Math.floor(index / 3) + 1, column: index % 3 + 1, changedRatio: region.changed / region.total })),
  };
}

let renderer;
let reference;
try {
  await waitForServer();
  renderer = await launchChromium(`${baseURL}/?bare=1&target=/target.html&width=1440&height=900`, { width: 1440, height: 900 });
  await reloadReducedMotion(renderer);
  const client = renderer.client;
  const initial = await client.evaluate(`({ title: window.__webrender.document.title, ready: window.__webrender.document.readyState, nodes: window.__webrender.document.querySelectorAll('*').length, runtime: Boolean(window.__webrender.runtime), logs: window.__webrender.logs, iframes: window.__webrender.document.querySelectorAll('iframe').length, scroll: [window.__webrender.layout.scrollWidth, window.__webrender.layout.scrollHeight] })`);
  assert.match(initial.title, /Nodo/);
  assert.equal(initial.ready, 'complete');
  assert.equal(initial.runtime, true);
  assert.ok(initial.nodes > 150);
  assert.equal(initial.iframes, 0);
  assert.equal(initial.logs.filter((entry) => entry.type === 'error').length, 0);
  await client.screenshot(`${artifacts}/engine-desktop.png`, { x: 0, y: 0, width: 1440, height: 900 });

  const interactions = {};
  await scrollToSelector(client, '.site-header');
  await clickSelector(client, '.menu-button');
  interactions.menuOpened = await client.evaluate(`!window.__webrender.document.getElementById('menu-productos').hidden && window.__webrender.document.querySelector('.menu-button').getAttribute('aria-expanded') === 'true'`);
  assert.equal(interactions.menuOpened, true, JSON.stringify(await client.evaluate(`({hidden:window.__webrender.document.getElementById('menu-productos').hidden,expanded:window.__webrender.document.querySelector('.menu-button').getAttribute('aria-expanded'),rect:window.__webrender.layout.getBoundingClientRect(window.__webrender.document.querySelector('.menu-button')),hit:window.__webrender.layout.hitTest(774,31)?.outerHTML,logs:window.__webrender.logs})`)));
  await clickSelector(client, '.menu-button');
  interactions.menuClosed = await client.evaluate(`window.__webrender.document.getElementById('menu-productos').hidden`);
  assert.equal(interactions.menuClosed, true);

  await clickSelector(client, '#tab-deploy');
  interactions.tabSelected = await client.evaluate(`window.__webrender.document.getElementById('tab-deploy').getAttribute('aria-selected') === 'true' && !window.__webrender.document.getElementById('panel-deploy').hidden`);
  assert.equal(interactions.tabSelected, true);
  await clickSelector(client, '#simulate-release');
  await client.waitFor(`window.__webrender.document.getElementById('simulate-release').textContent === 'Promoción al 100 %'`, 5000);
  interactions.timerCompleted = await client.evaluate(`!window.__webrender.document.getElementById('simulate-release').disabled`);
  assert.equal(interactions.timerCompleted, true);

  await clickSelector(client, '#add-module');
  interactions.dynamicModules = await client.evaluate(`window.__webrender.document.getElementById('feature-grid').children.length`);
  assert.equal(interactions.dynamicModules, 4, JSON.stringify(await client.evaluate(`({logs:window.__webrender.logs,hit:window.__webrender.layout.hitTest(240,1728)?.outerHTML,rect:window.__webrender.layout.getBoundingClientRect(window.__webrender.document.getElementById('add-module'))})`)));
  await clickSelector(client, '#reset-modules');
  assert.equal(await client.evaluate(`window.__webrender.document.getElementById('feature-grid').children.length`), 3);

  await scrollToSelector(client, '.site-header');
  await clickSelector(client, '.site-header [data-open-dialog]');
  interactions.dialogOpened = await client.evaluate(`window.__webrender.document.getElementById('demo-dialog').hasAttribute('open')`);
  assert.equal(interactions.dialogOpened, true);
  await client.screenshot(`${artifacts}/engine-dialog.png`, { x: 0, y: 0, width: 1440, height: 900 });
  await client.key('Escape', 'Escape');
  interactions.dialogClosed = await client.evaluate(`!window.__webrender.document.getElementById('demo-dialog').hasAttribute('open')`);
  assert.equal(interactions.dialogClosed, true);

  await clickSelector(client, '#contact-form button[type="submit"]');
  interactions.validationShown = await client.evaluate(`window.__webrender.document.getElementById('name').getAttribute('aria-invalid') === 'true' && window.__webrender.document.getElementById('email').getAttribute('aria-invalid') === 'true'`);
  assert.equal(interactions.validationShown, true);
  await clickSelector(client, '#name');
  await client.type('Ana Prueba');
  await clickSelector(client, '#email');
  await client.type('ana@example.com');
  await clickSelector(client, '#contact-form button[type="submit"]');
  interactions.formStatus = await client.evaluate(`window.__webrender.document.getElementById('form-status').textContent`);
  assert.match(interactions.formStatus, /Gracias, Ana/);

  await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: 600 });
  await new Promise((resolve) => setTimeout(resolve, 150));
  interactions.scrollY = await client.evaluate(`window.__webrender.scrollY`);
  assert.ok(interactions.scrollY > 0);
  interactions.scrollEvent = await client.evaluate(`window.__webrender.document.querySelector('.reading-progress').style.transform`);
  assert.notEqual(interactions.scrollEvent, 'scaleX(0)');

  await clickSelector(client, '#tab-observe');
  await client.evaluate(`window.__webrender.document.getElementById('toast').hidden = true; window.__webrender.scrollTo(0, 0)`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const engineGeometry = await client.evaluate(`(() => { const e=window.__webrender; const selectors=['h1','.hero-grid','.hero-visual','.feature-grid']; return Object.fromEntries(selectors.map(s=>{const r=e.layout.getBoundingClientRect(e.document.querySelector(s));const c=e.document.querySelector(s).computedStyle;return [s,{x:r.x,y:r.y+e.scrollY,width:r.width,height:r.height,fontSize:c['font-size'],lineHeight:c['line-height']}]})); })()`);
  await client.evaluate(`window.__webrender.scrollTo(0, 0); window.__webrender.resize(390, 844, 1)`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const mobile = await client.evaluate(`({ columns: window.__webrender.document.querySelector('.hero-grid').computedStyle['grid-template-columns'], nav: window.__webrender.document.querySelector('.main-nav').computedStyle.display, width: window.__webrender.viewport.width })`);
  assert.equal(mobile.width, 390);
  assert.equal(mobile.columns, '1fr');
  assert.equal(mobile.nav, 'none');
  await client.screenshot(`${artifacts}/engine-mobile.png`, { x: 0, y: 0, width: 390, height: 844 });
  const rendererErrors = [...renderer.errors];
  await renderer.close();
  renderer = null;

  reference = await launchChromium(`${baseURL}/target.html`, { width: 1440, height: 900 });
  await reference.client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const referenceLoaded = new Promise((resolve) => reference.client.on('Page.loadEventFired', resolve));
  await reference.client.send('Page.reload', { ignoreCache: true });
  await referenceLoaded;
  await reference.client.evaluate('document.fonts.ready');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await reference.client.screenshot(`${artifacts}/reference-desktop.png`, { x: 0, y: 0, width: 1440, height: 900 });
  const referenceGeometry = await reference.client.evaluate(`Object.fromEntries(['h1','.hero-grid','.hero-visual','.feature-grid'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();const c=getComputedStyle(document.querySelector(s));return [s,{x:r.x,y:r.y,width:r.width,height:r.height,fontSize:c.fontSize,lineHeight:c.lineHeight}]}))`);

  const desktopMetrics = compareImages(`${artifacts}/reference-desktop.png`, `${artifacts}/engine-desktop.png`, `${artifacts}/diff-desktop.png`);
  assert.ok(desktopMetrics.changedRatio < 0.17, `Umbral visual desktop superado: ${desktopMetrics.changedRatio}`);
  const geometry = {};
  for (const selector of Object.keys(referenceGeometry)) {
    const ref = referenceGeometry[selector];
    const own = engineGeometry[selector];
    geometry[selector] = {
      reference: ref,
      engine: own,
      delta: { x: own.x - ref.x, y: own.y - ref.y, width: own.width - ref.width, height: own.height - ref.height },
    };
  }

  await reference.close();
  reference = null;

  const mobileReference = await launchChromium(`${baseURL}/target.html`, { width: 390, height: 844 });
  await mobileReference.client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const mobileLoaded = new Promise((resolve) => mobileReference.client.on('Page.loadEventFired', resolve));
  await mobileReference.client.send('Page.reload', { ignoreCache: true });
  await mobileLoaded;
  await mobileReference.client.evaluate('document.fonts.ready');
  await mobileReference.client.screenshot(`${artifacts}/reference-mobile.png`, { x: 0, y: 0, width: 390, height: 844 });
  const mobileMetrics = compareImages(`${artifacts}/reference-mobile.png`, `${artifacts}/engine-mobile.png`, `${artifacts}/diff-mobile.png`);
  assert.ok(mobileMetrics.changedRatio < 0.12, `Umbral visual mobile superado: ${mobileMetrics.changedRatio}`);
  for (const selector of ['h1', '.hero-grid', '.hero-visual', '.feature-grid']) {
    const delta = geometry[selector].delta;
    assert.ok(Math.abs(delta.x) < 2 && Math.abs(delta.y) < 2 && Math.abs(delta.width) < 2 && Math.abs(delta.height) < 2, `Geometría fuera de tolerancia: ${selector} ${JSON.stringify(delta)}`);
  }
  await mobileReference.close();

  const report = { generatedAt: new Date().toISOString(), initial, interactions, mobile, desktopMetrics, mobileMetrics, geometry, rendererErrors };
  await writeFile(`${artifacts}/metrics.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ desktop: desktopMetrics, mobile: mobileMetrics, interactions, geometry }, null, 2));
  assert.equal(initial.logs.filter((entry) => entry.type === 'error').length, 0, 'sin errores del documento');
  assert.deepEqual(rendererErrors.filter((message) => message.includes('404')), [], 'sin recursos 404');
  console.log('E2E CDP: todas las interacciones y capturas se completaron.');
} finally {
  await renderer?.close();
  await reference?.close();
  server.kill('SIGTERM');
}
