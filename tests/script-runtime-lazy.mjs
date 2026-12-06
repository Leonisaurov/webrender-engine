import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const result = await page.evaluate(async () => {
    const creates = [];
    const executed = [];
    const factory = async engine => {
      creates.push(engine.currentUrl);
      return {
        consoleSink() {},
        onError() {},
        evalScript(code, filename) { executed.push([code, filename]); },
        evalModule(code, filename) { executed.push([code, filename]); },
        fireWindowEvent() {},
        fireMediaQueryChanges() {},
        dispose() {},
      };
    };
    const create = () => new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'),
      viewport: { width: 320, height: 480 },
      scriptRuntimeFactory: factory,
    });

    const noScript = create();
    await noScript.loadDocument('<html><body><p>static</p></body></html>', 'https://fixture.invalid/static');
    const createsForStatic = creates.length;
    noScript.destroy();

    const dataScript = create();
    await dataScript.loadDocument('<html><body><script type="application/json">{"ok":true}</script></body></html>', 'https://fixture.invalid/data');
    const createsForData = creates.length;
    dataScript.destroy();

    const scripted = create();
    await scripted.loadDocument('<html><body><script>window.didRun = 1;</script></body></html>', 'https://fixture.invalid/script');
    const createsForExecutable = creates.length;
    scripted.destroy();
    return { createsForStatic, createsForData, createsForExecutable, executed };
  });

  assert.equal(result.createsForStatic, 0, 'static documents must not initialize a page JS runtime');
  assert.equal(result.createsForData, 0, 'non-executable data scripts must not initialize a page JS runtime');
  assert.equal(result.createsForExecutable, 1, 'executable scripts must initialize the injected runtime');
  assert.deepEqual(result.executed, [['window.didRun = 1;', 'https://fixture.invalid/script']]);
  console.log('Lazy page-script runtime factory checks passed');
} finally {
  await browser.close();
}
