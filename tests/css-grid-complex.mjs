import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const pairs = [];
    const makePair = (gridStyle, itemStyle, text = '', probeCount = 0) => {
      const grid = engine.document.createElement('div');
      grid.setAttribute('style', `position:fixed;left:0;top:0;display:grid;margin:0;padding:0;visibility:hidden;${gridStyle}`);
      const item = engine.document.createElement('div');
      item.setAttribute('style', `margin:0;padding:0;border:0;${itemStyle}`);
      item.textContent = text;
      grid.appendChild(item);
      const probes = Array.from({ length: probeCount }, (_, index) => {
        const probe = engine.document.createElement('i');
        probe.setAttribute('style', `grid-column:${index + 1};grid-row:2;width:1px;height:1px;margin:0`);
        grid.appendChild(probe);
        return probe;
      });
      engine.document.body.appendChild(grid);

      const nativeGrid = document.createElement('div');
      nativeGrid.style.cssText = `position:fixed;left:0;top:0;display:grid;margin:0;padding:0;visibility:hidden;${gridStyle}`;
      const nativeItem = document.createElement('div');
      nativeItem.style.cssText = `margin:0;padding:0;border:0;${itemStyle}`;
      nativeItem.textContent = text;
      nativeGrid.appendChild(nativeItem);
      const nativeProbes = Array.from({ length: probeCount }, (_, index) => {
        const probe = document.createElement('i');
        probe.style.cssText = `grid-column:${index + 1};grid-row:2;width:1px;height:1px;margin:0`;
        nativeGrid.appendChild(probe);
        return probe;
      });
      document.body.appendChild(nativeGrid);
      pairs.push({ grid, item, probes, nativeGrid, nativeItem, nativeProbes });
    };

    makePair('width:360px;grid-template-columns:auto auto auto;grid-template-rows:24px 24px;column-gap:0;row-gap:0;justify-content:start;align-content:start;font:16px/20px Arial',
      'grid-column:1/4;grid-row:1', 'MMMMMMMMMMMMMMMMMMMMMMMM', 3);
    makePair('width:300px;grid-template-columns:max-content max-content;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start;font:16px/20px Arial',
      'grid-column:1/3;grid-row:1;width:auto;height:10px;justify-self:start', 'alpha beta gamma', 2);
    makePair('width:300px;grid-template-columns:fit-content(30px) max-content;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start;font:16px/20px Arial',
      'grid-column:1/3;grid-row:1;width:auto;height:10px;justify-self:start', 'a a a a a a', 2);
    makePair('width:300px;grid-template-columns:fit-content(30px) auto;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start;font:16px/20px Arial',
      'grid-column:1/3;grid-row:1;width:auto;height:10px;justify-self:start', 'a a a a a a a a a a a', 2);
    makePair('width:300px;grid-template-columns:auto 1fr;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start;font:16px/20px Arial',
      'grid-column:1/3;grid-row:1;width:auto;height:10px;justify-self:start', 'alpha beta gamma', 2);
    makePair('width:300px;grid-template-columns:auto 1fr;grid-template-rows:80px;column-gap:0;row-gap:0;justify-content:start;align-content:start;font:16px/20px Arial',
      'grid-column:1/3;grid-row:1;width:auto;height:auto;justify-self:start', 'alpha beta gamma', 2);
    makePair('width:300px;grid-template-columns:auto 1fr;grid-template-rows:80px;column-gap:0;row-gap:0;justify-content:start;justify-items:start;align-content:start;font:16px/20px Arial',
      'grid-column:1/3;grid-row:1;width:auto;height:auto', 'alpha beta gamma', 2);
    makePair('width:240px;grid-template-columns:[edge] 40px [edge] 50px [edge] 60px;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start',
      'grid-column-start:4 edge;grid-column-end:span 1;grid-row:1;width:20px;height:10px');
    makePair('width:240px;grid-template-columns:[edge] 40px [edge] 50px [edge] 60px;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start',
      'grid-column-start:1;grid-column-end:span edge 4;grid-row:1;height:10px');
    makePair('width:90px;grid-template-columns:[col] 40px [col] 50px;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start',
      'grid-column-start:c\\6fl 2;grid-column-end:span 1;grid-row:1;width:20px;height:10px');
    makePair('width:90px;grid-template-columns:[línea] 40px [línea] 50px;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start',
      'grid-column-start:línea 2;grid-column-end:span 1;grid-row:1;width:20px;height:10px');
    makePair('width:90px;grid-template-columns:[my\\20 name] 40px [my\\20 name] 50px;grid-template-rows:24px;column-gap:0;row-gap:0;justify-content:start;align-content:start',
      'grid-column-start:my\\20 name 2;grid-column-end:span 1;grid-row:1;width:20px;height:10px');

    const edgeCases = [];
    const makeEdgeCase = (gridStyle, itemStyles, texts = []) => {
      const grid = engine.document.createElement('div');
      grid.setAttribute('style', `position:fixed;left:0;top:0;display:grid;margin:0;padding:0;visibility:hidden;${gridStyle}`);
      const items = itemStyles.map((style, index) => {
        const item = engine.document.createElement('div');
        item.setAttribute('style', `margin:0;padding:0;border:0;${style}`);
        item.textContent = texts[index] ?? '';
        grid.appendChild(item);
        return item;
      });
      engine.document.body.appendChild(grid);
      const nativeGrid = document.createElement('div');
      nativeGrid.style.cssText = `position:fixed;left:0;top:0;display:grid;margin:0;padding:0;visibility:hidden;${gridStyle}`;
      const nativeItems = itemStyles.map((style, index) => {
        const item = document.createElement('div'); item.style.cssText = `margin:0;padding:0;border:0;${style}`;
        item.textContent = texts[index] ?? '';
        nativeGrid.appendChild(item); return item;
      });
      document.body.appendChild(nativeGrid);
      edgeCases.push({ grid, items, nativeGrid, nativeItems });
    };
    makeEdgeCase('width:120px;height:30px;grid-template-columns:30px 40px 50px;grid-template-rows:10px 20px;justify-content:start;align-content:start', [
      'grid-column:-2/-1;grid-row:-2/-1', 'grid-column:1/-1;grid-row:1/-1',
    ]);
    makeEdgeCase('width:150px;height:80px;grid-template-columns:40px 50px;grid-template-rows:20px 30px;grid-auto-columns:30px;grid-auto-rows:15px;justify-content:start;align-content:start', [
      'grid-column:-4/-3;grid-row:-4/-3;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:1;grid-row:1',
    ]);
    makeEdgeCase('width:100px;height:60px;grid-template-columns:50px;grid-template-rows:20px;grid-auto-columns:25px;grid-auto-rows:20px;grid-auto-flow:row;justify-content:start;align-content:start', [
      'grid-column:span 2;height:10px;align-self:start', 'width:1px;height:10px',
    ]);
    makeEdgeCase('width:100px;height:100px;grid-template-columns:100px;grid-template-rows:1fr 1fr;justify-content:start;align-content:start', [
      'grid-row:1;height:80px;align-self:start', 'grid-row:2;height:auto',
    ]);
    makeEdgeCase('width:100px;height:100px;grid-template-columns:100px;grid-template-rows:.25fr .25fr;justify-content:start;align-content:start', [
      'grid-row:1;height:auto', 'grid-row:2;height:auto',
    ]);
    makeEdgeCase('width:100px;grid-template-columns:100px;grid-template-rows:minmax(40px,50px) auto;row-gap:0;justify-content:start;align-content:start', [
      'grid-row:1/span 2;height:150px;align-self:start',
      'grid-row:1;width:1px;height:1px;align-self:start',
      'grid-row:2;width:1px;height:1px;align-self:start',
    ]);
    makeEdgeCase('width:100px;height:20px;grid-template-columns:.25fr .25fr;grid-template-rows:20px;justify-content:start;align-content:start', [
      'grid-column:1;grid-row:1;height:10px;align-self:start',
      'grid-column:2;grid-row:1;height:10px;align-self:start',
    ]);
    makeEdgeCase('width:360px;height:20px;grid-template-columns:repeat(auto-fill,[start] 100px [mid] 50px);grid-template-rows:20px;column-gap:10px;row-gap:0;justify-content:start;align-content:start', [
      'grid-column:1;grid-row:1;height:10px;align-self:start',
      'grid-column:2;grid-row:1;height:10px;align-self:start',
      'grid-column:3;grid-row:1;height:10px;align-self:start',
      'grid-column:mid 2/span 1;grid-row:1;height:10px;align-self:start',
    ]);
    makeEdgeCase('width:100px;height:240px;grid-template-columns:100px;grid-template-rows:repeat(auto-fill,40px 30px);column-gap:0;row-gap:10px;justify-content:start;align-content:start', [
      'grid-column:1;grid-row:1;width:10px;height:10px;align-self:start',
      'grid-column:1;grid-row:2;width:10px;height:10px;align-self:start',
      'grid-column:1;grid-row:3;width:10px;height:10px;align-self:start',
      'grid-column:1;grid-row:4;width:10px;height:10px;align-self:start',
    ]);
    makeEdgeCase('width:200px;height:100px;grid-template-columns:100px 100px;grid-template-rows:80px;column-gap:0;row-gap:0;justify-content:start;justify-items:start;align-items:baseline;align-content:start', [
      'grid-column:1;grid-row:1;font:20px/1 Arial;width:auto;height:auto',
      'grid-column:2;grid-row:1;font:40px/1 Arial;width:auto;height:auto',
    ], ['small', 'Large']);
    makeEdgeCase('width:200px;height:100px;grid-template-columns:100px 100px;grid-template-rows:80px;column-gap:0;row-gap:0;justify-content:start;justify-items:start;align-items:last baseline;align-content:start', [
      'grid-column:1;grid-row:1;font:20px/1 Arial;width:auto;height:auto',
      'grid-column:2;grid-row:1;font:40px/1 Arial;width:auto;height:auto',
    ], ['small', 'Large']);

    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const measure = (grid, item) => ({
      x: Math.round((item._primaryBox.x - grid._primaryBox.contentX) * 100) / 100,
      width: Math.round(item._primaryBox.width * 100) / 100,
    });
    const actual = pairs.map(({ grid, item, probes }) => ({
      ...measure(grid, item), tracks: probes.map(probe => measure(grid, probe).x),
    }));
    const expected = pairs.map(({ nativeGrid, nativeItem, nativeProbes }) => {
      const gridRect = nativeGrid.getBoundingClientRect();
      const itemRect = nativeItem.getBoundingClientRect();
      return {
        x: Math.round((itemRect.x - gridRect.x) * 100) / 100,
        width: Math.round(itemRect.width * 100) / 100,
        tracks: nativeProbes.map(probe => Math.round((probe.getBoundingClientRect().x - gridRect.x) * 100) / 100),
      };
    });
    const measureEdge = (grid, items) => items.map(item => {
      const box = item._primaryBox;
      return [
        Math.round((box.x - grid._primaryBox.contentX) * 100) / 100,
        Math.round((box.y - grid._primaryBox.contentY) * 100) / 100,
        Math.round(box.width * 100) / 100,
        Math.round(box.height * 100) / 100,
      ];
    });
    const edgeActual = edgeCases.map(({ grid, items }) => measureEdge(grid, items));
    const edgeExpected = edgeCases.map(({ nativeGrid, nativeItems }) => {
      const gridRect = nativeGrid.getBoundingClientRect();
      return nativeItems.map(item => {
        const rect = item.getBoundingClientRect();
        return [rect.x - gridRect.x, rect.y - gridRect.y, rect.width, rect.height]
          .map(value => Math.round(value * 100) / 100);
      });
    });
    pairs.forEach(({ grid, nativeGrid }) => { grid.remove(); nativeGrid.remove(); });
    edgeCases.forEach(({ grid, nativeGrid }) => { grid.remove(); nativeGrid.remove(); });
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument();
    return {
      actual, expected, edgeActual, edgeExpected,
      supports: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('grid-column-start', '4 edge'),
        CSS.supports('grid-row-end', 'span 4 edge'),
        CSS.supports('grid-column-start', 'edge 0'),
        CSS.supports('grid-column-start', 'c' + String.fromCharCode(92) + '6fl 2'),
        CSS.supports('grid-column-start', 'línea 2'),
        CSS.supports('grid-column-start', 'my' + String.fromCharCode(92) + '20 name 2'),
        CSS.supports('grid-template-columns', 'repeat(auto-fill,minmax(auto,100px))'),
        CSS.supports('grid-template-columns', 'repeat(auto-fill,100px) repeat(auto-fit,50px)')
      ])`)),
      nativeSupports: [
        CSS.supports('grid-column-start', 'c' + String.fromCharCode(92) + '6fl 2'),
        CSS.supports('grid-column-start', 'línea 2'),
        CSS.supports('grid-column-start', 'my' + String.fromCharCode(92) + '20 name 2'),
        CSS.supports('grid-template-columns', 'repeat(auto-fill,minmax(auto,100px))'),
        CSS.supports('grid-template-columns', 'repeat(auto-fill,100px) repeat(auto-fit,50px)'),
      ],
    };
  });
  const mismatches = result.actual.flatMap((item, index) =>
    Math.abs(item.x - result.expected[index].x) > 1 || Math.abs(item.width - result.expected[index].width) > 1 ||
      item.tracks.some((x, trackIndex) => Math.abs(x - result.expected[index].tracks[trackIndex]) > 1)
      ? [{ actual: item, expected: result.expected[index] }] : []);
  const edgeMismatches = result.edgeActual.flatMap((items, caseIndex) => items.flatMap((item, itemIndex) =>
    item.some((value, dimension) => Math.abs(value - result.edgeExpected[caseIndex][itemIndex][dimension]) > 1)
      ? [{ caseIndex, itemIndex, actual: item, expected: result.edgeExpected[caseIndex][itemIndex] }] : []));
  const passed = mismatches.length === 0 && edgeMismatches.length === 0 &&
    JSON.stringify(result.supports) === '[true,true,false,true,true,true,true,false]' &&
    JSON.stringify(result.nativeSupports) === '[true,true,true,true,false]';
  console.log(`${passed ? 'PASS' : 'FAIL'} Grid spans, fr sizing, and auto-repeat match Chromium`);
  if (!passed) console.error(JSON.stringify({ ...result, mismatches, edgeMismatches }));
  if (!passed) process.exitCode = 1;
} finally {
  await browser.close();
}
