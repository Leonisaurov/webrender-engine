import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  {
    id: 'physical-and-logical-self-positions',
    parent: 'position:fixed;left:20px;top:20px;width:100px;height:100px;display:block',
    children: [
      { style: 'width:20px;height:10px;justify-self:start' },
      { style: 'width:20px;height:10px;justify-self:end' },
      { style: 'width:20px;height:10px;justify-self:center' },
      { style: 'width:20px;height:10px;justify-self:left' },
      { style: 'width:20px;height:10px;justify-self:right' },
    ],
  },
  {
    id: 'parent-justify-items-defaults-to-child-auto',
    parent: 'position:fixed;left:160px;top:20px;width:100px;height:30px;display:block;justify-items:center',
    children: [{ style: 'width:20px;height:10px;justify-self:auto' }],
  },
  {
    id: 'safe-and-unsafe-overflow',
    parent: 'position:fixed;left:300px;top:20px;width:100px;height:60px;display:block',
    children: [
      { style: 'width:120px;height:10px;justify-self:safe center' },
      { style: 'width:120px;height:10px;justify-self:unsafe center' },
      { style: 'width:120px;height:10px;justify-self:safe end' },
      { style: 'width:120px;height:10px;justify-self:unsafe end' },
    ],
  },
  {
    id: 'rtl-and-item-self-directions',
    parent: 'position:fixed;left:20px;top:160px;width:100px;height:100px;display:block;direction:rtl',
    children: [
      { style: 'width:20px;height:10px;justify-self:start' },
      { style: 'width:20px;height:10px;justify-self:end' },
      { style: 'width:20px;height:10px;justify-self:left' },
      { style: 'width:20px;height:10px;justify-self:right' },
      { style: 'width:20px;height:10px;direction:ltr;justify-self:self-start' },
      { style: 'width:20px;height:10px;direction:ltr;justify-self:self-end' },
      { style: 'width:20px;height:10px;direction:rtl;justify-self:self-start' },
      { style: 'width:20px;height:10px;direction:rtl;justify-self:self-end' },
      { style: 'width:120px;height:10px;justify-self:safe center' },
      { style: 'width:120px;height:10px;justify-self:unsafe center' },
    ],
  },
  {
    id: 'auto-width-shrink-to-fit-and-center',
    parent: 'position:fixed;left:160px;top:160px;width:120px;height:40px;display:block;justify-items:center',
    children: [
      { style: 'font:20px/20px monospace;white-space:nowrap;justify-self:auto', text: 'XXXX' },
      { style: 'height:10px;justify-self:center' },
    ],
  },
  {
    id: 'auto-margins-take-precedence',
    parent: 'position:fixed;left:300px;top:160px;width:100px;height:20px;display:block',
    children: [{ style: 'width:20px;height:10px;margin-left:auto;margin-right:auto;justify-self:end' }],
  },
  {
    id: 'percentage-and-stretch-widths',
    parent: 'position:fixed;left:20px;top:300px;width:100px;height:50px;display:block',
    children: [
      { style: 'width:50%;height:10px;justify-self:center' },
      { style: 'height:10px;justify-self:stretch' },
      { style: 'width:20px;height:10px;justify-self:stretch' },
    ],
  },
  {
    id: 'vertical-rl-inline-alignment',
    parent: 'position:fixed;left:160px;top:270px;width:120px;height:110px;display:block;writing-mode:vertical-rl',
    children: [
      { style: 'width:15px;height:20px;justify-self:end' },
      { style: 'width:15px;height:20px;justify-self:center;margin-top:3px;margin-bottom:7px' },
      { style: 'width:15px;height:20px;justify-self:left' },
      { style: 'width:15px;height:20px;justify-self:right' },
      { style: 'width:15px;height:125px;justify-self:safe end' },
      { style: 'width:15px;height:125px;justify-self:unsafe end' },
    ],
  },
  {
    id: 'vertical-lr-rtl-self-and-auto-margins',
    parent: 'position:fixed;left:300px;top:270px;width:120px;height:110px;display:block;writing-mode:vertical-lr;direction:rtl;justify-items:center',
    children: [
      { style: 'width:18px;height:20px' },
      { style: 'width:18px;height:20px;direction:ltr;justify-self:self-start' },
      { style: 'width:18px;height:20px;direction:ltr;justify-self:self-end' },
      { style: 'width:18px;height:20px;writing-mode:horizontal-tb;justify-self:self-start' },
      { style: 'width:18px;height:20px;margin-top:auto;margin-bottom:auto;justify-self:end' },
      { style: 'width:18px;justify-self:center;font:16px/20px monospace;white-space:nowrap', text: 'ABCDE' },
    ],
  },
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 500, height: 420 } });
  await page.goto(`${base}/?vw=500&vh=420`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(cases => {
    const engine = window.__ENGINE__, d = engine.document;
    for (const test of cases) {
      const parent = d.createElement('div');
      parent.setAttribute('data-block-justify', test.id);
      parent.style.cssText = `${test.parent};margin:0;padding:0;border:0`;
      for (const declaration of test.children) {
        const child = d.createElement('div');
        child.style.cssText = `margin:0;padding:0;border:0;${declaration.style}`;
        if (declaration.text) child.appendChild(d.createTextNode(declaration.text));
        parent.appendChild(child);
      }
      d.body.appendChild(parent);
    }
    engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const parent = [...d.body.children].find(node => node.getAttribute('data-block-justify') === test.id);
      return [...parent.children].map(child => {
        const box = child._primaryBox;
        return [box.x, box.y, box.width, box.height];
      });
    });
  }, cases);

  const reference = await browser.newPage({ viewport: { width: 500, height: 420 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(cases => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${cases.map(test =>
      `<div data-block-justify="${test.id}" style="${test.parent};margin:0;padding:0;border:0">${test.children.map(declaration =>
        `<div style="margin:0;padding:0;border:0;${declaration.style}">${declaration.text ?? ''}</div>`).join('')}</div>`).join('')}`);
    document.close();
    return [...document.querySelectorAll('[data-block-justify]')].map(parent =>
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
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} block justify-self/justify-items sizing and alignment match Chromium`);
  if (mismatches.length) { console.error(JSON.stringify({ mismatches, actual, expected }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
