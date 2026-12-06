import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 840, height = 240;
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
    const makeSvg = (left, id, clipped, pathClip = false) => {
      const svg = make('svg', { viewBox: '0 0 200 140' });
      svg.setAttribute('id', id);
      svg.style.cssText = `position:fixed;left:${left}px;top:30px;width:220px;height:154px`;
      const defs = make('defs');
      const clip = make('clipPath', { id: `${id}-clip`, clipPathUnits: 'objectBoundingBox' });
      const clipShape = pathClip
        ? make('path', { d: 'M0 0H.78V.35H.5V1H0Z' })
        : make('rect', { x: '0', y: '0', width: '.62', height: '1' });
      clip.appendChild(clipShape); defs.appendChild(clip);
      const perspective = make('g');
      perspective.style.cssText = 'perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d';
      const target = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
      if (clipped) target.setAttribute('clip-path', `url(#${id}-clip)`);
      target.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg)';
      perspective.appendChild(target);
      svg.append(defs, perspective); doc.body.appendChild(svg);
      return svg;
    };
    makeSvg(20, 'clip3d-left', true);
    makeSvg(300, 'clip3d-path', true, true);
    makeSvg(580, 'clip3d-path-control', false);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  });
  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await reference.goto('about:blank');
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:white}svg{position:fixed;top:30px;width:220px;height:154px}.left{left:20px}.right{left:300px}.control{left:580px}.p{perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d}rect.target{transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);fill:#e43f5a}</style>
    <svg class="left" viewBox="0 0 200 140"><defs><clipPath id="native-left-clip" clipPathUnits="objectBoundingBox"><rect width=".62" height="1"/></clipPath></defs><g class="p"><rect class="target" x="20" y="20" width="150" height="90" clip-path="url(#native-left-clip)"/></g></svg>
    <svg class="right" viewBox="0 0 200 140"><defs><clipPath id="native-path-clip" clipPathUnits="objectBoundingBox"><path d="M0 0H.78V.35H.5V1H0Z"/></clipPath></defs><g class="p"><rect class="target" x="20" y="20" width="150" height="90" clip-path="url(#native-path-clip)"/></g></svg>
    <svg class="control" viewBox="0 0 200 140"><g class="p"><rect class="target" x="20" y="20" width="150" height="90"/></g></svg>`;
  await reference.evaluate(html => { document.open(); document.write(html); document.close(); }, markup);
  await reference.waitForTimeout(80);
  const engineImage = PNG.sync.read(Buffer.from(engineData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const fullDiff = pixelmatch(nativeImage.data, engineImage.data, null,
    nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const fullDiffPercent = +(100 * fullDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const compareRoi = left => {
    const region = { x: Math.round(left * dpr), y: Math.round(20 * dpr), width: Math.round(220 * dpr), height: Math.round(180 * dpr) };
    const diff = pixelmatch(crop(nativeImage, region).data, crop(engineImage, region).data,
      null, region.width, region.height, { threshold: 0.12 });
    return +(100 * diff / (region.width * region.height)).toFixed(3);
  };
  const roiDiffPercent = { rect: compareRoi(20), path: compareRoi(300) };
  const countColor = (image, x0) => {
    let count = 0;
    for (let y = Math.round(20 * dpr); y < Math.round(150 * dpr); y++) for (let x = Math.round(x0 * dpr); x < Math.round((x0 + 220) * dpr); x++) {
      const offset = (y * image.width + x) * 4;
      if (image.data[offset] > 170 && image.data[offset] > image.data[offset + 1] * 1.5 && image.data[offset + 2] < 150) count++;
    }
    return count;
  };
  const counts = {
    rect: { engine: countColor(engineImage, 20), chromium: countColor(nativeImage, 20),
      engineUnclipped: countColor(engineImage, 580), chromiumUnclipped: countColor(nativeImage, 580) },
    path: { engine: countColor(engineImage, 300), chromium: countColor(nativeImage, 300),
      engineUnclipped: countColor(engineImage, 580), chromiumUnclipped: countColor(nativeImage, 580) },
  };
  const fractions = Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, {
    engine: value.engine / Math.max(1, value.engineUnclipped),
    chromium: value.chromium / Math.max(1, value.chromiumUnclipped),
  }]));
  const pass = Object.values(counts).every(value => value.engine > 500 * dpr * dpr && value.chromium > 500 * dpr * dpr &&
    value.engineUnclipped > value.engine && value.chromiumUnclipped > value.chromium) &&
    Object.values(fractions).every(value => Math.abs(value.engine - value.chromium) < 0.07) &&
    Object.values(roiDiffPercent).every(value => value < 7) && fullDiffPercent < 3.5;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG url(#clipPath) clips projected 3D geometry against Chromium`);
  console.log(JSON.stringify({ dpr, coloredPixels: counts, clipFraction: fractions, roiDiffPercent, fullDiffPercent }));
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
