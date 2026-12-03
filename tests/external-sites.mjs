// Prueba de páginas reales famosas: carga cada página en el motor y en
// Chromium de referencia, mide errores de consola, sanity de geometría y
// diferencia de píxeles. Informe: tests/comparisons/external-sites.json
import pw from './cdp.mjs';
import { mkdirSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import pixelmatch from 'pixelmatch';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SITES = process.env.SITES
  ? process.env.SITES.split(',')
  : ['example', 'cern', 'hn', 'wiki'];
const VW = 1440, VH = 900; // la interfaz del motor usa 1440x900 por defecto

mkdirSync('tests/comparisons', { recursive: true });

async function withPage(browser, fn, viewport = { width: VW, height: VH }) {
  const page = await browser.newPage({ viewport });
  try { return await fn(page); } finally { await page.close(); }
}

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const report = [];

for (const site of SITES) {
  const entry = { site, engine: {}, ref: {} };
  const refCaptures = [];
  const engineCaptures = [];
  const outPrefix = `tests/comparisons/ext-${site}`;
  for (const name of readdirSync('tests/comparisons')) {
    if (name.startsWith(`ext-${site}-`) && name.includes('-scroll-') && name.endsWith('.png')) {
      unlinkSync(`tests/comparisons/${name}`);
    }
  }

  // ---- referencia Chromium, con cobertura de scroll completa ----
  entry.ref = await withPage(browser, async (page) => {
    await page.goto(`${BASE}/target-sites/${site}.html`, { waitUntil: 'load', timeout: 60000 });
    await page.evaluate(() => document.fonts?.ready);
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}html{scroll-behavior:auto!important}' });
    const info = await page.evaluate(() => ({
      docH: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
      docW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    }));
    const maxY = Math.max(0, info.docH - VH);
    const step = Math.max(180, Math.floor(VH * 0.8));
    const positions = [0];
    for (let y = step; y < maxY; y += step) positions.push(y);
    if (maxY > 0 && positions.at(-1) !== maxY) positions.push(maxY);
    for (const y of positions) {
      await page.evaluate(scrollY => window.scrollTo(0, scrollY), y);
      await page.waitForTimeout(45);
      refCaptures.push({ y: await page.evaluate(() => Math.round(window.scrollY)), buffer: await page.screenshot() });
    }
    writeFileSync(`${outPrefix}-ref.png`, refCaptures[0].buffer);
    return { url: `${BASE}/target-sites/${site}.html`, ...info, checkpoints: positions.length, maxScrollY: maxY };
  });

  // ---- motor ----
  entry.engine = await withPage(browser, async (page) => {
    const errors = [];
    page.on('console', (m) => { if (m.type === 'error') errors.push(m.text.slice(0, 160)); });
    await page.goto(`${BASE}/?doc=/target-sites/${site}.html&vw=${VW}&vh=${VH}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const ok = await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 20000 })
      .then(() => true).catch(() => false);
    if (!ok) {
      const loadErr = await page.evaluate(() => window.__ENGINE__?.loadError ?? null).catch(() => null);
      return { ready: false, loadError: String(loadErr).slice(0, 200), errors: errors.slice(0, 8) };
    }
    await page.evaluate(({ width, height }) => window.__auroraSetViewport(width, height), { width: VW, height: VH });
    // esperar a que las imágenes remotas terminen (cache del ResourceLoader)
    await page.waitForFunction(() => {
      const E = window.__ENGINE__;
      return !E.resources || E.resources.pendingImages.size === 0;
    }, null, { timeout: 12000 }).catch(() => {});
    await page.waitForTimeout(700);
    const info = await page.evaluate(() => {
      const E = window.__ENGINE__;
      const docH = E.documentHeight;
      let boxes = 0, visibleBoxes = 0, texts = 0, links = 0, imgs = 0, tables = 0, h1 = 0;
      const walk = (n) => {
        if (n.nodeType === 1) {
          boxes++;
          if (n._primaryBox && (n._primaryBox.width > 0 || n._primaryBox.height > 0)) visibleBoxes++;
          const t = n.tagName;
          if (t === 'a') links++;
          if (t === 'img') imgs++;
          if (t === 'table') tables++;
          if (t === 'h1') h1++;
          for (const c of n.childNodes) walk(c);
        } else if (n.nodeType === 3) texts++;
      };
      walk(E.document.documentElement);
      return { docH, boxes, visibleBoxes, texts, links, imgs, tables, h1, rootW: E.rootBox?.width, docW: E.documentWidth };
    });
    const maxY = Math.max(0, info.docH - VH);
    const refMaxY = entry.ref.maxScrollY;
    const positions = refCaptures.map((capture, i) => ({
      refY: capture.y,
      engineY: i === refCaptures.length - 1 ? maxY : Math.min(capture.y, maxY),
    }));
    for (const position of positions) {
      await page.evaluate(scrollY => {
        const E = window.__ENGINE__;
        E.setRootScroll(0, scrollY);
        E.requestPaint();
      }, position.engineY);
      await page.waitForTimeout(45);
      const dataUrl = await page.evaluate(() => window.__ENGINE__.canvas.toDataURL('image/png'));
      engineCaptures.push({ ...position, buffer: Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64') });
    }
    writeFileSync(`${outPrefix}-engine.png`, engineCaptures[0].buffer);
    return { ready: true, ...info, maxScrollY: maxY, consoleErrors: errors.length, errorSample: errors.slice(0, 5) };
  }, { width: VW + 420, height: VH + 120 });

  // ---- diferencias por todos los viewports capturados ----
  const { PNG } = await import('pngjs');
  const stateDiffs = [];
  let totalBad = 0, totalPixels = 0;
  const worst = [];
  for (let i = 0; i < engineCaptures.length; i++) {
    const ref = PNG.sync.read(refCaptures[Math.min(i, refCaptures.length - 1)].buffer);
    const engine = PNG.sync.read(engineCaptures[i].buffer);
    const W = Math.min(ref.width, engine.width), H = Math.min(ref.height, engine.height);
    const diff = new PNG({ width: W, height: H });
    const refPixels = normalize(ref, W, H);
    const enginePixels = normalize(engine, W, H);
    const bad = pixelmatch(refPixels.data, enginePixels.data, diff.data, W, H, { threshold: 0.12 });
    const pixels = W * H;
    const score = Math.round((bad / pixels) * 10000) / 100;
    totalBad += bad; totalPixels += pixels;
    stateDiffs.push({ refY: refCaptures[Math.min(i, refCaptures.length - 1)].y, engineY: engineCaptures[i].engineY, diffPct: score });
    worst.push({ score, refY: stateDiffs.at(-1).refY, engineY: stateDiffs.at(-1).engineY, ref: refCaptures[Math.min(i, refCaptures.length - 1)].buffer, engine: engineCaptures[i].buffer, diff: PNG.sync.write(diff) });
    worst.sort((a, b) => b.score - a.score);
    if (worst.length > 3) worst.pop();
  }
  entry.viewportDiffPct = stateDiffs[0]?.diffPct ?? null;
  entry.diffPct = totalPixels ? Math.round((totalBad / totalPixels) * 10000) / 100 : null;
  entry.comparedViewports = stateDiffs.length;
  entry.scrollDiffs = stateDiffs;
  for (const capture of worst) {
    writeFileSync(`${outPrefix}-reference-scroll-y${capture.refY}.png`, capture.ref);
    writeFileSync(`${outPrefix}-engine-scroll-y${capture.engineY}.png`, capture.engine);
    writeFileSync(`${outPrefix}-diff-scroll-y${capture.engineY}.png`, capture.diff);
  }

  console.log(JSON.stringify(entry));
  report.push(entry);
}

writeFileSync('tests/comparisons/external-sites.json', JSON.stringify(report, null, 1));
await browser.close();
console.log('informe: tests/comparisons/external-sites.json');

function normalize(png, width, height) {
  if (png.width === width && png.height === height) return png;
  const out = new PNG({ width, height });
  PNG.bitblt(png, out, 0, 0, Math.min(width, png.width), Math.min(height, png.height), 0, 0);
  return out;
}
