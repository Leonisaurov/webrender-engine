import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 500 } });
  await page.goto(`${base}/?vw=600&vh=500`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const cases = [
    { id: 'vertical-rl', parent: 'position:fixed;left:20px;top:30px;width:120px;height:180px;writing-mode:vertical-rl', child: 'width:30px;height:60px', texts: ['A中B文', 'Second'] },
    { id: 'vertical-lr', parent: 'position:fixed;left:180px;top:30px;width:120px;height:180px;writing-mode:vertical-lr', child: 'width:30px;height:60px', texts: ['A中B文', 'Second'] },
    { id: 'vertical-rl-rtl-inline', parent: 'position:fixed;left:340px;top:250px;width:120px;height:180px;writing-mode:vertical-rl;direction:rtl', child: 'width:30px;height:60px', texts: ['A中B文', 'Second'] },
    { id: 'vertical-rl-auto-blocks', parent: 'position:fixed;left:20px;top:250px;width:120px;height:180px;writing-mode:vertical-rl;font:16px/20px Arial,sans-serif', child: '', texts: ['Automatic block sizing', 'Second auto block'] },
    { id: 'vertical-lr-auto-blocks', parent: 'position:fixed;left:180px;top:250px;width:120px;height:180px;writing-mode:vertical-lr;font:16px/20px Arial,sans-serif', child: '', texts: ['Automatic block sizing', 'Second auto block'] },
    { id: 'vertical-rl-auto-min-width', parent: 'position:fixed;left:340px;top:250px;width:120px;height:180px;writing-mode:vertical-rl;font:16px/20px Arial,sans-serif', child: 'min-width:30px;box-sizing:border-box;padding:2px;border:1px solid black', texts: ['Automatic block sizing', 'Second auto block'] },
    { id: 'vertical-lr-auto-max-width', parent: 'position:fixed;left:480px;top:250px;width:100px;height:180px;writing-mode:vertical-lr;font:16px/20px Arial,sans-serif', child: 'max-width:15px', texts: ['Automatic block sizing', 'Second auto block'] },
    { id: 'vertical-rl-nested-auto', parent: 'position:fixed;left:20px;top:250px;width:120px;height:180px;writing-mode:vertical-rl;font:16px/20px Arial,sans-serif', child: '', texts: ['Nested block one', 'Nested block two'], nested: true },
    { id: 'vertical-lr-nested-auto', parent: 'position:fixed;left:180px;top:250px;width:120px;height:180px;writing-mode:vertical-lr;font:16px/20px Arial,sans-serif', child: '', texts: ['Nested block one', 'Nested block two'], nested: true },
  ];
  const actual = await page.evaluate(cases => {
    const engine = window.__ENGINE__, d = engine.document;
    for (const test of cases) {
      const parent = d.createElement('div');
      parent.setAttribute('data-writing-mode-test', test.id);
      parent.style.cssText = `${test.parent};padding:0;border:0;margin:0`;
      const blocks = test.nested ? d.createElement('div') : parent;
      if (test.nested) {
        blocks.style.cssText = `padding:0;border:0;margin:0;${test.child}`;
        parent.appendChild(blocks);
      }
      for (const text of test.texts) {
        const child = d.createElement('div');
        child.style.cssText = `padding:0;border:0;margin:0;${test.nested ? '' : test.child}`;
        child.textContent = text;
        blocks.appendChild(child);
      }
      d.body.appendChild(parent);
    }
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return cases.map(test => {
      const parent = [...d.body.children].find(node => node.getAttribute('data-writing-mode-test') === test.id);
      return { id: test.id, children: [...parent.querySelectorAll('div')].map(child => {
        const box = child._primaryBox;
        return [box.x, box.y, box.width, box.height];
      }), lineMetrics: [...parent.querySelectorAll('div')].map(child => child._primaryBox.lines.map(line => ({
        height: line.height, itemWidths: line.items.map(item => item.width),
      }))) };
    });
  }, cases);
  const reference = await browser.newPage({ viewport: { width: 600, height: 500 } });
  await reference.goto('about:blank');
  await reference.evaluate(cases => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${cases.map(test =>
      `<div data-writing-mode-test="${test.id}" style="${test.parent};padding:0;border:0;margin:0">${test.nested
        ? `<div style="padding:0;border:0;margin:0;${test.child}">${test.texts.map(text => `<div style="padding:0;border:0;margin:0">${text}</div>`).join('')}</div>`
        : test.texts.map(text => `<div style="padding:0;border:0;margin:0;${test.child}">${text}</div>`).join('')}</div>`).join('')}`);
    document.close();
  }, cases);
  const expected = await reference.evaluate(() => [...document.querySelectorAll('[data-writing-mode-test]')].map(parent => ({
    id: parent.getAttribute('data-writing-mode-test'),
    children: [...parent.querySelectorAll('div')].map(child => {
      const { x, y, width, height } = child.getBoundingClientRect();
      return [x, y, width, height];
    }),
  })));
  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = actual.flatMap(test => test.children.flatMap((box, index) => {
    const target = byId.get(test.id)?.children[index] ?? [];
    return box.some((value, axis) => Math.abs(value - target[axis]) > 1)
      ? [{ id: test.id, child: index, engine: box, chromium: target }]
      : [];
  }));
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} vertical writing block progression matches Chromium`);
  console.log(JSON.stringify({ actual, expected }));
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
