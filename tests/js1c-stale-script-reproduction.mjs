import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const observed = await page.evaluate(async () => {
    let releaseOldScript, notifyOldScriptRequested;
    const oldScriptRequested = new Promise(resolve => { notifyOldScriptRequested = resolve; });
    const engine = new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 },
      networkBackend: { async request(request) {
        if (request.destination === 'script' && request.url.endsWith('/delayed-old.js')) {
          notifyOldScriptRequested();
          return new Promise(resolve => { releaseOldScript = resolve; });
        }
        return { status: 200, statusText: 'OK', headers: {}, body: '', url: request.url };
      } },
    });
    const oldLoad = engine.loadDocument('<html><body><script src="/delayed-old.js"></script></body></html>', 'https://js1c.invalid/old/');
    await oldScriptRequested;
    await engine.loadDocument('<html><body><script>globalThis.__js1cReplacementGuest = true</script></body></html>', 'https://js1c.invalid/new/');
    const replacementReady = engine.scriptRuntime?.evalScript('globalThis.__js1cReplacementGuest === true') === true;
    releaseOldScript({ status: 200, statusText: 'OK', headers: {},
      body: 'globalThis.__js1cStaleScriptExecuted = true; document.body.textContent = "stale";',
      url: 'https://js1c.invalid/old/delayed-old.js' });
    await oldLoad;
    const result = { checkedOutDocumentUrl: engine.currentUrl, replacementReady,
      staleScriptExecuted: engine.scriptRuntime?.evalScript('globalThis.__js1cStaleScriptExecuted === true') === true,
      replacementBodyText: engine.document?.body.textContent };
    engine.destroy();
    return result;
  });
  console.log('JS1C_STALE_SCRIPT_REPRODUCTION ' + JSON.stringify(observed));
} finally {
  await browser.close();
}
