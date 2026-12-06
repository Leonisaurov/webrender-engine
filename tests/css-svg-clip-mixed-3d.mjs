import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { writeFileSync } from 'node:fs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const dpr = Number(process.env.DPR) || 1;
const width = 840, height = 240;
const cases = [
  {
    id: 'object-box', left: 20,
    clip: [
      { tag: 'path', attrs: { d: 'M0 0H1V1H0Z M.2 .2H.8V.8H.2Z', 'clip-rule': 'evenodd' } },
      { tag: 'rect', attrs: { x: '.6', y: '.1', width: '.4', height: '.8', 'clip-rule': 'nonzero' } },
    ],
    units: 'objectBoundingBox', transform: '',
  },
  {
    id: 'user-space', left: 300,
    clip: [
      { tag: 'path', attrs: { d: 'M20 20H170V110H20Z M50 38H140V92H50Z', 'clip-rule': 'evenodd' } },
      { tag: 'rect', attrs: { x: '110', y: '28', width: '60', height: '74', 'clip-rule': 'nonzero' } },
    ],
    units: 'userSpaceOnUse', transform: 'translate(3 0)',
  },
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
    const ns = 'http://www.w3.org/2000/svg';
    const make = (tag, attrs = {}) => {
      const node = doc.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    for (const item of cases) {
      const svg = make('svg', { viewBox: '0 0 200 140' });
      svg.style.cssText = `position:fixed;left:${item.left}px;top:30px;width:220px;height:154px`;
      const defs = make('defs');
      const clip = make('clipPath', { id: `mixed-${item.id}`, clipPathUnits: item.units });
      if (item.transform) clip.setAttribute('transform', item.transform);
      for (const childSpec of item.clip) clip.appendChild(make(childSpec.tag, childSpec.attrs));
      defs.appendChild(clip);
      const perspective = make('g');
      perspective.style.cssText = 'perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d';
      const target = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
      target.id = `target-${item.id}`;
      target.style.cssText = `transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);clip-path:url(#mixed-${item.id})`;
      perspective.appendChild(target);
      svg.append(defs, perspective);
      doc.body.appendChild(svg);
    }
    const control = make('svg', { viewBox: '0 0 200 140' });
    control.style.cssText = 'position:fixed;left:580px;top:30px;width:220px;height:154px';
    const perspective = make('g');
    perspective.style.cssText = 'perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d';
    const target = make('rect', { x: '20', y: '20', width: '150', height: '90', fill: '#e43f5a' });
    target.style.cssText = 'transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg)';
    perspective.appendChild(target);
    control.appendChild(perspective);
    doc.body.appendChild(control);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const hitIsTarget = (x, y, id) => engine.input.hit({ clientX: x, clientY: y,
      docX: x + engine.rootScroll.x, docY: y + engine.rootScroll.y })?.element?.id === id;
    return {
      image: engine.canvas.toDataURL('image/png'),
      hits: [hitIsTarget(100, 100, 'target-object-box'), hitIsTarget(160, 100, 'target-object-box'),
        hitIsTarget(395, 100, 'target-user-space'), hitIsTarget(450, 100, 'target-user-space')],
    };
  }, cases);

  const reference = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await reference.goto('about:blank');
  const svgFor = item => `<svg style="position:fixed;left:${item.left}px;top:30px;width:220px;height:154px" viewBox="0 0 200 140"><defs><clipPath id="native-${item.id}" clipPathUnits="${item.units}" ${item.transform ? `transform="${item.transform}"` : ''}>${item.clip.map(child => `<${child.tag} ${Object.entries(child.attrs).map(([name, value]) => `${name}="${value}"`).join(' ')}/>`).join('')}</clipPath></defs><g style="perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d"><rect id="target-${item.id}" x="20" y="20" width="150" height="90" fill="#e43f5a" style="transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg);clip-path:url(#native-${item.id})"/></g></svg>`;
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#fff}</style>${cases.map(svgFor).join('')}<svg style="position:fixed;left:580px;top:30px;width:220px;height:154px" viewBox="0 0 200 140"><g style="perspective:500px;perspective-origin:100px 70px;transform-style:preserve-3d"><rect x="20" y="20" width="150" height="90" fill="#e43f5a" style="transform-box:fill-box;transform-origin:50% 50%;transform:translateZ(28px) rotateY(24deg)"/></g></svg>`;
  await reference.evaluate(html => { document.open(); document.write(html); document.close(); }, markup);
  await reference.waitForTimeout(80);

  const engineImage = PNG.sync.read(Buffer.from(engineData.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await reference.screenshot());
  const referenceHits = await reference.evaluate(() => {
    const hitIsTarget = (x, y, id) => document.elementFromPoint(x, y)?.id === id;
    return [hitIsTarget(100, 100, 'target-object-box'), hitIsTarget(160, 100, 'target-object-box'),
      hitIsTarget(395, 100, 'target-user-space'), hitIsTarget(450, 100, 'target-user-space')];
  });
  if (process.env.DEBUG_IMAGES) {
    writeFileSync('/tmp/svg-mixed-3d-engine.png', PNG.sync.write(engineImage));
    writeFileSync('/tmp/svg-mixed-3d-native.png', PNG.sync.write(nativeImage));
    const diff = new PNG({ width: nativeImage.width, height: nativeImage.height });
    pixelmatch(nativeImage.data, engineImage.data, diff.data, nativeImage.width, nativeImage.height, { threshold: 0.12 });
    writeFileSync('/tmp/svg-mixed-3d-diff.png', PNG.sync.write(diff));
  }
  const regionDiff = {};
  for (const item of cases) {
    const region = { x: item.left * dpr, y: 20 * dpr, width: 220 * dpr, height: 180 * dpr };
    const nativeCrop = crop(nativeImage, region), engineCrop = crop(engineImage, region);
    const diff = pixelmatch(nativeCrop.data, engineCrop.data, null, region.width, region.height, { threshold: 0.12 });
    regionDiff[item.id] = +(100 * diff / (region.width * region.height)).toFixed(3);
  }
  const fullDiff = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const fullDiffPercent = +(100 * fullDiff / (nativeImage.width * nativeImage.height)).toFixed(3);
  const redPixels = (image, left, right) => {
    let count = 0;
    for (let y = 20 * dpr; y < 150 * dpr; y++) for (let x = left * dpr; x < right * dpr; x++) {
      const offset = (y * image.width + x) * 4;
      if (image.data[offset] > 170 && image.data[offset] > image.data[offset + 1] * 1.5 && image.data[offset + 2] < 150) count++;
    }
    return count;
  };
  const fractions = ['engine', 'native'].map(name => {
    const image = name === 'engine' ? engineImage : nativeImage;
    const control = redPixels(image, 580, 800);
    return [redPixels(image, 20, 240) / control, redPixels(image, 300, 520) / control];
  });
  const pixel = (image, x, y) => {
    const offset = (Math.round(y * dpr) * image.width + Math.round(x * dpr)) * 4;
    return image.data.slice(offset, offset + 4);
  };
  const red = color => color[0] > 170 && color[0] > color[1] * 1.5 && color[2] < 150;
  const white = color => color[0] > 245 && color[1] > 245 && color[2] > 245;
  const samples = [engineImage, nativeImage].map(image => [
    white(pixel(image, 100, 100)), red(pixel(image, 160, 100)),
    white(pixel(image, 395, 100)), red(pixel(image, 450, 100)),
  ]);
  const semanticPass = samples.flat().every(Boolean) && fractions.every(([objectBox, userSpace]) =>
    objectBox > 0.45 && objectBox < 0.75 && userSpace > 0.45 && userSpace < 0.75) &&
    Math.abs(fractions[0][0] - fractions[1][0]) < 0.12 &&
    Math.abs(fractions[0][1] - fractions[1][1]) < 0.12;
  // Preserve the existing 3D projection tolerance; semantic pixels and hit
  // targets independently verify each side of the mixed-rule hole and union.
  const pass = semanticPass && engineData.hits.every((value, index) => value === (index % 2 === 1)) &&
    referenceHits.every((value, index) => value === (index % 2 === 1)) &&
    Object.values(regionDiff).every(value => value < 9.5) && fullDiffPercent < 4.8;
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG mixed clip-rule masks follow projected 3D targets at DPR ${dpr}`);
  console.log(JSON.stringify({ dpr, regionDiff, fullDiffPercent, clipFractions: fractions,
    semanticSamples: samples, engineHits: engineData.hits, referenceHits }));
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
