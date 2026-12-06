import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  'min-content min-content',
  'min-content max-content',
  'auto max-content',
  'max-content max-content',
  'auto auto',
  'minmax(0px,max-content) max-content',
  'fit-content(30px) max-content',
  'fit-content(30px) auto',
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${base}/?vw=1440&vh=900`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(cases => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const grids = cases.map((tracks, index) => {
      const grid = d.createElement('div'); grid.className = `intrinsic-span-${index}`;
      const spanning = d.createElement('div'); spanning.className = 'intrinsic-span-item';
      spanning.textContent = index === 6 ? 'a a a a a a' : index === 7 ? 'a a a a a a a a a a a' : 'MMMMMMMM WWWWWWWW';
      const probe = d.createElement('i'); probe.className = 'intrinsic-span-probe';
      grid.append(spanning, probe); d.body.appendChild(grid);
      return { grid, probe };
    });
    const rules = cases.map((tracks, index) => `.intrinsic-span-${index} { grid-template-columns:${tracks}; }`).join('\n');
    const sheet = window.__auroraParseCSS(`
      ${cases.map((_, index) => `.intrinsic-span-${index}`).join(',')} {
        display:grid; width:300px; height:40px; margin:0;
        grid-template-rows:20px 20px; justify-content:start; align-content:start;
      }
      ${rules}
      .intrinsic-span-item { grid-column:1/3; grid-row:1; justify-self:start; margin:0; font:16px/20px Arial; }
      .intrinsic-span-probe { grid-column:2; grid-row:2; width:1px; height:1px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = grids.map(({ grid, probe }) => ({
      secondTrack: Math.round((probe._primaryBox.x - grid._primaryBox.contentX) * 100) / 100,
      itemWidth: Math.round(grid.children[0]._primaryBox.width * 100) / 100,
    }));

    const frame = document.createElement('iframe');
    Object.assign(frame.style, {
      position: 'fixed', left: '-10000px', top: '0', width: '400px', height: '400px',
      border: '0', visibility: 'hidden',
    });
    document.body.append(frame);
    const nd = frame.contentDocument;
    nd.documentElement.style.margin = '0'; nd.body.style.margin = '0';
    const native = cases.map((tracks, index) => {
      const grid = nd.createElement('div');
      Object.assign(grid.style, {
        display: 'grid', position: 'absolute', left: '0', top: `${index * 50}px`,
        width: '300px', height: '40px', gridTemplateColumns: tracks,
        gridTemplateRows: '20px 20px', columnGap: '0', rowGap: '0',
        justifyContent: 'start', alignContent: 'start', boxSizing: 'content-box',
        margin: '0', padding: '0', border: '0', font: '16px/20px Arial', visibility: 'hidden',
      });
      const spanning = nd.createElement('div');
      Object.assign(spanning.style, { gridColumn: '1 / 3', gridRow: '1', justifySelf: 'start', margin: '0' });
      spanning.textContent = index === 6 ? 'a a a a a a' : index === 7 ? 'a a a a a a a a a a a' : 'MMMMMMMM WWWWWWWW';
      const probe = nd.createElement('i');
      Object.assign(probe.style, { gridColumn: '2', gridRow: '2', width: '1px', height: '1px', margin: '0' });
      grid.append(spanning, probe); nd.body.append(grid);
      const x = probe.getBoundingClientRect().x - grid.getBoundingClientRect().x;
      const itemWidth = spanning.getBoundingClientRect().width;
      grid.remove();
      return { secondTrack: Math.round(x * 100) / 100, itemWidth: Math.round(itemWidth * 100) / 100 };
    });

    frame.remove();
    for (const { grid } of grids) grid.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return { actual, native };
  }, cases);

  const pass = result.actual.length === result.native.length && result.actual.every((actual, i) =>
    Math.abs(actual.secondTrack - result.native[i].secondTrack) < 1 &&
    Math.abs(actual.itemWidth - result.native[i].itemWidth) < 1);
  console.log(`${pass ? 'PASS' : 'FAIL'} Grid distributes intrinsic span contributions like Chromium`);
  if (!pass) console.error(JSON.stringify({ cases, ...result }, null, 2));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
