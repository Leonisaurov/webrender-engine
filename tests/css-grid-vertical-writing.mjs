import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  {
    id: 'vertical-rl-explicit-track-placement',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:5px;row-gap:7px',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:1;grid-row:2;width:10px;height:10px;justify-self:end;align-self:end',
      'grid-column:2;grid-row:2;width:10px;height:10px;justify-self:center;align-self:center',
      'grid-column:1;grid-row:2;width:10px;height:10px;justify-self:left;align-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:right;align-self:start',
    ],
  },
  {
    id: 'vertical-lr-spans',
    parent: 'writing-mode:vertical-lr;direction:ltr;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:5px;row-gap:7px',
    children: [
      'grid-column:1/3;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:1;grid-row:1/3;width:10px;height:10px;justify-self:end;align-self:end',
    ],
  },
  {
    id: 'vertical-rl-rtl-columns',
    parent: 'writing-mode:vertical-rl;direction:rtl;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:5px;row-gap:7px',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:2;grid-row:1;width:10px;height:10px;justify-self:end;align-self:end',
    ],
  },
  {
    id: 'vertical-auto-placement',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:20px 30px;grid-template-rows:40px 50px;grid-auto-flow:row;column-gap:5px;row-gap:7px',
    children: Array.from({ length: 4 }, () => 'width:10px;height:10px;justify-self:start;align-self:start'),
  },
  {
    id: 'vertical-rl-content-distribution',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:5px;row-gap:7px;justify-content:space-between;align-content:end',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:2;grid-row:2;width:10px;height:10px;justify-self:start;align-self:start',
    ],
  },
  {
    id: 'vertical-lr-centered-track-distribution',
    parent: 'writing-mode:vertical-lr;direction:ltr;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:5px;row-gap:7px;justify-content:end;align-content:center',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:2;grid-row:2;width:10px;height:10px;justify-self:start;align-self:start',
    ],
  },
  {
    id: 'vertical-safe-unsafe-item-overflow',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:20px 20px;grid-template-rows:20px 20px;column-gap:0;row-gap:0',
    children: [
      'grid-column:1;grid-row:1;width:30px;height:30px;justify-self:safe center;align-self:safe center',
      'grid-column:2;grid-row:2;width:30px;height:30px;justify-self:unsafe center;align-self:unsafe center',
      'grid-column:1;grid-row:2;width:30px;height:30px;justify-self:safe end;align-self:safe end',
    ],
  },
  {
    id: 'vertical-self-alignment-subject-writing-mode',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:20px 20px;grid-template-rows:20px 20px;column-gap:0;row-gap:0',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;writing-mode:vertical-rl;direction:ltr;justify-self:self-start;align-self:self-start',
      'grid-column:1;grid-row:2;width:10px;height:10px;writing-mode:vertical-rl;direction:rtl;justify-self:self-start;align-self:self-start',
      'grid-column:2;grid-row:1;width:10px;height:10px;writing-mode:horizontal-tb;direction:ltr;justify-self:self-start;align-self:self-start',
      'grid-column:2;grid-row:2;width:10px;height:10px;writing-mode:horizontal-tb;direction:rtl;justify-self:self-start;align-self:self-start',
      'grid-column:1;grid-row:2;width:10px;height:10px;writing-mode:vertical-rl;direction:rtl;justify-self:self-end;align-self:self-end',
      'grid-column:2;grid-row:1;width:10px;height:10px;writing-mode:horizontal-tb;direction:rtl;justify-self:self-end;align-self:self-end',
    ],
  },
  {
    id: 'vertical-percentage-track-and-gap-bases',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:25% 25%;grid-template-rows:25% 25%;column-gap:5%;row-gap:5%',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:2;grid-row:2;width:10px;height:10px;justify-self:start;align-self:start',
    ],
  },
  {
    id: 'vertical-fractional-track-bases',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:1fr 2fr;grid-template-rows:1fr 2fr;column-gap:0;row-gap:0',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:2;grid-row:2;width:10px;height:10px;justify-self:start;align-self:start',
    ],
  },
  {
    id: 'vertical-default-stretch-in-both-axes',
    parent: 'writing-mode:vertical-rl;direction:ltr;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:0;row-gap:0',
    children: [
      'grid-column:1;grid-row:1;box-sizing:border-box;padding:2px;border:1px solid black',
      'grid-column:2;grid-row:2;box-sizing:border-box;padding:2px;border:1px solid black',
    ],
  },
  {
    id: 'vertical-independent-axis-stretch',
    parent: 'writing-mode:vertical-lr;direction:ltr;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:0;row-gap:0',
    children: [
      'grid-column:1;grid-row:1;writing-mode:horizontal-tb;justify-self:stretch;align-self:start',
      'grid-column:2;grid-row:2;writing-mode:horizontal-tb;justify-self:start;align-self:stretch',
    ],
  },
  {
    id: 'vertical-auto-inline-size-from-column-tracks',
    parent: 'writing-mode:vertical-rl;direction:rtl;height:auto;grid-template-columns:20px 30px;grid-template-rows:40px 50px;column-gap:5px;row-gap:7px',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:2;grid-row:2;width:10px;height:10px;justify-self:start;align-self:start',
    ],
  },
  {
    id: 'vertical-grid-uses-physical-cell-dimensions',
    parent: 'writing-mode:vertical-rl;direction:rtl;grid-template-columns:25px 40px;grid-template-rows:30px 50px',
    children: [
      'grid-column:1;grid-row:2;width:50%;height:50%;justify-self:start;align-self:start',
      'grid-column:2;grid-row:1;width:100%;height:25%;justify-self:center;align-self:center',
    ],
  },
  {
    id: 'vertical-grid-box-model-percentages',
    parent: 'writing-mode:vertical-lr;grid-template-columns:30px 60px;grid-template-rows:45px 35px',
    children: [
      'grid-column:2;grid-row:1;margin:10%;padding:5%',
      'grid-column:1;grid-row:2;writing-mode:horizontal-tb;box-sizing:content-box;width:10px;height:10px;margin:10%;padding:5%;justify-self:end',
    ],
  },
  {
    id: 'vertical-grid-independent-stretch-with-vertical-items',
    parent: 'writing-mode:vertical-lr;grid-template-columns:30px 45px;grid-template-rows:35px 40px',
    children: [
      'grid-column:1;grid-row:1;justify-self:start;align-self:stretch',
      'grid-column:2;grid-row:2;justify-self:stretch;align-self:start;width:18px',
    ],
    text: ['AB', 'AB'],
    font: 'font:16px/20px monospace',
  },
  {
    id: 'vertical-rl-rtl-multi-track-origins',
    parent: 'writing-mode:vertical-rl;direction:rtl;grid-template-columns:20px 40px;grid-template-rows:30px 50px;column-gap:6px;row-gap:8px',
    children: [
      'grid-column:1/3;grid-row:1;width:10px;height:10px;justify-self:center;align-self:center',
      'grid-column:2;grid-row:1/3;width:10px;height:10px;justify-self:start;align-self:start',
      'grid-column:1/3;grid-row:1/3;width:10px;height:10px;justify-self:end;align-self:end',
    ],
  },
  {
    id: 'vertical-grid-auto-margins-override-alignment',
    parent: 'writing-mode:vertical-rl;direction:rtl;grid-template-columns:40px 60px;grid-template-rows:35px 45px',
    children: [
      'grid-column:1;grid-row:1;width:10px;height:15px;margin:auto;justify-self:end;align-self:end',
      'grid-column:2;grid-row:2;width:20px;height:25px;margin-top:auto;margin-left:auto;justify-self:start;align-self:end',
      'grid-column:2;grid-row:1;width:20px;margin-top:auto',
    ],
    text: ['', '', 'AB'],
    font: 'font:16px/20px monospace',
  },
  {
    id: 'vertical-rl-first-baseline-margins',
    parent: 'writing-mode:vertical-rl;grid-template-columns:30px 30px 30px;grid-template-rows:100px;align-items:baseline',
    children: [
      'grid-column:1;width:20px;height:25px',
      'grid-column:2;width:10px;height:20px;margin-left:10px;margin-right:20px',
      'grid-column:3;width:10px;height:15px;margin-right:20px',
    ],
  },
  {
    id: 'vertical-lr-last-baseline-orthogonal-item',
    parent: 'writing-mode:vertical-lr;direction:rtl;grid-template-columns:40px 40px;grid-template-rows:75px;align-items:last baseline',
    children: [
      'grid-column:1;width:35px;height:30px',
      'grid-column:2;writing-mode:horizontal-tb;width:20px;height:25px;margin-left:6px',
    ],
  },
  {
    id: 'vertical-lr-text-baseline-with-synthesized-baseline',
    parent: 'writing-mode:vertical-lr;grid-template-columns:40px 40px;grid-template-rows:75px;align-items:first baseline',
    children: [
      'grid-column:1;box-sizing:content-box;width:30px;height:30px;padding-left:6px',
      'grid-column:2;width:22px;height:25px',
    ],
    text: ['AB', ''],
    font: 'font:16px/20px monospace',
  },
  {
    id: 'vertical-grid-intrinsic-inline-tracks',
    parent: 'writing-mode:vertical-rl;height:auto;grid-template-columns:min-content max-content;grid-template-rows:40px;column-gap:6px',
    children: [
      'grid-column:1;width:40px',
      'grid-column:2;width:40px',
    ],
    text: ['AB CD', 'AB CD'],
    font: 'font:16px/20px monospace',
  },
  {
    id: 'vertical-grid-indefinite-flexible-inline-tracks',
    parent: 'writing-mode:vertical-lr;height:auto;grid-template-columns:1fr 2fr;grid-template-rows:40px;column-gap:6px',
    children: [
      'grid-column:1;width:10px;height:30px',
      'grid-column:2;width:15px;height:40px',
    ],
  },
  {
    id: 'vertical-grid-intrinsic-inline-track-with-orthogonal-text',
    parent: 'writing-mode:vertical-lr;height:auto;grid-template-columns:max-content;grid-template-rows:30px',
    children: [
      'writing-mode:horizontal-tb',
    ],
    text: ['AB CD'],
    font: 'font:16px/20px monospace',
  },
  {
    id: 'vertical-grid-definite-fractional-minimums',
    parent: 'writing-mode:vertical-lr;height:60px;grid-template-columns:1fr 1fr;grid-template-rows:40px',
    children: [
      'grid-column:1;width:20px;height:15px;justify-self:end',
      'grid-column:2;width:20px;height:40px',
    ],
  },
  {
    id: 'vertical-grid-intrinsic-block-tracks',
    parent: 'writing-mode:vertical-rl;direction:rtl;grid-template-columns:40px;grid-template-rows:min-content max-content;row-gap:6px;align-content:start',
    children: [
      'grid-row:1;width:44px;height:10px;align-self:center',
      'grid-row:2;width:32px;height:18px;align-self:center',
    ],
  },
  {
    id: 'vertical-grid-intrinsic-block-track-with-wrapped-text',
    parent: 'writing-mode:vertical-lr;grid-template-columns:26px;grid-template-rows:max-content;align-content:start',
    children: ['grid-row:1;height:26px;justify-self:start'],
    text: ['AB CD'],
    font: 'font:16px/20px monospace',
  },
  {
    id: 'vertical-grid-intrinsic-block-track-with-content-box',
    parent: 'writing-mode:vertical-lr;grid-template-columns:60px;grid-template-rows:max-content max-content;align-content:start',
    children: [
      'grid-row:1;box-sizing:content-box;width:23px;height:16px;padding-left:10%;margin-right:5%',
      'grid-row:2;width:20px;height:8px',
    ],
  },
  {
    id: 'vertical-grid-cyclic-percent-columns',
    parent: 'writing-mode:vertical-lr;height:auto;grid-template-columns:60% 60%;grid-template-rows:40px',
    children: [
      'grid-column:1;width:20px;height:20px;justify-self:start',
      'grid-column:2;width:20px;height:30px;justify-self:start',
    ],
  },
  {
    id: 'vertical-grid-cyclic-percent-gap',
    parent: 'writing-mode:vertical-rl;height:auto;grid-template-columns:20px 30px;grid-template-rows:40px;column-gap:calc(6px + 25%);overflow:auto',
    children: [
      'grid-column:1;width:20px',
      'grid-column:2;width:20px',
    ],
  },
  {
    id: 'vertical-grid-cyclic-percent-minmax-with-fr-rtl',
    parent: 'writing-mode:vertical-rl;direction:rtl;height:auto;grid-template-columns:minmax(60%, max-content) 1fr;grid-template-rows:40px;column-gap:5px',
    children: [
      'grid-column:1;width:20px;height:15px;justify-self:start',
      'grid-column:2;width:20px;height:30px;justify-self:start',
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
      parent.setAttribute('data-grid-vertical', test.id);
      parent.style.cssText = `position:fixed;left:20px;top:20px;width:140px;height:120px;margin:0;padding:0;border:0;display:grid;${test.parent};${test.font ?? ''}`;
      for (const [index, declaration] of test.children.entries()) {
        const child = d.createElement('div');
        child.style.cssText = `margin:0;padding:0;border:0;${declaration}`;
        if (test.text?.[index]) child.textContent = test.text[index];
        parent.appendChild(child);
      }
      d.body.appendChild(parent);
    }
    engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const parent = [...d.body.children].find(node => node.getAttribute('data-grid-vertical') === test.id);
      const grid = parent._primaryBox;
      return { id: test.id, grid: [grid.x, grid.y, grid.width, grid.height], children: [...parent.children].map(child => {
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
      `<div data-grid-vertical="${test.id}" style="position:fixed;left:20px;top:20px;width:140px;height:120px;margin:0;padding:0;border:0;display:grid;${test.parent};${test.font ?? ''}">${test.children.map((declaration, index) =>
        `<div style="margin:0;padding:0;border:0;${declaration}">${test.text?.[index] ?? ''}</div>`).join('')}</div>`).join('')}`);
    document.close();
    return [...document.querySelectorAll('[data-grid-vertical]')].map(parent => ({
      id: parent.getAttribute('data-grid-vertical'),
      grid: (() => {
        const { x, y, width, height } = parent.getBoundingClientRect();
        return [x, y, width, height];
      })(),
      children: [...parent.children].map(child => {
        const { x, y, width, height } = child.getBoundingClientRect();
        return [x, y, width, height];
      }),
    }));
  }, cases);
  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = actual.flatMap(test => {
    const reference = byId.get(test.id);
    const parentMismatch = test.grid.some((value, axis) => Math.abs(value - reference.grid[axis]) > 1)
      ? [{ id: test.id, parentEngine: test.grid, parentChromium: reference.grid }]
      : [];
    return [...parentMismatch, ...test.children.flatMap((box, index) => {
      const target = reference?.children[index] ?? [];
      return box.some((value, axis) => Math.abs(value - target[axis]) > 1)
        ? [{ id: test.id, child: index, engine: box, chromium: target }]
        : [];
    })];
  });
  const probeScrollableGap = () => {
    const grid = document.querySelector('[data-grid-vertical="vertical-grid-cyclic-percent-gap"]');
    grid.scrollTop = 100;
    return [grid.clientHeight, grid.scrollHeight, grid.scrollTop, grid.lastElementChild.getBoundingClientRect().top];
  };
  const engineScroll = await page.evaluate(source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(
    `JSON.stringify((${source})())`
  )), probeScrollableGap.toString());
  const chromiumScroll = await reference.evaluate(probeScrollableGap);
  if (engineScroll.some((value, index) => Math.abs(value - chromiumScroll[index]) > 1)) {
    mismatches.push({ id: 'vertical-grid-cyclic-percent-gap', engineScroll, chromiumScroll });
  }
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} vertical Grid track axes and alignment match Chromium`);
  if (mismatches.length) {
    console.error(JSON.stringify({ mismatches, actual: actual.filter(test => mismatches.some(mismatch => mismatch.id === test.id)), expected: expected.filter(test => mismatches.some(mismatch => mismatch.id === test.id)) }, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
