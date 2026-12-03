// Auditoría visual de todo el documento. Compara viewports reales en puntos
// de scroll solapados; no usa fullPage porque eso cambia sticky y media queries.
import pw from './cdp.mjs';
import { writeFileSync, mkdirSync, readdirSync, unlinkSync } from 'fs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import path from 'path';
import url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT = process.env.VISUAL_OUT
  ? path.resolve(process.env.VISUAL_OUT)
  : path.join(__dirname, 'comparisons');
const ALL_VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'laptop-1024', width: 1024, height: 768 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'mobile-414', width: 414, height: 896 },
  { name: 'mobile-375', width: 375, height: 812 },
];
const requestedViewport = process.env.VISUAL_VIEWPORT;
const VIEWPORTS = requestedViewport
  ? ALL_VIEWPORTS.filter(viewport => viewport.name === requestedViewport)
  : ALL_VIEWPORTS;
if (requestedViewport && VIEWPORTS.length === 0) {
  throw new Error(`VISUAL_VIEWPORT desconocido: ${requestedViewport}`);
}
const SCROLL_STEP_RATIO = 0.8;

mkdirSync(OUT, { recursive: true });
// Los cinco peores puntos cambian entre iteraciones; quitar los artefactos
// previos evita confundir capturas antiguas con resultados del informe actual.
for (const name of readdirSync(OUT)) {
  if (/^(?:reference|engine|diff)-scroll-(?:desktop|laptop|tablet|mobile)-\d+-y.+\.png$/.test(name)) {
    unlinkSync(path.join(OUT, name));
  }
}
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const results = [];

for (const vp of VIEWPORTS) {
  console.log(`[${vp.name}] cargando referencia…`);
  const refPage = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
  await refPage.goto(`${BASE}/target/index.html?static=1`, { waitUntil: 'networkidle', timeout: 60000 });
  await refPage.evaluate(() => document.fonts.ready);
  await refPage.addStyleTag({ content: '*,*::before,*::after{animation:none !important;transition:none !important;caret-color:transparent !important}html{scroll-behavior:auto !important}' });
  await refPage.waitForTimeout(250);
  const refHeight = await refPage.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
  const refFinalScroll = Math.max(0, refHeight - vp.height);
  const step = Math.max(200, Math.floor(vp.height * SCROLL_STEP_RATIO));
  const refPositions = [0];
  for (let y = step; y < refFinalScroll; y += step) refPositions.push(y);
  if (refFinalScroll > 0 && refPositions.at(-1) !== refFinalScroll) refPositions.push(refFinalScroll);
  const refCaptures = [];
  for (let i = 0; i < refPositions.length; i++) {
    const y = refPositions[i];
    await refPage.evaluate(scrollY => window.scrollTo(0, scrollY), y);
    await refPage.waitForTimeout(60);
    const actualY = await refPage.evaluate(() => Math.round(window.scrollY));
    // Capturar el viewport visible después del scroll. Pasar `clip.y=scrollY`
    // recorta por coordenada de documento en CDP y elimina elementos sticky;
    // el motor se compara contra su canvas visible, no contra ese recorte.
    const buffer = await refPage.screenshot();
    refCaptures.push({ requestedY: y, actualY, buffer });
    if (i === 0) writeFileSync(`${OUT}/reference-${vp.name}.png`, buffer);
    console.log(`[${vp.name}] referencia ${i + 1}/${refPositions.length} y=${y}`);
  }
  await refPage.close();

  console.log(`[${vp.name}] cargando motor…`);
  const engPage = await browser.newPage({ viewport: { width: vp.width + 420, height: vp.height + 120 }, deviceScaleFactor: 1 });
  const hostErrors = [];
  engPage.on('pageerror', e => hostErrors.push('PAGEERROR: ' + e.message.slice(0, 200)));
  await engPage.goto(`${BASE}/?doc=/target/index.html%3Fstatic%3D1&vw=${vp.width}&vh=${vp.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await engPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await engPage.evaluate(({ w, h }) => window.__auroraSetViewport(w, h), { w: vp.width, h: vp.height });
  await engPage.waitForTimeout(600);
  await engPage.evaluate(() => {
    const e = window.__ENGINE__;
    e.showScrollbars = false; // Chromium se lanza con --hide-scrollbars.
    e.document.body.className = 'static';
    // Style recascade normally rediscovers CSS animations. Disable the
    // discovery hooks before recascade, then clear any animation state so
    // both reference and renderer are measured at their settled styles.
    e.animationEngine.syncAnimations = () => {};
    e.animationEngine.detectTransitions = () => {};
    e.invalidate('style');
  });
  await engPage.waitForTimeout(350);
  await engPage.evaluate(() => {
    const e = window.__ENGINE__;
    e.animationEngine.transitions = [];
    e.animationEngine.anims = [];
    e.flushLayout();
    e.requestPaint();
  });
  await engPage.waitForTimeout(80);
  const engineInfo = await engPage.evaluate(() => ({
    height: window.__ENGINE__.documentHeight,
    errors: window.__ENGINE__.consoleEntries.filter(c => c.level === 'error').map(c => c.parts.join(' ').slice(0, 150)),
  }));
  const engFinalScroll = Math.max(0, engineInfo.height - vp.height);
  // Mantener las coordenadas de documento para los puntos intermedios y
  // alinear cada documento con su propio borde inferior en el último punto.
  // Si una página es más alta, se añade un punto de cierre para no dejar su
  // tramo final sin revisar.
  const comparisons = refPositions.map((referenceY, i) => ({
    referenceY,
    engineY: i === refPositions.length - 1 ? engFinalScroll : Math.min(referenceY, engFinalScroll),
    refCapture: refCaptures[i],
  }));
  if (engFinalScroll > refFinalScroll) {
    comparisons.push({
      referenceY: refFinalScroll,
      engineY: engFinalScroll,
      refCapture: refCaptures.at(-1),
    });
  }
  const stateResults = [];
  const worstArtifacts = [];

  for (let i = 0; i < comparisons.length; i++) {
    const { referenceY, engineY, refCapture } = comparisons[i];
    await engPage.evaluate(scrollY => {
      const e = window.__ENGINE__;
      e.setRootScroll(0, scrollY);
      e.requestPaint();
    }, engineY);
    await engPage.waitForTimeout(60);
    const engDataUrl = await engPage.evaluate(() => window.__ENGINE__.canvas.toDataURL('image/png'));
    const engineBuffer = Buffer.from(engDataUrl.split(',')[1], 'base64');
    const refImg = normalize(PNG.sync.read(refCapture.buffer), vp.width, vp.height);
    const engImg = normalize(PNG.sync.read(engineBuffer), vp.width, vp.height);
    const tileDiff = new PNG({ width: vp.width, height: vp.height });
    const diffPixels = pixelmatch(refImg.data, engImg.data, tileDiff.data, vp.width, vp.height, { threshold: 0.12 });
    let absSum = 0;
    for (let p = 0; p < refImg.data.length; p += 4) {
      absSum += Math.abs(refImg.data[p] - engImg.data[p]);
      absSum += Math.abs(refImg.data[p + 1] - engImg.data[p + 1]);
      absSum += Math.abs(refImg.data[p + 2] - engImg.data[p + 2]);
    }
    const state = {
      referenceRequestedScrollY: referenceY,
      referenceScrollY: refCapture.actualY,
      engineRequestedScrollY: engineY,
      engineScrollY: await engPage.evaluate(() => Math.round(window.__ENGINE__.rootScroll.y)),
      diffPixels,
      diffPercent: +((diffPixels / (vp.width * vp.height)) * 100).toFixed(2),
      meanAbsError: +(absSum / (vp.width * vp.height * 3)).toFixed(2),
    };
    stateResults.push(state);
    const diffBuffer = PNG.sync.write(tileDiff);
    if (process.env.VISUAL_SAVE_ALL === '1') {
      const allSuffix = `${vp.name}-${i}-${engineY}`;
      writeFileSync(`${OUT}/reference-scroll-all-${allSuffix}.png`, refCapture.buffer);
      writeFileSync(`${OUT}/engine-scroll-all-${allSuffix}.png`, engineBuffer);
      writeFileSync(`${OUT}/diff-scroll-all-${allSuffix}.png`, diffBuffer);
    }
    if (i === 0) {
      writeFileSync(`${OUT}/engine-${vp.name}.png`, engineBuffer);
      writeFileSync(`${OUT}/diff-${vp.name}.png`, diffBuffer);
    }
    worstArtifacts.push({ y: engineY, score: state.diffPercent, ref: refCapture.buffer, engine: engineBuffer, diff: diffBuffer });
    worstArtifacts.sort((a, b) => b.score - a.score);
    if (worstArtifacts.length > 5) worstArtifacts.pop();
    console.log(`[${vp.name}] comparación ${i + 1}/${comparisons.length} ref=${referenceY} eng=${engineY} diff=${state.diffPercent}%`);
  }
  await engPage.close();

  const comparedPixels = stateResults.length * vp.width * vp.height;
  const totalDiff = stateResults.reduce((n, s) => n + s.diffPixels, 0);
  const entry = {
    viewport: vp.name,
    viewportSize: `${vp.width}x${vp.height}`,
    documentHeights: { reference: refHeight, engine: engineInfo.height, delta: +(engineInfo.height - refHeight).toFixed(2) },
    scrollStep: step,
    checkpoints: stateResults.length,
    comparedViewportPixels: comparedPixels,
    diffPixels: totalDiff,
    diffPercent: +((totalDiff / comparedPixels) * 100).toFixed(2),
    meanAbsError: +(stateResults.reduce((n, s) => n + s.meanAbsError, 0) / stateResults.length).toFixed(2),
    worstScrollPositions: [...stateResults].sort((a, b) => b.diffPercent - a.diffPercent).slice(0, 5),
    scrollResults: stateResults,
    engineErrors: engineInfo.errors.slice(0, 5),
    hostErrors: hostErrors.slice(0, 3),
  };
  results.push(entry);
  for (const item of worstArtifacts) {
    const suffix = `${vp.name}-y${item.y}`;
    writeFileSync(`${OUT}/reference-scroll-${suffix}.png`, item.ref);
    writeFileSync(`${OUT}/engine-scroll-${suffix}.png`, item.engine);
    writeFileSync(`${OUT}/diff-scroll-${suffix}.png`, item.diff);
  }
  console.log(`[${vp.name}] completo: ${entry.checkpoints} scrolls, alto ref/engine ${refHeight}/${engineInfo.height}, diff ${entry.diffPercent}% MAE ${entry.meanAbsError}`);
}

function normalize(png, width, height) {
  if (png.width === width && png.height === height) return png;
  const out = new PNG({ width, height });
  const w = Math.min(width, png.width), h = Math.min(height, png.height);
  PNG.bitblt(png, out, 0, 0, w, h, 0, 0);
  return out;
}

writeFileSync(`${OUT}/report.json`, JSON.stringify({
  fecha: new Date().toISOString(),
  motor: 'Aurora v1 (parser propio + QuickJS WASM)',
  referencia: 'Chromium (Playwright)',
  threshold: 0.12,
  method: `viewport cada ${Math.round(SCROLL_STEP_RATIO * 100)}% del alto, cubriendo el scroll completo`,
  resultados: results,
}, null, 2));
console.log('informe:', `${OUT}/report.json`);
await browser.close();
