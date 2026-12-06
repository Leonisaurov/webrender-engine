import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 140, height = 80;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.setAttribute('style', 'margin:0;background:white');
    doc.body.setAttribute('style', 'margin:0;background:white');
    engine.styleSheets.push(window.__auroraParseCSS(`
      .styled-flood { flood-color: rgb(0, 255, 0); flood-opacity: .5; color-interpolation-filters: sRGB; }
    `));
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('style', 'position:fixed;left:-1000px;top:0;width:1px;height:1px');
    const defs = doc.createElementNS(svg.namespaceURI, 'defs');
    const filter = doc.createElementNS(svg.namespaceURI, 'filter');
    filter.setAttribute('id', 'filter-primitive-style');
    const flood = doc.createElementNS(svg.namespaceURI, 'feFlood');
    flood.setAttribute('class', 'styled-flood'); flood.setAttribute('result', 'paint');
    filter.appendChild(flood); defs.appendChild(filter); svg.appendChild(defs); doc.body.appendChild(svg);
    const target = doc.createElement('div');
    target.style.cssText = 'position:fixed;left:20px;top:20px;width:32px;height:32px;background:red;filter:url(#filter-primitive-style)';
    doc.body.appendChild(target);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = Array.from(engine.ctx2d.getImageData(Math.round(36 * dpr), Math.round(36 * dpr), 1, 1).data);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('flood-color', 'rebeccapurple'),
      CSS.supports('flood-opacity', '.5'),
      CSS.supports('lighting-color', 'white'),
      CSS.supports('color-interpolation-filters', 'sRGB')
    ])`);
    return { pixel, computed: [flood._computedStyle.get('flood-color'), flood._computedStyle.get('flood-opacity'), flood._computedStyle.get('color-interpolation-filters')], support };
  });

  const reference = await browser.newPage({ viewport: { width, height } });
  await reference.goto('about:blank');
  await reference.evaluate(({ width, height }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}.styled-flood{flood-color:rgb(0,255,0);flood-opacity:.5;color-interpolation-filters:sRGB}</style><svg style="position:fixed;left:-1000px;top:0;width:1px;height:1px"><defs><filter id="filter-primitive-style"><feFlood class="styled-flood" result="paint"/></filter></defs></svg><div style="position:fixed;left:20px;top:20px;width:32px;height:32px;background:red;filter:url(#filter-primitive-style)"></div>`);
    document.close();
  }, { width, height });
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const native = [...nativeImage.data.slice((36 * nativeImage.width + 36) * 4, (36 * nativeImage.width + 36) * 4 + 4)];
  const pass = result.support === '[true,true,true,true]' &&
    result.pixel.every((value, index) => Math.abs(value - native[index]) <= 2) &&
    result.pixel[1] > 240 && result.pixel[0] > 115 && result.pixel[0] < 140;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS cascades filter primitive paint properties into SVG filter graphs — ${JSON.stringify({ ...result, native })}`);
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
