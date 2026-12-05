import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 420, height: 180 };
const cases = [
  { id: 'rect-clip', left: 20, top: 20, width: 100, height: 80,
    clip: 'rect(0 75% 100% 25% round 20px 8px 6px 4px / 12px 4px 10px 2px)', color: '#e03131' },
  { id: 'xywh-clip', left: 150, top: 20, width: 100, height: 80,
    clip: 'xywh(25% 25% 50% 50% round 12px 4px 2px 8px / 8px 2px 6px 4px)', color: '#4263eb' },
  { id: 'rect-auto-clip', left: 280, top: 20, width: 100, height: 80,
    clip: 'rect(auto auto auto auto)', color: '#2f9e44' },
  { id: 'shape-lines-clip', left: 130, top: 105, width: 100, height: 60,
    clip: 'shape(evenodd from 0 0, line by 100% 0, vline to 100%, hline to 0, close, move by 10% 10%, line by 80% 0, line by 0 80%, line by -80% 0, close)', color: '#7950f2' },
  { id: 'shape-curve-clip', left: 270, top: 105, width: 100, height: 60,
    clip: 'shape(from 5% 0%, hline to 95%, curve to 100% 5% with 95% 0% / 100% 2%, vline to 95%, curve to 95% 100% with 100% 100%, hline to 5%, curve to 0% 95% with 0% 100%, smooth to 5% 0% with 0% 0%, close)', color: '#0b7285' },
  { id: 'shape-arc-clip', left: 10, top: 105, width: 100, height: 60,
    clip: 'shape(from 50% 10%, arc to 50% 90% of 40% cw small, arc to 50% 10% of 40% cw small, close)', color: '#f08c00' },
];
const probes = [[50, 60], [30, 60], [45, 21], [26, 21], [200, 60], [160, 60], [188, 42], [176, 41], [300, 40], [60, 135], [20, 135], [180, 135], [120, 135], [320, 135], [271, 106], [395, 135], [375, 135], [60, 135], [12, 135]];
const supportsValues = [
  'rect(0 75% 100% 25%)', 'rect(auto auto auto auto)',
  'rect(0 75% 100% 25% round 8px 4px / 6px 2px)',
  'xywh(25% 25% 50% 50%)', 'xywh(25% 25% 50% 50% round 8px)',
  'shape(from 0 0, hline to 100%, vline to 100%, hline to 0, close)',
  'shape(from 5% 0%, hline to 95%, curve to 100% 5% with 100% 0%, close)',
  'shape(from 50% 10%, arc to 50% 90% of 40% cw small, arc to 50% 10% of 40% cw small, close)',
  'shape(from 0 0, curve to 50% 50% with 10% 0% / 40% 10%, smooth by 20% 0% with 10% 10% from end, close)',
  'shape(from 0 0, arc to 100% 100% of 50% 25% ccw large rotate 15deg, close)',
  'shape(from 0 0)', 'shape(from 0 0, unknown command)',
  'rect(0, 75%, 100%, 25%)', 'rect(0 75% 100%)',
  'xywh(0 0 50%)', 'xywh(0, 0, 50%, 50%)',
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await enginePage.evaluate(({ cases, probes, supportsValues }) => {
    const engine = window.__ENGINE__;
    engine.document.documentElement.setAttribute('style', 'margin:0;background:white');
    engine.document.body.setAttribute('style', 'margin:0;background:white');
    while (engine.document.body.firstChild) engine.document.body.removeChild(engine.document.body.firstChild);
    for (const item of cases) {
      const element = engine.document.createElement('div');
      element.id = item.id;
      element.setAttribute('style', `position:fixed;left:${item.left}px;top:${item.top}px;width:${item.width}px;height:${item.height}px;margin:0;padding:0;border:0;background:${item.color};clip-path:${item.clip}`);
      engine.document.body.appendChild(element);
    }
    const svg = engine.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 60');
    svg.setAttribute('style', 'position:fixed;left:370px;top:105px;width:50px;height:60px');
    const svgRect = engine.document.createElementNS(svg.namespaceURI, 'rect');
    svgRect.id = 'svg-xywh-child';
    svgRect.setAttribute('width', '100'); svgRect.setAttribute('height', '60'); svgRect.setAttribute('fill', '#f08c00');
    svgRect.setAttribute('style', 'clip-path:xywh(25% 25% 50% 50% round 12px 4px 2px 8px / 8px 2px 6px 4px) fill-box');
    const svgShape = engine.document.createElementNS(svg.namespaceURI, 'rect');
    svgShape.id = 'svg-shape-child';
    svgShape.setAttribute('width', '100'); svgShape.setAttribute('height', '60'); svgShape.setAttribute('fill', '#f08c00');
    svgShape.setAttribute('style', 'clip-path:shape(from 40% 40%, line to 60% 40%, line to 60% 60%, line to 40% 60%, close) fill-box');
    svg.appendChild(svgRect); svg.appendChild(svgShape); engine.document.body.appendChild(svg);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const hits = probes.map(([x, y]) => engine.scriptRuntime.evalScript(`document.elementFromPoint(${x},${y})?.id ?? ''`));
    const dpr = engine.dpr || 1;
    const pixels = probes.map(([x, y]) => Array.from(engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data));
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(supportsValues)}.map(value => CSS.supports('clip-path', value)))`));
    return { hits, pixels, supports, canvas: engine.ctx2d.canvas.toDataURL('image/png') };
  }, { cases, probes, supportsValues });

  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  const elementMarkup = cases.map(item =>
    `<div id="${item.id}" style="position:fixed;left:${item.left}px;top:${item.top}px;width:${item.width}px;height:${item.height}px;margin:0;padding:0;border:0;background:${item.color};clip-path:${item.clip}"></div>`).join('');
  const svgMarkup = '<svg viewBox="0 0 100 60" style="position:fixed;left:370px;top:105px;width:50px;height:60px"><rect id="svg-xywh-child" width="100" height="60" fill="#f08c00" style="clip-path:xywh(25% 25% 50% 50% round 12px 4px 2px 8px / 8px 2px 6px 4px) fill-box"/><rect id="svg-shape-child" width="100" height="60" fill="#f08c00" style="clip-path:shape(from 40% 40%, line to 60% 40%, line to 60% 60%, line to 40% 60%, close) fill-box"/></svg>';
  const markup = `<!doctype html><style>html,body{margin:0;width:${viewport.width}px;height:${viewport.height}px;background:white}</style>${elementMarkup}${svgMarkup}`;
  await referencePage.evaluate(markup => { document.open(); document.write(markup); document.close(); }, markup);
  const referenceHits = await referencePage.evaluate(probes => probes.map(([x, y]) => document.elementFromPoint(x, y)?.id ?? ''), probes);
  const nativePng = PNG.sync.read(await referencePage.screenshot());
  const referencePixels = probes.map(([x, y]) => {
    const offset = (y * nativePng.width + x) * 4;
    return Array.from(nativePng.data.slice(offset, offset + 4));
  });
  const nativeSupports = await referencePage.evaluate(values => values.map(value => CSS.supports('clip-path', value)), supportsValues);
  const enginePng = PNG.sync.read(Buffer.from(actual.canvas.split(',')[1], 'base64'));
  const imageDimensionsMatch = enginePng.width === nativePng.width && enginePng.height >= nativePng.height;
  const engineViewportPng = imageDimensionsMatch ? new PNG({ width: nativePng.width, height: nativePng.height }) : null;
  if (engineViewportPng) engineViewportPng.data.set(enginePng.data.subarray(0, engineViewportPng.data.length));
  const viewportPixelDiffs = imageDimensionsMatch
    ? pixelmatch(engineViewportPng.data, nativePng.data, new Uint8Array(nativePng.data.length), nativePng.width, nativePng.height, { threshold: 0.08 }) : Infinity;
  const pixelsMatch = actual.pixels.every((pixel, index) => pixel.every((channel, i) => channel === referencePixels[index][i]));
  const hitsMatch = actual.hits.every((hit, index) => hit === referenceHits[index]);
  const supportsMatch = actual.supports.every((supported, index) => supported === nativeSupports[index]);
  const pass = imageDimensionsMatch && viewportPixelDiffs === 0 && pixelsMatch && hitsMatch && supportsMatch;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS clip-path rect()/xywh()/shape() match Chromium over the ${nativePng.width}×${nativePng.height} viewport (${viewportPixelDiffs} differing pixels), hit-testing and syntax`);
  if (!pass) console.error(JSON.stringify({ actual: { hits: actual.hits, pixels: actual.pixels, supports: actual.supports }, referenceHits, referencePixels,
    nativeSupports, canvasDimensions: [enginePng.width, enginePng.height], referenceDimensions: [nativePng.width, nativePng.height], viewportPixelDiffs }, null, 2));
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
