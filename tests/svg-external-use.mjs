import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 200, height = 200;
const externalUrl = new URL('/target/img/svg-use-shapes.svg', base).href;
const markup = `<svg viewBox="0 0 140 70" style="position:fixed;left:10px;top:10px;width:140px;height:70px;background:white"><use href="${externalUrl}#external-use-group" x="0" y="0"/><use href="${externalUrl}#external-use-symbol" x="55" y="5" width="40" height="40"/></svg>`;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await enginePage.evaluate(({ url, width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 140 70');
    svg.setAttribute('style', 'position:fixed;left:10px;top:10px;width:140px;height:70px;background:white');
    const group = doc.createElementNS(svg.namespaceURI, 'use');
    group.setAttribute('href', `${url}#external-use-group`);
    group.setAttribute('x', '0'); group.setAttribute('y', '0');
    const symbol = doc.createElementNS(svg.namespaceURI, 'use');
    symbol.setAttribute('href', `${url}#external-use-symbol`);
    symbol.setAttribute('x', '55'); symbol.setAttribute('y', '5');
    symbol.setAttribute('width', '40'); symbol.setAttribute('height', '40');
    svg.append(group, symbol); doc.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
  }, { url: externalUrl, width, height });
  await enginePage.waitForFunction(() => {
    const image = window.__ENGINE__.ctx2d.getImageData(25, 25, 1, 1).data;
    return image[0] > 100 && image[1] < 180 && image[2] < 220;
  }, null, { timeout: 10000 });
  const updatedEngineUrl = await enginePage.evaluate(() => window.__ENGINE__.canvas.toDataURL('image/png'));
  const finalEnginePng = PNG.sync.read(Buffer.from(updatedEngineUrl.split(',')[1], 'base64'));

  const referencePage = await browser.newPage({ viewport: { width, height } });
  await referencePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await referencePage.evaluate(({ html, width, height }) => {
    document.open();
    document.write(`<!doctype html><html><head><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}</style></head><body>${html}</body></html>`);
    document.close();
  }, { html: markup, width, height });
  await referencePage.waitForTimeout(250);
  const referencePng = PNG.sync.read(await referencePage.screenshot({ clip: { x: 0, y: 0, width, height } }));
  const differences = pixelmatch(referencePng.data, finalEnginePng.data, null, width, height, { threshold: 0.12 });
  const allowedDifferences = 180;
  const pass = differences <= allowedDifferences;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG <use> loads external groups, symbols and their gradients (${differences} differing pixels)`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
