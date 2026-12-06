import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 440, height = 1340, dpr = Number(process.env.DPR) || 1;
const cases = [
  {
    id: 'inherited-linear', x: 10, y: 10,
    gradients: [
      { tag: 'linearGradient', attrs: { id: 'base', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, stops: [['0%', '#ef233c'], ['100%', '#4361ee']] },
      { tag: 'linearGradient', attrs: { id: 'derived', href: '#base', y2: '100%', gradientTransform: 'rotate(25 .5 .5)' } },
    ], fill: 'url(#derived)',
  },
  {
    id: 'linear-transform', x: 220, y: 10,
    gradients: [
      { tag: 'linearGradient', attrs: { id: 'gradient', x1: '0', y1: '.5', x2: '1', y2: '.5', gradientTransform: 'rotate(45 .5 .5)' }, stops: [['0', '#06d6a0'], ['1', '#073b4c']] },
    ], fill: 'url(#gradient)',
  },
  {
    id: 'radial-ellipse', x: 10, y: 130,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient' }, stops: [['0', '#fff'], ['1', '#7209b7']] },
    ], fill: 'url(#gradient)', rectHeight: 80,
  },
  {
    id: 'radial-focal-transform', x: 220, y: 130,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'base', cx: '50%', cy: '50%', r: '55%', fx: '25%', fy: '30%', fr: '8%', gradientTransform: 'translate(.05 .1) scale(.9 .8)' }, stops: [['0', '#fff'], ['1', '#f72585']] },
      { tag: 'radialGradient', attrs: { id: 'derived', href: '#base', fx: '70%' } },
    ], fill: 'url(#derived)', rectHeight: 80,
  },
  {
    id: 'user-space-linear-percent', x: 10, y: 250,
    gradients: [
      { tag: 'linearGradient', attrs: { id: 'gradient', gradientUnits: 'userSpaceOnUse', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, stops: [['0', '#f72585'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)',
  },
  {
    id: 'user-space-radial-percent', x: 220, y: 250,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', gradientUnits: 'userSpaceOnUse', cx: '50%', cy: '50%', r: '50%' }, stops: [['0', '#fff'], ['1', '#00b4d8']] },
    ], fill: 'url(#gradient)',
  },
  {
    id: 'linear-repeat', x: 10, y: 370,
    gradients: [
      { tag: 'linearGradient', attrs: { id: 'gradient', x1: '0%', y1: '0%', x2: '25%', y2: '0%', spreadMethod: 'repeat', gradientTransform: 'rotate(30 .5 .5)' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)',
  },
  {
    id: 'linear-reflect', x: 220, y: 370,
    gradients: [
      { tag: 'linearGradient', attrs: { id: 'gradient', x1: '0%', y1: '0%', x2: '25%', y2: '0%', spreadMethod: 'reflect' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)',
  },
  {
    id: 'radial-repeat', x: 10, y: 490,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', cx: '50%', cy: '50%', r: '25%', spreadMethod: 'repeat' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectHeight: 80,
  },
  {
    id: 'radial-reflect', x: 220, y: 490,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', cx: '50%', cy: '50%', r: '25%', spreadMethod: 'reflect' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectHeight: 80,
  },
  {
    id: 'user-space-radial-repeat', x: 10, y: 610,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', gradientUnits: 'userSpaceOnUse', cx: '50%', cy: '50%', r: '25%', spreadMethod: 'repeat' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectHeight: 80,
  },
  {
    id: 'user-space-radial-reflect', x: 220, y: 610,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', gradientUnits: 'userSpaceOnUse', cx: '50%', cy: '50%', r: '25%', spreadMethod: 'reflect', gradientTransform: 'translate(10 5) scale(.8 1.2)' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectHeight: 80,
  },
  {
    id: 'user-space-radial-shared', x: 10, y: 730,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', gradientUnits: 'userSpaceOnUse', cx: '50%', cy: '50%', r: '25%', spreadMethod: 'repeat' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', shapes: [
      { x: 0, y: 0, width: 50, height: 80 }, { x: 50, y: 0, width: 50, height: 80 },
    ],
  },
  {
    id: 'user-space-radial-pad-transform', x: 220, y: 850,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', gradientUnits: 'userSpaceOnUse', cx: '50%', cy: '50%', r: '45%', gradientTransform: 'translate(10 5) scale(.8 1.2)' }, stops: [['0', '#ef233c'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectHeight: 80,
  },
  {
    id: 'projected-linear', x: 10, y: 970,
    gradients: [
      { tag: 'linearGradient', attrs: { id: 'gradient', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, stops: [['0', '#f72585'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectStyle: 'transform-box:fill-box;transform:perspective(180px) rotateY(38deg);transform-origin:center',
  },
  {
    id: 'projected-radial', x: 220, y: 970,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', cx: '50%', cy: '50%', r: '50%' }, stops: [['0', '#f72585'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectStyle: 'transform-box:fill-box;transform:perspective(180px) rotateY(38deg);transform-origin:center',
  },
  {
    id: 'projected-radial-multi-stop', x: 10, y: 1090,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', cx: '50%', cy: '50%', r: '50%' }, stops: [['0', '#f72585'], ['.4', '#00b4d8'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectStyle: 'transform-box:fill-box;transform:perspective(180px) rotateY(38deg);transform-origin:center',
  },
  {
    id: 'projected-radial-focal', x: 220, y: 1090,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', cx: '50%', cy: '50%', r: '65%', fx: '30%', fy: '40%', fr: '10%' }, stops: [['0', '#f72585'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)', rectStyle: 'transform-box:fill-box;transform:perspective(180px) rotateY(38deg);transform-origin:center',
  },
  {
    id: 'projected-radial-multi-stop-preserve3d', x: 10, y: 1210,
    gradients: [
      { tag: 'radialGradient', attrs: { id: 'gradient', cx: '50%', cy: '50%', r: '50%' }, stops: [['0', '#f72585'], ['.4', '#00b4d8'], ['1', '#4361ee']] },
    ], fill: 'url(#gradient)',
    groupStyle: 'perspective:180px;perspective-origin:50% 50%;transform-style:preserve-3d',
    rectStyle: 'transform-box:fill-box;transform-style:preserve-3d;transform:rotateY(38deg);transform-origin:center',
  },
];

const qualified = (test, name, value) => name === 'id' ? `${test.id}-${value}`
  : name === 'href' && value.startsWith('#') ? `#${test.id}-${value.slice(1)}` : value;
const qualifiedFill = test => test.fill.replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${test.id}-${id})`);
const svgShapes = test => test.shapes ?? [{ x: 0, y: 0, width: 100, height: test.rectHeight ?? 100 }];
const svgMarkup = test => `<svg viewBox="0 0 100 100" style="position:fixed;left:${test.x}px;top:${test.y}px;width:200px;height:100px;background:#eee"><defs>${test.gradients.map(gradient => `<${gradient.tag} ${Object.entries(gradient.attrs).map(([name, value]) => `${name}="${qualified(test, name, value)}"`).join(' ')}>${(gradient.stops ?? []).map(([offset, color]) => `<stop offset="${offset}" stop-color="${color}"/>`).join('')}</${gradient.tag}>`).join('')}</defs>${test.groupStyle ? `<g style="${test.groupStyle}">` : ''}${svgShapes(test).map(shape => {
  const tag = shape.tag ?? 'rect';
  const attrs = shape.attrs ?? (tag === 'path' ? { d: shape.d } : { x: shape.x, y: shape.y, width: shape.width, height: shape.height });
  return `<${tag} ${Object.entries({ ...attrs, fill: qualifiedFill(test), ...(test.stroke ? { stroke: qualifiedFill({ ...test, fill: test.stroke }), 'stroke-width': test.strokeWidth ?? 1 } : {}), ...(test.rectStyle ? { style: test.rectStyle } : {}) }).map(([name, value]) => `${name}="${value}"`).join(' ')}/>`;
}).join('')}${test.groupStyle ? '</g>' : ''}</svg>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const imageData = await enginePage.evaluate(({ width, height, cases }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    const qualified = (test, name, value) => name === 'id' ? `${test.id}-${value}`
      : name === 'href' && value.startsWith('#') ? `#${test.id}-${value.slice(1)}` : value;
    const qualifiedFill = test => test.fill.replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${test.id}-${id})`);
    const svgShapes = test => test.shapes ?? [{ x: 0, y: 0, width: 100, height: test.rectHeight ?? 100 }];
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const create = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    for (const test of cases) {
      const svg = create('svg', { viewBox: '0 0 100 100' });
      svg.style.cssText = `position:fixed;left:${test.x}px;top:${test.y}px;width:200px;height:100px;background:#eee`;
      const defs = create('defs');
      for (const gradient of test.gradients) {
        const attrs = Object.fromEntries(Object.entries(gradient.attrs).map(([name, value]) => [name, qualified(test, name, value)]));
        const node = create(gradient.tag, attrs);
        for (const [offset, color] of gradient.stops ?? []) node.appendChild(create('stop', { offset, 'stop-color': color }));
        defs.appendChild(node);
      }
      svg.appendChild(defs);
      const graphics = test.groupStyle ? create('g') : svg;
      if (test.groupStyle) { graphics.setAttribute('style', test.groupStyle); svg.appendChild(graphics); }
      for (const shape of svgShapes(test)) graphics.appendChild(create(shape.tag ?? 'rect', {
        ...(shape.attrs ?? (shape.tag === 'path' ? { d: shape.d } : { x: shape.x, y: shape.y, width: shape.width, height: shape.height })),
        fill: qualifiedFill(test),
        ...(test.stroke ? { stroke: qualifiedFill({ ...test, fill: test.stroke }), 'stroke-width': test.strokeWidth ?? 1 } : {}),
        ...(test.rectStyle ? { style: test.rectStyle } : {}),
      }));
      doc.body.appendChild(svg);
    }
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { width, height, cases });

  const nativePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await nativePage.goto('about:blank');
  await nativePage.evaluate(markup => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = markup;
  }, cases.map(svgMarkup).join(''));
  const engineImage = PNG.sync.read(Buffer.from(imageData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await nativePage.screenshot());
  const diff = engineImage.width === nativeImage.width && engineImage.height === nativeImage.height
    ? pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.1 })
    : Infinity;
  const diffPercent = +(100 * diff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const caseDiffs = cases.map(test => {
    const x = test.x * dpr, y = test.y * dpr, regionWidth = 200 * dpr, regionHeight = 100 * dpr;
    const region = image => {
      const data = Buffer.alloc(regionWidth * regionHeight * 4);
      for (let row = 0; row < regionHeight; row++) {
        const from = ((y + row) * image.width + x) * 4;
        image.data.copy(data, row * regionWidth * 4, from, from + regionWidth * 4);
      }
      return data;
    };
    const nativeRegion = region(nativeImage), engineRegion = region(engineImage);
    const regionDiff = pixelmatch(nativeRegion, engineRegion, null, regionWidth, regionHeight, { threshold: 0.1 });
    // Chromium flattens a direct SVG leaf transform into its 2D CTM, while an
    // active preserve-3d group keeps the full projective silhouette.
    const commonNative = Buffer.from(nativeRegion), commonEngine = Buffer.from(engineRegion);
    const commonMask = new Uint8Array(regionWidth * regionHeight);
    let commonPixels = 0, geometryMismatchPixels = 0;
    const nativeBounds = { left: regionWidth, top: regionHeight, right: 0, bottom: 0 };
    const engineBounds = { left: regionWidth, top: regionHeight, right: 0, bottom: 0 };
    for (let offset = 0; offset < nativeRegion.length; offset += 4) {
      const pixel = offset / 4, column = pixel % regionWidth, row = Math.floor(pixel / regionWidth);
      const nativePainted = Math.abs(nativeRegion[offset] - 238) + Math.abs(nativeRegion[offset + 1] - 238) + Math.abs(nativeRegion[offset + 2] - 238) > 12;
      const enginePainted = Math.abs(engineRegion[offset] - 238) + Math.abs(engineRegion[offset + 1] - 238) + Math.abs(engineRegion[offset + 2] - 238) > 12;
      if (nativePainted) {
        nativeBounds.left = Math.min(nativeBounds.left, column); nativeBounds.top = Math.min(nativeBounds.top, row);
        nativeBounds.right = Math.max(nativeBounds.right, column + 1); nativeBounds.bottom = Math.max(nativeBounds.bottom, row + 1);
      }
      if (enginePainted) {
        engineBounds.left = Math.min(engineBounds.left, column); engineBounds.top = Math.min(engineBounds.top, row);
        engineBounds.right = Math.max(engineBounds.right, column + 1); engineBounds.bottom = Math.max(engineBounds.bottom, row + 1);
      }
      if (nativePainted && enginePainted) { commonPixels++; commonMask[offset / 4] = 1; }
      else if (nativePainted !== enginePainted) geometryMismatchPixels++;
      if (!(nativePainted && enginePainted)) {
        commonNative[offset] = commonEngine[offset] = 238;
        commonNative[offset + 1] = commonEngine[offset + 1] = 238;
        commonNative[offset + 2] = commonEngine[offset + 2] = 238;
        commonNative[offset + 3] = commonEngine[offset + 3] = 255;
      }
    }
    const colorDiff = pixelmatch(commonNative, commonEngine, null, regionWidth, regionHeight, { threshold: 0.1 });
    const interiorNative = Buffer.from(commonNative), interiorEngine = Buffer.from(commonEngine);
    const erosion = Math.max(1, Math.round(4 * dpr));
    let interiorPixels = 0;
    for (let row = erosion; row < regionHeight - erosion; row++) for (let column = erosion; column < regionWidth - erosion; column++) {
      let interior = true;
      for (let dy = -erosion; interior && dy <= erosion; dy++) for (let dx = -erosion; dx <= erosion; dx++) {
        if (!commonMask[(row + dy) * regionWidth + column + dx]) { interior = false; break; }
      }
      if (interior) { interiorPixels++; continue; }
      const offset = (row * regionWidth + column) * 4;
      for (const data of [interiorNative, interiorEngine]) {
        data[offset] = data[offset + 1] = data[offset + 2] = 238; data[offset + 3] = 255;
      }
    }
    const interiorDiff = pixelmatch(interiorNative, interiorEngine, null, regionWidth, regionHeight, { threshold: 0.1 });
    return { id: test.id, diffPercent: +(100 * regionDiff / (regionWidth * regionHeight)).toFixed(3),
      overlapColorDiffPercent: commonPixels ? +(100 * colorDiff / commonPixels).toFixed(3) : 0,
      interiorColorDiffPercent: interiorPixels ? +(100 * interiorDiff / interiorPixels).toFixed(3) : 0,
      nativeBounds: { left: nativeBounds.left / dpr, top: nativeBounds.top / dpr,
        width: (nativeBounds.right - nativeBounds.left) / dpr, height: (nativeBounds.bottom - nativeBounds.top) / dpr },
      engineBounds: { left: engineBounds.left / dpr, top: engineBounds.top / dpr,
        width: (engineBounds.right - engineBounds.left) / dpr, height: (engineBounds.bottom - engineBounds.top) / dpr },
      geometryMismatchPercent: +(100 * geometryMismatchPixels / (regionWidth * regionHeight)).toFixed(3) };
  });
  const directProjectedIds = ['projected-linear', 'projected-radial', 'projected-radial-multi-stop', 'projected-radial-focal'];
  const projectedIds = [...directProjectedIds, 'projected-radial-multi-stop-preserve3d'];
  const directProjectedCases = caseDiffs.filter(test => directProjectedIds.includes(test.id));
  const pass = caseDiffs.filter(test => !projectedIds.includes(test.id)).every(test => test.diffPercent < 0.75) &&
    directProjectedCases.every(test => test.diffPercent < 0.75 && test.geometryMismatchPercent < 0.5) &&
    caseDiffs.find(test => test.id === 'projected-linear')?.overlapColorDiffPercent < 0.75 &&
    caseDiffs.find(test => test.id === 'projected-radial')?.overlapColorDiffPercent < 1.25 &&
    caseDiffs.find(test => test.id === 'projected-radial-multi-stop')?.interiorColorDiffPercent < 1.25 &&
    caseDiffs.find(test => test.id === 'projected-radial-focal')?.overlapColorDiffPercent < 1.25 &&
    caseDiffs.find(test => test.id === 'projected-radial-multi-stop-preserve3d')?.overlapColorDiffPercent < 1.25;
  const directGeometryDifference = Math.max(...directProjectedCases.map(test => test.geometryMismatchPercent));
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG direct 3D linear/radial fields and preserve-3d gradient colors match Chromium at DPR ${dpr} (whole-page diff ${diffPercent}%, direct-transform geometry mismatch ${directGeometryDifference}%)`);
  console.log(JSON.stringify(caseDiffs));
  const preserve3d = caseDiffs.find(test => test.id === 'projected-radial-multi-stop-preserve3d');
  console.log(`KNOWN GAP preserve-3d radial geometry mismatch: ${preserve3d?.geometryMismatchPercent ?? 'n/a'}%`);
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
