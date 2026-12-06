import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const result = await page.evaluate(async () => {
    const requests = [];
    const controller = new AbortController();
    const abortedController = new AbortController();
    abortedController.abort();

    const backend = {
      async request(request) {
        requests.push({
          url: request.url,
          destination: request.destination,
          initiatorUrl: request.initiatorUrl,
          signal: request.signal,
        });

        if (request.url.endsWith('/aborted.html')) {
          return new Response('<p>must not be parsed</p>', { status: 200 });
        }
        if (request.url.endsWith('/index.html')) {
          return new Response(
            '<html><head><link rel="stylesheet" href="/styles/main.css"></head>' +
            '<body><p>fixture</p><script src="/app.js"></script></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        if (request.url.endsWith('/styles/main.css')) {
          return new Response("@import url('./theme.css'); p { color: red; }", { status: 200 });
        }
        if (request.url.endsWith('/styles/theme.css')) {
          return new Response('p { font-weight: bold; }', { status: 200 });
        }
        if (request.url.endsWith('/app.js')) {
          return new Response('globalThis.__networkBackendProbe = 42;', { status: 200 });
        }
        if (request.url.endsWith('/icon.svg')) {
          return new Response('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="4" cy="4" r="3"/></svg>', {
            status: 200,
            headers: { 'content-type': 'image/svg+xml' },
          });
        }
        return new Response('', { status: 404 });
      },
    };

    const engine = new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'),
      viewport: { width: 320, height: 480 },
      networkBackend: backend,
    });

    await engine.loadUrl('https://fixture.test/aborted.html', {
      signal: abortedController.signal,
    });
    const abortedLoadDidNotParse = engine.document === null;

    await engine.loadUrl('https://fixture.test/index.html', { signal: controller.signal });
    const svgDocument = await engine.resources.loadSvgDocument('https://fixture.test/icon.svg', {
      signal: controller.signal,
      initiatorUrl: 'https://fixture.test/index.html',
    });
    const scriptResult = engine.scriptRuntime.evalScript('globalThis.__networkBackendProbe');
    const styleCount = engine.styleSheets.length;
    engine.destroy();

    return {
      requests: requests.map(request => ({
        url: request.url,
        destination: request.destination,
        initiatorUrl: request.initiatorUrl,
        aborted: request.signal?.aborted ?? null,
        usesExpectedSignal: request.url.endsWith('/aborted.html')
          ? request.signal === abortedController.signal
          : request.signal === controller.signal,
      })),
      abortedLoadDidNotParse,
      svgRootTag: svgDocument?.tagName ?? null,
      scriptResult,
      styleCount,
    };
  });

  assert.equal(result.abortedLoadDidNotParse, true);
  assert.equal(result.svgRootTag, 'svg');
  assert.equal(result.scriptResult, 42);
  assert.equal(result.styleCount, 1);
  assert.deepEqual(result.requests.map(request => request.destination), [
    'document', 'document', 'stylesheet', 'stylesheet', 'script', 'svg',
  ]);
  assert.deepEqual(result.requests.map(request => request.usesExpectedSignal), [
    true, true, true, true, true, true,
  ]);
  assert.deepEqual(result.requests.map(request => request.initiatorUrl), [
    undefined,
    undefined,
    'https://fixture.test/index.html',
    'https://fixture.test/styles/main.css',
    'https://fixture.test/index.html',
    'https://fixture.test/index.html',
  ]);
  assert.deepEqual(result.requests.map(request => request.url), [
    'https://fixture.test/aborted.html',
    'https://fixture.test/index.html',
    'https://fixture.test/styles/main.css',
    'https://fixture.test/styles/theme.css',
    'https://fixture.test/app.js',
    'https://fixture.test/icon.svg',
  ]);
  console.log('Network backend request metadata and cancellation checks passed');
} finally {
  await browser.close();
}
