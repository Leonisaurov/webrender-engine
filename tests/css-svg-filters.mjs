import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const engineDocument = engine.document;
    const filterSvg = engineDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
    filterSvg.setAttribute('style', 'position:fixed;left:-10000px;top:0;width:1px;height:1px');
    const filter = engineDocument.createElementNS('http://www.w3.org/2000/svg', 'filter');
    filter.setAttribute('id', 'filter-reference-probe');
    const matrix = engineDocument.createElementNS('http://www.w3.org/2000/svg', 'feColorMatrix');
    matrix.setAttribute('type', 'saturate');
    matrix.setAttribute('values', '0');
    filter.appendChild(matrix);
    filterSvg.appendChild(filter);
    engineDocument.body.appendChild(filterSvg);

    const target = engineDocument.createElement('div');
    target.style.cssText = 'position:fixed;left:30px;top:30px;width:32px;height:32px;background:red;filter:url(#filter-reference-probe) brightness(50%)';
    engineDocument.body.appendChild(target);

    const backdropHost = engineDocument.createElement('div');
    backdropHost.style.cssText = 'position:fixed;left:100px;top:30px;width:32px;height:32px';
    const underlay = engineDocument.createElement('div');
    underlay.style.cssText = 'position:absolute;inset:0;background:red';
    const backdrop = engineDocument.createElement('div');
    backdrop.style.cssText = 'position:absolute;inset:0;backdrop-filter:url(#filter-reference-probe)';
    backdropHost.append(underlay, backdrop);
    engineDocument.body.appendChild(backdropHost);

    const filteredGroup = engineDocument.createElement('div');
    filteredGroup.style.cssText = 'position:fixed;left:200px;top:30px;width:32px;height:32px;background:red;filter:opacity(50%)';
    const overlappingChild = engineDocument.createElement('div');
    overlappingChild.style.cssText = 'position:absolute;left:0;top:0;width:16px;height:32px;background:blue';
    filteredGroup.appendChild(overlappingChild);
    engineDocument.body.appendChild(filteredGroup);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const filtered = sample(46, 46);
    const backdropFiltered = sample(116, 46);
    const groupedFilter = sample(210, 46);
    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = Math.round(32 * dpr); sourceCanvas.height = Math.round(32 * dpr);
    const sourceContext = sourceCanvas.getContext('2d');
    sourceContext.setTransform(dpr, 0, 0, dpr, 0, 0);
    sourceContext.fillStyle = 'red'; sourceContext.fillRect(0, 0, 32, 32);
    sourceContext.fillStyle = 'blue'; sourceContext.fillRect(0, 0, 16, 32);
    const nativeCanvas = document.createElement('canvas');
    nativeCanvas.width = sourceCanvas.width; nativeCanvas.height = sourceCanvas.height;
    const nativeContext = nativeCanvas.getContext('2d');
    nativeContext.setTransform(dpr, 0, 0, dpr, 0, 0);
    nativeContext.fillStyle = 'white'; nativeContext.fillRect(0, 0, 32, 32);
    nativeContext.filter = 'opacity(50%)'; nativeContext.drawImage(sourceCanvas, 0, 0);
    nativeContext.filter = 'none';
    const nativeGroupedFilter = Array.from(nativeContext.getImageData(Math.round(10 * dpr), Math.round(16 * dpr), 1, 1).data);
    const computed = target._computedStyle.get('filter');
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('filter','url(#filter-reference-probe)'),
      CSS.supports('filter','url(#filter-reference-probe) brightness(50%)'),
      CSS.supports('filter','url()'),
      CSS.supports('backdrop-filter','url(#filter-reference-probe)')
    ])`);

    matrix.setAttribute('values', '1');
    engine.flushLayout(); engine.paint();
    const afterFilterMutation = sample(46, 46);
    target.remove(); backdropHost.remove(); filteredGroup.remove(); filterSvg.remove();
    engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { filtered, backdropFiltered, groupedFilter, nativeGroupedFilter, afterFilterMutation, computed, support };
  });

  const grayscale = result.filtered[0] === result.filtered[1] && result.filtered[1] === result.filtered[2] &&
    result.filtered[0] >= 60 && result.filtered[0] <= 66;
  const backdropGrayscale = result.backdropFiltered[0] === result.backdropFiltered[1] &&
    result.backdropFiltered[1] === result.backdropFiltered[2] && result.backdropFiltered[0] >= 125 &&
    result.backdropFiltered[0] <= 130;
  const mutationApplied = result.afterFilterMutation[0] >= 125 && result.afterFilterMutation[1] <= 2 &&
    result.afterFilterMutation[2] <= 2;
  const groupFilterMatches = result.groupedFilter.every((channel, index) =>
    Math.abs(channel - result.nativeGroupedFilter[index]) <= 1);
  const pass = result.support === '[true,true,false,true]' && result.computed ===
    'url(#filter-reference-probe) brightness(50%)' && grayscale && backdropGrayscale && mutationApplied && groupFilterMatches;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS filter and backdrop-filter resolve local SVG filter graphs`);
  if (!pass) console.error(JSON.stringify(result, null, 2));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
