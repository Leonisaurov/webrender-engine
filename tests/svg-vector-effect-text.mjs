import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const viewport = { width: 360, height: 200 };
const markup = `<svg viewBox="0 0 360 160" style="position:fixed;left:0;top:0;width:360px;height:160px;background:white">
  <g transform="translate(14 12) scale(2)">
    <text x="0" y="24" font-family="Arial,sans-serif" font-size="20" fill="none" stroke="#e03131" stroke-width="3" vector-effect="non-scaling-stroke">Scaled</text>
  </g>
  <g transform="translate(14 74) scale(.7)">
    <text x="0" y="24" font-family="Arial,sans-serif" font-size="20" fill="none" stroke="#1864ab" stroke-width="3" stroke-dasharray="5 3" style="vector-effect:non-scaling-stroke">Dashed</text>
  </g>
  <g transform="translate(170 100) rotate(-12) scale(1.3)">
    <text x="0" y="20" font-family="Arial,sans-serif" font-size="18" fill="none" stroke="#7048e8" stroke-width="2" vector-effect="non-scaling-stroke">Rotated</text>
  </g>
</svg>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineResult = await enginePage.evaluate(({ html, width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    doc.body.innerHTML = html;
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { html: markup, ...viewport });
  const enginePng = PNG.sync.read(Buffer.from(engineResult.split(',')[1], 'base64'));

  const referencePage = await browser.newPage({ viewport, deviceScaleFactor: dpr });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(html => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = html;
  }, markup);
  const referencePng = PNG.sync.read(await referencePage.screenshot({ clip: { x: 0, y: 0, ...viewport } }));
  const differences = pixelmatch(referencePng.data, enginePng.data, null, enginePng.width, enginePng.height, { threshold: 0.12 });
  const allowedDifferences = 180 * dpr * dpr;
  const pass = differences <= allowedDifferences;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG text non-scaling strokes match Chromium under enlarged, reduced and rotated transforms at DPR ${dpr} (${differences} differing pixels)`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
