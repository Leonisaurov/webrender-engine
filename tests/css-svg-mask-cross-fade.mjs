import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 560, height = 220;
const opaqueLeft = maskPng(true), opaqueRight = maskPng(false);
const halfAlphaLeft = maskPng(true, 128), halfAlphaRight = maskPng(false, 128);
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineData = await page.evaluate(async ({ opaqueLeft, opaqueRight }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.setAttribute('style', 'margin:0;background:#fff');
    doc.body.setAttribute('style', 'margin:0;background:#fff');
    const make = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    const svg = make('svg', { viewBox: '0 0 200 140' });
    svg.style.cssText = 'position:fixed;left:20px;top:30px;width:220px;height:154px';
    const group = make('g');
    group.style.cssText = 'perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d';
    const target = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
    target.style.cssText = `transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);mask-image:cross-fade(url("${opaqueLeft}") 50%,url("${opaqueRight}") 50%);mask-mode:alpha;mask-size:100% 100%;mask-repeat:no-repeat;mask-position:center`;
    group.appendChild(target); svg.appendChild(group); doc.body.appendChild(svg);
    const control = make('svg', { viewBox: '0 0 200 140' });
    control.style.cssText = 'position:fixed;left:300px;top:30px;width:220px;height:154px';
    const controlGroup = make('g');
    controlGroup.style.cssText = group.style.cssText;
    const controlRect = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
    controlRect.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg)';
    controlGroup.appendChild(controlRect); control.appendChild(controlGroup); doc.body.appendChild(control);
    await new Promise(resolve => setTimeout(resolve, 250));
    engine.invalidate('paint'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { opaqueLeft, opaqueRight });
  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await reference.goto('about:blank');
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:white}svg{position:fixed;top:30px;width:220px;height:154px}.masked{left:20px}.control{left:300px}.p{perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d}rect.target{transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);fill:#e43f5a}.masked rect.target{mask-image:url("${halfAlphaLeft}"),url("${halfAlphaRight}");mask-composite:add;mask-mode:alpha;mask-size:100% 100%;mask-repeat:no-repeat;mask-position:center}</style>
    <svg class="masked" viewBox="0 0 200 140"><g class="p"><rect class="target" x="20" y="20" width="150" height="90"/></g></svg>
    <svg class="control" viewBox="0 0 200 140"><g class="p"><rect class="target" x="20" y="20" width="150" height="90"/></g></svg>`;
  await reference.evaluate(html => { document.open(); document.write(html); document.close(); }, markup);
  await reference.waitForTimeout(100);
  const engineImage = PNG.sync.read(Buffer.from(engineData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const region = { x: 20 * dpr, y: 20 * dpr, width: 220 * dpr, height: 180 * dpr };
  const roiDiff = pixelmatch(crop(nativeImage, region).data, crop(engineImage, region).data,
    null, region.width, region.height, { threshold: 0.12 });
  const roiDiffPercent = +(100 * roiDiff / (region.width * region.height)).toFixed(3);
  const fullDiff = pixelmatch(nativeImage.data, engineImage.data, null,
    nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const fullDiffPercent = +(100 * fullDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const pass = roiDiffPercent < 7 && fullDiffPercent < 3.8;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG cross-fade masks blend alpha layers before 3D projection`);
  console.log(JSON.stringify({ dpr, roiDiffPercent, fullDiffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}

function maskPng(opaqueAtLeft, alpha = 255) {
  const image = new PNG({ width: 2, height: 1 });
  image.data.set(opaqueAtLeft ? [255,255,255,alpha,255,255,255,0] : [255,255,255,0,255,255,255,alpha]);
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
