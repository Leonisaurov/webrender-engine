import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(async () => {
    const create = () => new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 },
    });
    const first = create();
    await first.loadDocument('<html><body><div id="probe"></div><script>globalThis.__js0bClassic=41; Promise.resolve().then(() => { globalThis.__js0bPromise=42 }); (async () => { await Promise.resolve(); globalThis.__js0bAwait=43 })(); throw new TypeError("js0b page exception")</script></body></html>', 'https://js0b.invalid/first');
    await first.ensureScriptRuntime();
    const classic = first.scriptRuntime.evalScript('globalThis.__js0bClassic');
    const exceptionObserved = first.consoleEntries.some(e => e.parts.join(' ').includes('js0b page exception'));
    let promiseValue, awaitValue;
    const until = Date.now() + 1500;
    while (Date.now() < until) {
      promiseValue = first.scriptRuntime.evalScript('globalThis.__js0bPromise ?? null');
      awaitValue = first.scriptRuntime.evalScript('globalThis.__js0bAwait ?? null');
      if (promiseValue === 42 && awaitValue === 43) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const second = create();
    await second.loadDocument('<html><body><script>globalThis.__js0bIsolation = typeof globalThis.__js0bClassic</script></body></html>', 'https://js0b.invalid/second');
    await second.ensureScriptRuntime();
    const isolated = second.scriptRuntime.evalScript('globalThis.__js0bIsolation');
    const beforeInterrupt = first.consoleEntries.length;
    first.scriptRuntime.evalScript('while (true) {}', 'js0b-interrupt.js');
    const interruption = first.consoleEntries.slice(beforeInterrupt).map(e => e.parts.join(' ')).join('\n');
    first.destroy();
    const disposed = first.scriptRuntime === null;
    second.destroy();
    return { classic, promiseValue, awaitValue, exceptionObserved, isolated, disposed, interruption };
  });
  assert.equal(result.classic, 41, 'classic guest script executed');
  assert.equal(result.promiseValue, 42, 'QuickJS pending Promise job completed');
  assert.equal(result.awaitValue, 43, 'async/await completed');
  assert.equal(result.exceptionObserved, true, 'page-script exception reached Aurora error reporting');
  assert.equal(result.isolated, 'undefined', 'independent page context did not inherit guest globals');
  assert.equal(result.disposed, true, 'destroy disposed the page runtime');
  assert.match(result.interruption, /interrupt/i, 'production interrupt budget stopped an infinite guest loop');
  console.log('JS0B_PAGE_INTEGRATION ' + JSON.stringify({ passed: 7, failed: 0, result }));
} finally {
  await browser.close();
}
