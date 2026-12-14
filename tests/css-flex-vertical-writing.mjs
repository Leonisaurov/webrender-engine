import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  {
    id: 'vertical-rl-row-ltr',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;align-items:flex-start;justify-content:flex-start;column-gap:10px;row-gap:0',
    children: ['width:20px;height:30px', 'width:20px;height:30px'],
  },
  {
    id: 'vertical-rl-row-rtl',
    parent: 'writing-mode:vertical-rl;direction:rtl;flex-direction:row;align-items:flex-start;justify-content:flex-start;column-gap:5px;row-gap:0',
    children: ['width:20px;height:30px', 'width:20px;height:30px'],
  },
  {
    id: 'vertical-lr-row-ltr',
    parent: 'writing-mode:vertical-lr;direction:ltr;flex-direction:row;align-items:flex-start;justify-content:flex-start;column-gap:8px;row-gap:0',
    children: ['width:20px;height:25px', 'width:20px;height:25px'],
  },
  {
    id: 'vertical-rl-row-reverse',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row-reverse;align-items:flex-start;justify-content:flex-start;column-gap:8px;row-gap:0',
    children: ['width:20px;height:25px', 'width:20px;height:25px'],
  },
  {
    id: 'vertical-rl-column',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:column;align-items:flex-start;justify-content:flex-start;row-gap:10px;column-gap:0',
    children: ['width:20px;height:20px', 'width:20px;height:20px'],
  },
  {
    id: 'vertical-rl-column-rtl',
    parent: 'writing-mode:vertical-rl;direction:rtl;flex-direction:column;align-items:flex-start;justify-content:flex-start;row-gap:10px;column-gap:0',
    children: ['width:20px;height:20px', 'width:20px;height:20px'],
  },
  {
    id: 'vertical-lr-column',
    parent: 'writing-mode:vertical-lr;direction:ltr;flex-direction:column;align-items:flex-start;justify-content:flex-start;row-gap:10px;column-gap:0',
    children: ['width:20px;height:20px', 'width:20px;height:20px'],
  },
  {
    id: 'vertical-rl-column-reverse',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:column-reverse;align-items:flex-start;justify-content:flex-start;row-gap:8px;column-gap:0',
    children: ['width:20px;height:20px', 'width:20px;height:20px'],
  },
  {
    id: 'vertical-row-cross-axis-center',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;align-items:center;justify-content:flex-start;column-gap:5px;row-gap:0',
    children: ['width:20px;height:30px', 'width:20px;height:30px'],
  },
  {
    id: 'vertical-row-cross-axis-end',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;align-items:flex-end;justify-content:flex-start;column-gap:0;row-gap:0',
    children: ['width:20px;height:25px', 'width:20px;height:25px'],
  },
  {
    id: 'vertical-row-wrap-and-row-gap',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;flex-wrap:wrap;align-items:flex-start;align-content:flex-start;justify-content:flex-start;column-gap:6px;row-gap:9px',
    children: ['width:25px;height:45px', 'width:25px;height:45px', 'width:25px;height:45px'],
  },
  {
    id: 'vertical-row-wrap-reverse',
    parent: 'writing-mode:vertical-lr;direction:ltr;flex-direction:row;flex-wrap:wrap-reverse;align-items:flex-start;align-content:flex-start;justify-content:flex-start;column-gap:6px;row-gap:9px',
    children: ['width:25px;height:45px', 'width:25px;height:45px', 'width:25px;height:45px'],
  },
  {
    id: 'vertical-row-main-auto-margin',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;align-items:flex-start;justify-content:flex-start;column-gap:0;row-gap:0',
    children: ['width:20px;height:20px;margin-top:auto'],
  },
  {
    id: 'vertical-row-cross-auto-margins',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;align-items:flex-start;justify-content:flex-start;column-gap:0;row-gap:0',
    children: ['width:20px;height:20px;margin-left:auto;margin-right:auto'],
  },
  {
    id: 'vertical-row-percentage-gaps',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;flex-wrap:wrap;align-items:flex-start;align-content:flex-start;justify-content:flex-start;column-gap:10%;row-gap:10%',
    children: ['width:20px;height:55px', 'width:20px;height:55px', 'width:20px;height:55px'],
  },
  {
    id: 'vertical-row-auto-main-height',
    parentSize: 'width:110px;height:auto',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;align-items:flex-start;justify-content:flex-start;column-gap:7px;row-gap:0',
    children: ['width:20px;height:25px', 'width:20px;height:30px'],
  },
  {
    id: 'vertical-column-auto-main-width',
    parentSize: 'width:auto;height:130px',
    parent: 'writing-mode:vertical-lr;direction:ltr;flex-direction:column;align-items:flex-start;justify-content:flex-start;row-gap:7px;column-gap:0',
    children: ['width:25px;height:20px', 'width:30px;height:20px'],
  },
  {
    id: 'vertical-column-min-content-main-width',
    parentSize: 'width:min-content;height:130px',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:column;align-items:flex-start;justify-content:flex-start;row-gap:7px;column-gap:0',
    children: ['width:25px;height:20px', 'width:30px;height:20px'],
  },
  {
    id: 'vertical-row-wrap-align-content-center',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;flex-wrap:wrap;align-items:flex-start;align-content:center;justify-content:flex-start;column-gap:6px;row-gap:9px',
    children: ['width:25px;height:45px', 'width:25px;height:45px', 'width:25px;height:45px'],
  },
  {
    id: 'vertical-row-wrap-align-content-space-between',
    parent: 'writing-mode:vertical-lr;direction:ltr;flex-direction:row;flex-wrap:wrap;align-items:flex-start;align-content:space-between;justify-content:flex-start;column-gap:6px;row-gap:9px',
    children: ['width:25px;height:45px', 'width:25px;height:45px', 'width:25px;height:45px'],
  },
  {
    id: 'vertical-row-wrap-safe-center-overflow',
    parentSize: 'width:40px;height:130px',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;flex-wrap:wrap;align-items:flex-start;align-content:safe center;justify-content:flex-start;column-gap:6px;row-gap:9px',
    children: ['width:25px;height:45px', 'width:25px;height:45px', 'width:25px;height:45px'],
  },
  {
    id: 'vertical-row-wrap-unsafe-center-overflow',
    parentSize: 'width:40px;height:130px',
    parent: 'writing-mode:vertical-rl;direction:ltr;flex-direction:row;flex-wrap:wrap;align-items:flex-start;align-content:unsafe center;justify-content:flex-start;column-gap:6px;row-gap:9px',
    children: ['width:25px;height:45px', 'width:25px;height:45px', 'width:25px;height:45px'],
  },
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 500 } });
  await page.goto(`${base}/?vw=700&vh=500`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(cases => {
    const engine = window.__ENGINE__, d = engine.document;
    for (let index = 0; index < cases.length; index++) {
      const test = cases[index];
      const parent = d.createElement('div');
      parent.setAttribute('data-flex-vertical', test.id);
      parent.style.cssText = `position:fixed;left:${20 + index % 4 * 160}px;top:${20 + Math.floor(index / 4) * 160}px;${test.parentSize ?? 'width:110px;height:130px'};margin:0;padding:0;border:0;display:flex;${test.parent}`;
      for (const declaration of test.children) {
        const child = d.createElement('div');
        child.style.cssText = `margin:0;padding:0;border:0;${declaration}`;
        parent.appendChild(child);
      }
      d.body.appendChild(parent);
    }
    engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const parent = [...d.body.children].find(node => node.getAttribute('data-flex-vertical') === test.id);
      const box = parent._primaryBox;
      return { id: test.id, parent: [box.x, box.y, box.width, box.height], children: [...parent.children].map(child => {
        const childBox = child._primaryBox;
        return [childBox.x, childBox.y, childBox.width, childBox.height];
      }) };
    });
  }, cases);

  const reference = await browser.newPage({ viewport: { width: 700, height: 500 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(cases => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${cases.map((test, index) =>
      `<div data-flex-vertical="${test.id}" style="position:fixed;left:${20 + index % 4 * 160}px;top:${20 + Math.floor(index / 4) * 160}px;${test.parentSize ?? 'width:110px;height:130px'};margin:0;padding:0;border:0;display:flex;${test.parent}">${test.children.map(declaration =>
        `<div style="margin:0;padding:0;border:0;${declaration}"></div>`).join('')}</div>`).join('')}`);
    document.close();
    return [...document.querySelectorAll('[data-flex-vertical]')].map(parent => {
      const rect = node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height];
      };
      return { id: parent.getAttribute('data-flex-vertical'), parent: rect(parent), children: [...parent.children].map(rect) };
    });
  }, cases);

  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = actual.flatMap(test => {
    const target = byId.get(test.id);
    const boxes = [{ name: 'parent', actual: test.parent, expected: target.parent },
      ...test.children.map((box, index) => ({ name: `child-${index}`, actual: box, expected: target.children[index] }))];
    return boxes.filter(box => box.actual.some((value, axis) => Math.abs(value - box.expected[axis]) > 1))
      .map(box => ({ id: test.id, ...box }));
  });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} vertical Flexbox axes and alignment match Chromium`);
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
