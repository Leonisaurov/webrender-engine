import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.goto(`${base}/?vw=1000&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const svg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden';
    const defs = d.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const addClip = (id, units, attrs, child) => {
      const clip = d.createElementNS('http://www.w3.org/2000/svg', 'clipPath');
      clip.setAttribute('id', id);
      clip.setAttribute('clipPathUnits', units);
      for (const [name, value] of Object.entries(attrs)) clip.setAttribute(name, value);
      clip.appendChild(child); defs.appendChild(clip); return clip;
    };
    const rect = (attrs) => {
      const element = d.createElementNS('http://www.w3.org/2000/svg', 'rect');
      for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
      element.setAttribute('fill', 'none');
      return element;
    };
    addClip('clip-percent-object', 'objectBoundingBox', {}, rect({ x: '0', y: '0', width: '50%', height: '100%' }));
    const evenodd = d.createElementNS('http://www.w3.org/2000/svg', 'path');
    evenodd.setAttribute('d', 'M0 0 H1 V1 H0 Z M.2 .2 H.8 V.8 H.2 Z');
    evenodd.setAttribute('clip-rule', 'evenodd');
    evenodd.setAttribute('fill', 'none');
    addClip('clip-evenodd', 'objectBoundingBox', {}, evenodd);
    const sourceShape = rect({ x: '0', y: '0', width: '50%', height: '100%' });
    sourceShape.setAttribute('id', 'clip-use-source-shape');
    defs.appendChild(sourceShape);
    const use = d.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#clip-use-source-shape');
    addClip('clip-use', 'objectBoundingBox', {}, use);
    addClip('clip-transformed', 'objectBoundingBox', { transform: 'translate(.2 0)' }, rect({ x: '0', y: '0', width: '.5', height: '1' }));
    addClip('clip-percent-user', 'userSpaceOnUse', {}, rect({ x: '0%', y: '0%', width: '50%', height: '100%' }));
    addClip('clip-empty', 'objectBoundingBox', {}, (() => {
      const hidden = rect({ x: '0', y: '0', width: '1', height: '1' });
      hidden.setAttribute('display', 'none');
      return hidden;
    })());
    svg.appendChild(defs);
    d.body.appendChild(svg);

    const cases = [
      { id: 'percent-object', x: 100, clip: 'clip-percent-object', color: 'red' },
      { id: 'evenodd', x: 250, clip: 'clip-evenodd', color: 'green' },
      { id: 'transformed', x: 400, clip: 'clip-transformed', color: 'blue' },
      { id: 'percent-user', x: 550, clip: 'clip-percent-user', color: 'purple' },
      { id: 'empty', x: 700, clip: 'clip-empty', color: 'orange' },
      { id: 'use', x: 850, clip: 'clip-use', color: 'yellow' },
    ];
    const underlays = [], targets = [];
    for (const item of cases) {
      const underlay = d.createElement('div');
      underlay.style.cssText = `position:fixed;left:${item.x}px;top:140px;width:100px;height:50px;z-index:2147483646;background:rgb(10,36,44)`;
      const target = d.createElement('div');
      target.id = `svg-clip-${item.id}`;
      target.style.cssText = `position:fixed;left:${item.x}px;top:140px;width:100px;height:50px;z-index:2147483647;background:${item.color};clip-path:url(#${item.clip})`;
      d.body.append(underlay, target);
      underlays.push(underlay); targets.push(target);
    }
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data);
    const hit = (x, y) => engine.input.hit({ clientX: x, clientY: y, docX: x + engine.rootScroll.x, docY: y + engine.rootScroll.y })?.element;
    const samples = [
      pixel(110, 150), pixel(180, 150),
      pixel(260, 150), pixel(290, 165),
      pixel(405, 150), pixel(425, 150), pixel(475, 150),
      pixel(560, 150), pixel(630, 150), pixel(710, 150),
      pixel(860, 150), pixel(930, 150),
    ];
    const hits = [
      hit(110, 150) === targets[0], hit(180, 150) === underlays[0],
      hit(260, 150) === targets[1], hit(290, 165) === underlays[1],
      hit(405, 150) === underlays[2], hit(425, 150) === targets[2], hit(475, 150) === underlays[2],
      hit(560, 150) === targets[3], hit(630, 150) === underlays[3],
      hit(710, 150) === underlays[4],
      hit(860, 150) === targets[5], hit(930, 150) === underlays[5],
    ];
    for (const node of [...underlays, ...targets, svg]) node.remove();
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { samples, hits };
  });

  const dark = (pixel) => pixel[0] === 10 && pixel[1] === 36 && pixel[2] === 44;
  const ok = actual.samples[0][0] > 240 && dark(actual.samples[1]) &&
    actual.samples[2][1] > 90 && dark(actual.samples[3]) &&
    dark(actual.samples[4]) && actual.samples[5][2] > 240 && dark(actual.samples[6]) &&
    actual.samples[7][0] > 90 && actual.samples[7][2] > 90 && dark(actual.samples[8]) && dark(actual.samples[9]) &&
    actual.samples[10][0] > 240 && actual.samples[10][1] > 240 && dark(actual.samples[11]) &&
    actual.hits.every(Boolean);
  console.log(`${ok ? 'PASS' : 'FAIL'} SVG clip-path supports percentage units, clip-rule, transforms and hidden geometry`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
