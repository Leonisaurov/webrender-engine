import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const deviceScaleFactor = Number(process.env.DPR) || 1;
const width = 240, height = 200;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    while (engine.document.body.firstChild) engine.document.body.removeChild(engine.document.body.firstChild);
    engine.document.documentElement.setAttribute('style', 'margin:0;background:#fff');
    engine.document.body.setAttribute('style', 'margin:0;background:#fff');
    const svg = engine.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 200 160');
    svg.style.cssText = 'position:fixed;left:20px;top:20px;width:200px;height:160px';
    const group = engine.document.createElementNS(svg.namespaceURI, 'g');
    group.style.cssText = 'perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d';
    const nested = engine.document.createElementNS(svg.namespaceURI, 'g');
    nested.style.cssText = 'transform-style:preserve-3d;transform:translateZ(12px)';
    for (const [color, z] of [['#345bdb', 60], ['#f7b731', -60]]) {
      const rect = engine.document.createElementNS(svg.namespaceURI, 'rect');
      rect.id = color === '#345bdb' ? 'near' : 'far';
      rect.setAttribute('x', '20'); rect.setAttribute('y', '30');
      rect.setAttribute('width', '120'); rect.setAttribute('height', '80');
      rect.setAttribute('fill', color);
      const transform = color === '#345bdb' ? `translateZ(${z}px) rotateY(18deg)` : `translateZ(${z}px)`;
      rect.style.cssText = `${color === '#345bdb' ? 'transform-box:fill-box;' : ''}transform-origin:50% 50%;transform:${transform}`;
      nested.appendChild(rect);
    }
    group.appendChild(nested);
    const middle = engine.document.createElementNS(svg.namespaceURI, 'rect');
    middle.id = 'middle';
    middle.setAttribute('x', '20'); middle.setAttribute('y', '30');
    middle.setAttribute('width', '120'); middle.setAttribute('height', '80');
    middle.setAttribute('fill', '#e52b50');
    middle.style.setProperty('transform', 'translateZ(20px)');
    group.appendChild(middle);
    svg.appendChild(group);
    engine.document.body.appendChild(svg);
    const hitTarget = engine.document.createElement('div');
    hitTarget.id = 'api-hit';
    hitTarget.style.cssText = 'position:fixed;left:180px;top:170px;width:30px;height:25px;background:transparent;transform:rotate(12deg)';
    engine.document.body.appendChild(hitTarget);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      apiHit: engine.scriptRuntime.evalScript("document.elementFromPoint(190, 180)?.id === 'api-hit'"),
      outsideHit: engine.scriptRuntime.evalScript('document.elementFromPoint(-1, 180) === null'),
    };
  });
  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
  await reference.goto('about:blank');
  const referenceMarkup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#fff}</style><div style="position:fixed;left:20px;top:20px;width:200px;height:160px;perspective:500px;perspective-origin:80px 70px;transform-style:preserve-3d"><div style="position:absolute;left:0;top:0;width:200px;height:160px;transform-style:preserve-3d;transform:translateZ(12px)"><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#345bdb;transform-origin:50% 50%;transform:translateZ(60px) rotateY(18deg)"></div><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#f7b731;transform:translateZ(-60px)"></div></div><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#e52b50;transform:translateZ(20px)"></div></div><div id="api-hit" style="position:fixed;left:180px;top:170px;width:30px;height:25px;background:transparent;transform:rotate(12deg)"></div>`;
  await reference.evaluate(markup => {
    document.open();
    document.write(markup);
    document.close();
  }, referenceMarkup);
  const referenceHit = await reference.evaluate(() => document.elementFromPoint(190, 180)?.id ?? null);
  const engineImage = PNG.sync.read(Buffer.from(result.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const scale = nativeImage.width / width;
  const pixel = (image, x, y) => [...image.data.slice((Math.round(y * scale) * image.width + Math.round(x * scale)) * 4, (Math.round(y * scale) * image.width + Math.round(x * scale)) * 4 + 3)];
  const isBlue = color => color[2] > 140 && color[0] < 100 && color[1] < 130;
  const scan = image => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, count = 0;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const offset = (y * image.width + x) * 4;
      if (isBlue([image.data[offset], image.data[offset + 1], image.data[offset + 2]])) {
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1); count++;
      }
    }
    return { left: left / scale, top: top / scale, width: (right - left) / scale, height: (bottom - top) / scale, count };
  };
  const center = { engine: pixel(engineImage, 100, 100), chromium: pixel(nativeImage, 100, 100) };
  const bounds = { engine: scan(engineImage), chromium: scan(nativeImage) };
  const diffCount = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const diffPercent = +(100 * diffCount / (nativeImage.width * nativeImage.height)).toFixed(3);
  const boundsMatch = ['left', 'top', 'width', 'height'].every(key => Math.abs(bounds.engine[key] - bounds.chromium[key]) <= 3);
  const pass = isBlue(center.engine) && isBlue(center.chromium) && boundsMatch && diffPercent < 2 &&
    result.apiHit === true && referenceHit === 'api-hit' && result.outsideHit === true;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG nested preserve-3d rendering and CSSOM View point hit-testing`);
  console.log(JSON.stringify({ dpr: deviceScaleFactor, center, bounds, apiHit: result.apiHit, referenceHit, outsideHit: result.outsideHit, diffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
