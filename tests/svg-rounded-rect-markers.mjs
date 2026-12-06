import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 200, height = 120, dpr = Number(process.env.DPR) || 1;
const marker = `<defs><marker id="rounded-marker" viewBox="0 0 8 8" markerWidth="8" markerHeight="8" refX="4" refY="4" markerUnits="userSpaceOnUse" orient="auto"><rect width="8" height="8" fill="#00c853"/></marker></defs>`;
const style = `fill="none" stroke="none" marker-mid="url(#rounded-marker)"`;
const referenceMarkup = `<svg viewBox="0 0 ${width} ${height}" style="position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:white">${marker}<path d="M54 25H126A24 16 0 0 1 150 41V69A24 16 0 0 1 126 85H54A24 16 0 0 1 30 69V41A24 16 0 0 1 54 25Z" ${style}/></svg>`;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actualData = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const create = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    const svg = create('svg', { viewBox: `0 0 ${width} ${height}` });
    svg.setAttribute('style', `position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:white`);
    const defs = create('defs');
    const marker = create('marker', { id: 'rounded-marker', viewBox: '0 0 8 8', markerWidth: 8, markerHeight: 8,
      refX: 4, refY: 4, markerUnits: 'userSpaceOnUse', orient: 'auto' });
    marker.appendChild(create('rect', { width: 8, height: 8, fill: '#00c853' }));
    defs.appendChild(marker); svg.appendChild(defs);
    svg.appendChild(create('rect', { x: 30, y: 25, width: 120, height: 60, rx: 24, ry: 16,
      fill: 'none', stroke: 'none', 'marker-mid': 'url(#rounded-marker)' }));
    doc.body.appendChild(svg);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { width, height });
  const actual = PNG.sync.read(Buffer.from(actualData.split(',')[1], 'base64'));

  const referencePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await referencePage.goto('about:blank');
  await referencePage.evaluate((html) => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = html;
  }, referenceMarkup);
  const reference = PNG.sync.read(await referencePage.screenshot({ clip: { x: 0, y: 0, width, height } }));
  const actualViewport = new PNG({ width: reference.width, height: reference.height });
  PNG.bitblt(actual, actualViewport, 0, 0, reference.width, reference.height, 0, 0);
  const differences = pixelmatch(reference.data, actualViewport.data, null, reference.width, reference.height, { threshold: 0.12 });
  let markerPixels = 0;
  for (let offset = 0; offset < actualViewport.data.length; offset += 4) {
    if (actualViewport.data[offset] < 100 && actualViewport.data[offset + 1] > 150 && actualViewport.data[offset + 2] < 100) markerPixels++;
  }
  const pass = differences <= 220 * dpr * dpr && markerPixels >= 300 * dpr * dpr;
  console.log(`${pass ? 'PASS' : 'FAIL'} rounded SVG rect markers match an equivalent rounded path across the viewport at DPR ${dpr} (${differences} differing pixels; ${markerPixels} marker pixels)`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
