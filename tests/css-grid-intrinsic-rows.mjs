import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  'auto auto',
  'min-content max-content',
  'auto max-content',
  'max-content max-content',
  'fit-content(30px) auto',
];
const text = 'alpha beta gamma delta epsilon zeta eta theta';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(({ cases, text }) => {
    const engine = window.__ENGINE__;
    const doc = engine.document;
    const grids = cases.map((tracks, index) => {
      const grid = doc.createElement('div'); grid.className = `intrinsic-row-${index}`;
      const spanning = doc.createElement('div'); spanning.className = 'intrinsic-row-item'; spanning.textContent = text;
      const probe = doc.createElement('i'); probe.className = 'intrinsic-row-probe';
      grid.append(spanning, probe); doc.body.appendChild(grid);
      return { grid, spanning, probe };
    });
    const rules = cases.map((tracks, index) => `.intrinsic-row-${index} { grid-template-rows:${tracks}; }`).join('\n');
    const sheet = window.__auroraParseCSS(`
      ${cases.map((_, index) => `.intrinsic-row-${index}`).join(',')} {
        display:grid; position:fixed; left:0; width:54px; height:400px; margin:0;
        grid-template-columns:52px 1px; column-gap:0; row-gap:0;
        justify-content:start; align-content:start; visibility:hidden;
      }
      ${rules}
      .intrinsic-row-item { grid-column:1; grid-row:1/3; align-self:start; margin:0; font:16px/20px Arial; }
      .intrinsic-row-probe { grid-column:2; grid-row:2; width:1px; height:1px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = grids.map(({ grid, spanning, probe }) => ({
      secondRow: Math.round((probe._primaryBox.y - grid._primaryBox.contentY) * 100) / 100,
      itemHeight: Math.round(spanning._primaryBox.height * 100) / 100,
    }));

    const frame = document.createElement('iframe');
    Object.assign(frame.style, {
      position: 'fixed', left: '-10000px', top: '0', width: '300px', height: '500px',
      border: '0', visibility: 'hidden',
    });
    document.body.append(frame);
    const nativeDoc = frame.contentDocument;
    nativeDoc.documentElement.style.margin = '0'; nativeDoc.body.style.margin = '0';
    const native = cases.map((tracks, index) => {
      const grid = nativeDoc.createElement('div');
      Object.assign(grid.style, {
        display: 'grid', position: 'absolute', left: '0', top: `${index * 80}px`,
        width: '54px', height: '400px', gridTemplateColumns: '52px 1px', gridTemplateRows: tracks,
        columnGap: '0', rowGap: '0', justifyContent: 'start', alignContent: 'start',
        margin: '0', padding: '0', border: '0', font: '16px/20px Arial', visibility: 'hidden',
      });
      const spanning = nativeDoc.createElement('div');
      Object.assign(spanning.style, { gridColumn: '1', gridRow: '1 / 3', alignSelf: 'start', margin: '0' });
      spanning.textContent = text;
      const probe = nativeDoc.createElement('i');
      Object.assign(probe.style, { gridColumn: '2', gridRow: '2', width: '1px', height: '1px', margin: '0' });
      grid.append(spanning, probe); nativeDoc.body.append(grid);
      const result = {
        secondRow: Math.round((probe.getBoundingClientRect().y - grid.getBoundingClientRect().y) * 100) / 100,
        itemHeight: Math.round(spanning.getBoundingClientRect().height * 100) / 100,
      };
      grid.remove();
      return result;
    });

    const indefiniteCases = [
      { id: 'percentage rows', rows: '60% 60%', itemStyles: ['height:20px', 'height:30px'] },
      { id: 'stretch into percentage row', rows: '60%', itemStyles: ['line-height:20px'], text: 'X' },
      { id: 'percentage row gap', rows: '20px 30px', gap: 'calc(6px + 25%)', itemStyles: ['', ''] },
      { id: 'flexible rows', rows: '1fr 2fr', gap: '6px', itemStyles: ['height:30px', 'height:40px'] },
      { id: 'percentage item in cyclic row', rows: '50% 50%', itemStyles: ['height:32px', 'height:50%'], text: 'X' },
      { id: 'definite flexible rows with zero minimum', rows: 'minmax(0, 1fr) minmax(0, 1fr)', height: '60px',
        itemStyles: ['height:42px', 'height:20px'] },
    ];
    const build = d => indefiniteCases.map(test => {
      const grid = d.createElement('div');
      grid.style.cssText = `display:grid;position:fixed;left:0;top:0;width:100px;height:${test.height ?? 'auto'};
        box-sizing:content-box;margin:0;padding:0;border:0;grid-template-columns:50px;
        grid-template-rows:${test.rows};row-gap:${test.gap ?? '0px'};font:16px/20px monospace;`;
      for (const itemStyle of test.itemStyles) {
        const item = d.createElement('div');
        item.style.cssText = `box-sizing:content-box;margin:0;padding:0;border:0;${itemStyle}`;
        if (test.text) item.textContent = test.text;
        grid.appendChild(item);
      }
      d.body.appendChild(grid);
      return grid;
    });
    const actualIndefinite = build(doc);
    const nativeIndefinite = build(nativeDoc);
    engine.flushLayout();
    const read = (grid, index, native) => {
      const getRect = node => native ? node.getBoundingClientRect() : node._primaryBox;
      const parent = getRect(grid);
      return {
        id: indefiniteCases[index].id,
        height: parent.height,
        items: [...grid.children].map(item => {
          const rect = getRect(item);
          return [rect.y - parent.y, rect.height];
        }),
      };
    };
    const indefinite = {
      engine: actualIndefinite.map((grid, index) => read(grid, index, false)),
      chromium: nativeIndefinite.map((grid, index) => read(grid, index, true)),
    };
    for (const grid of actualIndefinite) grid.remove();

    frame.remove();
    for (const { grid } of grids) grid.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return { actual, native, indefinite };
  }, { cases, text });
  const indefinitePass = result.indefinite.engine.every((test, index) => {
    const reference = result.indefinite.chromium[index];
    return Math.abs(test.height - reference.height) < 1 && test.items.every((box, itemIndex) =>
      box.every((value, axis) => Math.abs(value - reference.items[itemIndex][axis]) < 1));
  });
  const pass = indefinitePass && result.actual.length === result.native.length && result.actual.every((actual, index) =>
    Math.abs(actual.secondRow - result.native[index].secondRow) < 1 &&
    Math.abs(actual.itemHeight - result.native[index].itemHeight) < 1);
  console.log(`${pass ? 'PASS' : 'FAIL'} Grid distributes intrinsic row-span contributions like Chromium`);
  if (!pass) console.error(JSON.stringify({ cases, ...result }, null, 2));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
