import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 440, height = 240;
const cases = [
  { id: 'user-space', x: 10, y: 10,
    patterns: [{ tag: 'pattern', attrs: { id: 'p', patternUnits: 'userSpaceOnUse', patternContentUnits: 'userSpaceOnUse', width: '16', height: '16' },
      children: [{ tag: 'rect', attrs: { width: '8', height: '16', fill: '#17a673' } }, { tag: 'rect', attrs: { x: '8', width: '8', height: '16', fill: '#f08c00' } }] }] },
  { id: 'object-bounding-box', x: 230, y: 10,
    patterns: [{ tag: 'pattern', attrs: { id: 'p', patternUnits: 'objectBoundingBox', patternContentUnits: 'objectBoundingBox', width: '.25', height: '.3' },
      children: [{ tag: 'rect', attrs: { width: '.5', height: '1', fill: '#4361ee' } }, { tag: 'rect', attrs: { x: '.5', width: '.5', height: '.5', fill: '#f72585' } }] }] },
  { id: 'href-transform', x: 10, y: 130,
    patterns: [
      { tag: 'pattern', attrs: { id: 'base', patternUnits: 'userSpaceOnUse', width: '18', height: '18' },
        children: [{ tag: 'rect', attrs: { width: '9', height: '18', fill: '#00b4d8' } }, { tag: 'circle', attrs: { cx: '13.5', cy: '9', r: '4', fill: '#ef233c' } }] },
      { tag: 'pattern', attrs: { id: 'p', href: '#base', patternTransform: 'rotate(18 10 10)' }, children: [] },
    ] },
  { id: 'viewbox-percent', x: 230, y: 130,
    patterns: [{ tag: 'pattern', attrs: { id: 'p', patternUnits: 'userSpaceOnUse', patternContentUnits: 'userSpaceOnUse', x: '0', y: '0', width: '20%', height: '30%', viewBox: '0 0 12 8', preserveAspectRatio: 'none' },
      children: [{ tag: 'rect', attrs: { width: '6', height: '8', fill: '#7209b7' } }, { tag: 'circle', attrs: { cx: '9', cy: '4', r: '2.5', fill: '#ffd166' } }] }] },
];
const qualified = (test, attrs) => Object.fromEntries(Object.entries(attrs).map(([name, value]) => [name,
  name === 'id' ? `${test.id}-${value}` : name === 'href' && value.startsWith('#') ? `#${test.id}-${value.slice(1)}` : value]));
const patternXml = (pattern, test) => `<${pattern.tag} ${Object.entries(qualified(test, pattern.attrs)).map(([name, value]) => `${name}="${value}"`).join(' ')}>${(pattern.children ?? []).map(child => `<${child.tag} ${Object.entries(child.attrs).map(([name, value]) => `${name}="${value}"`).join(' ')}/>`).join('')}</${pattern.tag}>`;
const markup = cases.map(test => `<svg viewBox="0 0 200 90" style="position:fixed;left:${test.x}px;top:${test.y}px;width:200px;height:90px;background:#eee"><defs>${test.patterns.map(pattern => patternXml(pattern, test)).join('')}</defs><rect x="10" y="10" width="180" height="70" fill="url(#${test.id}-p)"/><rect x="25" y="25" width="150" height="40" fill="none" stroke="url(#${test.id}-p)" stroke-width="6"/></svg>`).join('');
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineData = await enginePage.evaluate(({ width, height, cases }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    const qualify = (test, attrs) => Object.fromEntries(Object.entries(attrs).map(([name, value]) => [name,
      name === 'id' ? `${test.id}-${value}` : name === 'href' && value.startsWith('#') ? `#${test.id}-${value.slice(1)}` : value]));
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const create = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    for (const test of cases) {
      const svg = create('svg', { viewBox: '0 0 200 90' });
      svg.style.cssText = `position:fixed;left:${test.x}px;top:${test.y}px;width:200px;height:90px;background:#eee`;
      const defs = create('defs');
      for (const pattern of test.patterns) {
        const node = create(pattern.tag, qualify(test, pattern.attrs));
        for (const child of pattern.children ?? []) node.appendChild(create(child.tag, child.attrs));
        defs.appendChild(node);
      }
      svg.appendChild(defs);
      svg.appendChild(create('rect', { x: '10', y: '10', width: '180', height: '70', fill: `url(#${test.id}-p)` }));
      svg.appendChild(create('rect', { x: '25', y: '25', width: '150', height: '40', fill: 'none', stroke: `url(#${test.id}-p)`, 'stroke-width': '6' }));
      doc.body.appendChild(svg);
    }
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return engine.canvas.toDataURL('image/png');
  }, { width, height, cases });
  const referencePage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(({ markup, width, height }) => { document.open(); document.write(`<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:white}</style>${markup}`); document.close(); }, { markup, width, height });
  const engineImage = PNG.sync.read(Buffer.from(engineData.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await referencePage.screenshot());
  const pageDiff = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const pageDiffPercent = +(100 * pageDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const results = cases.map(test => {
    const x = test.x * dpr, y = test.y * dpr, regionWidth = 200 * dpr, regionHeight = 90 * dpr;
    const crop = image => {
      const data = Buffer.alloc(regionWidth * regionHeight * 4);
      for (let row = 0; row < regionHeight; row++) {
        const from = ((y + row) * image.width + x) * 4;
        image.data.copy(data, row * regionWidth * 4, from, from + regionWidth * 4);
      }
      return data;
    };
    const count = pixelmatch(crop(nativeImage), crop(engineImage), null, regionWidth, regionHeight, { threshold: 0.12 });
    return { id: test.id, diffPercent: +(100 * count / (regionWidth * regionHeight)).toFixed(3) };
  });
  const pass = pageDiffPercent < 0.5 && results.every(result => result.diffPercent < 1);
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG pattern units, percentages, href transforms, and viewBox match Chromium at DPR ${dpr} (page ${pageDiffPercent}%)`);
  console.log(JSON.stringify(results));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
