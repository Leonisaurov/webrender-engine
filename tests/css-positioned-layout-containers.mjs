import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  { id: 'fixed-grid', tag: 'div', position: 'fixed', display: 'grid', left: 30, top: 30,
    parentLayout: 'grid-template-columns:40px;grid-template-rows:30px;justify-items:start;align-items:start' },
  { id: 'fixed-flex', tag: 'div', position: 'fixed', display: 'flex', left: 30, top: 100,
    parentLayout: 'justify-content:flex-start;align-items:flex-start' },
  { id: 'fixed-table', tag: 'table', position: 'fixed', display: 'table', left: 30, top: 170,
    parentLayout: 'table-layout:fixed;border-collapse:collapse;border-spacing:0' },
  { id: 'absolute-grid', tag: 'div', position: 'absolute', display: 'grid', left: 180, top: 30,
    parentLayout: 'grid-template-columns:40px;grid-template-rows:30px;justify-items:start;align-items:start' },
  { id: 'absolute-flex', tag: 'div', position: 'absolute', display: 'flex', left: 180, top: 100,
    parentLayout: 'justify-content:flex-start;align-items:flex-start' },
  { id: 'absolute-table', tag: 'table', position: 'absolute', display: 'table', left: 180, top: 170,
    parentLayout: 'table-layout:fixed;border-collapse:collapse;border-spacing:0' },
];

const parentStyle = test => `position:${test.position};left:${test.left}px;top:${test.top}px;display:${test.display};` +
  `width:120px;height:60px;margin:0;padding:0;border:0;${test.parentLayout}`;
const preparedCases = cases.map(test => ({ ...test, style: parentStyle(test) }));
const itemStyle = 'width:12px;height:10px;margin:0;padding:0;border:0';
const tableMarkup = `<tbody><tr><td data-probe="cell" style="width:120px;height:60px;margin:0;padding:0;border:0;vertical-align:top"><div data-probe="item" style="${itemStyle}"></div></td></tr></tbody>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await page.goto(`${base}/?vw=600&vh=400`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(({ cases, itemStyle, tableMarkup }) => {
    const engine = window.__ENGINE__, d = engine.document;
    d.body.style.cssText = 'margin:0;padding:0';
    for (const test of cases) {
      const parent = d.createElement(test.tag);
      parent.setAttribute('data-case', test.id);
      parent.style.cssText = test.style;
      if (test.tag === 'table') parent.innerHTML = tableMarkup;
      else {
        const item = d.createElement('div');
        item.setAttribute('data-probe', 'item');
        item.style.cssText = itemStyle;
        parent.appendChild(item);
      }
      d.body.appendChild(parent);
    }
    engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const parent = [...d.body.children].find(node => node.getAttribute('data-case') === test.id);
      const probes = [];
      const visit = node => {
        if (node.hasAttribute('data-probe')) {
          const box = node._primaryBox;
          probes.push({ id: node.getAttribute('data-probe'), rect: [box.x, box.y, box.width, box.height] });
        }
        for (const child of node.children) visit(child);
      };
      visit(parent);
      return { id: test.id, parent: [parent._primaryBox.x, parent._primaryBox.y], probes };
    });
  }, { cases: preparedCases, itemStyle, tableMarkup });

  const reference = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(({ cases, itemStyle, tableMarkup }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0;padding:0}</style>${cases.map(test =>
      `<${test.tag} data-case="${test.id}" style="${test.style}">${test.tag === 'table'
        ? tableMarkup : `<div data-probe="item" style="${itemStyle}"></div>`}</${test.tag}>`).join('')}`);
    document.close();
    return cases.map(test => {
      const parent = document.querySelector(`[data-case="${test.id}"]`);
      const probes = [...parent.querySelectorAll('[data-probe]')].map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { id: node.getAttribute('data-probe'), rect: [x, y, width, height] };
      });
      const { x, y } = parent.getBoundingClientRect();
      return { id: test.id, parent: [x, y], probes };
    });
  }, { cases: preparedCases, itemStyle, tableMarkup });

  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = actual.flatMap(test => {
    const target = byId.get(test.id);
    const values = [
      ...test.parent.map((value, index) => [value, target.parent[index], 'parent', index]),
      ...test.probes.flatMap((probe, index) => probe.rect.map((value, axis) =>
        [value, target.probes[index]?.rect[axis], probe.id, axis])),
    ];
    return values.filter(([value, reference]) => !Number.isFinite(reference) || Math.abs(value - reference) > 1)
      .map(([engine, chromium, node, axis]) => ({ id: test.id, node, axis, engine, chromium }));
  });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} absolute/fixed Grid, Flexbox, and table offsets match Chromium`);
  console.log(JSON.stringify({ actual, expected }));
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
