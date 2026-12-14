import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  {
    id: 'positive-margin-consumed-by-clearance', x: 20, y: 20,
    floats: [{ id: 'left', style: 'float:left;width:50px;height:40px' }],
    clear: 'clear:left;margin-top:15px',
  },
  {
    id: 'positive-margin-exceeds-float-bottom', x: 180, y: 20,
    floats: [{ id: 'left', style: 'float:left;width:50px;height:40px' }],
    clear: 'clear:left;margin-top:55px',
  },
  {
    id: 'negative-margin-with-clearance', x: 340, y: 20,
    floats: [{ id: 'left', style: 'float:left;width:50px;height:40px' }],
    clear: 'clear:left;margin-top:-10px',
  },
  {
    id: 'both-clears-the-tallest-left-and-right-float', x: 20, y: 150,
    floats: [
      { id: 'left', style: 'float:left;width:50px;height:40px' },
      { id: 'right', style: 'float:right;width:50px;height:65px' },
    ],
    clear: 'clear:both;margin-top:10px',
  },
  {
    id: 'left-ignores-opposite-side-float', x: 180, y: 150,
    floats: [
      { id: 'left', style: 'float:left;width:50px;height:35px' },
      { id: 'right', style: 'float:right;width:50px;height:75px' },
    ],
    clear: 'clear:left;margin-top:8px',
  },
  {
    id: 'right-ignores-opposite-side-float', x: 340, y: 150,
    floats: [
      { id: 'left', style: 'float:left;width:50px;height:75px' },
      { id: 'right', style: 'float:right;width:50px;height:35px' },
    ],
    clear: 'clear:right;margin-top:8px',
  },
  {
    id: 'float-margin-edge-is-cleared', x: 340, y: 150,
    floats: [{ id: 'left', style: 'float:left;width:50px;height:40px;margin-bottom:15px' }],
    clear: 'clear:left;margin-top:10px',
  },
  {
    id: 'inline-start-clear-ltr', x: 20, y: 280, direction: 'ltr',
    floats: [
      { id: 'left', style: 'float:left;width:50px;height:35px' },
      { id: 'right', style: 'float:right;width:50px;height:75px' },
    ],
    clear: 'clear:inline-start;margin-top:8px',
  },
  {
    id: 'inline-start-clear-rtl', x: 180, y: 280, direction: 'rtl',
    floats: [
      { id: 'left', style: 'float:left;width:50px;height:75px' },
      { id: 'right', style: 'float:right;width:50px;height:35px' },
    ],
    clear: 'clear:inline-start;margin-top:8px',
  },
  {
    id: 'descendant-clear-inherits-the-float-context', x: 340, y: 280,
    floats: [{ id: 'left', style: 'float:left;width:50px;height:55px' }],
    wrapperStyle: 'margin:0;padding:0;border:0',
    clear: 'clear:left;margin-top:12px',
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
      const host = d.createElement('div');
      host.setAttribute('data-clear-case', test.id);
      host.style.cssText = `position:fixed;left:${test.x}px;top:${test.y}px;display:flow-root;width:120px;margin:0;padding:0;border:0;direction:${test.direction ?? 'ltr'}`;
      for (const float of test.floats) {
        const child = d.createElement('div');
        child.setAttribute('data-clear-box', float.id);
        child.style.cssText = `margin:0;padding:0;border:0;${float.style}`;
        host.appendChild(child);
      }
      let clearParent = host;
      if (test.wrapperStyle) {
        clearParent = d.createElement('div');
        clearParent.setAttribute('data-clear-wrapper', '');
        clearParent.style.cssText = test.wrapperStyle;
        host.appendChild(clearParent);
      }
      const clear = d.createElement('div');
      clear.setAttribute('data-clear-box', 'clear');
      clear.style.cssText = `width:100%;height:10px;margin:0;padding:0;border:0;${test.clear}`;
      clearParent.appendChild(clear);
      d.body.appendChild(host);
    }
    engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const host = [...d.body.children].find(node => node.getAttribute('data-clear-case') === test.id);
      const bounds = node => {
        const box = node._primaryBox;
        return [box.x, box.y, box.width, box.height];
      };
      return { id: test.id, host: bounds(host), children: [...host.querySelectorAll('[data-clear-box]')].map(node => bounds(node)) };
    });
  }, cases);

  const reference = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(cases => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${cases.map(test =>
      `<div data-clear-case="${test.id}" style="position:fixed;left:${test.x}px;top:${test.y}px;display:flow-root;width:120px;margin:0;padding:0;border:0;direction:${test.direction ?? 'ltr'}">${
        test.floats.map(float => `<div data-clear-box="${float.id}" style="margin:0;padding:0;border:0;${float.style}"></div>`).join('') +
        (test.wrapperStyle
          ? `<div style="${test.wrapperStyle}"><div data-clear-box="clear" style="width:100%;height:10px;margin:0;padding:0;border:0;${test.clear}"></div></div>`
          : `<div data-clear-box="clear" style="width:100%;height:10px;margin:0;padding:0;border:0;${test.clear}"></div>`)
      }</div>`).join('')}`);
    document.close();
    return [...document.querySelectorAll('[data-clear-case]')].map(host => {
      const bounds = node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height];
      };
      return { id: host.getAttribute('data-clear-case'), host: bounds(host), children: [...host.querySelectorAll('[data-clear-box]')].map(node => bounds(node)) };
    });
  }, cases);

  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = actual.flatMap(test => {
    const target = byId.get(test.id);
    const boxes = [{ name: 'host', actual: test.host, expected: target.host },
      ...test.children.map((box, index) => ({ name: `child-${index}`, actual: box, expected: target.children[index] }))];
    return boxes.filter(box => box.actual.some((value, axis) => Math.abs(value - box.expected[axis]) > 0.75))
      .map(box => ({ id: test.id, ...box }));
  });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} CSS clearance and collapsed top margins match Chromium`);
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
