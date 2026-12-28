import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 320 } });
  await page.goto(`${base}/?doc=/target/index.html&vw=480&vh=320`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.evaluate(() => {
    const runtime = window.__ENGINE__.scriptRuntime;
    runtime.evalScript(`(() => {
      const target = document.createElement('div');
      target.id = 'geometry-budget-target';
      target.style.cssText = 'position:fixed;left:12px;top:12px;width:80px;height:24px;margin:0';
      document.body.appendChild(target);
      return true;
    })()`);
  });

  const query = async (method, limits) => page.evaluate(({ method, limits }) => {
    const runtime = window.__ENGINE__.scriptRuntime;
    const previous = runtime.geometryBudget;
    runtime.geometryBudget = limits;
    try {
      const countExpression = method === 'getClientRects' ? 'rects.length' : '1';
      const source = `(() => {
        try {
          const rects = document.querySelector('#geometry-budget-target')[${JSON.stringify(method)}]();
          return JSON.stringify({ threw: false, count: ${countExpression} });
        } catch (error) {
          return JSON.stringify({ threw: true, name: error.name, message: error.message });
        }
      })()`;
      return JSON.parse(runtime.evalScript(source));
    } finally {
      runtime.geometryBudget = previous;
    }
  }, { method, limits });

  for (const method of ['getClientRects', 'getBoundingClientRect']) {
    const result = await query(method, { maxWork: 64, maxResults: 0, operation: 'geometry budget test' });
    assert.equal(result.threw, true, method + ' must throw on result exhaustion');
    assert.equal(result.name, 'GeometryBudgetError');
    assert.match(result.message, /result.*budget/i);

    const work = await query(method, { maxWork: 0, maxResults: 8, operation: 'geometry budget test' });
    assert.equal(work.threw, true, method + ' must throw on work exhaustion');
    assert.equal(work.name, 'GeometryBudgetError');
    assert.match(work.message, /work.*budget/i);
  }

  for (const method of ['getClientRects', 'getBoundingClientRect']) {
    const recovered = await query(method, { maxWork: 65536, maxResults: 8, operation: 'geometry recovery test' });
    assert.equal(recovered.threw, false, method + ' must recover after a failed query: ' + JSON.stringify(recovered));
    assert.equal(recovered.count, 1, method + ' returns the expected result count');
  }
  const freshness = await page.evaluate(() => {
    const runtime = window.__ENGINE__.scriptRuntime;
    return JSON.parse(runtime.evalScript(`(() => {
      const target = document.querySelector('#geometry-budget-target');
      const before = target.getBoundingClientRect();
      target.style.width = '120px';
      const afterStyle = target.getBoundingClientRect();
      const child = document.createElement('div');
      child.style.cssText = 'width:18px;height:9px';
      target.appendChild(child);
      const afterDom = child.getBoundingClientRect();
      return JSON.stringify({ before: before.width, afterStyle: afterStyle.width, child: [afterDom.width, afterDom.height] });
    })()`));
  });
  assert.equal(freshness.before, 80, 'initial geometry matches fixture CSS');
  assert.equal(freshness.afterStyle, 120, 'style mutation is visible to the next synchronous geometry query');
  assert.deepEqual(freshness.child, [18, 9], 'DOM mutation is visible to the next synchronous geometry query');

  console.log('PASS QuickJS geometry budget errors are catchable, atomic, and recoverable');
  await page.close();
} finally {
  await browser.close();
}
