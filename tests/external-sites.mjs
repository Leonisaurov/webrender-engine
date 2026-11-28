// Prueba de páginas reales famosas: carga cada página en el motor y en
// Chromium de referencia, mide errores de consola, sanity de geometría y
// diferencia de píxeles. Informe: tests/comparisons/external-sites.json
import pw from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const BASE = 'http://localhost:3000';
const SITES = process.env.SITES
  ? process.env.SITES.split(',')
  : ['example', 'cern', 'hn', 'wiki'];
const VW = 1440, VH = 900; // la interfaz del motor usa 1440x900 por defecto

mkdirSync('tests/comparisons', { recursive: true });

async function withPage(browser, fn) {
  const page = await browser.newPage({ viewport: { width: VW, height: VH } });
  try { return await fn(page); } finally { await page.close(); }
}

const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const report = [];

for (const site of SITES) {
  const entry = { site, engine: {}, ref: {} };

  // ---- motor ----
  entry.engine = await withPage(browser, async (page) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
    await page.goto(`${BASE}/?doc=/target-sites/${site}.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const ok = await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 20000 })
      .then(() => true).catch(() => false);
    if (!ok) {
      const loadErr = await page.evaluate(() => window.__ENGINE__?.loadError ?? null).catch(() => null);
      return { ready: false, loadError: String(loadErr).slice(0, 200), errors: errors.slice(0, 8) };
    }
    // esperar a que las imágenes remotas terminen (cache del ResourceLoader)
    await page.waitForFunction(() => {
      const E = window.__ENGINE__;
      return !E.resources || E.resources.pendingImages.size === 0;
    }, null, { timeout: 12000 }).catch(() => {});
    await page.waitForTimeout(700);
    const info = await page.evaluate(() => {
      const E = window.__ENGINE__;
      const docH = E.documentHeight;
      let boxes = 0, texts = 0, links = 0, imgs = 0, tables = 0, h1 = 0;
      const walk = (n) => {
        if (n.nodeType === 1) {
          boxes++;
          const t = n.tagName;
          if (t === 'a') links++;
          if (t === 'img') imgs++;
          if (t === 'table') tables++;
          if (t === 'h1') h1++;
          for (const c of n.children) walk(c);
        } else if (n.nodeType === 3) texts++;
      };
      walk(E.document.documentElement);
      return { docH, boxes, texts, links, imgs, tables, h1, rootW: E.rootBox?.width, docW: E.documentWidth };
    });
    // capturar SOLO el canvas del motor (sin UI), como hace visual-compare
    const dataUrl = await page.evaluate(() => window.__ENGINE__.canvas.toDataURL('image/png'));
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    (await import('node:fs/promises')).writeFile(`tests/comparisons/ext-${site}-engine.png`, Buffer.from(b64, 'base64'));
    return { ready: true, ...info, consoleErrors: errors.length, errorSample: errors.slice(0, 5) };
  });

  // ---- referencia Chromium (mismo HTML servido) ----
  entry.ref = await withPage(browser, async (page) => {
    await page.goto(`${BASE}/target-sites/${site}.html`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `tests/comparisons/ext-${site}-ref.png` });
    return { url: page.url() };
  });

  // ---- diff de píxeles (Node, pngjs) ----
  try {
    const { PNG } = await import('pngjs');
    const { readFile } = await import('node:fs/promises');
    const a = PNG.sync.read(await readFile(`tests/comparisons/ext-${site}-engine.png`));
    const b = PNG.sync.read(await readFile(`tests/comparisons/ext-${site}-ref.png`));
    const W = Math.min(a.width, b.width), H = Math.min(a.height, b.height);
    let bad = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * a.width + x) * 4;
        const j = (y * b.width + x) * 4;
        const d = Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + 1] - b.data[j + 1]) + Math.abs(a.data[i + 2] - b.data[j + 2]);
        if (d > 90) bad++;
      }
    }
    entry.diffPct = Math.round((bad / (W * H)) * 10000) / 100;
  } catch (e) { entry.diffPct = null; entry.diffError = String(e).slice(0, 120); }

  console.log(JSON.stringify(entry));
  report.push(entry);
}

writeFileSync('tests/comparisons/external-sites.json', JSON.stringify(report, null, 1));
await browser.close();
console.log('informe: tests/comparisons/external-sites.json');
