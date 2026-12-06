import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 320, height = 130;
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const create = (doc, tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    const fixture = doc => {
      const svg = create(doc, 'svg', { viewBox: '0 0 320 130' });
      svg.setAttribute('style', 'position:fixed;left:0;top:0;width:320px;height:130px;z-index:2147483647;background:white');
      const defs = create(doc, 'defs');
      const arrow = create(doc, 'marker', { id: 'marker-arrow', viewBox: '0 0 10 10', markerWidth: '10', markerHeight: '10', refX: '10', refY: '5', markerUnits: 'userSpaceOnUse', orient: 'auto' });
      arrow.appendChild(create(doc, 'path', { d: 'M0 0 L10 5 L0 10 Z', fill: 'context-stroke' }));
      const startArrow = create(doc, 'marker', { id: 'marker-start-arrow', viewBox: '0 0 10 10', markerWidth: '10', markerHeight: '10', refX: '10', refY: '5', markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' });
      startArrow.appendChild(create(doc, 'path', { d: 'M0 0 L10 5 L0 10 Z', fill: 'context-stroke' }));
      const square = create(doc, 'marker', { id: 'marker-square', viewBox: '0 0 8 8', markerWidth: '8', markerHeight: '8', refX: '4', refY: '4', markerUnits: 'userSpaceOnUse', orient: 'auto' });
      square.appendChild(create(doc, 'rect', { width: '8', height: '8', fill: '#00c853' }));
      const scaled = create(doc, 'marker', { id: 'marker-scaled', viewBox: '0 0 4 4', markerWidth: '4', markerHeight: '4', refX: '2', refY: '2', orient: '0' });
      scaled.appendChild(create(doc, 'rect', { width: '4', height: '4', fill: '#7b2cbf' }));
      defs.append(arrow, startArrow, square, scaled);
      svg.appendChild(defs);
      svg.appendChild(create(doc, 'line', { x1: '10', y1: '20', x2: '80', y2: '20', stroke: '#e03131', 'stroke-width': '2', 'marker-end': 'url(#marker-arrow)' }));
      svg.appendChild(create(doc, 'line', { x1: '110', y1: '20', x2: '180', y2: '20', stroke: '#1971c2', 'stroke-width': '2', 'marker-start': 'url(#marker-start-arrow)' }));
      svg.appendChild(create(doc, 'polyline', { points: '20,60 50,60 50,90', fill: 'none', stroke: '#212529', 'stroke-width': '2', 'marker-mid': 'url(#marker-square)' }));
      svg.appendChild(create(doc, 'path', { d: 'M20 105 Q40 90 60 105 L90 105', fill: 'none', stroke: '#212529', 'stroke-width': '2', 'marker-mid': 'url(#marker-square)' }));
      svg.appendChild(create(doc, 'line', { x1: '110', y1: '50', x2: '180', y2: '50', stroke: '#495057', 'stroke-width': '4', 'marker-end': 'url(#marker-scaled)' }));
      svg.appendChild(create(doc, 'line', { x1: '210', y1: '25', x2: '260', y2: '25', fill: 'none', stroke: '#1971c2', 'stroke-width': '2', 'marker-end': 'url(#marker-square)', style: 'paint-order:markers stroke' }));
      const group = create(doc, 'g', { style: 'marker:url(#marker-arrow)' });
      const shorthandTarget = create(doc, 'line', { x1: '210', y1: '85', x2: '270', y2: '85', stroke: '#f08c00', 'stroke-width': '2', class: 'marker-shorthand-target' });
      group.appendChild(shorthandTarget); svg.appendChild(group);
      doc.body.appendChild(svg);
      return { svg, shorthandTarget };
    };
    const built = fixture(d);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = (x, y) => [...engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data];
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([CSS.supports('marker-start','none'),CSS.supports('marker-end','url(#marker-arrow)'),CSS.supports('marker','url(#marker-arrow)'),CSS.supports('marker-end','red'),CSS.supports('fill','context-stroke')])`);
    const computed = built.shorthandTarget._computedStyle.get('marker-end');
    const paintOrder = d.querySelectorAll('line').find(line => line.getAttribute('style')?.includes('paint-order'))._computedStyle.get('paint-order');
    return { pixels: [[75, 18], [115, 18], [50, 60], [60, 105], [184, 50], [259, 25], [260, 25], [262, 25], [265, 85]].map(([x, y]) => sample(x, y)), support, computed, paintOrder };
  });

  await page.evaluate(() => {
    const create = (tag, attrs = {}) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    const svg = create('svg', { viewBox: '0 0 320 130' });
    svg.setAttribute('style', 'position:fixed;left:0;top:0;width:320px;height:130px;z-index:2147483647;background:white');
    const defs = create('defs');
    const arrow = create('marker', { id: 'marker-arrow', viewBox: '0 0 10 10', markerWidth: '10', markerHeight: '10', refX: '10', refY: '5', markerUnits: 'userSpaceOnUse', orient: 'auto' });
    arrow.appendChild(create('path', { d: 'M0 0 L10 5 L0 10 Z', fill: 'context-stroke' }));
    const startArrow = create('marker', { id: 'marker-start-arrow', viewBox: '0 0 10 10', markerWidth: '10', markerHeight: '10', refX: '10', refY: '5', markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' });
    startArrow.appendChild(create('path', { d: 'M0 0 L10 5 L0 10 Z', fill: 'context-stroke' }));
    const square = create('marker', { id: 'marker-square', viewBox: '0 0 8 8', markerWidth: '8', markerHeight: '8', refX: '4', refY: '4', markerUnits: 'userSpaceOnUse', orient: 'auto' });
    square.appendChild(create('rect', { width: '8', height: '8', fill: '#00c853' }));
    const scaled = create('marker', { id: 'marker-scaled', viewBox: '0 0 4 4', markerWidth: '4', markerHeight: '4', refX: '2', refY: '2', orient: '0' });
    scaled.appendChild(create('rect', { width: '4', height: '4', fill: '#7b2cbf' }));
    defs.append(arrow, startArrow, square, scaled); svg.appendChild(defs);
    svg.appendChild(create('line', { x1: '10', y1: '20', x2: '80', y2: '20', stroke: '#e03131', 'stroke-width': '2', 'marker-end': 'url(#marker-arrow)' }));
    svg.appendChild(create('line', { x1: '110', y1: '20', x2: '180', y2: '20', stroke: '#1971c2', 'stroke-width': '2', 'marker-start': 'url(#marker-start-arrow)' }));
    svg.appendChild(create('polyline', { points: '20,60 50,60 50,90', fill: 'none', stroke: '#212529', 'stroke-width': '2', 'marker-mid': 'url(#marker-square)' }));
    svg.appendChild(create('path', { d: 'M20 105 Q40 90 60 105 L90 105', fill: 'none', stroke: '#212529', 'stroke-width': '2', 'marker-mid': 'url(#marker-square)' }));
    svg.appendChild(create('line', { x1: '110', y1: '50', x2: '180', y2: '50', stroke: '#495057', 'stroke-width': '4', 'marker-end': 'url(#marker-scaled)' }));
    svg.appendChild(create('line', { x1: '210', y1: '25', x2: '260', y2: '25', fill: 'none', stroke: '#1971c2', 'stroke-width': '2', 'marker-end': 'url(#marker-square)', style: 'paint-order:markers stroke' }));
    const group = create('g', { style: 'marker:url(#marker-arrow)' });
    group.appendChild(create('line', { x1: '210', y1: '85', x2: '270', y2: '85', stroke: '#f08c00', 'stroke-width': '2' })); svg.appendChild(group);
    document.body.appendChild(svg);
  });
  const screenshot = PNG.sync.read(await page.screenshot());
  const nativePixels = [[75, 18], [115, 18], [50, 60], [60, 105], [184, 50], [259, 25], [260, 25], [262, 25], [265, 85]]
    .map(([x, y]) => [...screenshot.data.slice((y * screenshot.width + x) * 4, (y * screenshot.width + x) * 4 + 4)]);
  const matches = actual.pixels.every((pixel, index) => pixel.every((channel, c) => Math.abs(channel - nativePixels[index][c]) <= 1));
  const semantics = actual.pixels[0][0] > 200 && actual.pixels[1][2] > 150 && actual.pixels[2][1] > 150 &&
    actual.pixels[3][1] > 150 && actual.pixels[4][0] > 80 && actual.pixels[4][2] > 100 &&
    actual.pixels[5][2] > 150 && actual.pixels[6][1] > 150 && actual.pixels[7][1] > 150 && actual.pixels[8][0] > 200 &&
    actual.computed === 'url(#marker-arrow)' && actual.support === '[true,true,true,false,true]';
  const pass = matches && semantics;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG markers support start/mid/end, automatic orientation, context-stroke, strokeWidth units, shorthand inheritance and paint-order — ${JSON.stringify({ actual, nativePixels })}`);
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
