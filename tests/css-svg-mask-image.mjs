import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 560, height = 220;
const maskPosition = process.env.MASK_POSITION || 'right 12px bottom 8px';
const opaqueLeft = makeMaskPng(true), opaqueRight = makeMaskPng(false);
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineData = await page.evaluate(async ({ opaqueLeft, opaqueRight, maskPosition }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.setAttribute('style', 'margin:0;background:#fff');
    doc.body.setAttribute('style', 'margin:0;background:#fff');
    const make = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    const makeSvg = (left, id, masked) => {
      const svg = make('svg', { viewBox: '0 0 200 140' });
      svg.style.cssText = `position:fixed;left:${left}px;top:30px;width:220px;height:154px`;
      const group = make('g');
      group.style.cssText = 'perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d';
      const target = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
      target.style.cssText = `transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg)${masked ? `;mask-image:image-set(url("${opaqueLeft}") 1x,url("${opaqueRight}") 2x);mask-mode:alpha;mask-size:50% 50%;mask-repeat:no-repeat;mask-position:${maskPosition}` : ''}`;
      group.appendChild(target); svg.appendChild(group); doc.body.appendChild(svg);
    };
    makeSvg(20, 'mask-image', true); makeSvg(300, 'mask-image-control', false);
    await new Promise(resolve => setTimeout(resolve, 250));
    engine.invalidate('paint'); engine.flushLayout(); engine.paint();
    const positionSupported = JSON.parse(engine.scriptRuntime.evalScript(
      `JSON.stringify(CSS.supports('mask-position',${JSON.stringify(maskPosition)}))`));
    return { image: engine.canvas.toDataURL('image/png'), positionSupported };
  }, { opaqueLeft, opaqueRight, maskPosition });
  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await reference.goto('about:blank');
  const selected = dpr >= 2 ? opaqueRight : opaqueLeft;
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:white}svg{position:fixed;top:30px;width:220px;height:154px}.masked{left:20px}.control{left:300px}.p{perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d}rect.target{transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);fill:#e43f5a}.masked rect.target{mask-image:image-set(url("${opaqueLeft}") 1x,url("${opaqueRight}") 2x);mask-mode:alpha;mask-size:50% 50%;mask-repeat:no-repeat;mask-position:${maskPosition}}</style>
    <svg class="masked" viewBox="0 0 200 140"><g class="p"><rect class="target" x="20" y="20" width="150" height="90"/></g></svg>
    <svg class="control" viewBox="0 0 200 140"><g class="p"><rect class="target" x="20" y="20" width="150" height="90"/></g></svg>`;
  await reference.evaluate(html => { document.open(); document.write(html); document.close(); }, markup);
  await reference.waitForTimeout(80);
  const nativePositionSupported = await reference.evaluate(position => CSS.supports('mask-position', position), maskPosition);
  const engineImage = PNG.sync.read(Buffer.from(engineData.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const count = (image, x0, x1) => {
    let pixels = 0;
    for (let y = Math.round(20 * dpr); y < Math.round(150 * dpr); y++) for (let x = Math.round(x0 * dpr); x < Math.round(x1 * dpr); x++) {
      const offset = (y * image.width + x) * 4;
      if (image.data[offset] > 170 && image.data[offset] > image.data[offset + 1] * 1.5 && image.data[offset + 2] < 150) pixels++;
    }
    return pixels;
  };
  const sides = {
    engine: { left: count(engineImage, 20, 130), right: count(engineImage, 130, 240) },
    chromium: { left: count(nativeImage, 20, 130), right: count(nativeImage, 130, 240) },
  };
  const control = { engine: count(engineImage, 300, 520), chromium: count(nativeImage, 300, 520) };
  const fractions = {
    engine: (sides.engine.left + sides.engine.right) / Math.max(1, control.engine),
    chromium: (sides.chromium.left + sides.chromium.right) / Math.max(1, control.chromium),
  };
  const verticalCount = (image, y0, y1) => {
    let pixels = 0;
    for (let y = Math.round(y0 * dpr); y < Math.round(y1 * dpr); y++) for (let x = Math.round(20 * dpr); x < Math.round(240 * dpr); x++) {
      const offset = (y * image.width + x) * 4;
      if (image.data[offset] > 170 && image.data[offset] > image.data[offset + 1] * 1.5 && image.data[offset + 2] < 150) pixels++;
    }
    return pixels;
  };
  const verticalBands = {
    engine: { upper: verticalCount(engineImage, 20, 85), lower: verticalCount(engineImage, 85, 150) },
    chromium: { upper: verticalCount(nativeImage, 20, 85), lower: verticalCount(nativeImage, 85, 150) },
  };
  const region = { x: 20 * dpr, y: 20 * dpr, width: 220 * dpr, height: 180 * dpr };
  const roiDiff = pixelmatch(crop(nativeImage, region).data, crop(engineImage, region).data,
    null, region.width, region.height, { threshold: 0.12 });
  const roiDiffPercent = +(100 * roiDiff / (region.width * region.height)).toFixed(3);
  const expectedLeft = dpr < 2;
  const selectedSidesMatch = [sides.engine, sides.chromium].every(side => expectedLeft ? side.left > side.right : side.right > side.left);
  const chromiumMatch = selectedSidesMatch && Math.abs(fractions.engine - fractions.chromium) < 0.1 && roiDiffPercent < 7;
  const standardThreeValueRender = !nativePositionSupported && engineData.positionSupported &&
    fractions.engine > 0.07 && fractions.engine < 0.16 &&
    (!/\bbottom\b/i.test(maskPosition) || verticalBands.engine.lower > verticalBands.engine.upper) &&
    (!/\btop\b/i.test(maskPosition) || verticalBands.engine.upper > verticalBands.engine.lower);
  const pass = nativePositionSupported
    ? chromiumMatch && engineData.positionSupported && fractions.engine > 0.07 && fractions.engine < 0.16
    : standardThreeValueRender;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG mask-image supports raster image-set, sizing, placement and 3D projection`);
  console.log(JSON.stringify({ dpr, selectedResolution: expectedLeft ? '1x left-alpha' : '2x right-alpha', sides, maskFraction: fractions,
    positionSupported: { engine: engineData.positionSupported, chromium: nativePositionSupported }, verticalBands, roiDiffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}

function makeMaskPng(opaqueAtLeft) {
  const image = new PNG({ width: 2, height: 1 });
  image.data.set(opaqueAtLeft ? [255,255,255,255,255,255,255,0] : [255,255,255,0,255,255,255,255]);
  return `data:image/png;base64,${PNG.sync.write(image).toString('base64')}`;
}

function crop(image, region) {
  const data = Buffer.alloc(region.width * region.height * 4);
  for (let y = 0; y < region.height; y++) {
    const from = ((region.y + y) * image.width + region.x) * 4;
    image.data.copy(data, y * region.width * 4, from, from + region.width * 4);
  }
  return { width: region.width, height: region.height, data };
}
