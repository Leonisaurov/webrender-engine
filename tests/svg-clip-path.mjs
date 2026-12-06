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
    const svgClipUnderlay = d.createElement('div');
    svgClipUnderlay.style.cssText = 'position:fixed;left:100px;top:250px;width:100px;height:50px;background:#0a242c;z-index:2147483646';
    const inlineSvg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    inlineSvg.setAttribute('viewBox', '0 0 100 50');
    inlineSvg.style.cssText = 'position:fixed;left:100px;top:250px;width:100px;height:50px;z-index:2147483647';
    const inlineDefs = d.createElementNS(inlineSvg.namespaceURI, 'defs');
    const inlineClip = d.createElementNS(inlineSvg.namespaceURI, 'clipPath');
    inlineClip.setAttribute('id', 'clip-svg-child-half');
    const inlineClipRect = d.createElementNS(inlineSvg.namespaceURI, 'rect');
    inlineClipRect.setAttribute('x', '0'); inlineClipRect.setAttribute('y', '0');
    inlineClipRect.setAttribute('width', '50'); inlineClipRect.setAttribute('height', '50');
    const inlineClipRightRect = d.createElementNS(inlineSvg.namespaceURI, 'rect');
    inlineClipRightRect.setAttribute('x', '75'); inlineClipRightRect.setAttribute('y', '0');
    inlineClipRightRect.setAttribute('width', '25'); inlineClipRightRect.setAttribute('height', '50');
    inlineClip.append(inlineClipRect, inlineClipRightRect); inlineDefs.appendChild(inlineClip);
    const inlineGroup = d.createElementNS(inlineSvg.namespaceURI, 'g');
    inlineGroup.setAttribute('style', 'clip-path:url(#clip-svg-child-half)');
    const inlineRect = d.createElementNS(inlineSvg.namespaceURI, 'rect');
    inlineRect.setAttribute('width', '100'); inlineRect.setAttribute('height', '50');
    inlineRect.setAttribute('fill', '#ff00ff');
    inlineGroup.appendChild(inlineRect); inlineSvg.append(inlineDefs, inlineGroup);
    d.body.append(svgClipUnderlay, inlineSvg);
    const svgObjectClipUnderlay = d.createElement('div');
    svgObjectClipUnderlay.style.cssText = 'position:fixed;left:250px;top:250px;width:100px;height:50px;background:#0a242c;z-index:2147483646';
    const objectInlineSvg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    objectInlineSvg.setAttribute('viewBox', '0 0 100 50');
    objectInlineSvg.style.cssText = 'position:fixed;left:250px;top:250px;width:100px;height:50px;z-index:2147483647';
    const objectDefs = d.createElementNS(objectInlineSvg.namespaceURI, 'defs');
    const objectClip = d.createElementNS(objectInlineSvg.namespaceURI, 'clipPath');
    objectClip.setAttribute('id', 'clip-svg-child-object-half'); objectClip.setAttribute('clipPathUnits', 'objectBoundingBox');
    const objectClipRect = d.createElementNS(objectInlineSvg.namespaceURI, 'rect');
    objectClipRect.setAttribute('width', '50%'); objectClipRect.setAttribute('height', '100%');
    objectClip.appendChild(objectClipRect); objectDefs.appendChild(objectClip);
    const objectRect = d.createElementNS(objectInlineSvg.namespaceURI, 'rect');
    objectRect.setAttribute('width', '100'); objectRect.setAttribute('height', '50'); objectRect.setAttribute('fill', '#20c997');
    objectRect.setAttribute('style', 'clip-path:url(#clip-svg-child-object-half)');
    objectInlineSvg.append(objectDefs, objectRect);
    d.body.append(svgObjectClipUnderlay, objectInlineSvg);
    const mixedUnderlay = d.createElement('div');
    mixedUnderlay.style.cssText = 'position:fixed;left:400px;top:250px;width:100px;height:50px;background:#0a242c;z-index:2147483646';
    const mixedRuleSvg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    mixedRuleSvg.setAttribute('viewBox', '0 0 100 50');
    mixedRuleSvg.style.cssText = 'position:fixed;left:400px;top:250px;width:100px;height:50px;z-index:2147483647';
    const mixedDefs = d.createElementNS(mixedRuleSvg.namespaceURI, 'defs');
    const mixedClip = d.createElementNS(mixedRuleSvg.namespaceURI, 'clipPath');
    mixedClip.setAttribute('id', 'clip-svg-mixed-rules');
    const mixedEvenoddPath = d.createElementNS(mixedRuleSvg.namespaceURI, 'path');
    mixedEvenoddPath.setAttribute('d', 'M0 0H100V50H0Z M20 10H80V40H20Z');
    mixedEvenoddPath.setAttribute('clip-rule', 'evenodd');
    const mixedNonzeroRect = d.createElementNS(mixedRuleSvg.namespaceURI, 'rect');
    mixedNonzeroRect.setAttribute('x', '60'); mixedNonzeroRect.setAttribute('width', '40');
    mixedNonzeroRect.setAttribute('height', '50'); mixedNonzeroRect.setAttribute('clip-rule', 'nonzero');
    mixedClip.append(mixedEvenoddPath, mixedNonzeroRect); mixedDefs.appendChild(mixedClip);
    const mixedGroup = d.createElementNS(mixedRuleSvg.namespaceURI, 'g');
    mixedGroup.setAttribute('style', 'clip-path:url(#clip-svg-mixed-rules)');
    const mixedRect = d.createElementNS(mixedRuleSvg.namespaceURI, 'rect');
    mixedRect.setAttribute('width', '100'); mixedRect.setAttribute('height', '50'); mixedRect.setAttribute('fill', '#ff00ff');
    mixedGroup.appendChild(mixedRect); mixedRuleSvg.append(mixedDefs, mixedGroup);
    d.body.append(mixedUnderlay, mixedRuleSvg);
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
    const inlineSvgClipSamples = [pixel(110, 260), pixel(160, 260), pixel(180, 260), pixel(260, 260), pixel(330, 260)];
    const mixedRuleSamples = [pixel(410, 260), pixel(440, 275), pixel(480, 275)];
    const mixedRuleHitNodes = [hit(410, 260), hit(440, 275), hit(480, 275)];
    const mixedRuleHits = [mixedRuleHitNodes[0] === mixedRect, mixedRuleHitNodes[1] === mixedRuleSvg, mixedRuleHitNodes[2] === mixedRect];
    const hits = [
      hit(110, 150) === targets[0], hit(180, 150) === underlays[0],
      hit(260, 150) === targets[1], hit(290, 165) === underlays[1],
      hit(405, 150) === underlays[2], hit(425, 150) === targets[2], hit(475, 150) === underlays[2],
      hit(560, 150) === targets[3], hit(630, 150) === underlays[3],
      hit(710, 150) === underlays[4],
      hit(860, 150) === targets[5], hit(930, 150) === underlays[5],
    ];
    for (const node of [...underlays, ...targets, svgClipUnderlay, inlineSvg, svgObjectClipUnderlay, objectInlineSvg,
      mixedUnderlay, mixedRuleSvg, svg]) node.remove();
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { samples, hits, inlineSvgClipSamples, mixedRuleSamples, mixedRuleHits };
  });

  const dark = (pixel) => pixel[0] === 10 && pixel[1] === 36 && pixel[2] === 44;
  const ok = actual.samples[0][0] > 240 && dark(actual.samples[1]) &&
    actual.samples[2][1] > 90 && dark(actual.samples[3]) &&
    dark(actual.samples[4]) && actual.samples[5][2] > 240 && dark(actual.samples[6]) &&
    actual.samples[7][0] > 90 && actual.samples[7][2] > 90 && dark(actual.samples[8]) && dark(actual.samples[9]) &&
    actual.samples[10][0] > 240 && actual.samples[10][1] > 240 && dark(actual.samples[11]) &&
    actual.inlineSvgClipSamples[0][0] > 240 && actual.inlineSvgClipSamples[0][2] > 240 && dark(actual.inlineSvgClipSamples[1]) &&
    actual.inlineSvgClipSamples[2][0] > 240 && actual.inlineSvgClipSamples[2][2] > 240 &&
    actual.inlineSvgClipSamples[3][1] > 150 && dark(actual.inlineSvgClipSamples[4]) &&
    actual.mixedRuleSamples[0][0] > 240 && actual.mixedRuleSamples[0][2] > 240 && dark(actual.mixedRuleSamples[1]) &&
    actual.mixedRuleSamples[2][0] > 240 && actual.mixedRuleSamples[2][2] > 240 && actual.mixedRuleHits.every(Boolean) &&
    actual.hits.every(Boolean);
  console.log(`${ok ? 'PASS' : 'FAIL'} SVG clip-path unions mixed child rules and preserves painting and hit-testing`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
