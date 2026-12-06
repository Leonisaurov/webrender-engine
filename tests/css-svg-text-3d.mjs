import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 440, height = 240;
const style = 'font-family:Arial,sans-serif;font-size:30px;font-weight:700;transform-box:fill-box;transform-origin:center;transform:perspective(260px) rotateY(32deg)';
const markup = `<svg viewBox="0 0 200 100" style="position:fixed;left:100px;top:60px;width:220px;height:110px;background:#f1f3f5"><defs><linearGradient id="text-gradient"><stop offset="0" stop-color="#f72585"/><stop offset="1" stop-color="#4361ee"/></linearGradient></defs><text x="12" y="66" fill="url(#text-gradient)" style="${style}">SVG 3D</text></svg>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineData = await enginePage.evaluate(({ width, height, style }) => {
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
    const svg = create('svg', { viewBox: '0 0 200 100' });
    svg.style.cssText = 'position:fixed;left:100px;top:60px;width:220px;height:110px;background:#f1f3f5';
    const defs = create('defs'), gradient = create('linearGradient', { id: 'text-gradient' });
    gradient.appendChild(create('stop', { offset: '0', 'stop-color': '#f72585' }));
    gradient.appendChild(create('stop', { offset: '1', 'stop-color': '#4361ee' }));
    defs.appendChild(gradient); svg.appendChild(defs);
    const text = create('text', { x: '12', y: '66', fill: 'url(#text-gradient)' });
    text.setAttribute('style', style); text.textContent = 'SVG 3D'; svg.appendChild(text);
    doc.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { width, height, style });

  const referencePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(({ markup, width, height }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#fff}</style>${markup}`);
    document.close();
  }, { markup, width, height });
  const engineImage = PNG.sync.read(Buffer.from(engineData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await referencePage.screenshot());
  const pageDiff = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const pageDiffPercent = +(100 * pageDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const box = { x: 90 * dpr, y: 45 * dpr, width: 240 * dpr, height: 140 * dpr };
  const crop = image => {
    const data = Buffer.alloc(box.width * box.height * 4);
    for (let row = 0; row < box.height; row++) {
      const from = ((box.y + row) * image.width + box.x) * 4;
      image.data.copy(data, row * box.width * 4, from, from + box.width * 4);
    }
    return data;
  };
  const nativeRegion = crop(nativeImage), engineRegion = crop(engineImage);
  const regionDiff = pixelmatch(nativeRegion, engineRegion, null, box.width, box.height, { threshold: 0.12 });
  const regionDiffPercent = +(100 * regionDiff / (box.width * box.height)).toFixed(3);
  const sampleBounds = image => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
      const offset = (y * image.width + x) * 4;
      const [r, g, b] = image.data.subarray(offset, offset + 3);
      const painted = Math.abs(r - 241) + Math.abs(g - 243) + Math.abs(b - 245) > 36;
      if (painted) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1); }
    }
    return { left: left / dpr, top: top / dpr, width: (right - left) / dpr, height: (bottom - top) / dpr };
  };
  const engineBounds = sampleBounds(engineImage), chromiumBounds = sampleBounds(nativeImage);
  const boundsError = Object.fromEntries(['left', 'top', 'width', 'height'].map(key => [key,
    +(Math.abs(engineBounds[key] - chromiumBounds[key])).toFixed(2)]));
  const maxBoundsError = Math.max(...Object.values(boundsError));
  const pass = pageDiffPercent < 0.3 && regionDiffPercent < 0.5 && maxBoundsError <= 1.5;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG projected text transform/gradient comparison at DPR ${dpr}: page diff ${pageDiffPercent}%, text region diff ${regionDiffPercent}%, max text-bound delta ${maxBoundsError}px`);
  console.log(JSON.stringify({ engineBounds, chromiumBounds, boundsError }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
