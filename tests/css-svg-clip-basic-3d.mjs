import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 840, height = 240;
const cases = [
  { name: 'circle', clip: 'circle(42% at 46% 52%)' },
  { name: 'inset', clip: 'inset(8% 12% 16% 4% round 18% 10%)' },
  { name: 'polygon', clip: 'polygon(0 0, 100% 8%, 74% 100%, 15% 86%)' },
];
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineData = await page.evaluate(cases => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.setAttribute('style', 'margin:0;background:#fff');
    doc.body.setAttribute('style', 'margin:0;background:#fff');
    const make = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    cases.forEach((item, index) => {
      const svg = make('svg', { viewBox: '0 0 200 140' });
      svg.style.cssText = `position:fixed;left:${20 + index * 280}px;top:30px;width:220px;height:154px`;
      const group = make('g');
      group.style.cssText = 'perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d';
      const target = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
      target.style.cssText = `transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);clip-path:${item.clip}`;
      group.appendChild(target); svg.appendChild(group); doc.body.appendChild(svg);
    });
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, cases);
  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await reference.goto('about:blank');
  const svgCases = cases.map((item, index) => `<svg style="position:fixed;left:${20 + index * 280}px;top:30px;width:220px;height:154px" viewBox="0 0 200 140"><g style="perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d"><rect x="20" y="20" width="150" height="90" fill="#e43f5a" style="transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);clip-path:${item.clip}"/></g></svg>`).join('');
  const nativeMarkup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:white}</style>${svgCases}`;
  await reference.evaluate(html => { document.open(); document.write(html); document.close(); }, nativeMarkup);
  await reference.waitForTimeout(80);
  const engineImage = PNG.sync.read(Buffer.from(engineData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const regionDiff = {};
  for (let index = 0; index < cases.length; index++) {
    const region = { x: (20 + index * 280) * dpr, y: 20 * dpr, width: 220 * dpr, height: 180 * dpr };
    const diff = pixelmatch(crop(nativeImage, region).data, crop(engineImage, region).data,
      null, region.width, region.height, { threshold: 0.12 });
    regionDiff[cases[index].name] = +(100 * diff / (region.width * region.height)).toFixed(3);
  }
  const fullDiff = pixelmatch(nativeImage.data, engineImage.data, null,
    nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const fullDiffPercent = +(100 * fullDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const pass = Object.values(regionDiff).every(value => value < 7) && fullDiffPercent < 3.5;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG CSS basic clip paths project with 3D transforms`);
  console.log(JSON.stringify({ dpr, regionDiff, fullDiffPercent }));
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
