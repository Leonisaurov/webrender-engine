import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  {
    id: 'nested-first-child-margin-chain', x: 20, y: 20,
    children: [{ id: 'outer', style: 'margin-top:10px', children: [
      { id: 'middle', style: 'margin-top:20px', children: [
        { id: 'target', style: 'height:10px;margin-top:30px' },
      ] },
    ] }],
  },
  {
    id: 'nested-first-child-positive-negative-margin-set', x: 300, y: 20,
    children: [{ id: 'outer', style: 'margin-top:20px', children: [
      { id: 'middle', style: 'margin-top:-5px', children: [
        { id: 'target', style: 'height:10px;margin-top:10px' },
      ] },
    ] }],
  },
  {
    id: 'empty-block-collapses-through-siblings', x: 200, y: 20,
    children: [
      { id: 'before', style: 'height:10px;margin-bottom:15px' },
      { id: 'empty', style: 'height:0;margin-top:25px;margin-bottom:20px' },
      { id: 'after', style: 'height:10px;margin-top:30px' },
    ],
  },
  {
    id: 'negative-adjacent-margins', x: 20, y: 180,
    children: [
      { id: 'before', style: 'height:10px;margin-bottom:20px' },
      { id: 'after', style: 'height:10px;margin-top:-5px' },
    ],
  },
  {
    id: 'positive-and-negative-margins-collapse-through-empty-block', x: 20, y: 280,
    children: [
      { id: 'before', style: 'height:10px;margin-bottom:20px' },
      { id: 'empty', style: 'height:0;margin-top:-5px;margin-bottom:10px' },
      { id: 'after', style: 'height:10px;margin-top:25px' },
    ],
  },
  {
    id: 'overflow-hidden-stops-parent-child-collapse', x: 200, y: 180,
    children: [{ id: 'parent', style: 'overflow:hidden;margin-top:10px', children: [
      { id: 'target', style: 'height:10px;margin-top:30px' },
    ] }],
  },
  {
    id: 'escaped-bottom-margin-set-through-nested-blocks', x: 300, y: 180,
    hostStyle: 'height:auto;padding-bottom:10px',
    children: [{ id: 'outer', style: 'margin-bottom:15px', children: [
      { id: 'middle', style: 'margin-bottom:-5px', children: [
        { id: 'target', style: 'height:10px;margin-bottom:20px' },
      ] },
    ] }],
  },
  ...['flex', 'grid', 'block'].map((display, index) => ({
    id: 'first-child-outer-margin-' + display, x: 20 + index * 160, y: 310,
    children: [{ id: 'parent', style: 'margin-top:8px', children: [
      { id: 'target', style: `display:${display};box-sizing:content-box;margin-top:20px;height:20px;border-top:2px solid` },
    ] }],
  })),
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 500, height: 360 } });
  await page.goto(`${base}/?vw=500&vh=360`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(cases => {
    const engine = window.__ENGINE__, d = engine.document;
    const makeNode = node => {
      const element = d.createElement('div');
      element.setAttribute('data-margin-case', node.id);
      element.style.cssText = `margin:0;padding:0;border:0;${node.style ?? ''}`;
      for (const child of node.children ?? []) element.appendChild(makeNode(child));
      return element;
    };
    for (const test of cases) {
      const host = d.createElement('div');
      host.setAttribute('data-margin-host', test.id);
      host.style.cssText = `position:fixed;left:${test.x}px;top:${test.y}px;width:150px;${test.hostStyle ?? 'height:120px'};margin:0;padding:0;border:0`;
      for (const node of test.children) host.appendChild(makeNode(node));
      d.body.appendChild(host);
    }
    engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const host = [...d.body.children].find(node => node.getAttribute('data-margin-host') === test.id);
      const hostBox = host._primaryBox;
      const nodes = [...d.body.querySelectorAll('[data-margin-host="' + test.id + '"] [data-margin-case]')].map(node => {
        const box = node._primaryBox;
        return [node.getAttribute('data-margin-case'), box.x, box.y, box.width, box.height];
      });
      return { host: [hostBox.width, hostBox.height], nodes };
    });
  }, cases);

  const reference = await browser.newPage({ viewport: { width: 500, height: 360 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(cases => {
    const html = node => `<div data-margin-case="${node.id}" style="margin:0;padding:0;border:0;${node.style ?? ''}">${(node.children ?? []).map(html).join('')}</div>`;
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${cases.map(test =>
      `<div data-margin-host="${test.id}" style="position:fixed;left:${test.x}px;top:${test.y}px;width:150px;${test.hostStyle ?? 'height:120px'};margin:0;padding:0;border:0">${test.children.map(html).join('')}</div>`).join('')}`);
    document.close();
    return cases.map(test => {
      const host = document.querySelector(`[data-margin-host="${test.id}"]`);
      const { width, height } = host.getBoundingClientRect();
      const nodes = [...host.querySelectorAll('[data-margin-case]')].map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [node.getAttribute('data-margin-case'), x, y, width, height];
      });
      return { host: [width, height], nodes };
    });
  }, cases);

  const mismatches = actual.flatMap((nodes, caseIndex) => {
    const targets = expected[caseIndex];
    const differences = [];
    if (nodes.host.some((value, axis) => Math.abs(value - targets.host[axis]) > 1)) {
      differences.push({ case: cases[caseIndex].id, engineHost: nodes.host, chromiumHost: targets.host });
    }
    for (const [nodeIndex, box] of nodes.nodes.entries()) {
      const target = targets.nodes[nodeIndex] ?? [];
      if (box.slice(1).some((value, axis) => Math.abs(value - target[axis + 1]) > 1)) {
        differences.push({ case: cases[caseIndex].id, engine: box, chromium: target });
      }
    }
    return differences;
  });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} block margin collapse matches Chromium across nested, empty, negative, BFC, and bottom-escape cases`);
  if (mismatches.length) { console.error(JSON.stringify({ mismatches, actual, expected }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
