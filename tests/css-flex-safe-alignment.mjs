import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  {
    id: 'main-safe-center-overflow',
    parent: 'position:fixed;left:20px;top:20px;width:100px;height:30px;display:flex;justify-content:safe center;align-items:flex-start',
    children: ['flex:0 0 80px;height:10px', 'flex:0 0 80px;height:10px'],
  },
  {
    id: 'main-unsafe-center-overflow',
    parent: 'position:fixed;left:20px;top:60px;width:100px;height:30px;display:flex;justify-content:unsafe center;align-items:flex-start',
    children: ['flex:0 0 80px;height:10px', 'flex:0 0 80px;height:10px'],
  },
  {
    id: 'main-safe-and-unsafe-end-overflow',
    parent: 'position:fixed;left:160px;top:20px;width:100px;height:70px;display:flex;flex-direction:column;justify-content:safe end',
    children: ['flex:0 0 40px;width:20px;height:40px', 'flex:0 0 40px;width:20px;height:40px'],
  },
  {
    id: 'main-unsafe-end-overflow',
    parent: 'position:fixed;left:160px;top:100px;width:100px;height:70px;display:flex;flex-direction:column;justify-content:unsafe end',
    children: ['flex:0 0 40px;width:20px;height:40px', 'flex:0 0 40px;width:20px;height:40px'],
  },
  {
    id: 'reverse-main-safe-overflow',
    parent: 'position:fixed;left:300px;top:20px;width:100px;height:30px;display:flex;flex-direction:row-reverse;justify-content:safe center;align-items:flex-start',
    children: ['flex:0 0 80px;height:10px', 'flex:0 0 80px;height:10px'],
  },
  {
    id: 'cross-safe-and-unsafe-overflow',
    parent: 'position:fixed;left:20px;top:110px;width:100px;height:30px;display:flex;align-items:flex-start',
    children: [
      'flex:0 0 10px;height:50px;align-self:safe center',
      'flex:0 0 10px;height:50px;align-self:unsafe center',
      'flex:0 0 10px;height:50px;align-self:safe end',
      'flex:0 0 10px;height:50px;align-self:unsafe end',
    ],
  },
  {
    id: 'align-items-safe-in-column-cross-axis',
    parent: 'position:fixed;left:160px;top:110px;width:30px;height:100px;display:flex;flex-direction:column;align-items:safe center',
    children: [
      'flex:0 0 10px;width:50px;height:10px',
      'flex:0 0 10px;width:50px;height:10px;align-self:unsafe center',
    ],
  },
  {
    id: 'safe-and-self-alignment-in-rtl-column-cross-axis',
    parent: 'position:fixed;left:240px;top:180px;width:30px;height:60px;display:flex;flex-direction:column;direction:rtl;align-items:safe center',
    children: [
      'flex:0 0 10px;width:50px;height:10px',
      'flex:0 0 10px;width:50px;height:10px;align-self:unsafe center',
      'flex:0 0 10px;width:10px;height:10px;direction:ltr;align-self:self-start',
      'flex:0 0 10px;width:10px;height:10px;direction:ltr;align-self:self-end',
      'flex:0 0 10px;width:10px;height:10px;direction:rtl;align-self:self-start',
      'flex:0 0 10px;width:10px;height:10px;direction:rtl;align-self:self-end',
    ],
  },
  {
    id: 'multiline-align-content-safe-center-overflow',
    parent: 'position:fixed;left:240px;top:110px;width:50px;height:30px;display:flex;flex-wrap:wrap;align-content:safe center;align-items:flex-start',
    children: ['flex:0 0 50px;height:20px', 'flex:0 0 50px;height:20px'],
  },
  {
    id: 'multiline-align-content-unsafe-center-overflow',
    parent: 'position:fixed;left:340px;top:110px;width:50px;height:30px;display:flex;flex-wrap:wrap;align-content:unsafe center;align-items:flex-start',
    children: ['flex:0 0 50px;height:20px', 'flex:0 0 50px;height:20px'],
  },
  {
    id: 'multiline-align-content-unsafe-end-overflow',
    parent: 'position:fixed;left:440px;top:110px;width:50px;height:30px;display:flex;flex-wrap:wrap;align-content:unsafe end;align-items:flex-start',
    children: ['flex:0 0 50px;height:20px', 'flex:0 0 50px;height:20px'],
  },
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 260 } });
  await page.goto(`${base}/?vw=600&vh=260`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(cases => {
    const engine = window.__ENGINE__, d = engine.document;
    for (const test of cases) {
      const parent = d.createElement('div');
      parent.setAttribute('data-flex-alignment', test.id);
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
      const parent = [...d.body.children].find(node => node.getAttribute('data-flex-alignment') === test.id);
      return [...parent.children].map(child => {
        const box = child._primaryBox;
        return [box.x, box.y, box.width, box.height];
      });
    });
  }, cases);

  const reference = await browser.newPage({ viewport: { width: 600, height: 260 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(cases => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${cases.map(test =>
      `<div data-flex-alignment="${test.id}" style="${test.parent};margin:0;padding:0;border:0">${test.children.map(declaration =>
        `<div style="margin:0;padding:0;border:0;${declaration}"></div>`).join('')}</div>`).join('')}`);
    document.close();
    return [...document.querySelectorAll('[data-flex-alignment]')].map(parent =>
      [...parent.children].map(child => {
        const { x, y, width, height } = child.getBoundingClientRect();
        return [x, y, width, height];
      }));
  }, cases);

  const mismatches = actual.flatMap((children, caseIndex) => children.flatMap((box, childIndex) => {
    const target = expected[caseIndex]?.[childIndex] ?? [];
    return box.some((value, axis) => Math.abs(value - target[axis]) > 1)
      ? [{ id: cases[caseIndex].id, child: childIndex, engine: box, chromium: target }]
      : [];
  }));
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} Flexbox safe/unsafe main, cross, and multiline alignment match Chromium`);
  if (mismatches.length) { console.error(JSON.stringify({ mismatches, actual, expected }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
