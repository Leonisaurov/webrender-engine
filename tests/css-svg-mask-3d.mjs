import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 560, height = 220;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineData = await page.evaluate(() => {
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
      const defs = make('defs');
      if (masked) {
        const mask = make('mask', { id: `${id}-mask`, maskUnits: 'objectBoundingBox',
          maskContentUnits: 'objectBoundingBox', 'mask-type': 'alpha' });
        mask.appendChild(make('rect', { width: '.5', height: '1', fill: 'white' }));
        defs.appendChild(mask);
      }
      const perspective = make('g');
      perspective.style.cssText = 'perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d';
      const target = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
      if (masked) target.setAttribute('mask', `url(#${id}-mask)`);
      target.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg)';
      perspective.appendChild(target); svg.append(defs, perspective); doc.body.appendChild(svg);
    };
    makeSvg(20, 'svg-mask-3d', true);
    makeSvg(300, 'svg-mask-3d-control', false);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  });
  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await reference.goto('about:blank');
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:white}svg{position:fixed;top:30px;width:220px;height:154px}.masked{left:20px}.control{left:300px}.p{perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d}rect.target{transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);fill:#e43f5a}</style>
    <svg class="masked" viewBox="0 0 200 140"><defs><mask id="native-mask" maskUnits="objectBoundingBox" maskContentUnits="objectBoundingBox" mask-type="alpha"><rect width=".5" height="1" fill="white"/></mask></defs><g class="p"><rect class="target" x="20" y="20" width="150" height="90" mask="url(#native-mask)"/></g></svg>
    <svg class="control" viewBox="0 0 200 140"><g class="p"><rect class="target" x="20" y="20" width="150" height="90"/></g></svg>`;
  await reference.evaluate(html => { document.open(); document.write(html); document.close(); }, markup);
  await reference.waitForTimeout(80);
  const engineImage = PNG.sync.read(Buffer.from(engineData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const fullDiff = pixelmatch(nativeImage.data, engineImage.data, null,
    nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const fullDiffPercent = +(100 * fullDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const countColor = (image, x0) => {
    let count = 0;
    for (let y = Math.round(20 * dpr); y < Math.round(150 * dpr); y++) for (let x = Math.round(x0 * dpr); x < Math.round((x0 + 220) * dpr); x++) {
      const offset = (y * image.width + x) * 4;
      if (image.data[offset] > 170 && image.data[offset] > image.data[offset + 1] * 1.5 && image.data[offset + 2] < 150) count++;
    }
    return count;
  };
  const pixels = {
    masked: { engine: countColor(engineImage, 20), chromium: countColor(nativeImage, 20) },
    control: { engine: countColor(engineImage, 300), chromium: countColor(nativeImage, 300) },
  };
  const fractions = {
    engine: pixels.masked.engine / Math.max(1, pixels.control.engine),
    chromium: pixels.masked.chromium / Math.max(1, pixels.control.chromium),
  };
  const region = { x: Math.round(20 * dpr), y: Math.round(20 * dpr), width: 220 * dpr, height: 180 * dpr };
  const roiDiff = pixelmatch(crop(nativeImage, region).data, crop(engineImage, region).data,
    null, region.width, region.height, { threshold: 0.12 });
  const roiDiffPercent = +(100 * roiDiff / (region.width * region.height)).toFixed(3);
  const pass = pixels.masked.engine > 500 * dpr * dpr && pixels.masked.chromium > 500 * dpr * dpr &&
    pixels.masked.engine < pixels.control.engine && pixels.masked.chromium < pixels.control.chromium &&
    Math.abs(fractions.engine - fractions.chromium) < 0.1 && roiDiffPercent < 7 && fullDiffPercent < 3.8;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG objectBoundingBox alpha mask follows a projected 3D shape`);
  console.log(JSON.stringify({ dpr, pixels, maskFraction: fractions, roiDiffPercent, fullDiffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}

function crop(image, region) {
  const data = Buffer.alloc(region.width * region.height * 4);
  for (let y = 0; y < region.height; y++) {
    const from = ((region.y + y) * image.width + region.x) * 4;
    image.data.copy(data, y * region.width * 4, from, from + region.width * 4);
  }
  return { width: region.width, height: region.height, data };
}
