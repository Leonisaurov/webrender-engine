import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 180, height = 100;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineImage = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    while (engine.document.body.firstChild) engine.document.body.removeChild(engine.document.body.firstChild);
    engine.document.documentElement.setAttribute('style', 'margin:0;background:white');
    engine.document.body.setAttribute('style', 'margin:0;background:white');
    engine.styleSheets.push(window.__auroraParseCSS('.half-opacity { opacity: .5; }'));
    const svg = engine.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 80 80');
    svg.style.cssText = 'position:fixed;left:10px;top:10px;width:80px;height:80px';
    const group = engine.document.createElementNS(svg.namespaceURI, 'g');
    group.setAttribute('class', 'half-opacity');
    const red = engine.document.createElementNS(svg.namespaceURI, 'rect');
    red.setAttribute('x', '10'); red.setAttribute('y', '10');
    red.setAttribute('width', '50'); red.setAttribute('height', '50'); red.setAttribute('fill', 'red');
    const blue = engine.document.createElementNS(svg.namespaceURI, 'rect');
    blue.setAttribute('x', '30'); blue.setAttribute('y', '30');
    blue.setAttribute('width', '40'); blue.setAttribute('height', '40'); blue.setAttribute('fill', 'blue');
    group.append(red, blue); svg.appendChild(group); engine.document.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  });

  const reference = await browser.newPage({ viewport: { width, height } });
  await reference.goto('about:blank');
  await reference.evaluate(({ width, height }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}</style><svg viewBox="0 0 80 80" style="position:fixed;left:10px;top:10px;width:80px;height:80px"><g style="opacity:.5"><rect x="10" y="10" width="50" height="50" fill="red"/><rect x="30" y="30" width="40" height="40" fill="blue"/></g></svg>`);
    document.close();
  }, { width, height });
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const actualImage = PNG.sync.read(Buffer.from(engineImage.split(',')[1], 'base64'));
  const pixel = (image, x, y) => [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
  const actual = pixel(actualImage, 50, 50), native = pixel(nativeImage, 50, 50);
  const pass = actual.every((value, index) => Math.abs(value - native[index]) <= 2);
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG opacity compone los hijos de <g> como un solo grupo — ${JSON.stringify({ actual, native })}`);
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
