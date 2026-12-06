import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const deviceScaleFactor = Number(process.env.DPR) || 1;
const width = 500, height = 620;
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
    engine.styleSheets.push(window.__auroraParseCSS(`.svg-css-paint {
      fill:#17a673; stroke:#f08c00; stroke-width:12px;
      transform-box:fill-box; transform-origin:50% 50%;
      transform:translateZ(35px) rotateX(20deg);
    }`));
    engine.styleSheets.push(window.__auroraParseCSS('.svg-css-alpha { fill:#17a673; fill-opacity:.75; stroke:#f08c00; stroke-opacity:50%; stroke-width:4px; }'));
    engine.styleSheets.push(window.__auroraParseCSS('.svg-css-opacity { fill:#3155aa; opacity:.6; }'));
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
    const ellipseSvg = engine.document.createElementNS(svg.namespaceURI, 'svg');
    ellipseSvg.setAttribute('viewBox', '0 0 200 160');
    ellipseSvg.style.cssText = 'position:fixed;left:250px;top:20px;width:200px;height:160px';
    const ellipseGroup = engine.document.createElementNS(svg.namespaceURI, 'g');
    ellipseGroup.style.cssText = 'perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d';
    const ellipse = engine.document.createElementNS(svg.namespaceURI, 'ellipse');
    ellipse.setAttribute('cx', '80'); ellipse.setAttribute('cy', '70');
    ellipse.setAttribute('rx', '60'); ellipse.setAttribute('ry', '40');
    ellipse.setAttribute('class', 'svg-css-paint');
    ellipseGroup.appendChild(ellipse); ellipseSvg.appendChild(ellipseGroup);
    const alphaEllipse = engine.document.createElementNS(svg.namespaceURI, 'ellipse');
    alphaEllipse.setAttribute('cx', '145'); alphaEllipse.setAttribute('cy', '130');
    alphaEllipse.setAttribute('rx', '14'); alphaEllipse.setAttribute('ry', '10');
    const alphaGroup = engine.document.createElementNS(svg.namespaceURI, 'g');
    alphaGroup.setAttribute('class', 'svg-css-alpha');
    alphaGroup.appendChild(alphaEllipse);
    ellipseSvg.appendChild(alphaGroup);
    const opacityRect = engine.document.createElementNS(svg.namespaceURI, 'rect');
    opacityRect.setAttribute('x', '185'); opacityRect.setAttribute('y', '120');
    opacityRect.setAttribute('width', '20'); opacityRect.setAttribute('height', '20');
    opacityRect.setAttribute('class', 'svg-css-opacity');
    ellipseSvg.appendChild(opacityRect);
    engine.document.body.appendChild(ellipseSvg);
    const polygonSvg = engine.document.createElementNS(svg.namespaceURI, 'svg');
    polygonSvg.setAttribute('viewBox', '0 0 200 160');
    polygonSvg.style.cssText = 'position:fixed;left:20px;top:220px;width:200px;height:160px';
    const polygonGroup = engine.document.createElementNS(svg.namespaceURI, 'g');
    polygonGroup.style.cssText = 'perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d';
    const polygon = engine.document.createElementNS(svg.namespaceURI, 'polygon');
    polygon.setAttribute('points', '20,30 140,70 30,110');
    polygon.setAttribute('fill', '#f08c00');
    polygon.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(45px) rotateY(-15deg)';
    polygonGroup.appendChild(polygon); polygonSvg.appendChild(polygonGroup);
    engine.document.body.appendChild(polygonSvg);
    const pathSvg = engine.document.createElementNS(svg.namespaceURI, 'svg');
    pathSvg.setAttribute('viewBox', '0 0 200 160');
    pathSvg.style.cssText = 'position:fixed;left:250px;top:220px;width:200px;height:160px';
    const pathGroup = engine.document.createElementNS(svg.namespaceURI, 'g');
    pathGroup.style.cssText = 'perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d';
    const roundedRect = engine.document.createElementNS(svg.namespaceURI, 'rect');
    roundedRect.setAttribute('x', '20'); roundedRect.setAttribute('y', '30');
    roundedRect.setAttribute('width', '120'); roundedRect.setAttribute('height', '80');
    roundedRect.setAttribute('rx', '18'); roundedRect.setAttribute('ry', '12');
    roundedRect.setAttribute('fill', '#7cba00');
    roundedRect.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(-20px) rotateY(-8deg)';
    pathGroup.appendChild(roundedRect);
    const path = engine.document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', 'M20 70 C20 30 60 30 80 50 A30 20 0 0 1 140 70 L140 110 L20 110 L20 30 Z');
    path.setAttribute('fill', '#6930c3');
    path.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(35px) rotateY(12deg)';
    pathGroup.appendChild(path); pathSvg.appendChild(pathGroup);
    engine.document.body.appendChild(pathSvg);
    const crossingSvg = engine.document.createElementNS(svg.namespaceURI, 'svg');
    crossingSvg.setAttribute('viewBox', '0 0 200 160');
    crossingSvg.style.cssText = 'position:fixed;left:20px;top:420px;width:200px;height:160px';
    const crossingGroup = engine.document.createElementNS(svg.namespaceURI, 'g');
    crossingGroup.style.cssText = 'perspective:100px;perspective-origin:80px 70px;transform-style:preserve-3d';
    const crossingRect = engine.document.createElementNS(svg.namespaceURI, 'rect');
    crossingRect.setAttribute('x', '20'); crossingRect.setAttribute('y', '30');
    crossingRect.setAttribute('width', '120'); crossingRect.setAttribute('height', '80');
    crossingRect.setAttribute('fill', '#e83e8c');
    crossingRect.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(80px) rotateY(70deg)';
    crossingGroup.appendChild(crossingRect); crossingSvg.appendChild(crossingGroup);
    const crossingPath = engine.document.createElementNS(svg.namespaceURI, 'path');
    crossingPath.setAttribute('d', 'M25 30 L140 70 L30 110 Z');
    crossingPath.setAttribute('fill', '#1b9aaa');
    crossingPath.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(80px) rotateY(70deg)';
    crossingGroup.appendChild(crossingPath);
    engine.document.body.appendChild(crossingSvg);
    const hitTarget = engine.document.createElement('div');
    hitTarget.id = 'api-hit';
    hitTarget.style.cssText = 'position:fixed;left:450px;top:220px;width:30px;height:25px;background:transparent;transform:rotate(12deg)';
    engine.document.body.appendChild(hitTarget);
    for (const id of ['stack-bottom', 'stack-top']) {
      const item = engine.document.createElement('div');
      item.id = id;
      item.style.cssText = 'position:fixed;left:455px;top:260px;width:30px;height:25px;background:transparent';
      engine.document.body.appendChild(item);
    }
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      apiHit: engine.scriptRuntime.evalScript("document.elementFromPoint(460, 230)?.id === 'api-hit'"),
      outsideHit: engine.scriptRuntime.evalScript('document.elementFromPoint(-1, 230) === null'),
      apiStack: engine.scriptRuntime.evalScript("document.elementsFromPoint(460, 270).slice(0, 2).map(el => el.id).join(',')"),
      cssPaintSupport: engine.scriptRuntime.evalScript("CSS.supports('fill','rebeccapurple') && CSS.supports('stroke-width','12px') && CSS.supports('stroke-linecap','round') && CSS.supports('fill-rule','evenodd') && CSS.supports('fill-opacity','75%') && CSS.supports('stroke-opacity','.5')"),
    };
  });
  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
  await reference.goto('about:blank');
  const referenceMarkup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#fff}</style><div style="position:fixed;left:20px;top:20px;width:200px;height:160px;perspective:500px;perspective-origin:80px 70px;transform-style:preserve-3d"><div style="position:absolute;left:0;top:0;width:200px;height:160px;transform-style:preserve-3d;transform:translateZ(12px)"><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#345bdb;transform-origin:50% 50%;transform:translateZ(60px) rotateY(18deg)"></div><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#f7b731;transform:translateZ(-60px)"></div></div><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#e52b50;transform:translateZ(20px)"></div></div><div style="position:fixed;left:250px;top:20px;width:200px;height:160px;perspective:500px;perspective-origin:80px 70px;transform-style:preserve-3d"><div style="position:absolute;left:14px;top:24px;width:132px;height:92px;box-sizing:border-box;border:12px solid rgba(240,140,0,.5);border-radius:50%;background:rgba(23,166,115,.75);transform-origin:50% 50%;transform:translateZ(35px) rotateX(20deg)"></div></div><div style="position:fixed;left:420px;top:140px;width:20px;height:20px;background:rgba(49,85,170,.6)"></div><div style="position:fixed;left:20px;top:220px;width:200px;height:160px;perspective:500px;perspective-origin:80px 70px;transform-style:preserve-3d"><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#f08c00;clip-path:polygon(0 0,100% 50%,8.333333% 100%);transform-origin:50% 50%;transform:translateZ(45px) rotateY(-15deg)"></div></div><div style="position:fixed;left:250px;top:220px;width:200px;height:160px;perspective:500px;perspective-origin:80px 70px;transform-style:preserve-3d"><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;border-radius:18px / 12px;background:#7cba00;transform-origin:50% 50%;transform:translateZ(-20px) rotateY(-8deg)"></div><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#6930c3;clip-path:path('M 0 40 C 0 0 40 0 60 20 A 30 20 0 0 1 120 40 L 120 80 L 0 80 L 0 0 Z');transform-origin:50% 50%;transform:translateZ(35px) rotateY(12deg)"></div></div><div style="position:fixed;left:20px;top:420px;width:200px;height:160px;perspective:100px;perspective-origin:100px 100px;transform-style:preserve-3d"><div style="position:absolute;left:20px;top:30px;width:120px;height:80px;background:#e83e8c;transform-origin:50% 50%;transform:translateZ(80px) rotateY(70deg)"></div></div><div id="api-hit" style="position:fixed;left:450px;top:220px;width:30px;height:25px;background:transparent;transform:rotate(12deg)"></div>`;
  const preparedReferenceMarkup = referenceMarkup
    .replace('border:12px solid rgba(240,140,0,.5);border-radius:50%;background:rgba(23,166,115,.75);', 'border:12px solid #f08c00;border-radius:50%;background:#17a673;')
    .replace('left:420px;top:140px;width:20px;height:20px;background:rgba(49,85,170,.6)', 'left:435px;top:140px;width:20px;height:20px;background:#3155aa;opacity:.6')
    .replace('<div style="position:fixed;left:20px;top:220px;', '<div style="position:fixed;left:381px;top:140px;width:28px;height:20px;border-radius:50%;background:rgba(23,166,115,.75)"></div><div style="position:fixed;left:379px;top:138px;width:32px;height:24px;box-sizing:border-box;border:4px solid rgba(240,140,0,.5);border-radius:50%;background:transparent"></div><div style="position:fixed;left:20px;top:220px;');
  const crossingPathReference = '<div style="position:absolute;left:25px;top:30px;width:115px;height:80px;background:#1b9aaa;clip-path:polygon(0 0,100% 50%,4.347826% 100%);transform-origin:50% 50%;transform:translateZ(80px) rotateY(70deg)"></div>';
  const referenceWithCrossingPath = preparedReferenceMarkup.replace('</div></div><div id="api-hit"', `</div>${crossingPathReference}</div><div id="api-hit"`);
  await reference.evaluate(markup => {
    document.open();
    document.write(markup);
    document.close();
  }, referenceWithCrossingPath);
  await reference.evaluate(() => {
    for (const id of ['stack-bottom', 'stack-top']) {
      const item = document.createElement('div');
      item.id = id;
      item.style.cssText = 'position:fixed;left:455px;top:260px;width:30px;height:25px;background:transparent';
      document.body.appendChild(item);
    }
  });
  const referenceHit = await reference.evaluate(() => document.elementFromPoint(460, 230)?.id ?? null);
  const referenceStack = await reference.evaluate(() => document.elementsFromPoint(460, 270).map(el => el.id).filter(Boolean).slice(0, 2).join(','));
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
  const roundedGreenCount = image => {
    let count = 0;
    for (let y = Math.round(220 * scale); y < Math.round(380 * scale); y++) {
      for (let x = Math.round(250 * scale); x < Math.round(450 * scale); x++) {
        const offset = (y * image.width + x) * 4;
        const red = image.data[offset], green = image.data[offset + 1], blue = image.data[offset + 2];
        if (green - red > 12 && green - blue > 35) count++;
      }
    }
    return count;
  };
  const ellipseStrokeCount = image => {
    let count = 0;
    for (let y = Math.round(20 * scale); y < Math.round(180 * scale); y++) {
      for (let x = Math.round(250 * scale); x < Math.round(450 * scale); x++) {
        const offset = (y * image.width + x) * 4;
        if (image.data[offset] > 130 && image.data[offset] > image.data[offset + 2] + 35 && image.data[offset + 1] > image.data[offset + 2] + 35) count++;
      }
    }
    return count;
  };
  const alphaEllipseStrokeCount = image => {
    let count = 0;
    for (let y = Math.round(136 * scale); y < Math.round(164 * scale); y++) {
      for (let x = Math.round(377 * scale); x < Math.round(413 * scale); x++) {
        const offset = (y * image.width + x) * 4;
        if (image.data[offset] > 130 && image.data[offset] > image.data[offset + 2] + 35 && image.data[offset + 1] > image.data[offset + 2] + 35) count++;
      }
    }
    return count;
  };
  const crossingPinkCount = image => {
    let count = 0;
    for (let y = Math.round(420 * scale); y < Math.round(580 * scale); y++) {
      for (let x = Math.round(20 * scale); x < Math.round(220 * scale); x++) {
        const offset = (y * image.width + x) * 4;
        if (image.data[offset] > 130 && image.data[offset + 2] > 55 && image.data[offset + 1] < 130) count++;
      }
    }
    return count;
  };
  const crossingTealCount = image => {
    let count = 0;
    for (let y = Math.round(420 * scale); y < Math.round(580 * scale); y++) {
      for (let x = Math.round(20 * scale); x < Math.round(220 * scale); x++) {
        const offset = (y * image.width + x) * 4;
        if (image.data[offset] < 80 && image.data[offset + 1] > 100 && image.data[offset + 2] > 100) count++;
      }
    }
    return count;
  };
  const center = { engine: pixel(engineImage, 100, 100), chromium: pixel(nativeImage, 100, 100) };
  const ellipseCenter = { engine: pixel(engineImage, 330, 90), chromium: pixel(nativeImage, 330, 90) };
  const ellipseCenterMatches = ellipseCenter.engine.every((channel, index) => Math.abs(channel - ellipseCenter.chromium[index]) <= 5);
  const alphaCenter = { engine: pixel(engineImage, 395, 150), chromium: pixel(nativeImage, 395, 150) };
  const alphaCenterMatches = alphaCenter.engine.every((channel, index) => Math.abs(channel - alphaCenter.chromium[index]) <= 5);
  const alphaStrokeCenter = { engine: pixel(engineImage, 395, 139), chromium: pixel(nativeImage, 395, 139) };
  const alphaStrokeCenterMatches = alphaStrokeCenter.engine.every((channel, index) => Math.abs(channel - alphaStrokeCenter.chromium[index]) <= 12);
  const opacityCenter = { engine: pixel(engineImage, 445, 150), chromium: pixel(nativeImage, 445, 150) };
  const opacityCenterMatches = opacityCenter.engine.every((channel, index) => Math.abs(channel - opacityCenter.chromium[index]) <= 5);
  const polygonCenter = { engine: pixel(engineImage, 83, 290), chromium: pixel(nativeImage, 83, 290) };
  const pathCenter = { engine: pixel(engineImage, 330, 290), chromium: pixel(nativeImage, 330, 290) };
  const roundedArea = { engine: roundedGreenCount(engineImage), chromium: roundedGreenCount(nativeImage) };
  const ellipseStroke = { engine: ellipseStrokeCount(engineImage), chromium: ellipseStrokeCount(nativeImage) };
  const alphaEllipseStroke = { engine: alphaEllipseStrokeCount(engineImage), chromium: alphaEllipseStrokeCount(nativeImage) };
  const cameraCrossingArea = { engine: crossingPinkCount(engineImage), chromium: crossingPinkCount(nativeImage) };
  const crossingPathArea = { engine: crossingTealCount(engineImage), chromium: crossingTealCount(nativeImage) };
  const bounds = { engine: scan(engineImage), chromium: scan(nativeImage) };
  const diffCount = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const diffPercent = +(100 * diffCount / (nativeImage.width * nativeImage.height)).toFixed(3);
  const boundsMatch = ['left', 'top', 'width', 'height'].every(key => Math.abs(bounds.engine[key] - bounds.chromium[key]) <= 5);
  const roundedAreaRatio = Math.min(roundedArea.engine, roundedArea.chromium) / Math.max(1, roundedArea.engine, roundedArea.chromium);
  const ellipseStrokeRatio = Math.min(ellipseStroke.engine, ellipseStroke.chromium) / Math.max(1, ellipseStroke.engine, ellipseStroke.chromium);
  const alphaEllipseStrokeRatio = Math.min(alphaEllipseStroke.engine, alphaEllipseStroke.chromium) / Math.max(1, alphaEllipseStroke.engine, alphaEllipseStroke.chromium);
  const cameraCrossingRatio = Math.min(cameraCrossingArea.engine, cameraCrossingArea.chromium) / Math.max(1, cameraCrossingArea.engine, cameraCrossingArea.chromium);
  const crossingPathRatio = Math.min(crossingPathArea.engine, crossingPathArea.chromium) / Math.max(1, crossingPathArea.engine, crossingPathArea.chromium);
  const pass = isBlue(center.engine) && isBlue(center.chromium) && boundsMatch && diffPercent < 0.3 &&
    ellipseCenter.engine[1] > ellipseCenter.engine[0] && ellipseCenter.chromium[1] > ellipseCenter.chromium[0] && ellipseCenterMatches && alphaCenterMatches && opacityCenterMatches &&
    polygonCenter.engine[0] > 150 && polygonCenter.chromium[0] > 150 &&
    pathCenter.engine[0] > 80 && pathCenter.chromium[0] > 80 &&
    roundedArea.engine > 100 && roundedArea.chromium > 100 && roundedAreaRatio > 0.9 &&
    ellipseStroke.engine > 100 && ellipseStroke.chromium > 100 && ellipseStrokeRatio > 0.9 &&
    alphaEllipseStroke.engine > 10 && alphaEllipseStroke.chromium > 10 && alphaStrokeCenterMatches &&
    cameraCrossingArea.engine > 100 && cameraCrossingArea.chromium > 100 && cameraCrossingRatio > 0.95 &&
    crossingPathArea.engine > 100 && crossingPathArea.chromium > 100 && crossingPathRatio > 0.9 &&
    result.apiHit === true && referenceHit === 'api-hit' && result.outsideHit === true &&
    result.apiStack === 'stack-top,stack-bottom' && referenceStack === 'stack-top,stack-bottom' && result.cssPaintSupport === true;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG nested preserve-3d rendering and CSSOM View point hit-testing`);
  console.log(JSON.stringify({ dpr: deviceScaleFactor, center, ellipseCenter, alphaCenter, alphaStrokeCenter, opacityCenter, polygonCenter, pathCenter, roundedArea, roundedAreaRatio, ellipseStroke, ellipseStrokeRatio, alphaEllipseStroke, alphaEllipseStrokeRatio, cameraCrossingArea, cameraCrossingRatio, crossingPathArea, crossingPathRatio, bounds, apiHit: result.apiHit, referenceHit, outsideHit: result.outsideHit, apiStack: result.apiStack, referenceStack, cssPaintSupport: result.cssPaintSupport, diffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
