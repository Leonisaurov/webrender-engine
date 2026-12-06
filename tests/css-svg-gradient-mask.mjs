import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 360, height = 100;
const markup = `<svg viewBox="0 0 ${width} ${height}" style="position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:white">
  <rect x="10" y="20" width="100" height="60" fill="#2f9e44"/><g style="mask-image:none,linear-gradient(90deg,transparent 0%,transparent 50%,#000 50%,#000 100%);mask-mode:alpha"><rect x="10" y="20" width="100" height="60" fill="#e03131"/></g>
  <rect x="130" y="20" width="100" height="60" fill="#2f9e44"/><g style="mask-image:radial-gradient(circle,transparent 0%,#000 100%);mask-mode:alpha"><rect x="130" y="20" width="100" height="60" fill="#e03131"/></g>
  <rect x="250" y="20" width="100" height="60" fill="#2f9e44"/><g style="mask-image:conic-gradient(from 0deg,transparent 0%,transparent 25%,#000 25%,#000 100%);mask-mode:alpha"><rect x="250" y="20" width="100" height="60" fill="#e03131"/></g>
</svg>`;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actualData = await enginePage.evaluate(({ html, width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    doc.body.innerHTML = html;
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { html: markup, width, height });
  const actual = PNG.sync.read(Buffer.from(actualData.split(',')[1], 'base64'));

  const referencePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(html => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = html;
  }, markup);
  const reference = PNG.sync.read(await referencePage.screenshot({ clip: { x: 0, y: 0, width, height } }));
  const actualViewport = new PNG({ width, height });
  PNG.bitblt(actual, actualViewport, 0, 0, width, height, 0, 0);
  const differences = pixelmatch(reference.data, actualViewport.data, null, width, height, { threshold: 0.12 });
  const samples = await enginePage.evaluate(() => {
    const ctx = window.__ENGINE__.ctx2d;
    return [[35, 50], [85, 50], [180, 50], [132, 50], [325, 25], [275, 75]]
      .map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
  });
  const green = pixel => pixel[1] > pixel[0] * 1.3 && pixel[1] > 80;
  const red = pixel => pixel[0] > pixel[1] * 1.3 && pixel[0] > 80;
  const sampled = green(samples[0]) && red(samples[1]) && green(samples[2]) && red(samples[3]) &&
    green(samples[4]) && red(samples[5]);
  const pass = differences <= 1500 && sampled;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS linear/radial/conic mask-image paints on SVG groups match Chromium across the viewport (${differences} differing pixels; ${JSON.stringify(samples)})`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
