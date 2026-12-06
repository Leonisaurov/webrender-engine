import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 240, height = 200;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineData = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:#fff';
    doc.body.style.cssText = 'margin:0;background:#fff';
    const create = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    const svg = create('svg', { viewBox: '0 0 200 160' });
    svg.style.cssText = 'position:fixed;left:20px;top:20px;width:200px;height:160px';
    const defs = create('defs'), pattern = create('pattern', {
      id: 'stripes', patternUnits: 'userSpaceOnUse', patternContentUnits: 'userSpaceOnUse',
      x: '0', y: '0', width: '16', height: '16',
    });
    pattern.appendChild(create('rect', { x: '0', y: '0', width: '8', height: '16', fill: '#17a673' }));
    pattern.appendChild(create('rect', { x: '8', y: '0', width: '8', height: '16', fill: '#f08c00' }));
    defs.appendChild(pattern); svg.appendChild(defs);
    const group = create('g');
    group.style.cssText = 'perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d';
    const rect = create('rect', { x: '20', y: '30', width: '120', height: '80', fill: 'url(#stripes)' });
    rect.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(35px) rotateY(20deg)';
    group.appendChild(rect); svg.appendChild(group); doc.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { width, height });

  const referencePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(({ width, height }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#fff}</style>
      <div style="position:fixed;left:40px;top:50px;width:120px;height:80px;perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d">
      <div style="position:absolute;left:0;top:0;width:120px;height:80px;background:repeating-linear-gradient(90deg,#17a673 0 8px,#f08c00 8px 16px);background-position:-4px 0;transform-origin:50% 50%;transform:translateZ(35px) rotateY(20deg)"></div></div>`);
    document.close();
  }, { width, height });
  const engineImage = PNG.sync.read(Buffer.from(engineData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await referencePage.screenshot());
  const pageDiff = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const pageDiffPercent = +(100 * pageDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const x = 20 * dpr, y = 20 * dpr, regionWidth = 200 * dpr, regionHeight = 160 * dpr;
  const crop = image => {
    const data = Buffer.alloc(regionWidth * regionHeight * 4);
    for (let row = 0; row < regionHeight; row++) {
      const from = ((y + row) * image.width + x) * 4;
      image.data.copy(data, row * regionWidth * 4, from, from + regionWidth * 4);
    }
    return data;
  };
  const regionDiff = pixelmatch(crop(nativeImage), crop(engineImage), null, regionWidth, regionHeight, { threshold: 0.12 });
  const regionDiffPercent = +(100 * regionDiff / (regionWidth * regionHeight)).toFixed(3);
  const pass = pageDiffPercent < 0.5 && regionDiffPercent < 0.75;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG user-space pattern paint under preserve-3d matches Chromium at DPR ${dpr}: page ${pageDiffPercent}%, affected region ${regionDiffPercent}%`);
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
