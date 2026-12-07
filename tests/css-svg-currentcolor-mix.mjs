import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 150, height = 70;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const enginePng = await enginePage.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.setAttribute('style', 'margin:0;background:white');
    doc.body.setAttribute('style', 'margin:0;background:white');
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 120 50');
    svg.style.cssText = 'position:fixed;left:15px;top:10px;width:120px;height:50px';
    const first = doc.createElementNS(svg.namespaceURI, 'rect');
    first.setAttribute('width', '60'); first.setAttribute('height', '50');
    first.setAttribute('style', 'color:rgb(20, 70, 220);fill:color-mix(in srgb, currentColor, white)');
    const second = doc.createElementNS(svg.namespaceURI, 'rect');
    second.setAttribute('x', '60'); second.setAttribute('width', '60'); second.setAttribute('height', '50');
    second.setAttribute('style', 'color:rgb(220, 30, 80);stroke-width:12;fill:none;stroke:color-mix(in srgb, currentColor, white)');
    svg.append(first, second);
    doc.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  });

  const referencePage = await browser.newPage({ viewport: { width, height } });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(({ width, height }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}</style><svg viewBox="0 0 120 50" style="position:fixed;left:15px;top:10px;width:120px;height:50px"><rect width="60" height="50" style="color:rgb(20,70,220);fill:color-mix(in srgb,currentColor,white)"/><rect x="60" width="60" height="50" style="color:rgb(220,30,80);stroke-width:12;fill:none;stroke:color-mix(in srgb,currentColor,white)"/></svg>`);
    document.close();
  }, { width, height });
  const native = PNG.sync.read(await referencePage.screenshot());
  const actual = PNG.sync.read(Buffer.from(enginePng.split(',')[1], 'base64'));
  const pixel = (image, x, y) => [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
  const cases = [
    { name: 'fill', x: 45, y: 35 },
    { name: 'stroke', x: 100, y: 13 },
  ].map(test => ({ ...test, engine: pixel(actual, test.x, test.y), chromium: pixel(native, test.x, test.y) }));
  const failures = cases.filter(test => test.engine.some((value, index) => Math.abs(value - test.chromium[index]) > 2));
  console.log(`${failures.length ? 'FAIL' : 'PASS'} SVG fill/stroke color-mix resolves currentColor per element (${JSON.stringify(cases)})`);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
