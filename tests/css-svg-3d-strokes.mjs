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
      .projected-vector-line { stroke:#ff006e; stroke-width:6px; stroke-linecap:square; vector-effect:non-scaling-stroke;
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(35px) rotateY(25deg); }
      .projected-vector-line-crossing { stroke:#808080; stroke-width:4px; stroke-linecap:butt; vector-effect:non-scaling-stroke;
        transform-box:view-box; transform-origin:0 0; transform:translateZ(520px) rotateY(25deg); }
      .projected-vector-line-2d { stroke:#00d4ff; stroke-width:6px; stroke-linecap:butt; vector-effect:non-scaling-stroke;
        transform-box:fill-box; transform-origin:50% 50%; transform:scaleX(2); }
      .projected-dash { font-size:16px; stroke:#7b2cbf; stroke-width:8px; stroke-linecap:butt; stroke-dasharray:calc(.75em) calc(.5em); stroke-dashoffset:calc(.3125em);
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(10px) rotateY(20deg); }
      .projected-dash-percent { stroke:#7b2cbf; stroke-width:8px; stroke-linecap:butt; stroke-dasharray:5% 3%; stroke-dashoffset:2%;
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(10px) rotateY(20deg); }
      .projected-circle-dash { font-size:12px; fill:none; stroke:#e36414; stroke-width:calc(.5em); stroke-linecap:butt; stroke-dasharray:10px 6px; stroke-dashoffset:3px;
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(15px) rotateY(20deg); }
      .projected-rect-stroke { fill:none; stroke:#0084a8; stroke-width:3.3129457822%; stroke-linejoin:miter;
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(15px) rotateY(20deg); }
      .projected-path-dash { fill:none; stroke:#405de6; stroke-width:6px; stroke-linecap:butt; stroke-dasharray:10px 6px; stroke-dashoffset:3px;
        transform-box:fill-box; transform-origin:50% 50%; transform:translateZ(10px) rotateY(20deg); }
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
    const vectorLine = engine.document.createElementNS(svg.namespaceURI, 'line');
    vectorLine.setAttribute('x1', '20'); vectorLine.setAttribute('y1', '45');
    vectorLine.setAttribute('x2', '140'); vectorLine.setAttribute('y2', '45');
    vectorLine.setAttribute('class', 'projected-vector-line');
    const crossingVectorLine = engine.document.createElementNS(svg.namespaceURI, 'line');
    crossingVectorLine.setAttribute('x1', '20'); crossingVectorLine.setAttribute('y1', '85');
    crossingVectorLine.setAttribute('x2', '140'); crossingVectorLine.setAttribute('y2', '85');
    crossingVectorLine.setAttribute('class', 'projected-vector-line-crossing');
    const dashedLine = engine.document.createElementNS(svg.namespaceURI, 'line');
    dashedLine.setAttribute('x1', '20'); dashedLine.setAttribute('y1', '60');
    dashedLine.setAttribute('x2', '140'); dashedLine.setAttribute('y2', '60');
    dashedLine.setAttribute('class', 'projected-dash');
    const percentageDashedLine = engine.document.createElementNS(svg.namespaceURI, 'line');
    percentageDashedLine.setAttribute('x1', '20'); percentageDashedLine.setAttribute('y1', '75');
    percentageDashedLine.setAttribute('x2', '140'); percentageDashedLine.setAttribute('y2', '75');
    percentageDashedLine.setAttribute('class', 'projected-dash-percent');
    const dashedCircle = engine.document.createElementNS(svg.namespaceURI, 'circle');
    dashedCircle.setAttribute('cx', '160'); dashedCircle.setAttribute('cy', '120'); dashedCircle.setAttribute('r', '18');
    dashedCircle.setAttribute('class', 'projected-circle-dash');
    const rect = engine.document.createElementNS(svg.namespaceURI, 'rect');
    rect.setAttribute('x', '145'); rect.setAttribute('y', '30'); rect.setAttribute('width', '30'); rect.setAttribute('height', '18');
    rect.setAttribute('class', 'projected-rect-stroke');
    const dashedPath = engine.document.createElementNS(svg.namespaceURI, 'path');
    dashedPath.setAttribute('d', 'M145 87 L175 87');
    dashedPath.setAttribute('class', 'projected-path-dash');
    const polygon = engine.document.createElementNS(svg.namespaceURI, 'polygon');
    polygon.setAttribute('points', '20,90 120,90 120,140 20,140');
    polygon.setAttribute('class', 'projected-polygon');
    group.append(line, vectorLine, dashedLine, percentageDashedLine, dashedCircle, polygon, rect, dashedPath); svg.appendChild(group); engine.document.body.appendChild(svg);
    const crossingSvg = engine.document.createElementNS(svg.namespaceURI, 'svg');
    crossingSvg.setAttribute('viewBox', '0 0 200 160');
    crossingSvg.style.cssText = 'position:fixed;left:10px;top:7px;width:200px;height:160px';
    const crossingGroup = engine.document.createElementNS(svg.namespaceURI, 'g');
    crossingGroup.style.cssText = 'perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d';
    crossingGroup.appendChild(crossingVectorLine);
    crossingSvg.appendChild(crossingGroup);
    engine.document.body.appendChild(crossingSvg);
    const flatGroup = engine.document.createElementNS(svg.namespaceURI, 'g');
    const flatVectorLine = engine.document.createElementNS(svg.namespaceURI, 'line');
    flatVectorLine.setAttribute('x1', '40'); flatVectorLine.setAttribute('y1', '150');
    flatVectorLine.setAttribute('x2', '90'); flatVectorLine.setAttribute('y2', '150');
    flatVectorLine.setAttribute('class', 'projected-vector-line-2d');
    flatGroup.appendChild(flatVectorLine); svg.appendChild(flatGroup);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      supports: engine.scriptRuntime.evalScript("CSS.supports('stroke-linecap','square') && CSS.supports('stroke-linejoin','miter') && CSS.supports('stroke-width','8px') && CSS.supports('stroke-width','calc(.5em)') && CSS.supports('stroke-width','3.3129457822%') && CSS.supports('stroke-dasharray','12px 8px') && CSS.supports('stroke-dasharray','calc(.75em) calc(.5em)') && CSS.supports('stroke-dasharray','5% 3%') && CSS.supports('stroke-dashoffset','calc(.3125em)') && CSS.supports('stroke-dashoffset','2%') && CSS.supports('vector-effect','non-scaling-stroke')"),
    };
  }, { width, height });

  const nativePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await nativePage.goto('about:blank');
  const dashIntervals = [[20, 27], [35, 47], [55, 67], [75, 87], [95, 107], [115, 127], [135, 140]];
  const dashMarkup = dashIntervals.map(([start, end]) => {
    const left = start, width = end - start;
    return `<div style="position:absolute;left:${left}px;top:56px;width:${width}px;height:8px;background:#7b2cbf;transform-origin:${80 - left}px 4px;transform:translateZ(10px) rotateY(20deg)"></div>`;
  }).join('');
  const diagonal = Math.hypot(200, 160) / Math.SQRT2;
  const percentageOn = diagonal * 0.05, percentageOff = diagonal * 0.03, percentageOffset = diagonal * 0.02;
  const percentageIntervals = [];
  let percentageDistance = 0, percentagePhase = percentageOffset, percentageIndex = 0;
  const percentagePattern = [percentageOn, percentageOff];
  while (percentagePhase >= percentagePattern[percentageIndex]) {
    percentagePhase -= percentagePattern[percentageIndex];
    percentageIndex = (percentageIndex + 1) % percentagePattern.length;
  }
  let percentageRemaining = percentagePattern[percentageIndex] - percentagePhase;
  while (percentageDistance < 120) {
    const length = Math.min(percentageRemaining, 120 - percentageDistance);
    if (percentageIndex === 0 && length > 0) percentageIntervals.push([20 + percentageDistance, 20 + percentageDistance + length]);
    percentageDistance += length;
    percentageIndex = (percentageIndex + 1) % percentagePattern.length;
    percentageRemaining = percentagePattern[percentageIndex];
  }
  const percentageDashMarkup = percentageIntervals.map(([start, end]) => {
    const left = start, width = end - start;
    return `<div style="position:absolute;left:${left}px;top:71px;width:${width}px;height:8px;background:#7b2cbf;transform-origin:${80 - left}px 4px;transform:translateZ(10px) rotateY(20deg)"></div>`;
  }).join('');
  const circleRadius = 18, circleLength = 2 * Math.PI * circleRadius, circleDashIntervals = [];
  let circleDistance = 0, circlePhase = 3, circleIndex = 0;
  const circlePattern = [10, 6];
  while (circlePhase >= circlePattern[circleIndex]) {
    circlePhase -= circlePattern[circleIndex];
    circleIndex = (circleIndex + 1) % circlePattern.length;
  }
  let circleRemaining = circlePattern[circleIndex] - circlePhase;
  while (circleDistance < circleLength) {
    const length = Math.min(circleRemaining, circleLength - circleDistance);
    if (circleIndex === 0 && length > 0) circleDashIntervals.push([circleDistance, circleDistance + length]);
    circleDistance += length;
    circleIndex = (circleIndex + 1) % circlePattern.length;
    circleRemaining = circlePattern[circleIndex];
  }
  if (circleDashIntervals.length > 1 && circleDashIntervals[0][0] === 0 && circleDashIntervals.at(-1)[1] >= circleLength - 1e-9) {
    const merged = [circleDashIntervals.at(-1)[0], circleLength + circleDashIntervals[0][1]];
    circleDashIntervals.splice(circleDashIntervals.length - 1, 1);
    circleDashIntervals.splice(0, 1, merged);
  }
  const circleDashMarkup = circleDashIntervals.map(([start, end]) => {
    const length = end - start, angle = (start + end) / 2 / circleRadius;
    const x = 160 + circleRadius * Math.cos(angle), y = 120 + circleRadius * Math.sin(angle);
    return `<div style="position:absolute;left:${x - length / 2}px;top:${y - 3}px;width:${length}px;height:6px;background:#e36414;transform-origin:50% 50%;transform:translateZ(15px) rotateY(20deg) rotateZ(${angle * 180 / Math.PI + 90}deg)"></div>`;
  }).join('');
  const pathDashIntervals = [[145, 152], [158, 168], [174, 175]];
  const pathMarkup = pathDashIntervals.map(([left, right]) =>
    `<div style="position:absolute;left:${left}px;top:84px;width:${right - left}px;height:6px;background:#405de6;transform-origin:${160 - left}px 3px;transform:translateZ(10px) rotateY(20deg)"></div>`
  ).join('');
  const rotateY = 25 * Math.PI / 180;
  const projectVectorEndpoint = x => {
    const localX = x - 80;
    const projectedX = 80 + Math.cos(rotateY) * localX;
    const depth = 35 - Math.sin(rotateY) * localX;
    const perspective = 1 - depth / 500;
    return [100 + (projectedX - 100) / perspective, 80 + (45 - 80) / perspective];
  };
  const vectorStart = projectVectorEndpoint(20), vectorEnd = projectVectorEndpoint(140);
  const vectorLength = Math.hypot(vectorEnd[0] - vectorStart[0], vectorEnd[1] - vectorStart[1]);
  const vectorAngle = Math.atan2(vectorEnd[1] - vectorStart[1], vectorEnd[0] - vectorStart[0]) * 180 / Math.PI;
  const vectorMidX = (vectorStart[0] + vectorEnd[0]) / 2, vectorMidY = (vectorStart[1] + vectorEnd[1]) / 2;
  const vectorMarkup = `<div style="position:absolute;left:${vectorMidX - (vectorLength + 6) / 2}px;top:${vectorMidY - 3}px;width:${vectorLength + 6}px;height:6px;background:#ff006e;transform-origin:50% 50%;transform:rotateZ(${vectorAngle}deg)"></div>`;
  const cameraNear = 0.005, crossingAngle = 25 * Math.PI / 180;
  const crossingW = x => 1 - (520 - Math.sin(crossingAngle) * x) / 500;
  const crossingX = 20 + (cameraNear - crossingW(20)) / (crossingW(140) - crossingW(20)) * 120;
  const projectedCrossingX = (x, w) => 80 + (Math.cos(crossingAngle) * x - 80) / w;
  const crossingStartX = projectedCrossingX(crossingX, cameraNear);
  const crossingEndX = projectedCrossingX(140, crossingW(140));
  const crossingMarkup = `<div style="position:absolute;left:${10 + crossingStartX}px;top:90px;width:${crossingEndX - crossingStartX}px;height:4px;background:#808080"></div>`;
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}.scene{position:fixed;left:10px;top:10px;width:200px;height:160px;perspective:500px;perspective-origin:50% 50%;transform-style:preserve-3d}.line{position:absolute;left:14px;top:24px;width:132px;height:12px;background:#d63384;transform-origin:50% 50%;transform:translateZ(35px) rotateY(25deg)}.polygon{position:absolute;left:16px;top:86px;width:108px;height:58px;box-sizing:border-box;border:8px solid #12ba73;transform-origin:50% 50%;transform:translateZ(25px) rotateX(15deg)}.rect{position:absolute;left:142px;top:27px;width:36px;height:24px;box-sizing:border-box;border:6px solid #0084a8;transform-origin:50% 50%;transform:translateZ(15px) rotateY(20deg)}</style><div class="scene"><div class="line"></div>${vectorMarkup}${dashMarkup}${percentageDashMarkup}<div class="polygon"></div>${circleDashMarkup}<div class="rect"></div>${pathMarkup}<div style="position:absolute;left:15px;top:147px;width:100px;height:6px;background:#00d4ff"></div></div>${crossingMarkup}`;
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
  const vectorColor = (r, g, b) => r > 150 && r > b * 1.7 && b > 60 && b < 125 && g < 100;
  const vector2dColor = (r, g, b) => r < 60 && g > 150 && b > 180 && b > g;
  const dashColor = (r, g, b) => r > 80 && b > 130 && g < 100;
  const circleDashColor = (r, g, b) => r > 170 && r > g * 1.7 && g > 45 && g < 150 && b < 80;
  const rectStrokeColor = (r, g, b) => g > 90 && b > 110 && b > r * 1.1 && r < 80;
  const pathDashColor = (r, g, b) => b > 150 && b > r * 2 && r > 25 && g > 35 && g < 160;
  const polygonColor = (r, g, b) => g > r + 35 && g > b + 15;
  const lineArea = {
    engine: countColor(engineImage, lineColor, 15, 20, 165, 75),
    chromium: countColor(nativeImage, lineColor, 15, 20, 165, 75),
  };
  const vectorArea = {
    engine: countColor(engineImage, vectorColor, 15, 35, 155, 70),
    chromium: countColor(nativeImage, vectorColor, 15, 35, 155, 70),
  };
  const vector2dArea = {
    engine: countColor(engineImage, vector2dColor, 10, 150, 125, 175),
    chromium: countColor(nativeImage, vector2dColor, 10, 150, 125, 175),
  };
  const crossingVectorArea = {
    engine: countColor(engineImage, (r, g, b) => Math.abs(r - g) < 3 && Math.abs(g - b) < 3 && r > 100 && r < 200, 0, 80, 240, 100),
    chromium: countColor(nativeImage, (r, g, b) => Math.abs(r - g) < 3 && Math.abs(g - b) < 3 && r > 100 && r < 200, 0, 80, 240, 100),
  };
  const polygonArea = {
    engine: countColor(engineImage, polygonColor, 15, 80, 160, 170),
    chromium: countColor(nativeImage, polygonColor, 15, 80, 160, 170),
  };
  const dashArea = {
    engine: countColor(engineImage, dashColor, 15, 58, 165, 82),
    chromium: countColor(nativeImage, dashColor, 15, 58, 165, 82),
  };
  const percentageDashArea = {
    engine: countColor(engineImage, dashColor, 15, 73, 165, 98),
    chromium: countColor(nativeImage, dashColor, 15, 73, 165, 98),
  };
  const circleDashArea = {
    engine: countColor(engineImage, circleDashColor, 135, 90, 195, 155),
    chromium: countColor(nativeImage, circleDashColor, 135, 90, 195, 155),
  };
  const rectStrokeArea = {
    engine: countColor(engineImage, rectStrokeColor, 135, 20, 190, 70),
    chromium: countColor(nativeImage, rectStrokeColor, 135, 20, 190, 70),
  };
  const pathDashArea = {
    engine: countColor(engineImage, pathDashColor, 135, 55, 195, 100),
    chromium: countColor(nativeImage, pathDashColor, 135, 55, 195, 100),
  };
  const ratio = area => Math.min(area.engine, area.chromium) / Math.max(1, area.engine, area.chromium);
  const diffCount = pixelmatch(nativeImage.data, engineImage.data, null, engineImage.width, engineImage.height, { threshold: 0.12 });
  const diffPercent = +(100 * diffCount / (engineImage.width * engineImage.height)).toFixed(3);
  const pass = engineResult.supports === true && lineArea.engine > 100 && lineArea.chromium > 100 && ratio(lineArea) > 0.9 &&
    vectorArea.engine > 100 && vectorArea.chromium > 100 && ratio(vectorArea) > 0.9 &&
    vector2dArea.engine > 100 && vector2dArea.chromium > 100 && ratio(vector2dArea) > 0.9 &&
    crossingVectorArea.engine > 100 && crossingVectorArea.chromium > 100 && ratio(crossingVectorArea) > 0.9 &&
    dashArea.engine > 100 && dashArea.chromium > 100 && ratio(dashArea) > 0.9 &&
    percentageDashArea.engine > 100 && percentageDashArea.chromium > 100 && ratio(percentageDashArea) > 0.9 &&
    circleDashArea.engine > 100 && circleDashArea.chromium > 100 && ratio(circleDashArea) > 0.85 &&
    rectStrokeArea.engine > 100 && rectStrokeArea.chromium > 100 && ratio(rectStrokeArea) > 0.9 &&
    pathDashArea.engine > 75 && pathDashArea.chromium > 75 && ratio(pathDashArea) > 0.85 &&
    polygonArea.engine > 100 && polygonArea.chromium > 100 && ratio(polygonArea) > 0.9 && diffPercent < 1;
  console.log(`${pass ? 'PASS' : 'FAIL'} projected SVG strokes, non-scaling-stroke, dashes and polygon joins match native CSS geometry`);
  console.log(JSON.stringify({ dpr, lineArea, lineRatio: ratio(lineArea), vectorArea, vectorRatio: ratio(vectorArea), vector2dArea, vector2dRatio: ratio(vector2dArea), crossingVectorArea, crossingVectorRatio: ratio(crossingVectorArea), dashArea, dashRatio: ratio(dashArea), percentageDashArea, percentageDashRatio: ratio(percentageDashArea), circleDashArea, circleDashRatio: ratio(circleDashArea), rectStrokeArea, rectStrokeRatio: ratio(rectStrokeArea), pathDashArea, pathDashRatio: ratio(pathDashArea), polygonArea, polygonRatio: ratio(polygonArea), supports: engineResult.supports, diffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
