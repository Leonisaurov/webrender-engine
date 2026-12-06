import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 320, height: 400 };
const markup = `<svg viewBox="0 0 320 400" style="position:fixed;left:0;top:0;width:320px;height:400px;background:white">
  <defs><path id="text-path-straight" d="M12 228 L300 228" pathLength="144"/><path id="text-path-curve" d="M12 380 C75 320 228 320 300 380"/><path id="text-path-transformed" d="M0 0 C35 -18 90 18 132 0" transform="translate(25 280) scale(1.8 .8)"/></defs>
  <text x="12" y="34" fill="#212529" font-family="Arial,sans-serif" font-size="20">Before <tspan fill="#e03131" font-size="26" font-weight="700">tspan</tspan> after</text>
  <text x="12" y="78" fill="#212529" font-family="Arial,sans-serif" font-size="19">Move<tspan dx="9" dy="-5" fill="#1864ab" font-size="23">DX</tspan><tspan x="158" y="78" fill="#2b8a3e" font-size="17">Absolute</tspan><tspan dx="7" fill="#7048e8"> end</tspan></text>
  <text x="290" y="102" text-anchor="end" fill="#f08c00" font-family="Arial,sans-serif" font-size="17">Anchored</text>
  <text x="12" y="124" textLength="154" lengthAdjust="spacing" fill="#364fc7" font-family="Arial,sans-serif" font-size="19">Text length</text>
  <text x="12" y="160" textLength="154" lengthAdjust="spacingAndGlyphs" fill="#0b7285" font-family="Arial,sans-serif" font-size="19">Text length</text>
  <text x="12" y="196" rotate="0 0 22 -12" fill="#c2255c" font-family="Arial,sans-serif" font-size="18">Rotate text</text>
  <text text-anchor="start" fill="#c2255c" font-family="Arial,sans-serif" font-size="18"><textPath href="#text-path-straight" startOffset="10">Straight</textPath></text>
  <text text-anchor="middle" fill="#6741d9" font-family="Arial,sans-serif" font-size="16"><textPath href="#text-path-curve" startOffset="50%">Curve</textPath></text>
  <text fill="#e8590c" font-family="Arial,sans-serif" font-size="15"><textPath href="#text-path-transformed">Mapped path</textPath></text>
</svg>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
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

  const referencePage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(html => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = html;
  }, markup);
  const referencePng = PNG.sync.read(await referencePage.screenshot({ clip: { x: 0, y: 0, ...viewport } }));
  const differences = pixelmatch(referencePng.data, enginePng.data, null, viewport.width, viewport.height, { threshold: 0.12 });
  const allowedDifferences = 400;
  const pass = differences <= allowedDifferences;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG text and textPath render styled spans, offsets and path curves against Chromium (${differences} differing pixels)`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
