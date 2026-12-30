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
    let runtimeFactoryCalls = 0;
    const engine = new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'),
      viewport: { width: 320, height: 480 },
      pageScripting: { javascript: false, lua: false },
      mediaFeatures: { scripting: 'none' },
      networkBackend: {
        async request(request) {
          requests.push(request);
          return {
            status: 404,
            statusText: 'Not Found',
            url: request.url,
            redirected: false,
            type: 'basic',
            headers: {},
            body: '',
          };
        },
      },
      scriptRuntimeFactory: async () => {
        runtimeFactoryCalls++;
        throw new Error('Guest runtime must not be initialized');
      },
    });

    const originalUrl = window.URL;
    let resolvedWithoutUrlGlobal = false;
    try {
      delete window.URL;
      resolvedWithoutUrlGlobal = window.URL === undefined &&
        engine.resources.resolveUrl('../css/site.css', 'https://example.test/app/index.html') ===
          'https://example.test/css/site.css' &&
        engine.resources.resolveUrl('//cdn.test/site.css', 'https://example.test/app/index.html') ===
          'https://cdn.test/site.css';
    } finally {
      window.URL = originalUrl;
    }

    const originalImageDescriptor = Object.getOwnPropertyDescriptor(window, 'Image');
    const originalAbortControllerDescriptor = Object.getOwnPropertyDescriptor(window, 'AbortController');
    let imageLoadsResolveWithoutHostImage = false;
    let documentLoadsWithoutAbortController = false;
    try {
      Object.defineProperty(window, 'Image', { configurable: true, writable: true, value: undefined });
      Object.defineProperty(window, 'AbortController', { configurable: true, writable: true, value: undefined });
      await engine.loadDocument(
        '<html><body><img src="/pixel.png"><script src="/untrusted.js"></script>' +
          '<script>globalThis.pageExecuted = true</script></body></html>',
        'https://example.test/index.html',
      );
      documentLoadsWithoutAbortController = engine.ready && engine.loadError === null;
      await engine.resources.loadDocumentImages(engine.document, 'https://example.test/index.html');
      imageLoadsResolveWithoutHostImage = engine.ready && engine.loadError === null;
    } finally {
      if (originalImageDescriptor) Object.defineProperty(window, 'Image', originalImageDescriptor);
      else delete window.Image;
      if (originalAbortControllerDescriptor) Object.defineProperty(window, 'AbortController', originalAbortControllerDescriptor);
      else delete window.AbortController;
    }
    const ready = engine.ready;
    const log = engine.consoleEntries.map(entry => entry.parts.join(' ')).join('\n');
    engine.destroy();
    return { resolvedWithoutUrlGlobal, documentLoadsWithoutAbortController, imageLoadsResolveWithoutHostImage,
      requests: requests.length, runtimeFactoryCalls, ready, log };
  });

  assert.equal(result.resolvedWithoutUrlGlobal, true);
  assert.equal(result.documentLoadsWithoutAbortController, true);
  assert.equal(result.imageLoadsResolveWithoutHostImage, true);
  assert.equal(result.requests, 0);
  assert.equal(result.runtimeFactoryCalls, 0);
  assert.equal(result.ready, true);
  assert.match(result.log, /scripting está deshabilitado/);
  console.log('Android URL resolution and disabled-script checks passed');
} finally {
  await browser.close();
}
