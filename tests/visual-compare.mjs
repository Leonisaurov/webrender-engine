// Pipeline de comparación visual: página objetivo en Chromium de referencia
// vs el mismo documento renderizado por el motor Aurora (captura del canvas).
// Métricas: píxeles diferentes, error absoluto medio, diferencias por regiones.
import pw from 'playwright-core';
import { writeFileSync, mkdirSync } from 'fs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import path from 'path';
import url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const BASE = 'http://localhost:3000';
const OUT = path.join(__dirname, 'comparisons');

const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'mobile-375', width: 375, height: 812 },
];

mkdirSync(OUT, { recursive: true });
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const results = [];

for (const vp of VIEWPORTS) {
  // ---------- 1) Referencia: navegador convencional ----------
  const refPage = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
  await refPage.goto(`${BASE}/target/index.html?static=1`, { waitUntil: 'networkidle', timeout: 60000 });
  await refPage.evaluate(() => document.fonts.ready);
  await refPage.waitForTimeout(700);
  // congelar animaciones de la referencia también
  await refPage.addStyleTag({ content: '*,*::before,*::after{animation:none !important;transition:none !important;caret-color:transparent !important}' });
  await refPage.waitForTimeout(400);
  // capturar SOLO el área de documento (body) para comparar con el canvas del motor
  const refBuf = await refPage.screenshot({ clip: { x: 0, y: 0, width: vp.width, height: Math.min(vp.height, 900) } });
  writeFileSync(`${OUT}/reference-${vp.name}.png`, refBuf);
  await refPage.close();

  // ---------- 2) Motor: canvas de Aurora ----------
  const engPage = await browser.newPage({ viewport: { width: vp.width + 420, height: vp.height + 120 }, deviceScaleFactor: 1 });
  const logs = [];
  engPage.on('pageerror', e => logs.push('PAGEERROR: ' + e.message.slice(0, 200)));
  await engPage.goto(`${BASE}/?doc=/target/index.html%3Fstatic%3D1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await engPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  // ajustar el viewport del motor si el caso no es el predeterminado
  if (vp.width !== 1440) {
    await engPage.evaluate(({ w, h }) => {
      const canvas = document.querySelector('canvas');
      const engine = window.__ENGINE__;
      engine.setViewport(w, h);
      canvas.width = Math.round(w * engine.dpr);
      canvas.height = Math.round(h * engine.dpr);
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
    }, { w: vp.width, h: vp.height });
    await engPage.waitForTimeout(800);
  }
  // congelar animaciones del motor con el mismo mecanismo del documento
  await engPage.evaluate(() => {
    const e = window.__ENGINE__;
    e.document.body.className = 'static';
    e.invalidate('style');
    e.animationEngine.transitions = [];
    e.animationEngine.anims = [];
  });
  await engPage.waitForTimeout(900);
  const engBuf = await engPage.evaluate(() => window.__ENGINE__.canvas.toDataURL('image/png'));
  writeFileSync(`${OUT}/engine-${vp.name}.png`, Buffer.from(engBuf.split(',')[1], 'base64'));
  const engineErrors = await engPage.evaluate(() =>
    window.__ENGINE__.consoleEntries.filter(c => c.level === 'error').map(c => c.parts.join(' ').slice(0, 150)));
  await engPage.close();

  // ---------- 3) Comparación ----------
  const refImg = PNG.sync.read(refBuf);
  const engImg = PNG.sync.read(Buffer.from(engBuf.split(',')[1], 'base64'));
  // normalizar tamaños
  const W = Math.min(refImg.width, engImg.width);
  const H = Math.min(refImg.height, engImg.height);
  const refNorm = crop(refImg, W, H);
  const engNorm = crop(engImg, W, H);
  const diff = new PNG({ width: W, height: H });
  const diffCount = pixelmatch(refNorm.data, engNorm.data, diff.data, W, H, { threshold: 0.12 });
  const total = W * H;
  // error absoluto medio por canal
  let absSum = 0;
  for (let i = 0; i < refNorm.data.length; i += 4) {
    absSum += Math.abs(refNorm.data[i] - engNorm.data[i]);
    absSum += Math.abs(refNorm.data[i + 1] - engNorm.data[i + 1]);
    absSum += Math.abs(refNorm.data[i + 2] - engNorm.data[i + 2]);
  }
  const mae = absSum / (total * 3);
  // regiones 6x4
  const cols = 6, rows = 4;
  const regions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor(c * W / cols), y0 = Math.floor(r * H / rows);
      const x1 = Math.floor((c + 1) * W / cols), y1 = Math.floor((r + 1) * H / rows);
      let rd = 0, rpx = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * W + x) * 4;
          const d = Math.abs(refNorm.data[i] - engNorm.data[i]) +
                    Math.abs(refNorm.data[i + 1] - engNorm.data[i + 1]) +
                    Math.abs(refNorm.data[i + 2] - engNorm.data[i + 2]);
          if (d > 90) rd++;
          rpx++;
        }
      }
      regions.push({ region: `f${r}c${c}`, box: [x0, y0, x1, y1], diffRatio: +(rd / rpx).toFixed(3) });
    }
  }
  regions.sort((a, b) => b.diffRatio - a.diffRatio);
  writeFileSync(`${OUT}/diff-${vp.name}.png`, PNG.sync.write(diff));
  const entry = {
    viewport: vp.name,
    size: `${W}x${H}`,
    diffPixels: diffCount,
    diffPercent: +((diffCount / total) * 100).toFixed(2),
    meanAbsError: +mae.toFixed(2),
    worstRegions: regions.slice(0, 5),
    engineErrors: engineErrors.slice(0, 5),
    hostErrors: logs.slice(0, 3),
  };
  results.push(entry);
  console.log(`[${vp.name}] diff=${entry.diffPercent}% MAE=${entry.meanAbsError} errores=${engineErrors.length}`);
}

function crop(png, w, h) {
  if (png.width === w && png.height === h) return png;
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(png, out, 0, 0, w, h, 0, 0);
  return out;
}

writeFileSync(`${OUT}/report.json`, JSON.stringify({
  fecha: new Date().toISOString(),
  motor: 'Aurora v1 (parser propio + QuickJS WASM)',
  referencia: 'Chromium (Playwright)',
  threshold: 0.12,
  resultados: results,
}, null, 2));
console.log('informe:', `${OUT}/report.json`);
await browser.close();
