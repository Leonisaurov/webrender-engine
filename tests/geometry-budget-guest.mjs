import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 320 } });
  const fixture = '<!doctype html><style>body{margin:0}#target{width:80px;height:24px;margin:12px}</style><div id="target"></div>';
  await page.goto(`${base}/?doc=${encodeURIComponent(fixture)}&vw=480&vh=320`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 30000 });

  const query = async (method, limits) => page.evaluate(({ method, limits }) => {
    const runtime = window.__ENGINE__.scriptRuntime;
    const previous = runtime.geometryBudget;
    runtime.geometryBudget = limits;
    try {
      const source = `(() => {
        try {
          const rects = document.querySelector('#target')[${JSON.stringify(method)}]();
          return { threw: false, count: method === 'getClientRects' ? rects.length : 1 };
        } catch (error) {
          return { threw: true, name: error.name, message: error.message };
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

  const recovered = await query('getClientRects', { maxWork: 64, maxResults: 8, operation: 'geometry recovery test' });
  assert.equal(recovered.threw, false, 'a failed query must not poison the runtime');
  assert.equal(recovered.count, 1);
  const freshness = await page.evaluate(() => {
    const runtime = window.__ENGINE__.scriptRuntime;
    return JSON.parse(runtime.evalScript(`(() => {
      const target = document.querySelector('#target');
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
