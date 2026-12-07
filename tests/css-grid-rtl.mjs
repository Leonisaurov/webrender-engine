import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  {
    id: 'explicit-track-order',
    parent: 'position:fixed;left:20px;top:20px;width:240px;height:40px;display:grid;direction:rtl;grid-template-columns:40px 60px 80px;grid-template-rows:30px;column-gap:0;justify-content:start;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:3;grid-row:1;width:10px;height:10px;justify-self:start',
    ],
  },
  {
    id: 'row-auto-placement',
    parent: 'position:fixed;left:20px;top:100px;width:240px;height:60px;display:grid;direction:rtl;grid-template-columns:40px 50px 60px;grid-template-rows:20px 20px;grid-auto-flow:row;gap:0;justify-content:start;align-content:start',
    children: Array.from({ length: 4 }, () => 'width:10px;height:10px;justify-self:start'),
  },
  {
    id: 'negative-lines-leading-implicit-track',
    parent: 'position:fixed;left:20px;top:80px;width:240px;height:40px;display:grid;direction:rtl;grid-template-columns:40px 60px;grid-auto-columns:30px;grid-template-rows:30px;gap:0;justify-content:start;align-content:start',
    children: [
      'grid-column:-4/-3;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:-3/-2;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:-2/-1;grid-row:1;width:10px;height:10px;justify-self:start',
    ],
  },
  {
    id: 'column-auto-placement-direction',
    parent: 'position:fixed;left:20px;top:140px;width:240px;height:60px;display:grid;direction:rtl;grid-template-columns:40px 50px;grid-template-rows:20px 30px;grid-auto-flow:column;gap:0;justify-content:start;align-content:start',
    children: Array.from({ length: 4 }, () => 'width:10px;height:10px;justify-self:start'),
  },
  {
    id: 'logical-end-track-alignment',
    parent: 'position:fixed;left:20px;top:180px;width:240px;height:40px;display:grid;direction:rtl;grid-template-columns:40px 60px;grid-template-rows:30px;gap:0;justify-content:end;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:start',
    ],
  },
  {
    id: 'rtl-space-between-tracks',
    parent: 'position:fixed;left:20px;top:240px;width:240px;height:40px;display:grid;direction:rtl;grid-template-columns:40px 60px;grid-template-rows:30px;gap:0;justify-content:space-between;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:start',
    ],
  },
  {
    id: 'physical-left-track-alignment',
    parent: 'position:fixed;left:20px;top:300px;width:240px;height:40px;display:grid;direction:rtl;grid-template-columns:40px 60px;grid-template-rows:30px;gap:0;justify-content:left;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:start',
    ],
  },
  {
    id: 'physical-right-track-alignment',
    parent: 'position:fixed;left:20px;top:360px;width:240px;height:40px;display:grid;direction:rtl;grid-template-columns:40px 60px;grid-template-rows:30px;gap:0;justify-content:right;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:start',
    ],
  },
  {
    id: 'rtl-spanning-area-left-edge',
    parent: 'position:fixed;left:20px;top:320px;width:240px;height:40px;display:grid;direction:rtl;grid-template-columns:40px 60px;grid-template-rows:30px;column-gap:10px;row-gap:0;justify-content:start;align-content:start',
    children: ['grid-column:1/3;grid-row:1;width:10px;height:10px;justify-self:start'],
  },
  {
    id: 'logical-self-alignment-with-margins',
    parent: 'position:fixed;left:300px;top:20px;width:200px;height:40px;display:grid;direction:rtl;grid-template-columns:100px 100px;grid-template-rows:30px;gap:0;justify-content:start;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:20px;height:10px;margin-left:5px;margin-right:10px;justify-self:start',
      'grid-column:2;grid-row:1;width:20px;height:10px;margin-left:7px;margin-right:13px;justify-self:end',
    ],
  },
  {
    id: 'ltr-self-end-with-margins',
    parent: 'position:fixed;left:300px;top:100px;width:100px;height:40px;display:grid;direction:ltr;grid-template-columns:100px;grid-template-rows:30px;gap:0;justify-content:start;align-content:start',
    children: ['grid-column:1;grid-row:1;width:20px;height:10px;margin-left:5px;margin-right:10px;justify-self:end'],
  },
  {
    id: 'safe-and-unsafe-justify-alignment-overflow',
    parent: 'position:fixed;left:20px;top:240px;width:80px;height:80px;display:grid;direction:ltr;grid-template-columns:40px;grid-template-rows:20px 20px 20px 20px;gap:0;justify-content:start;justify-items:safe center;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:60px;height:10px',
      'grid-column:1;grid-row:2;width:60px;height:10px;justify-self:unsafe center',
      'grid-column:1;grid-row:3;width:60px;height:10px;justify-self:safe end',
      'grid-column:1;grid-row:4;width:60px;height:10px;justify-self:unsafe end',
    ],
  },
  {
    id: 'self-start-and-end-follow-item-direction',
    parent: 'position:fixed;left:300px;top:180px;width:200px;height:40px;display:grid;direction:rtl;grid-template-columns:100px 100px;grid-template-rows:20px 20px;gap:0;justify-content:start;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:20px;height:10px;direction:ltr;justify-self:self-start',
      'grid-column:1;grid-row:2;width:20px;height:10px;direction:rtl;justify-self:self-start',
      'grid-column:2;grid-row:1;width:20px;height:10px;direction:ltr;justify-self:self-end',
      'grid-column:2;grid-row:2;width:20px;height:10px;direction:rtl;justify-self:self-end',
    ],
  },
  {
    id: 'safe-overflow-uses-rtl-grid-start',
    parent: 'position:fixed;left:130px;top:240px;width:80px;height:40px;display:grid;direction:rtl;grid-template-columns:40px;grid-template-rows:20px 20px;gap:0;justify-content:start;align-content:start',
    children: [
      'grid-column:1;grid-row:1;width:60px;height:10px;justify-self:safe center',
      'grid-column:1;grid-row:2;width:60px;height:10px;justify-self:safe end',
    ],
  },
  {
    id: 'safe-and-unsafe-align-items-self-overflow',
    parent: 'position:fixed;left:220px;top:280px;width:40px;height:120px;display:grid;direction:ltr;grid-template-columns:40px;grid-template-rows:20px 20px 20px 20px 20px 20px;gap:0;justify-content:start;align-content:start;align-items:safe center',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:40px',
      'grid-column:1;grid-row:2;width:10px;height:40px;align-self:unsafe center',
      'grid-column:1;grid-row:3;width:10px;height:40px;align-self:safe end',
      'grid-column:1;grid-row:4;width:10px;height:40px;align-self:unsafe end',
      'grid-column:1;grid-row:5;width:10px;height:10px;align-self:self-start',
      'grid-column:1;grid-row:6;width:10px;height:10px;align-self:self-end',
    ],
  },
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await page.goto(`${base}/?vw=600&vh=400`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(cases => {
    const engine = window.__ENGINE__, d = engine.document;
    for (const test of cases) {
      const parent = d.createElement('div');
      parent.setAttribute('data-grid-rtl', test.id);
      parent.style.cssText = `${test.parent};margin:0;padding:0;border:0`;
      for (const declaration of test.children) {
        const child = d.createElement('div');
        child.style.cssText = `margin:0;padding:0;border:0;${declaration}`;
        parent.appendChild(child);
      }
      d.body.appendChild(parent);
    }
    engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const parent = [...d.body.children].find(node => node.getAttribute('data-grid-rtl') === test.id);
      const grid = parent._primaryBox;
      return { id: test.id, grid: [grid.x, grid.y, grid.width, grid.height, grid.contentW, grid.contentH], children: [...parent.children].map(child => {
        const box = child._primaryBox;
        return [box.x, box.y, box.width, box.height];
      }) };
    });
  }, cases);

  const reference = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(cases => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${cases.map(test =>
      `<div data-grid-rtl="${test.id}" style="${test.parent};margin:0;padding:0;border:0">${test.children.map(declaration =>
        `<div style="margin:0;padding:0;border:0;${declaration}"></div>`).join('')}</div>`).join('')}`);
    document.close();
    return [...document.querySelectorAll('[data-grid-rtl]')].map(parent => ({
      id: parent.getAttribute('data-grid-rtl'),
      children: [...parent.children].map(child => {
        const { x, y, width, height } = child.getBoundingClientRect();
        return [x, y, width, height];
      }),
    }));
  }, cases);

  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = actual.flatMap(test => test.children.flatMap((box, index) => {
    const target = byId.get(test.id)?.children[index] ?? [];
    return box.some((value, axis) => Math.abs(value - target[axis]) > 1)
      ? [{ id: test.id, child: index, engine: box, chromium: target }]
      : [];
  }));
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} CSS Grid RTL track placement and logical alignment match Chromium`);
  console.log(JSON.stringify({ actual, expected }));
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
