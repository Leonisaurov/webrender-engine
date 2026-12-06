import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 200, height = 120;
// These points sit inside where each rounded-corner marker would cover the
// rectangle, but away from its one-pixel outline.
const points = [[129, 28], [147, 44], [147, 66], [129, 82], [51, 82], [33, 66], [33, 44], [57, 28]];
const markup = `<svg viewBox="0 0 ${width} ${height}" style="position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:white">
  <defs><marker id="rounded-marker" viewBox="0 0 8 8" markerWidth="8" markerHeight="8" refX="4" refY="4" markerUnits="userSpaceOnUse" orient="auto"><rect width="8" height="8" fill="#00c853"/></marker></defs>
  <rect id="rounded-source" x="30" y="25" width="120" height="60" rx="24" ry="16" fill="none" stroke="#212529" stroke-width="1" marker-mid="url(#rounded-marker)"/>
</svg>`;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await enginePage.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const create = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    const svg = create('svg', { viewBox: '0 0 200 120' });
    svg.setAttribute('style', 'position:fixed;left:0;top:0;width:200px;height:120px;background:white');
    const defs = create('defs');
    const marker = create('marker', { id: 'rounded-marker', viewBox: '0 0 8 8', markerWidth: 8, markerHeight: 8,
      refX: 4, refY: 4, markerUnits: 'userSpaceOnUse', orient: 'auto' });
    marker.appendChild(create('rect', { width: 8, height: 8, fill: '#00c853' }));
    defs.appendChild(marker); svg.appendChild(defs);
    const target = create('rect', { id: 'rounded-source', x: 30, y: 25, width: 120, height: 60,
      rx: 24, ry: 16, fill: 'none', stroke: '#212529', 'stroke-width': 1, 'marker-mid': 'url(#rounded-marker)' });
    svg.appendChild(target); doc.body.appendChild(svg);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const dpr = engine.dpr ?? 1;
    return { computed: target._computedStyle?.get('marker-mid'),
      pixels: [[129, 28], [147, 44], [147, 66], [129, 82], [51, 82], [33, 66], [33, 44], [57, 28]]
        .map(([x, y]) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data)) };
  });

  const referencePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await referencePage.goto('about:blank');
  await referencePage.evaluate((svgMarkup) => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = svgMarkup;
  }, markup);
  const png = PNG.sync.read(await referencePage.screenshot());
  const reference = points.map(([x, y]) => {
    const offset = (y * png.width + x) * 4;
    return Array.from(png.data.slice(offset, offset + 4));
  });
  const close = (a, b) => a.every((channel, index) => Math.abs(channel - b[index]) <= 1);
  const matches = actual.pixels.every((pixel, index) => close(pixel, reference[index]));
  const rectMarkersRemainUnpainted = actual.pixels.every((pixel) => pixel[0] > 245 && pixel[1] > 245 && pixel[2] > 245);
  const pass = matches && rectMarkersRemainUnpainted;
  console.log(`${pass ? 'PASS' : 'FAIL'} rounded SVG rect markers match Chromium's unmarked rect geometry — ${JSON.stringify({ actual, reference })}`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
