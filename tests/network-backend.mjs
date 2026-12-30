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
    const response = (request, status, body, headers = {}) => ({
      status,
      statusText: status < 400 ? 'OK' : 'Not Found',
      url: request.url,
      redirected: false,
      type: 'basic',
      headers,
      body,
    });

    const backend = {
      async request(request) {
        requests.push({
          url: request.url,
          destination: request.destination,
          initiatorUrl: request.initiatorUrl,
          signal: request.signal,
          method: request.method,
          headers: request.headers,
          body: request.body,
        });

        if (request.url.endsWith('/aborted.html')) {
          return response(request, 200, '<p>must not be parsed</p>');
        }
        if (request.url.endsWith('/index.html')) {
          return response(
            request,
            200,
            '<html><head><link rel="stylesheet" href="/styles/main.css"></head>' +
              '<body><p>fixture</p><script src="/app.js"></script>' +
              '<script type="module" src="/module.js"></script></body></html>',
            { 'content-type': 'text/html' },
          );
        }
        if (request.url.endsWith('/styles/main.css')) {
          return response(request, 200, "@import url('./theme.css'); p { color: red; }");
        }
        if (request.url.endsWith('/styles/theme.css')) {
          return response(request, 200, 'p { font-weight: bold; }');
        }
        if (request.url.endsWith('/app.js')) {
          return response(request, 200, 'globalThis.__networkBackendProbe = 42;');
        }
        if (request.url.endsWith('/module.js')) {
          return response(request, 200, 'globalThis.__networkModuleProbe = 84;');
        }
        if (request.url.endsWith('/icon.svg')) {
          return response(
            request,
            200,
            '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="4" cy="4" r="3"/></svg>',
            { 'content-type': 'image/svg+xml' },
          );
        }
        if (request.url.endsWith('/api')) {
          return response(
            request,
            200,
            `${request.method}:${request.body}:${request.headers['x-probe']}`,
            { 'x-probe-response': 'yes' },
          );
        }
        return response(request, 404, '');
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
    engine.scriptRuntime.evalScript(
      "fetch('https://fixture.test/api', { method: 'POST', headers: { 'x-probe': 'sent' }, body: 'payload' })" +
        '.then(async response => { globalThis.__guestFetchBackendProbe = JSON.stringify([response.status, await response.text(), response.headers.get(\'x-probe-response\')]); });',
    );

    let guestFetchProbe;
    for (let attempt = 0; attempt < 50 && guestFetchProbe === undefined; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      guestFetchProbe = engine.scriptRuntime.evalScript('globalThis.__guestFetchBackendProbe');
    }

    const scriptResult = engine.scriptRuntime.evalScript('globalThis.__networkBackendProbe');
    const moduleResult = engine.scriptRuntime.evalScript('globalThis.__networkModuleProbe');
    const styleCount = engine.styleSheets.length;
    engine.destroy();

    return {
      requests: requests.map(request => ({
        url: request.url,
        destination: request.destination,
        initiatorUrl: request.initiatorUrl,
        aborted: request.signal?.aborted ?? null,
        method: request.method ?? null,
        headers: request.headers ?? null,
        body: request.body ?? null,
        usesExpectedSignal: request.url.endsWith('/api')
          ? request.signal instanceof AbortSignal && request.signal !== controller.signal && !request.signal.aborted
          : !request.signal
            ? null
            : request.url.endsWith('/aborted.html')
              ? request.signal === abortedController.signal
              : request.signal === controller.signal,
      })),
      abortedLoadDidNotParse,
      svgRootTag: svgDocument?.tagName ?? null,
      guestFetchProbe,
      scriptResult,
      moduleResult,
      styleCount,
    };
  });

  assert.equal(result.abortedLoadDidNotParse, true);
  assert.equal(result.svgRootTag, 'svg');
  assert.equal(result.guestFetchProbe, '[200,"POST:payload:sent","yes"]');
  assert.equal(result.scriptResult, 42);
  assert.equal(result.moduleResult, 84);
  assert.equal(result.styleCount, 1);
  assert.deepEqual(result.requests.map(request => request.destination), [
    'document', 'document', 'stylesheet', 'stylesheet', 'script', 'module', 'svg', 'fetch',
  ]);
  assert.deepEqual(result.requests.map(request => request.usesExpectedSignal), [
    true, true, true, true, true, true, true, true,
  ]);
  assert.deepEqual(result.requests.map(request => request.initiatorUrl), [
    undefined,
    undefined,
    'https://fixture.test/index.html',
    'https://fixture.test/styles/main.css',
    'https://fixture.test/index.html',
    'https://fixture.test/index.html',
    'https://fixture.test/index.html',
    'https://fixture.test/index.html',
  ]);
  assert.deepEqual(result.requests.map(request => request.url), [
    'https://fixture.test/aborted.html',
    'https://fixture.test/index.html',
    'https://fixture.test/styles/main.css',
    'https://fixture.test/styles/theme.css',
    'https://fixture.test/app.js',
    'https://fixture.test/module.js',
    'https://fixture.test/icon.svg',
    'https://fixture.test/api',
  ]);
  assert.equal(result.requests[7].method, 'POST');
  assert.deepEqual(result.requests[7].headers, { 'x-probe': 'sent' });
  assert.equal(result.requests[7].body, 'payload');
  console.log('Network backend request metadata, guest fetch, and cancellation checks passed');
} finally {
  await browser.close();
}
