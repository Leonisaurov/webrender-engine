import { createServer } from 'node:http';
import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 460, height = 90;
const filterSvg = `<svg xmlns="http://www.w3.org/2000/svg"><filter id="external-gray"><feColorMatrix type="saturate" values="0"/></filter><clipPath id="external-circle" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath><mask id="external-half" mask-type="alpha" maskUnits="objectBoundingBox" maskContentUnits="objectBoundingBox"><rect x="0" y="0" width=".5" height="1" fill="#808080"/></mask></svg>`;
const resourceServer = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.end(filterSvg);
});
await new Promise(resolve => resourceServer.listen(0, '127.0.0.1', resolve));
const address = resourceServer.address();
const externalBase = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.evaluate(({ externalBase }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.setAttribute('style', 'margin:0;background:white');
    doc.body.setAttribute('style', 'margin:0;background:white');
    const sheet = window.__auroraParseCSS(
      '.external-relative { filter: url("filters.svg#external-gray"); } #external-clip-target.external-clip { clip-path: url("filters.svg#external-circle"); } .external-svg-target { clip-path: url("filters.svg#external-circle"); } .external-mask { mask-image: url("filters.svg#external-half"); mask-mode: alpha; mask-repeat: no-repeat; } .external-svg-mask { mask-image: url("filters.svg#external-half"); mask-mode: luminance; } .external-svg-filter { filter: grayscale(1); }', `${externalBase}/css/theme.css`);
    engine.styleSheets.push(sheet);
    engine.styleSheets.push(window.__auroraParseCSS(
      '.external-clip { clip-path: url("missing.svg#missing"); }', `${externalBase}/override/late.css`));
    engine.styleSheets.push(window.__auroraParseCSS(
      '.external-backdrop { backdrop-filter: url("filters.svg#external-gray"); }', `${externalBase}/css/theme.css`));
    const makeTarget = (left, filter, className = '') => {
      const target = doc.createElement('div');
      target.className = className;
      target.style.cssText = `position:fixed;left:${left}px;top:20px;width:32px;height:32px;background:red;${filter}`;
      doc.body.appendChild(target);
    };
    makeTarget(20, `filter:url("${externalBase}/absolute.svg#external-gray")`);
    makeTarget(80, '', 'external-relative');
    const backdropHost = doc.createElement('div');
    backdropHost.style.cssText = 'position:fixed;left:140px;top:20px;width:32px;height:32px';
    const underlay = doc.createElement('div'); underlay.style.cssText = 'position:absolute;inset:0;background:red';
    const backdrop = doc.createElement('div'); backdrop.className = 'external-backdrop';
    backdrop.style.cssText = 'position:absolute;inset:0';
    backdropHost.append(underlay, backdrop); doc.body.appendChild(backdropHost);
    const clipped = doc.createElement('div');
    clipped.id = 'external-clip-target'; clipped.className = 'external-clip';
    clipped.style.cssText = 'position:fixed;left:200px;top:20px;width:32px;height:32px;background:blue';
    doc.body.appendChild(clipped);
    const masked = doc.createElement('div');
    masked.className = 'external-mask';
    masked.style.cssText = 'position:fixed;left:240px;top:20px;width:32px;height:32px;background:red';
    doc.body.appendChild(masked);
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('style', 'position:fixed;left:280px;top:20px;width:32px;height:32px');
    const svgRect = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
    svgRect.setAttribute('class', 'external-svg-target');
    svgRect.setAttribute('width', '32'); svgRect.setAttribute('height', '32');
    svgRect.setAttribute('fill', 'blue'); svg.appendChild(svgRect); doc.body.appendChild(svg);
    const maskedSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    maskedSvg.setAttribute('viewBox', '0 0 32 32');
    maskedSvg.setAttribute('style', 'position:fixed;left:320px;top:20px;width:32px;height:32px');
    const maskedGroup = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    maskedGroup.setAttribute('class', 'external-svg-mask');
    const maskedRect = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
    maskedRect.setAttribute('width', '32'); maskedRect.setAttribute('height', '32');
    maskedRect.setAttribute('fill', 'red'); maskedGroup.appendChild(maskedRect);
    maskedSvg.appendChild(maskedGroup); doc.body.appendChild(maskedSvg);
    const localMaskedSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    localMaskedSvg.setAttribute('viewBox', '0 0 32 32');
    localMaskedSvg.setAttribute('style', 'position:fixed;left:360px;top:20px;width:32px;height:32px');
    const defs = doc.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const localMask = doc.createElementNS('http://www.w3.org/2000/svg', 'mask');
    localMask.setAttribute('id', 'local-svg-half'); localMask.setAttribute('mask-type', 'alpha');
    localMask.setAttribute('maskUnits', 'objectBoundingBox'); localMask.setAttribute('maskContentUnits', 'objectBoundingBox');
    const localMaskRect = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
    localMaskRect.setAttribute('width', '.5'); localMaskRect.setAttribute('height', '1');
    localMaskRect.setAttribute('fill', 'white'); localMask.appendChild(localMaskRect); defs.appendChild(localMask);
    const localGroup = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    localGroup.setAttribute('mask', 'url(#local-svg-half)');
    const localRect = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
    localRect.setAttribute('width', '32'); localRect.setAttribute('height', '32'); localRect.setAttribute('fill', 'green');
    localGroup.appendChild(localRect); localMaskedSvg.append(defs, localGroup); doc.body.appendChild(localMaskedSvg);
    const filteredSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    filteredSvg.setAttribute('viewBox', '0 0 32 32');
    filteredSvg.setAttribute('style', 'position:fixed;left:400px;top:20px;width:32px;height:32px');
    const filteredGroup = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    filteredGroup.setAttribute('class', 'external-svg-filter');
    const filteredRect = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
    filteredRect.setAttribute('width', '32'); filteredRect.setAttribute('height', '32');
    filteredRect.setAttribute('fill', 'red'); filteredGroup.appendChild(filteredRect);
    filteredSvg.appendChild(filteredGroup); doc.body.appendChild(filteredSvg);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
  }, { externalBase });

  await page.waitForFunction(() => {
    const engine = window.__ENGINE__, dpr = engine.dpr ?? 1;
    const first = engine.ctx2d.getImageData(Math.round(36 * dpr), Math.round(36 * dpr), 1, 1).data;
    const second = engine.ctx2d.getImageData(Math.round(96 * dpr), Math.round(36 * dpr), 1, 1).data;
    const third = engine.ctx2d.getImageData(Math.round(156 * dpr), Math.round(36 * dpr), 1, 1).data;
    const clipCenter = engine.ctx2d.getImageData(Math.round(216 * dpr), Math.round(36 * dpr), 1, 1).data;
    const clipCorner = engine.ctx2d.getImageData(Math.round(202 * dpr), Math.round(22 * dpr), 1, 1).data;
    const maskInside = engine.ctx2d.getImageData(Math.round(244 * dpr), Math.round(36 * dpr), 1, 1).data;
    const maskOutside = engine.ctx2d.getImageData(Math.round(268 * dpr), Math.round(36 * dpr), 1, 1).data;
    const svgClipCenter = engine.ctx2d.getImageData(Math.round(296 * dpr), Math.round(36 * dpr), 1, 1).data;
    const svgClipCorner = engine.ctx2d.getImageData(Math.round(282 * dpr), Math.round(22 * dpr), 1, 1).data;
    const svgMaskInside = engine.ctx2d.getImageData(Math.round(324 * dpr), Math.round(36 * dpr), 1, 1).data;
    const svgMaskOutside = engine.ctx2d.getImageData(Math.round(348 * dpr), Math.round(36 * dpr), 1, 1).data;
    const localSvgMaskInside = engine.ctx2d.getImageData(Math.round(364 * dpr), Math.round(36 * dpr), 1, 1).data;
    const localSvgMaskOutside = engine.ctx2d.getImageData(Math.round(388 * dpr), Math.round(36 * dpr), 1, 1).data;
    const svgFilterPixel = engine.ctx2d.getImageData(Math.round(416 * dpr), Math.round(36 * dpr), 1, 1).data;
    return first[0] === first[1] && first[1] === first[2] && first[0] > 45 &&
      second[0] === second[1] && second[1] === second[2] && second[0] > 45 &&
      third[0] === third[1] && third[1] === third[2] && third[0] > 45 &&
      clipCenter[2] > 245 && clipCenter[0] < 10 && clipCenter[1] < 10 &&
      clipCorner[0] > 245 && clipCorner[1] > 245 && clipCorner[2] > 245 &&
      maskInside[0] > 245 && maskInside[1] < 10 && maskInside[2] < 10 &&
      maskOutside[0] > 245 && maskOutside[1] > 245 && maskOutside[2] > 245 &&
      svgClipCenter[2] > 245 && svgClipCenter[0] < 10 && svgClipCenter[1] < 10 &&
      svgClipCorner[0] > 245 && svgClipCorner[1] > 245 && svgClipCorner[2] > 245 &&
      svgMaskInside[0] > 245 && svgMaskInside[1] > 100 && svgMaskInside[1] < 160 &&
      svgMaskInside[2] > 100 && svgMaskInside[2] < 160 &&
      svgMaskOutside[0] > 245 && svgMaskOutside[1] > 245 && svgMaskOutside[2] > 245 &&
      localSvgMaskInside[1] > 100 && localSvgMaskInside[0] < 10 && localSvgMaskInside[2] < 10 &&
      localSvgMaskOutside[0] > 245 && localSvgMaskOutside[1] > 245 && localSvgMaskOutside[2] > 245 &&
      Math.abs(svgFilterPixel[0] - svgFilterPixel[1]) < 2 && Math.abs(svgFilterPixel[1] - svgFilterPixel[2]) < 2 &&
      svgFilterPixel[0] > 45 && svgFilterPixel[0] < 65;
  }, null, { timeout: 15000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, dpr = engine.dpr ?? 1;
    const sample = x => [...engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(36 * dpr), 1, 1).data];
    const target = engine.document.getElementById('external-clip-target');
    const svgRect = engine.document.querySelector('.external-svg-target');
    return {
      filters: [sample(36), sample(96), sample(156)],
      clipCenter: sample(216),
      clipCorner: [...engine.ctx2d.getImageData(Math.round(202 * dpr), Math.round(22 * dpr), 1, 1).data],
      maskInside: sample(244),
      maskOutside: sample(268),
      svgClipCenter: sample(296),
      svgClipCorner: [...engine.ctx2d.getImageData(Math.round(282 * dpr), Math.round(22 * dpr), 1, 1).data],
      svgMaskInside: sample(324),
      svgMaskOutside: sample(348),
      localSvgMaskInside: sample(364),
      localSvgMaskOutside: sample(388),
      svgFilterPixel: sample(416),
      hitInside: engine.document.elementFromPoint(216, 36) === target,
      hitOutside: engine.document.elementFromPoint(202, 22) === target,
      svgHitInside: engine.document.elementFromPoint(296, 36) === svgRect,
      svgHitOutside: engine.document.elementFromPoint(282, 22) === svgRect,
    };
  });

  const reference = await browser.newPage({ viewport: { width, height } });
  await reference.goto('about:blank');
  await reference.evaluate(markup => {
    document.open(); document.write(markup); document.close();
  }, `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}</style><svg style="position:fixed;left:-1000px;top:0;width:1px;height:1px"><defs><filter id="native-gray"><feColorMatrix type="saturate" values="0"/></filter><clipPath id="native-circle" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath><mask id="native-half" mask-type="alpha" maskUnits="objectBoundingBox" maskContentUnits="objectBoundingBox"><rect x="0" y="0" width=".5" height="1" fill="#808080"/></mask></defs></svg><div style="position:fixed;left:20px;top:20px;width:32px;height:32px;background:red;filter:url(#native-gray)"></div><div style="position:fixed;left:80px;top:20px;width:32px;height:32px;background:red;filter:url(#native-gray)"></div><div style="position:fixed;left:140px;top:20px;width:32px;height:32px"><div style="position:absolute;inset:0;background:red"></div><div style="position:absolute;inset:0;backdrop-filter:url(#native-gray)"></div></div><div style="position:fixed;left:200px;top:20px;width:32px;height:32px;background:blue;clip-path:url(#native-circle)"></div><div style="position:fixed;left:240px;top:20px;width:32px;height:32px;background:red;mask-image:url(#native-half);mask-mode:alpha;mask-repeat:no-repeat"></div><svg viewBox="0 0 32 32" style="position:fixed;left:280px;top:20px;width:32px;height:32px"><rect width="32" height="32" fill="blue" clip-path="url(#native-circle)"></rect></svg><svg viewBox="0 0 32 32" style="position:fixed;left:320px;top:20px;width:32px;height:32px"><g style="mask-mode:luminance" mask="url(#native-half)"><rect width="32" height="32" fill="red"></rect></g></svg><svg viewBox="0 0 32 32" style="position:fixed;left:360px;top:20px;width:32px;height:32px"><defs><mask id="native-local-half" mask-type="alpha" maskUnits="objectBoundingBox" maskContentUnits="objectBoundingBox"><rect width=".5" height="1" fill="white"></rect></mask></defs><g mask="url(#native-local-half)"><rect width="32" height="32" fill="green"></rect></g></svg><svg viewBox="0 0 32 32" style="position:fixed;left:400px;top:20px;width:32px;height:32px"><g style="filter:grayscale(1)"><rect width="32" height="32" fill="red"></rect></g></svg>`);
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const pixel = x => [...nativeImage.data.slice((36 * nativeImage.width + x) * 4, (36 * nativeImage.width + x) * 4 + 4)];
  const native = {
    filters: [pixel(36), pixel(96), pixel(156)], clipCenter: pixel(216),
    clipCorner: [...nativeImage.data.slice((22 * nativeImage.width + 202) * 4, (22 * nativeImage.width + 202) * 4 + 4)],
    maskInside: pixel(244), maskOutside: pixel(268),
    svgClipCenter: pixel(296),
    svgClipCorner: [...nativeImage.data.slice((22 * nativeImage.width + 282) * 4, (22 * nativeImage.width + 282) * 4 + 4)],
    svgMaskInside: pixel(324), svgMaskOutside: pixel(348),
    localSvgMaskInside: pixel(364), localSvgMaskOutside: pixel(388),
    svgFilterPixel: pixel(416),
  };
  const actualPixels = [...actual.filters, actual.clipCenter, actual.clipCorner, actual.maskInside, actual.maskOutside, actual.svgClipCenter, actual.svgClipCorner, actual.svgMaskInside, actual.svgMaskOutside, actual.localSvgMaskInside, actual.localSvgMaskOutside, actual.svgFilterPixel];
  const nativePixels = [...native.filters, native.clipCenter, native.clipCorner, native.maskInside, native.maskOutside, native.svgClipCenter, native.svgClipCorner, native.svgMaskInside, native.svgMaskOutside, native.localSvgMaskInside, native.localSvgMaskOutside, native.svgFilterPixel];
  const pixelMatches = actualPixels.every((sample, index) => {
    const expected = nativePixels[index];
    return sample.every((channel, channelIndex) => Math.abs(channel - expected[channelIndex]) <= 1);
  });
  const pass = pixelMatches && actual.hitInside && !actual.hitOutside && actual.svgHitInside && !actual.svgHitOutside;
  console.log(`${pass ? 'PASS' : 'FAIL'} filtros, backdrop-filter, clip-path y mask-image resuelven recursos SVG externos, también en SVG inline; coinciden pintura y hit-testing — ${JSON.stringify({ actual, native })}`);
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise(resolve => resourceServer.close(resolve));
}
