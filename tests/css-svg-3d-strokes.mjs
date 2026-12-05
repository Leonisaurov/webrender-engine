import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 240, height = 180;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineResult = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__;
    engine.setViewport(width, height);
    while (engine.document.body.firstChild) engine.document.body.removeChild(engine.document.body.firstChild);
    engine.document.documentElement.style.cssText = 'margin:0;background:white';
    engine.document.body.style.cssText = 'margin:0;background:white';
    engine.styleSheets.push(window.__auroraParseCSS(`
      .projected-line { stroke:#d63384; stroke-width:12px; stroke-linecap:square;
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(35px) rotateY(25deg); }
      .projected-polygon { fill:none; stroke:#12ba73; stroke-width:8px; stroke-linejoin:miter;
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(25px) rotateX(15deg); }
    `));
    const svg = engine.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 200 160');
    svg.style.cssText = 'position:fixed;left:10px;top:10px;width:200px;height:160px';
    const group = engine.document.createElementNS(svg.namespaceURI, 'g');
    group.style.cssText = 'perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d';
    const line = engine.document.createElementNS(svg.namespaceURI, 'line');
    line.setAttribute('x1', '20'); line.setAttribute('y1', '30');
    line.setAttribute('x2', '140'); line.setAttribute('y2', '30');
    line.setAttribute('class', 'projected-line');
    const polygon = engine.document.createElementNS(svg.namespaceURI, 'polygon');
    polygon.setAttribute('points', '20,90 120,90 120,140 20,140');
    polygon.setAttribute('class', 'projected-polygon');
    group.append(line, polygon); svg.appendChild(group); engine.document.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      supports: engine.scriptRuntime.evalScript("CSS.supports('stroke-linecap','square') && CSS.supports('stroke-linejoin','miter') && CSS.supports('stroke-width','8px')"),
    };
  }, { width, height });

  const nativePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await nativePage.goto('about:blank');
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}.scene{position:fixed;left:10px;top:10px;width:200px;height:160px;perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d}.line{position:absolute;left:14px;top:24px;width:132px;height:12px;background:#d63384;transform-origin:50% 50%;transform:translateZ(35px) rotateY(25deg)}.polygon{position:absolute;left:16px;top:86px;width:108px;height:58px;box-sizing:border-box;border:8px solid #12ba73;transform-origin:50% 50%;transform:translateZ(25px) rotateX(15deg)}</style><div class="scene"><div class="line"></div><div class="polygon"></div></div>`;
  await nativePage.evaluate(markup => {
    document.open(); document.write(markup); document.close();
  }, markup);

  const crop = (image, x0 = 0, y0 = 0) => {
    const out = { width: width * dpr, height: height * dpr, data: new Uint8Array(width * height * dpr * dpr * 4) };
    const rowBytes = out.width * 4;
    for (let y = 0; y < out.height; y++) {
      const from = ((y0 + y) * image.width + x0) * 4;
      out.data.set(image.data.subarray(from, from + rowBytes), y * rowBytes);
    }
    return out;
  };
  const engineImage = crop(PNG.sync.read(Buffer.from(engineResult.image.split(',')[1], 'base64')));
  const nativeImage = crop(PNG.sync.read(await nativePage.screenshot()), 0, 0);
  const countColor = (image, color, x1, y1, x2, y2) => {
    let count = 0;
    for (let y = y1 * dpr; y < y2 * dpr; y++) for (let x = x1 * dpr; x < x2 * dpr; x++) {
      const offset = (y * image.width + x) * 4;
      if (color(image.data[offset], image.data[offset + 1], image.data[offset + 2])) count++;
    }
    return count;
  };
  const lineColor = (r, g, b) => r > g + 40 && b > g + 35;
  const polygonColor = (r, g, b) => g > r + 35 && g > b + 15;
  const lineArea = {
    engine: countColor(engineImage, lineColor, 15, 20, 165, 75),
    chromium: countColor(nativeImage, lineColor, 15, 20, 165, 75),
  };
  const polygonArea = {
    engine: countColor(engineImage, polygonColor, 15, 80, 160, 170),
    chromium: countColor(nativeImage, polygonColor, 15, 80, 160, 170),
  };
  const ratio = area => Math.min(area.engine, area.chromium) / Math.max(1, area.engine, area.chromium);
  const diffCount = pixelmatch(nativeImage.data, engineImage.data, null, engineImage.width, engineImage.height, { threshold: 0.12 });
  const diffPercent = +(100 * diffCount / (engineImage.width * engineImage.height)).toFixed(3);
  const pass = engineResult.supports === true && lineArea.engine > 100 && lineArea.chromium > 100 && ratio(lineArea) > 0.9 &&
    polygonArea.engine > 100 && polygonArea.chromium > 100 && ratio(polygonArea) > 0.9 && diffPercent < 0.5;
  console.log(`${pass ? 'PASS' : 'FAIL'} projected SVG line caps and polygon joins match their native CSS geometry`);
  console.log(JSON.stringify({ dpr, lineArea, lineRatio: ratio(lineArea), polygonArea, polygonRatio: ratio(polygonArea), supports: engineResult.supports, diffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
