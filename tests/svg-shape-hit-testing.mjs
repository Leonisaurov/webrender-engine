import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 460, height: 240 };
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await enginePage.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 200 120');
    svg.style.cssText = 'position:fixed;left:100px;top:100px;width:100px;height:60px';
    const shape = (tag, attrs, style = '') => {
      const el = doc.createElementNS(svg.namespaceURI, tag);
      for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
      if (style) el.setAttribute('style', style);
      return el;
    };
    engine.styleSheets.push(window.__auroraParseCSS('.svg-hit-hidden{visibility:hidden;pointer-events:all}.svg-hit-display-none{display:none}.svg-hit-no-events{pointer-events:none}'));
    const defs = doc.createElementNS(svg.namespaceURI, 'defs');
    const clipPath = doc.createElementNS(svg.namespaceURI, 'clipPath');
    clipPath.setAttribute('id', 'svg-shape-clip');
    clipPath.appendChild(shape('rect', { x: 0, y: 100, width: 100, height: 20 }));
    defs.appendChild(clipPath);
    svg.appendChild(defs);
    svg.appendChild(shape('rect', { id: 'svg-hit-background', width: 200, height: 120, fill: '#ffc107' }));
    const transformed = doc.createElementNS(svg.namespaceURI, 'g');
    transformed.setAttribute('style', 'transform:translate(20px, 0px)');
    transformed.appendChild(shape('rect', { id: 'svg-hit-rect', width: 120, height: 120, fill: '#e03131' }));
    svg.appendChild(transformed);
    svg.appendChild(shape('circle', { id: 'svg-hit-circle', cx: 120, cy: 60, r: 45, fill: '#1864ab' }));
    svg.appendChild(shape('rect', { id: 'svg-hole-under', x: 160, width: 40, height: 120, fill: '#2f9e44' }));
    svg.appendChild(shape('path', { id: 'svg-hit-path', d: 'M160 5 H200 V115 H160 Z M175 25 H185 V95 H175 Z', fill: '#7048e8', 'fill-rule': 'evenodd' }));
    svg.appendChild(shape('rect', { id: 'svg-pointer-none', width: 200, height: 120, fill: '#111', 'pointer-events': 'none' }));
    svg.appendChild(shape('rect', { id: 'svg-pointer-all-hidden', width: 10, height: 120, fill: '#111', class: 'svg-hit-hidden' }));
    const clippedGroup = doc.createElementNS(svg.namespaceURI, 'g');
    clippedGroup.setAttribute('style', 'clip-path:url(#svg-shape-clip)');
    clippedGroup.appendChild(shape('rect', { id: 'svg-hit-clipped-group', x: 0, y: 100, width: 200, height: 20, fill: '#0ca678' }));
    svg.appendChild(clippedGroup);
    svg.appendChild(shape('line', { id: 'svg-hit-stroke', x1: 10, y1: 10, x2: 190, y2: 10, fill: 'none', stroke: '#0b7285', 'stroke-width': 6, 'pointer-events': 'stroke' }));
    svg.appendChild(shape('circle', { id: 'svg-hit-unpainted-fill', cx: 30, cy: 110, r: 8, fill: 'none', 'pointer-events': 'fill' }));
    svg.appendChild(shape('rect', { id: 'svg-hit-display-none', width: 200, height: 120, fill: '#111', class: 'svg-hit-display-none' }));
    const noEventsGroup = doc.createElementNS(svg.namespaceURI, 'g');
    noEventsGroup.setAttribute('class', 'svg-hit-no-events');
    noEventsGroup.appendChild(shape('rect', { id: 'svg-hit-inherited-none', x: 100, y: 100, width: 100, height: 20, fill: '#111' }));
    svg.appendChild(noEventsGroup);
    doc.body.appendChild(svg);

    const addGeometryBoxCase = (id, left, clipPath, attrs, style = '') => {
      const underlay = doc.createElement('div');
      underlay.id = `svg-${id}-underlay`;
      underlay.style.cssText = `position:fixed;left:${left}px;top:100px;width:100px;height:50px;z-index:0;background:#132a13`;
      const target = doc.createElementNS(svg.namespaceURI, 'svg');
      target.setAttribute('viewBox', '0 0 100 50');
      target.style.cssText = `position:fixed;left:${left}px;top:100px;width:100px;height:50px;z-index:1;clip-path:${clipPath}`;
      target.appendChild(shape('rect', { id: `svg-${id}-hit`, ...attrs }, style));
      doc.body.append(underlay, target);
    };
    addGeometryBoxCase('fill-box', 220, 'inset(0 50% 0 0) fill-box', { x: 10, y: 5, width: 80, height: 40, fill: '#e03131' });
    addGeometryBoxCase('stroke-box', 330, 'inset(0 50% 0 0) stroke-box',
      { x: 10, y: 5, width: 80, height: 40, fill: 'none', stroke: '#c92a2a', 'stroke-width': 10 });
    const alignmentUnderlay = doc.createElement('div');
    alignmentUnderlay.id = 'svg-align-underlay';
    alignmentUnderlay.style.cssText = 'position:fixed;left:0;top:20px;width:100px;height:50px;z-index:0;background:#132a13';
    const alignmentSvg = doc.createElementNS(svg.namespaceURI, 'svg');
    alignmentSvg.setAttribute('viewBox', '0 0 100 100'); alignmentSvg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    alignmentSvg.style.cssText = 'position:fixed;left:0;top:20px;width:100px;height:50px;z-index:1';
    alignmentSvg.appendChild(shape('rect', { id: 'svg-align-shape', width: 100, height: 100, fill: '#4263eb' }));
    doc.body.append(alignmentUnderlay, alignmentSvg);
    const basicClipSvg = doc.createElementNS(svg.namespaceURI, 'svg');
    basicClipSvg.id = 'svg-basic-clip-root'; basicClipSvg.setAttribute('viewBox', '0 0 100 60');
    basicClipSvg.style.cssText = 'position:fixed;left:100px;top:170px;width:100px;height:60px';
    basicClipSvg.appendChild(shape('rect', { id: 'svg-basic-clip-hit', x: 30, y: 10, width: 40, height: 40, fill: '#7048e8' }, 'clip-path:circle(25%) fill-box'));
    const strokeClipSvg = doc.createElementNS(svg.namespaceURI, 'svg');
    strokeClipSvg.setAttribute('viewBox', '0 0 100 60');
    strokeClipSvg.style.cssText = 'position:fixed;left:220px;top:170px;width:100px;height:60px';
    strokeClipSvg.appendChild(shape('rect', { id: 'svg-stroke-clip-hit', x: 30, y: 10, width: 40, height: 40, fill: 'none', stroke: '#0b7285', 'stroke-width': 8 }, 'clip-path:circle(50%) stroke-box'));
    const viewBoxClipSvg = doc.createElementNS(svg.namespaceURI, 'svg');
    viewBoxClipSvg.id = 'svg-view-box-clip-root'; viewBoxClipSvg.setAttribute('viewBox', '0 0 100 60');
    viewBoxClipSvg.style.cssText = 'position:fixed;left:330px;top:170px;width:100px;height:60px';
    const viewBoxClipGroup = doc.createElementNS(svg.namespaceURI, 'g');
    viewBoxClipGroup.setAttribute('transform', 'translate(10 0)');
    viewBoxClipGroup.setAttribute('style', 'clip-path:circle(25%) view-box');
    viewBoxClipGroup.appendChild(shape('rect', { id: 'svg-view-box-clip-hit', x: 30, y: 10, width: 40, height: 40, fill: '#f08c00' }));
    viewBoxClipSvg.appendChild(viewBoxClipGroup);
    doc.body.append(basicClipSvg, strokeClipSvg, viewBoxClipSvg);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const hit = (x, y) => engine.scriptRuntime.evalScript(`document.elementFromPoint(${x},${y})?.id ?? null`);
    const points = [[110, 130], [160, 130], [183, 112], [190, 130], [102, 130], [135, 130], [125, 155], [175, 155], [120, 105], [120, 108], [115, 155], [250, 125], [290, 125], [347, 105], [393, 105], [10, 40], [60, 40], [150, 200], [131, 181], [247, 200], [395, 200], [398, 212], [370, 180]];
    const hits = points.map(([x, y]) => hit(x, y));
    const stacks = [[160, 130], [190, 130]].map(([x, y]) => engine.scriptRuntime.evalScript(`document.elementsFromPoint(${x},${y}).map(el=>el.id||el.tagName).join(',')`));
    const dpr = engine.dpr ?? 1;
    const pixels = [[250, 125], [290, 125], [347, 105], [393, 105], [10, 40], [60, 40], [150, 200], [131, 181], [247, 200], [395, 200], [398, 212], [370, 180]].map(([x, y]) =>
      Array.from(engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data));
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(['fill-box','stroke-box','view-box','inset(0) fill-box','circle(50%) stroke-box'].map(value=>CSS.supports('clip-path',value)))`));
    return { hits, stacks, pixels, supports };
  });

  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  const markup = `<!doctype html><style>html,body{margin:0;width:${viewport.width}px;height:${viewport.height}px;background:white}.svg-hit-hidden{visibility:hidden;pointer-events:all}.svg-hit-display-none{display:none}.svg-hit-no-events{pointer-events:none}</style><svg viewBox="0 0 200 120" style="position:fixed;left:100px;top:100px;width:100px;height:60px"><defs><clipPath id="svg-shape-clip"><rect x="0" y="100" width="100" height="20"/></clipPath></defs><rect id="svg-hit-background" width="200" height="120" fill="#ffc107"/><g style="transform:translate(20px,0)"><rect id="svg-hit-rect" width="120" height="120" fill="#e03131"/></g><circle id="svg-hit-circle" cx="120" cy="60" r="45" fill="#1864ab"/><rect id="svg-hole-under" x="160" width="40" height="120" fill="#2f9e44"/><path id="svg-hit-path" d="M160 5 H200 V115 H160 Z M175 25 H185 V95 H175 Z" fill="#7048e8" fill-rule="evenodd"/><rect id="svg-pointer-none" width="200" height="120" fill="#111" pointer-events="none"/><rect id="svg-pointer-all-hidden" class="svg-hit-hidden" width="10" height="120" fill="#111"/><g style="clip-path:url(#svg-shape-clip)"><rect id="svg-hit-clipped-group" x="0" y="100" width="200" height="20" fill="#0ca678"/></g><line id="svg-hit-stroke" x1="10" y1="10" x2="190" y2="10" fill="none" stroke="#0b7285" stroke-width="6" pointer-events="stroke"/><circle id="svg-hit-unpainted-fill" cx="30" cy="110" r="8" fill="none" pointer-events="fill"/><rect id="svg-hit-display-none" class="svg-hit-display-none" width="200" height="120" fill="#111"/><g class="svg-hit-no-events"><rect id="svg-hit-inherited-none" x="100" y="100" width="100" height="20" fill="#111"/></g></svg>`;
  const geometryMarkup = `<div id="svg-fill-box-underlay" style="position:fixed;left:220px;top:100px;width:100px;height:50px;z-index:0;background:#132a13"></div><svg viewBox="0 0 100 50" style="position:fixed;left:220px;top:100px;width:100px;height:50px;z-index:1;clip-path:inset(0 50% 0 0) fill-box"><rect id="svg-fill-box-hit" x="10" y="5" width="80" height="40" fill="#e03131"/></svg><div id="svg-stroke-box-underlay" style="position:fixed;left:330px;top:100px;width:100px;height:50px;z-index:0;background:#132a13"></div><svg viewBox="0 0 100 50" style="position:fixed;left:330px;top:100px;width:100px;height:50px;z-index:1;clip-path:inset(0 50% 0 0) stroke-box"><rect id="svg-stroke-box-hit" x="10" y="5" width="80" height="40" fill="none" stroke="#c92a2a" stroke-width="10"/></svg><div id="svg-align-underlay" style="position:fixed;left:0;top:20px;width:100px;height:50px;z-index:0;background:#132a13"></div><svg viewBox="0 0 100 100" preserveAspectRatio="xMinYMin meet" style="position:fixed;left:0;top:20px;width:100px;height:50px;z-index:1"><rect id="svg-align-shape" width="100" height="100" fill="#4263eb"/></svg>`;
  const basicClipMarkup = `<svg id="svg-basic-clip-root" viewBox="0 0 100 60" style="position:fixed;left:100px;top:170px;width:100px;height:60px"><rect id="svg-basic-clip-hit" x="30" y="10" width="40" height="40" fill="#7048e8" style="clip-path:circle(25%) fill-box"/></svg><svg viewBox="0 0 100 60" style="position:fixed;left:220px;top:170px;width:100px;height:60px"><rect id="svg-stroke-clip-hit" x="30" y="10" width="40" height="40" fill="none" stroke="#0b7285" stroke-width="8" style="clip-path:circle(50%) stroke-box"/></svg><svg id="svg-view-box-clip-root" viewBox="0 0 100 60" style="position:fixed;left:330px;top:170px;width:100px;height:60px"><g transform="translate(10 0)" style="clip-path:circle(25%) view-box"><rect id="svg-view-box-clip-hit" x="30" y="10" width="40" height="40" fill="#f08c00"/></g></svg>`;
  await referencePage.evaluate(([html, extra, basic]) => { document.open(); document.write(html + extra + basic); document.close(); }, [markup, geometryMarkup, basicClipMarkup]);
  const reference = await referencePage.evaluate(() => [[110, 130], [160, 130], [183, 112], [190, 130], [102, 130], [135, 130], [125, 155], [175, 155], [120, 105], [120, 108], [115, 155], [250, 125], [290, 125], [347, 105], [393, 105], [10, 40], [60, 40], [150, 200], [131, 181], [247, 200], [395, 200], [398, 212], [370, 180]]
    .map(([x, y]) => document.elementFromPoint(x, y)?.id ?? null));
  const referenceStacks = await referencePage.evaluate(() => [[160, 130], [190, 130]]
    .map(([x, y]) => document.elementsFromPoint(x, y).map(el => el.id || el.tagName).join(',')));
  const expected = ['svg-hit-rect', 'svg-hit-circle', 'svg-hit-path', 'svg-hole-under', 'svg-pointer-all-hidden', 'svg-hit-rect', 'svg-hit-clipped-group', 'svg-hit-background', 'svg-hit-stroke', 'svg-hit-rect', 'svg-hit-unpainted-fill', 'svg-fill-box-hit', 'svg-fill-box-underlay', 'svg-stroke-box-hit', 'svg-stroke-box-underlay', 'svg-align-shape', '', 'svg-basic-clip-hit', 'svg-basic-clip-root', 'svg-stroke-clip-hit', 'svg-view-box-clip-hit', 'svg-view-box-clip-hit', 'svg-view-box-clip-root'];
  const nativePng = PNG.sync.read(await referencePage.screenshot());
  const nativePixels = [[250, 125], [290, 125], [347, 105], [393, 105], [10, 40], [60, 40], [150, 200], [131, 181], [247, 200], [395, 200], [398, 212], [370, 180]].map(([x, y]) => {
    const offset = (y * nativePng.width + x) * 4;
    return Array.from(nativePng.data.slice(offset, offset + 4));
  });
  const nativeSupports = await referencePage.evaluate(() => ['fill-box', 'stroke-box', 'view-box', 'inset(0) fill-box', 'circle(50%) stroke-box'].map(value => CSS.supports('clip-path', value)));
  const pass = actual.hits.every((id, index) => id === expected[index] && id === reference[index]);
  const pixelsMatch = actual.pixels.every((pixel, index) => pixel.every((channel, channelIndex) => channel === nativePixels[index][channelIndex]));
  const supportsMatch = actual.supports.every((supported, index) => supported && nativeSupports[index]);
  console.log(`${pass && pixelsMatch && supportsMatch ? 'PASS' : 'FAIL'} inline SVG hit-testing and clip-path geometry boxes match Chromium`);
  console.log(JSON.stringify({ engine: actual.hits, chromium: reference, expected, engineStacks: actual.stacks, chromiumStacks: referenceStacks,
    enginePixels: actual.pixels, chromiumPixels: nativePixels, engineSupports: actual.supports, chromiumSupports: nativeSupports }));
  if (!pass || !pixelsMatch || !supportsMatch) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
