import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 120, height = 60;
const externalMarker = new URL('/target/img/svg-external-marker.svg#external-arrow', base).href;
const marker = `<marker id="arrow" viewBox="0 0 10 10" markerWidth="10" markerHeight="10" refX="8" refY="5" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#e8590c"/></marker>`;
const referenceMarkup = `<svg viewBox="0 0 ${width} ${height}" style="position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:white"><defs>${marker}</defs><line x1="20" y1="30" x2="80" y2="30" stroke="#1864ab" stroke-width="2" marker-end="url(#arrow)"/></svg>`;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await enginePage.evaluate(({ externalMarker, width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('style', `position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:white`);
    const line = doc.createElementNS(svg.namespaceURI, 'line');
    for (const [name, value] of Object.entries({ x1: 20, y1: 30, x2: 80, y2: 30, stroke: '#1864ab',
      'stroke-width': 2, 'marker-end': `url(${externalMarker})` })) line.setAttribute(name, String(value));
    svg.appendChild(line); doc.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
  }, { externalMarker, width, height });
  await enginePage.waitForFunction(() => {
    const pixel = window.__ENGINE__.ctx2d.getImageData(75, 30, 1, 1).data;
    return pixel[0] > 180 && pixel[1] < 130 && pixel[2] < 80;
  }, null, { timeout: 10000 });
  const actualData = await enginePage.evaluate(() => window.__ENGINE__.canvas.toDataURL('image/png'));
  const actual = PNG.sync.read(Buffer.from(actualData.split(',')[1], 'base64'));

  const referencePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(html => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = html;
  }, referenceMarkup);
  const reference = PNG.sync.read(await referencePage.screenshot({ clip: { x: 0, y: 0, width, height } }));
  const actualViewport = new PNG({ width, height });
  PNG.bitblt(actual, actualViewport, 0, 0, width, height, 0, 0);
  const differences = pixelmatch(reference.data, actualViewport.data, null, width, height, { threshold: 0.12 });
  const pass = differences <= 180;
  console.log(`${pass ? 'PASS' : 'FAIL'} external SVG marker resources match the equivalent inline marker across the viewport (${differences} differing pixels)`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
