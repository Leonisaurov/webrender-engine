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
    const currentScripts = [];
    const factory = async engine => {
      creates.push(engine.currentUrl);
      return {
        consoleSink() {},
        onError() {},
        evalScript(code, filename) { executed.push([code, filename]); currentScripts.push(engine.currentScript?.id ?? null); },
        evalModule(code, filename) { executed.push([code, filename]); currentScripts.push(engine.currentScript ?? null); },
        fireWindowEvent() {},
        fireMediaQueryChanges() {},
        dispose() {},
      };
    };
    const create = (options = {}) => new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'),
      viewport: { width: 320, height: 480 },
      scriptRuntimeFactory: factory,
      ...options,
    });

    const noScript = create();
    await noScript.loadDocument('<html><body><p>static</p></body></html>', 'https://fixture.invalid/static');
    const createsForStatic = creates.length;
    noScript.destroy();

    const dataScript = create();
    await dataScript.loadDocument('<html><body><script type="application/json">{"ok":true}</script></body></html>', 'https://fixture.invalid/data');
    const createsForData = creates.length;
    dataScript.destroy();

    const explicitlyInitialized = create();
    await explicitlyInitialized.loadDocument('<html><body><p>static tooling page</p></body></html>', 'https://fixture.invalid/tooling');
    const createsBeforeExplicitInitialization = creates.length;
    const explicitRuntime = await explicitlyInitialized.ensureScriptRuntime();
    const createsForExplicitInitialization = creates.length - createsBeforeExplicitInitialization;
    explicitlyInitialized.destroy();

    let releaseStaleRuntime;
    let staleRuntimeDisposed = false;
    const navigating = create({
      scriptRuntimeFactory: () => new Promise(resolve => { releaseStaleRuntime = resolve; }),
    });
    const staleInitialization = navigating.ensureScriptRuntime();
    await navigating.loadDocument('<html><body><p>replacement document</p></body></html>', 'https://fixture.invalid/replacement');
    releaseStaleRuntime({
      consoleSink() {}, onError() {}, evalScript() {}, evalModule() {}, fireWindowEvent() {}, fireMediaQueryChanges() {},
      dispose() { staleRuntimeDisposed = true; },
    });
    const staleInitializationResult = await staleInitialization;
    const staleRuntimeStayedDetached = navigating.scriptRuntime === null;
    navigating.destroy();

    const createsBeforeExecutableDocument = creates.length;
    const scripted = create({
      networkBackend: { async request() { return { status: 200, statusText: 'OK', headers: {}, body: 'window.externalDidRun = 1;' }; } },
    });
    await scripted.loadDocument('<html><body><script id="classic-inline">window.didRun = 1;</script><script id="classic-external" src="/external.js"></script><script id="module-inline" type="module">export const loaded = true;</script></body></html>', 'https://fixture.invalid/script');
    const createsForExecutable = creates.length - createsBeforeExecutableDocument;
    const scriptAfterEvaluation = scripted.currentScript;
    scripted.destroy();
    return { createsForStatic, createsForData, createsForExplicitInitialization, explicitRuntimeExists: !!explicitRuntime,
      staleInitializationWasCanceled: staleInitializationResult === null, staleRuntimeDisposed, staleRuntimeStayedDetached,
      createsForExecutable, executed, currentScripts, scriptAfterEvaluation };
  });

  assert.equal(result.createsForStatic, 0, 'static documents must not initialize a page JS runtime');
  assert.equal(result.createsForData, 0, 'non-executable data scripts must not initialize a page JS runtime');
  assert.equal(result.createsForExplicitInitialization, 1, 'host tooling can explicitly initialize a runtime for a static document');
  assert.equal(result.explicitRuntimeExists, true);
  assert.equal(result.staleInitializationWasCanceled, true, 'document replacement rejects a stale asynchronous runtime initialization');
  assert.equal(result.staleRuntimeDisposed, true, 'a runtime created for a replaced document is disposed');
  assert.equal(result.staleRuntimeStayedDetached, true);
  assert.equal(result.createsForExecutable, 1, 'executable scripts must initialize the injected runtime');
  assert.deepEqual(result.executed, [
    ['window.didRun = 1;', 'https://fixture.invalid/script'],
    ['window.externalDidRun = 1;', 'https://fixture.invalid/external.js'],
    ['export const loaded = true;', 'https://fixture.invalid/script'],
  ]);
  assert.deepEqual(result.currentScripts, ['classic-inline', 'classic-external', null],
    'document.currentScript is the originating inline or external classic element and is null for modules');
  assert.equal(result.scriptAfterEvaluation, null, 'document.currentScript resets when evaluation finishes');
  console.log('Lazy page-script runtime factory checks passed');
} finally {
  await browser.close();
}
