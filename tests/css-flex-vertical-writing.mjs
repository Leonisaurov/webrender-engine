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
  {
    id: 'vertical-inline-flex-in-horizontal-line',
    flow: 'width:180px;height:145px',
    parentSize: 'padding:3px;border:2px solid',
    parent: 'writing-mode:vertical-rl;column-gap:6px;align-items:flex-start',
    children: ['width:20px;height:25px', 'width:35px;height:40px'],
  },
  {
    id: 'vertical-inline-flex-row-wrap-in-vertical-line',
    flow: 'writing-mode:vertical-rl;width:120px;height:70px',
    parentSize: 'padding:2px',
    parent: 'flex-wrap:wrap;column-gap:5px;row-gap:4px;align-items:flex-start',
    children: ['width:18px;height:44px', 'width:25px;height:37px'],
  },
  {
    id: 'vertical-inline-flex-column-in-vertical-line',
    flow: 'writing-mode:vertical-lr;width:120px;height:90px',
    parentSize: 'padding:2px',
    parent: 'flex-direction:column;row-gap:6px;align-items:flex-start',
    children: ['width:18px;height:32px', 'width:25px;height:37px'],
  },
  {
    id: 'vertical-inline-flex-minimum-exceeds-line',
    flow: 'writing-mode:vertical-lr;width:120px;height:29px',
    parent: 'flex-wrap:wrap;column-gap:5px;row-gap:4px;align-items:flex-start',
    children: ['width:18px;height:44px', 'width:25px;height:37px'],
  },
  {
    id: 'vertical-inline-flex-in-rtl-line-with-following-box',
    flow: 'writing-mode:vertical-rl;direction:rtl;width:120px;height:85px',
    parentSize: 'margin-block:4px 6px;margin-inline:3px 5px',
    parent: 'align-items:flex-start;column-gap:3px',
    children: ['width:20px;height:20px', 'width:24px;height:25px'],
    following: true,
  },
  {
    id: 'vertical-inline-flex-followed-by-narrower-line',
    flow: 'writing-mode:vertical-rl;width:120px;height:62px',
    parent: 'align-items:flex-start',
    children: ['width:40px;height:55px'],
    following: true,
  },
  {
    id: 'vertical-row-min-content-height',
    parentSize: 'width:100px;height:min-content',
    parent: 'writing-mode:vertical-rl;align-items:flex-start;flex-wrap:wrap;gap:5px 8px',
    children: ['width:20px;height:31px', 'width:30px;height:42px'],
  },
  {
    id: 'vertical-row-max-content-height',
    parentSize: 'width:100px;height:max-content;box-sizing:border-box;padding:4px;border:2px solid',
    parent: 'writing-mode:vertical-rl;direction:rtl;align-items:flex-start;flex-wrap:wrap;column-gap:8px',
    children: ['width:20px;height:31px;margin-block-start:2px', 'width:30px;height:42px;margin-inline:3px 4px'],
  },
  {
    id: 'vertical-row-max-height-min-content',
    parentSize: 'width:100px;height:105px;max-height:min-content',
    parent: 'writing-mode:vertical-lr;align-items:flex-start;flex-wrap:wrap;column-gap:8px',
    children: ['width:20px;height:31px', 'width:30px;height:42px'],
  },
  {
    id: 'vertical-row-min-height-max-content',
    parentSize: 'width:100px;height:25px;min-height:max-content',
    parent: 'writing-mode:vertical-lr;align-items:flex-start;flex-wrap:wrap;column-gap:8px',
    children: ['width:20px;height:31px', 'width:30px;height:42px'],
  },
  {
    id: 'vertical-column-min-content-height',
    parentSize: 'width:100px;height:min-content',
    parent: 'writing-mode:vertical-lr;direction:rtl;align-items:flex-start;flex-direction:column;row-gap:7px',
    children: ['width:20px;height:31px', 'width:30px;height:42px'],
  },
  {
    id: 'vertical-row-mixed-writing-auto-heights',
    parentSize: 'width:90px;height:auto',
    parent: 'writing-mode:vertical-rl;align-items:flex-start;column-gap:5px;font:16px/20px monospace',
    children: ['width:20px', 'writing-mode:horizontal-tb;width:70px'],
    text: ['AB CD', 'AB CD'],
  },
  {
    id: 'vertical-row-baseline-center',
    parent: 'writing-mode:vertical-rl;align-items:baseline;column-gap:3px',
    children: ['width:40px;height:20px;margin-right:5px', 'width:20px;height:22px'],
  },
  {
    id: 'vertical-lr-row-baseline-sideways',
    parent: 'writing-mode:vertical-lr;text-orientation:sideways;align-items:baseline',
    children: ['width:40px;height:20px', 'width:20px;height:22px'],
  },
  {
    id: 'vertical-row-last-baseline-with-orthogonal-item',
    parent: 'writing-mode:vertical-rl;align-items:last baseline',
    children: ['width:40px;height:20px', 'writing-mode:horizontal-tb;width:20px;height:22px'],
  },
  {
    id: 'vertical-lr-column-rtl-wrap-reverse-baseline',
    parentSize: 'width:100px;height:100px',
    parent: 'writing-mode:vertical-lr;direction:rtl;flex-direction:column;flex-wrap:wrap-reverse;align-items:baseline',
    children: ['width:100px;height:50px'],
  },
  {
    id: 'vertical-rl-column-rtl-wrap-reverse-baseline',
    parentSize: 'width:100px;height:100px',
    parent: 'writing-mode:vertical-rl;direction:rtl;flex-direction:column;flex-wrap:wrap-reverse;align-items:baseline',
    children: ['width:100px;height:50px'],
  },
  {
    id: 'vertical-column-baseline-with-horizontal-items',
    parentSize: 'width:100px;height:100px',
    parent: 'writing-mode:vertical-lr;flex-direction:column;column-gap:0;row-gap:3px;align-items:first baseline;font:16px/20px monospace',
    children: ['writing-mode:horizontal-tb;width:30px;height:28px;padding-top:7px', 'writing-mode:horizontal-tb;width:30px;height:42px', 'width:20px;height:25px'],
    text: ['A', 'X', ''],
  },
  {
    id: 'vertical-row-percent-box-model',
    parent: 'writing-mode:vertical-rl;align-items:flex-start;column-gap:7px',
    children: ['width:20px;height:25px;margin:10%;padding:5%', 'width:20px;height:25px'],
  },
  {
    id: 'vertical-row-percent-box-model-orthogonal-item',
    parent: 'writing-mode:vertical-lr;direction:rtl;align-items:flex-end',
    children: ['writing-mode:horizontal-tb;width:20px;height:25px;margin:10%;padding:5%'],
  },
  {
    id: 'vertical-column-percent-box-model-border-box',
    parentSize: 'width:110px;height:130px;box-sizing:border-box;padding:5px;border:1px solid',
    parent: 'writing-mode:vertical-rl;flex-direction:column;align-items:flex-start;row-gap:7px',
    children: ['width:25px;height:28px;margin-inline:10%;padding:5%', 'width:20px;height:30px'],
  },
  {
    id: 'vertical-row-definite-flex-basis-overrides-height',
    parent: 'writing-mode:vertical-rl;align-items:flex-start;column-gap:5px',
    children: ['width:25px;height:65px;min-height:0;flex:0 0 21px;padding:3px', 'width:20px;height:20px'],
  },
  {
    id: 'vertical-column-definite-flex-basis-overrides-width',
    parent: 'writing-mode:vertical-lr;flex-direction:column;align-items:flex-start',
    children: ['width:65px;height:25px;min-width:0;flex:0 0 21px;padding:4px;box-sizing:border-box', 'width:20px;height:20px'],
  },
  {
    id: 'horizontal-row-definite-flex-basis-overrides-width',
    parent: 'writing-mode:horizontal-tb;align-items:flex-start',
    children: ['width:65px;height:25px;min-width:0;flex:0 0 0px', 'width:20px;height:20px'],
  },
  {
    id: 'vertical-row-nested-max-content-height',
    parentSize: 'width:96px;height:max-content',
    parent: 'writing-mode:vertical-rl;align-items:flex-start;column-gap:6px;font:16px/20px monospace',
    children: ['width:40px', 'width:30px;height:20px'],
    content: ['<div data-inner style="width:20px">AB CD</div><div data-inner style="width:20px">XYZ</div>'],
  },
  {
    id: 'vertical-row-nested-min-content-height',
    parentSize: 'width:96px;height:min-content',
    parent: 'writing-mode:vertical-lr;align-items:flex-start;column-gap:6px;font:16px/20px monospace',
    children: ['width:40px'],
    content: ['<div data-inner style="width:40px">AB CD</div>'],
  },
  ...['row', 'column'].map(direction => ({
    id: `vertical-block-auto-${direction}-wrap`,
    block: true,
    parentSize: 'width:auto;height:auto',
    parent: `writing-mode:vertical-lr;flex-flow:${direction} wrap;align-content:start;row-gap:20%;column-gap:10%`,
    children: ['width:50px;height:50px;flex:none', 'width:50px;height:50px;flex:none'],
  })),
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 1920 } });
  const markup = cases.map((test, index) => {
    const location = `position:fixed;left:${20 + index % 4 * 160}px;top:${20 + Math.floor(index / 4) * 160}px`;
    const declarations = test.block ? `display:flex;${test.parentSize}` : test.flow
      ? `display:inline-flex;vertical-align:top;${test.parentSize ?? ''}`
      : `display:flex;${location};${test.parentSize ?? 'width:110px;height:130px'}`;
    const parent = `<div data-flex-vertical="${test.id}" style="margin:0;padding:0;border:0;${declarations};${test.parent}">${test.children.map((declaration, index) =>
      `<div style="margin:0;padding:0;border:0;${declaration}">${test.content?.[index] ?? test.text?.[index] ?? ''}</div>`).join('')}</div>`;
    if (test.block) return `<div style="${location};width:140px">${parent}</div>`;
    if (!test.flow) return parent;
    const following = test.following
      ? '<span data-following style="display:inline-block;vertical-align:top;width:12px;height:14px"></span>'
      : '';
    return `<div style="${location};font-size:0;line-height:0;${test.flow}">${parent}${following}</div>`;
  }).join('');

  const collect = d => [...d.querySelectorAll('[data-flex-vertical]')].map(parent => {
    const rect = node => {
      const { x, y, width, height } = node._primaryBox ?? node.getBoundingClientRect();
      return [x, y, width, height];
    };
    const id = parent.getAttribute('data-flex-vertical');
    const following = parent.nextElementSibling;
    const children = [...parent.children];
    const boxModel = id.includes('percent-box-model') && !parent._primaryBox
      ? children.map(child => {
        const style = getComputedStyle(child);
        return [style.marginTop, style.marginLeft, style.paddingTop, style.paddingLeft].map(value => Number.parseFloat(value));
      }) : null;
    return {
      id, parent: rect(parent), children: children.map(rect),
      nested: [...parent.querySelectorAll('[data-inner]')].map(rect), boxModel,
      following: following?.hasAttribute('data-following') ? rect(following) : null,
    };
  });

  const html = `<!doctype html><style>html,body{margin:0}</style>${markup}`;
  const fixture = `${base}/vertical-flex-fixture.html`;
  await page.send('Fetch.enable', { patterns: [{ urlPattern: fixture }] });
  const fulfilled = new Promise(resolve => {
    page.on('Fetch.requestPaused', event => resolve(page.send('Fetch.fulfillRequest', {
      requestId: event.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      body: Buffer.from(html).toString('base64'),
    })));
  });
  await page.goto(`${base}/?doc=${encodeURIComponent(fixture)}&vw=700&vh=1920`,
    { waitUntil: 'domcontentloaded', timeout: 30000 });
  await fulfilled;
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 30000 });
  await page.evaluate(() => window.__ENGINE__.ensureScriptRuntime());
  const actual = await page.evaluate(`(${collect})(window.__ENGINE__.document)`);

  const reference = await browser.newPage({ viewport: { width: 700, height: 1920 } });
  await reference.goto('about:blank');
  await reference.evaluate(html => {
    document.open();
    document.write(html);
    document.close();
  }, html);
  const cssom = await page.evaluate(source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(
    `JSON.stringify((${source})(document).filter(test => test.id.startsWith('vertical-inline-flex') || test.id.startsWith('vertical-block-auto') || test.id.includes('percent-box-model')))`
  )), collect.toString());
  const expected = await reference.evaluate(`(${collect})(document)`);

  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = [...actual, ...cssom].flatMap(test => {
    const target = byId.get(test.id);
    const boxes = [{ name: 'parent', actual: test.parent, expected: target.parent },
      ...test.children.map((box, index) => ({ name: `child-${index}`, actual: box, expected: target.children[index] }))];
    test.nested.forEach((value, index) => boxes.push({ name: `nested-${index}`, actual: value, expected: target.nested[index] }));
    if (test.following) boxes.push({ name: 'following', actual: test.following, expected: target.following });
    test.boxModel?.forEach((value, index) => {
      boxes.push({ name: `box-model-${index}`, actual: value, expected: target.boxModel[index], tolerance: 0.025 });
    });
    return boxes.filter(box => box.actual.some((value, axis) => !Number.isFinite(value) || Math.abs(value - box.expected[axis]) > (box.tolerance ?? 1)))
      .map(box => ({ id: test.id, ...box }));
  });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} vertical Flexbox axes and alignment match Chromium`);
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
