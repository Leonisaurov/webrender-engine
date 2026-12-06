import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const deviceScaleFactor = Number(process.env.DPR) || 1;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 3800 }, deviceScaleFactor });
  await page.goto(`${base}/?vw=900&vh=3800`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    while (engine.document.body.firstChild) engine.document.body.removeChild(engine.document.body.firstChild);
    engine.document.documentElement.setAttribute('style', 'margin:0;background:#fff');
    engine.document.body.setAttribute('style', 'margin:0;background:#fff;font-family:Arial,sans-serif');
    const cases = [
      { id: 'fill-box', box: 'fill-box', origin: '50% 50%', transform: 'transform:rotate(23deg)' },
      { id: 'stroke-box', box: 'stroke-box', origin: '10px 20px', transform: 'transform:rotate(23deg)', stroke: true },
      { id: 'view-box', box: 'view-box', origin: '0 0', transform: 'transform:rotate(23deg)' },
      { id: 'nested-transform', box: 'fill-box', origin: '10px 10px', transform: 'transform:rotate(23deg)', nested: true },
      { id: 'individual-properties', box: 'fill-box', origin: '50% 50%', transform: 'translate:12% 8%;rotate:20deg;scale:1.1 .8' },
      { id: 'individual-with-svg-transform-attribute', box: 'fill-box', origin: '50% 50%', transform: 'translate:12px 8px;rotate:20deg', attributeTransform: 'translate(8 4) rotate(10 40 40)' },
      { id: 'perspective-rotate-y', box: 'fill-box', origin: '0 0 12px', transform: 'transform:perspective(220px) rotateY(42deg)' },
      { id: 'path-cubic-fill-box', box: 'fill-box', origin: '50% 50%', transform: 'transform:rotate(23deg)', path: 'M20 35 C20 -15 80 5 80 65 L20 65 Z' },
      { id: 'path-cubic-smooth-fill-box', box: 'fill-box', origin: '50% 50%', transform: 'transform:rotate(-13deg)', path: 'm20 50 c15 -60 45 -60 60 0 s-45 60 -60 0 z' },
      { id: 'path-cubic-transformed-child-fill-box', box: 'fill-box', origin: '50% 50%', transform: 'transform:rotate(11deg)', path: 'M20 35 C20 -15 80 5 80 65 L20 65 Z', pathTransform: 'rotate(25 50 50)' },
      { id: 'path-arc-fill-box', box: 'fill-box', origin: '50% 50%', transform: 'transform:rotate(-19deg)', path: 'M20 50 A45 18 35 0 1 80 50 L80 80 L20 80 Z', pathTransform: 'rotate(-17 50 50)' },
      { id: 'path-quadratic-smooth-fill-box', box: 'fill-box', origin: '50% 50%', transform: 'transform:rotate(17deg)', path: 'm20 50 q30 -70 60 0 t-60 0 z' },
      { id: 'nested-css-transform', box: 'fill-box', origin: '100% 0', transform: 'transform:rotate(19deg)', nested: true, childTransform: 'translate(24px, 0) rotate(22deg)' },
      { id: 'stroke-box-miter-path', box: 'stroke-box', origin: '100% 0', transform: 'transform:rotate(-17deg)', path: 'M20 70 L50 20 L35 20 Z', stroke: true },
      { id: 'text-fill-box', box: 'fill-box', origin: '50% 50%', transform: 'transform:rotate(17deg)', text: 'Agyp' },
      { id: 'text-length-fill-box', box: 'fill-box', origin: '100% 0', transform: 'transform:rotate(-12deg)', text: 'AVATAR', textLength: '78', lengthAdjust: 'spacingAndGlyphs' },
      { id: 'text-path-fill-box', box: 'fill-box', origin: '100% 0', transform: 'transform:rotate(14deg)', textPath: true },
      { id: 'content-box-alias', box: 'content-box', origin: '0 0', transform: 'transform:rotate(23deg)' },
      { id: 'border-box-alias', box: 'border-box', origin: '0 0', transform: 'transform:rotate(23deg)', stroke: true },
      { id: 'text-path-defs-ancestor-translation', box: 'view-box', origin: '0 0', transform: '', textPath: true, pathAncestor: 'translate(12 7)' },
      { id: 'text-path-defs-ancestor-rotation', box: 'view-box', origin: '0 0', transform: '', textPath: true, pathAncestor: 'translate(12 7) rotate(13 50 50)' },
      { id: 'text-path-reference-element-transform', box: 'view-box', origin: '0 0', transform: '', textPath: true, pathElementTransform: 'translate(12 7) rotate(13 50 50)' },
      { id: 'text-path-both-ancestor-transforms', box: 'view-box', origin: '0 0', transform: '', textPath: true, pathAncestor: 'translate(12 7)', textAncestor: 'translate(18 -3)' },
      { id: 'text-path-visible-reference-ancestor', box: 'view-box', origin: '0 0', transform: '', textPath: true, pathOutsideDefs: true, pathAncestor: 'translate(12 7)' },
    ];
    const markup = cases.map((test, index) => {
      const inner = test.nested
        ? `<g transform="translate(8 4) rotate(10 40 40)"${test.childTransform ? ` style="transform:${test.childTransform}"` : ''}><rect x="20" y="20" width="40" height="30" fill="#345bdb"/></g>`
        : test.path ? `<path d="${test.path}"${test.pathTransform ? ` transform="${test.pathTransform}"` : ''} fill="#345bdb"${test.stroke ? ' stroke="#e52b50" stroke-width="10"' : ''}/>`
          : test.textPath ? `${test.pathOutsideDefs ? '' : '<defs>'}${test.pathAncestor ? `<g transform="${test.pathAncestor}">` : ''}<path id="text-path-${index}" d="M10 70 C25 10 75 10 90 70"${test.pathElementTransform ? ` transform="${test.pathElementTransform}"` : ''}${test.pathOutsideDefs ? ' fill="none"' : ''}/>${test.pathAncestor ? '</g>' : ''}${test.pathOutsideDefs ? '' : '</defs>'}${test.textAncestor ? `<g transform="${test.textAncestor}">` : ''}<text font-size="26" fill="#345bdb"><textPath href="#text-path-${index}" startOffset="5%">Agyp</textPath></text>${test.textAncestor ? '</g>' : ''}`
            : test.text ? `<text x="50" y="60" font-size="26" text-anchor="middle"${test.textLength ? ` textLength="${test.textLength}" lengthAdjust="${test.lengthAdjust}"` : ''} fill="#345bdb">${test.text}</text>`
          : `<rect x="20" y="20" width="40" height="30" fill="#345bdb"${test.stroke ? ' stroke="#e52b50" stroke-width="10"' : ''}/>`;
      return `<svg viewBox="0 0 100 100" width="160" height="100" style="position:fixed;left:40px;top:${40 + index * 150}px;width:160px;height:100px"><g${test.attributeTransform ? ` transform="${test.attributeTransform}"` : ''} style="transform-box:${test.box};transform-origin:${test.origin};${test.transform}">${inner}</g></svg>`;
    }).join('');
    for (const [index, test] of cases.entries()) {
      const svg = engine.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('width', '160'); svg.setAttribute('height', '100');
      svg.style.cssText = `position:fixed;left:40px;top:${40 + index * 150}px;width:160px;height:100px`;
      const group = engine.document.createElementNS(svg.namespaceURI, 'g');
      group.style.cssText = `transform-box:${test.box};transform-origin:${test.origin};${test.transform}`;
      if (test.attributeTransform) group.setAttribute('transform', test.attributeTransform);
      const container = test.nested ? engine.document.createElementNS(svg.namespaceURI, 'g') : group;
      if (test.nested) {
        container.setAttribute('transform', 'translate(8 4) rotate(10 40 40)');
        if (test.childTransform) container.style.cssText = `transform:${test.childTransform}`;
      }
      let textParent = group;
      if (test.textPath) {
        const defs = engine.document.createElementNS(svg.namespaceURI, 'defs');
        const pathParent = test.pathAncestor ? engine.document.createElementNS(svg.namespaceURI, 'g') : (test.pathOutsideDefs ? group : defs);
        if (test.pathAncestor) pathParent.setAttribute('transform', test.pathAncestor);
        textParent = test.textAncestor ? engine.document.createElementNS(svg.namespaceURI, 'g') : group;
        if (test.textAncestor) { textParent.setAttribute('transform', test.textAncestor); group.appendChild(textParent); }
        const path = engine.document.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('id', `text-path-${index}`); path.setAttribute('d', 'M10 70 C25 10 75 10 90 70');
        if (test.pathElementTransform) path.setAttribute('transform', test.pathElementTransform);
        if (test.pathOutsideDefs) path.setAttribute('fill', 'none');
        pathParent.appendChild(path);
        if (test.pathOutsideDefs) {
          if (test.pathAncestor) group.appendChild(pathParent);
        } else {
          if (test.pathAncestor) defs.appendChild(pathParent);
          group.appendChild(defs);
        }
      }
      const rect = engine.document.createElementNS(svg.namespaceURI, test.text || test.textPath ? 'text' : test.path ? 'path' : 'rect');
      if (test.path) { rect.setAttribute('d', test.path); if (test.pathTransform) rect.setAttribute('transform', test.pathTransform); }
      else if (test.textPath) {
        rect.setAttribute('font-size', '26');
        const textPath = engine.document.createElementNS(svg.namespaceURI, 'textPath');
        textPath.setAttribute('href', `#text-path-${index}`); textPath.setAttribute('startOffset', '5%');
        textPath.appendChild(engine.document.createTextNode('Agyp')); rect.appendChild(textPath);
      } else if (test.text) {
        rect.setAttribute('x', '50'); rect.setAttribute('y', '60'); rect.setAttribute('font-size', '26');
        rect.setAttribute('text-anchor', 'middle');
        if (test.textLength) { rect.setAttribute('textLength', test.textLength); rect.setAttribute('lengthAdjust', test.lengthAdjust); }
        rect.appendChild(engine.document.createTextNode(test.text));
      } else for (const [name, value] of Object.entries({ x: '20', y: '20', width: '40', height: '30' })) rect.setAttribute(name, value);
      rect.setAttribute('fill', '#345bdb');
      if (test.stroke) { rect.setAttribute('stroke', '#e52b50'); rect.setAttribute('stroke-width', '10'); }
      if (test.nested) { container.appendChild(rect); group.appendChild(container); }
      else if (test.textPath && test.textAncestor) textParent.appendChild(rect);
      else group.appendChild(rect);
      svg.appendChild(group);
      engine.document.body.appendChild(svg);
    }
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return { image: engine.canvas.toDataURL('image/png'), markup, cases: cases.map(test => test.id) };
  });
  const reference = await browser.newPage({ viewport: { width: 900, height: 3800 }, deviceScaleFactor });
  await reference.goto('about:blank');
  await reference.evaluate(markup => { document.open(); document.write(`<!doctype html><style>html,body{margin:0;width:900px;height:3800px;overflow:hidden;font-family:Arial,sans-serif}</style>${markup}`); document.close(); }, result.markup);
  const engineImage = PNG.sync.read(Buffer.from(result.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const pageDiffCount = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const pageDiffPercent = +(100 * pageDiffCount / (nativeImage.width * nativeImage.height)).toFixed(3);
  const scan = (image, index) => {
    const dpr = image.width / 900;
    const top = (40 + index * 150 - 20) * dpr;
    let left = Infinity, upper = Infinity, right = -Infinity, lower = -Infinity;
    for (let y = Math.max(0, top); y < Math.min(image.height, top + 140 * dpr); y += 2) for (let x = 0; x < image.width; x += 2) {
      const offset = (y * image.width + x) * 4;
      const red = image.data[offset], green = image.data[offset + 1], blue = image.data[offset + 2], alpha = image.data[offset + 3];
      const colored = alpha > 0 && ((blue > 120 && red < 100 && green < 150) || (red > 150 && green < 100 && blue < 130));
      if (colored) { left = Math.min(left, x); right = Math.max(right, x + 2); upper = Math.min(upper, y); lower = Math.max(lower, y + 2); }
    }
    return { left: left / dpr, top: upper / dpr, width: (right - left) / dpr, height: (lower - upper) / dpr };
  };
  const measurements = result.cases.map((name, index) => ({ name, engine: scan(engineImage, index), chromium: scan(nativeImage, index) }));
  const mismatches = measurements.filter(({ engine, chromium }) =>
    !Number.isFinite(engine.left) || !Number.isFinite(chromium.left) ||
    ['left', 'top', 'width', 'height'].some(key => Math.abs(engine[key] - chromium[key]) > 3));
  const pass = mismatches.length === 0 && pageDiffPercent < 2;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG 2D/3D CSS transforms match Chromium geometry-box rendering`);
  console.log(JSON.stringify({ pageDiffPercent, measurements }));
  if (!pass) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
