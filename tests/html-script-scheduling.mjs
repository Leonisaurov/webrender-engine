import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`${BASE}/?vw=800&vh=600`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    engine.pageScripting = { javascript: true, lua: true };
    const nativeFetch = window.fetch;
    const sources = new Map([
      ['/blocking.js', { delay: 5, code: `document.getElementById('out').textContent += 'B';` }],
      ['/defer-first.lua', { delay: 25, code: `local out = document:getElementById("out"); out.textContent = out.textContent .. "D1"` }],
      ['/defer-second.js', { delay: 0, code: `document.getElementById('out').textContent += 'D2';` }],
      ['/async.lua', { delay: 160, code: `local out = document:getElementById("out"); out.textContent = out.textContent .. "A"` }],
    ]);
    window.fetch = async input => {
      const url = new URL(String(input), location.href);
      const source = sources.get(url.pathname);
      if (!source) return nativeFetch(input);
      await new Promise(resolve => setTimeout(resolve, source.delay));
      return { ok: true, text: async () => source.code };
    };
    try {
      await engine.loadDocument(`<!doctype html><html><head>
        <script src="/blocking.js"></script>
        <script>document.getElementById('out').textContent += 'I';
          window.addEventListener('DOMContentLoaded', function() {
            document.getElementById('out').setAttribute('data-dcl', document.getElementById('out').textContent);
          });
        </script>
        <script type="text/lua" defer src="/defer-first.lua"></script>
        <script type="application/lua" async src="/async.lua"></script>
        <script defer src="/defer-second.js"></script>
        <script defer>document.getElementById('out').textContent += 'X';</script>
        <script type="text/lua">
          local out = document:getElementById("out")
          out.textContent = out.textContent .. "L"
          window:addEventListener("load", function()
            out:setAttribute("data-load", out.textContent)
          end)
        </script>
      </head><body><p id="out"></p></body></html>`, 'https://aurora.test/scheduling/index.html');
      const output = engine.document.getElementById('out');
      const afterDcl = output.textContent;
      const dclSnapshot = output.getAttribute('data-dcl');
      const loadBeforeAsync = output.getAttribute('data-load');
      const bothRuntimes = !!engine.scriptRuntime && !!engine.luaRuntime;
      for (let attempt = 0; attempt < 80 && engine.document.readyState !== 'complete'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      engine.pageScripting = { javascript: false, lua: false };
      const navigationResponses = new Map();
      window.fetch = input => new Promise(resolve => {
        navigationResponses.set(new URL(String(input), location.href).pathname, resolve);
      });
      const staleNavigation = engine.loadUrl('https://aurora.test/nav-a');
      const latestNavigation = engine.loadUrl('https://aurora.test/nav-b');
      navigationResponses.get('/nav-b')({ ok: true, text: async () => '<!doctype html><p id="winner">B</p>' });
      await latestNavigation;
      navigationResponses.get('/nav-a')({ ok: true, text: async () => '<!doctype html><p id="winner">A</p>' });
      await staleNavigation;
      const navigationWinner = engine.document.getElementById('winner')?.textContent;

      let finishOldCss;
      window.fetch = input => {
        const url = new URL(String(input), location.href);
        if (url.pathname === '/old.css') return new Promise(resolve => { finishOldCss = resolve; });
        return nativeFetch(input);
      };
      const staleStylesheetDocument = engine.loadDocument(
        '<!doctype html><link rel="stylesheet" href="/old.css"><p id="current-doc">old</p>',
        'https://aurora.test/old-document',
      );
      for (let attempt = 0; attempt < 20 && !finishOldCss; attempt++) await Promise.resolve();
      await engine.loadDocument('<!doctype html><p id="current-doc">new</p>', 'https://aurora.test/new-document');
      finishOldCss({ ok: true, text: async () => '#current-doc { color: red }' });
      await staleStylesheetDocument;
      const currentDocumentAfterCss = engine.document.getElementById('current-doc')?.textContent;
      const staleStylesheetsAfterCss = engine.styleSheets.length;
      const readyStateAfterScheduling = engine.document.readyState;

      engine.pageScripting = { javascript: true, lua: true };
      await engine.loadDocument(`<!doctype html>
        <script>window.addLuaScript = function(path) {
          const script = document.createElement('script');
          script.setAttribute('type', 'text/lua');
          script.setAttribute('src', path);
          script.async = false;
          document.body.appendChild(script);
        };</script>
        <p id="dynamic-target">waiting</p><p id="dynamic-order"></p>`, 'https://aurora.test/dynamic-page');
      const inlineLuaScript = engine.document.createElement('script');
      inlineLuaScript.setAttribute('type', 'text/lua');
      inlineLuaScript.textContent = 'document:getElementById("dynamic-target"):setAttribute("data-dynamic", "ran")';
      engine.document.body.appendChild(inlineLuaScript);
      for (let attempt = 0; attempt < 40 && !engine.document.getElementById('dynamic-target')?.getAttribute('data-dynamic'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const dynamicInlineRan = engine.document.getElementById('dynamic-target')?.getAttribute('data-dynamic') === 'ran';

      let finishStaleDynamic;
      window.fetch = input => {
        const url = new URL(String(input), location.href);
        if (url.pathname === '/dynamic-order-a.lua') return new Promise(resolve => setTimeout(() => resolve({
          ok: true,
          text: async () => 'local out = document:getElementById("dynamic-order"); out.textContent = out.textContent .. "A"',
        }), 35));
        if (url.pathname === '/dynamic-order-b.lua') return new Promise(resolve => setTimeout(() => resolve({
          ok: true,
          text: async () => 'local out = document:getElementById("dynamic-order"); out.textContent = out.textContent .. "B"',
        }), 0));
        if (url.pathname === '/stale-dynamic.lua') return new Promise(resolve => { finishStaleDynamic = resolve; });
        return nativeFetch(input);
      };
      engine.scriptRuntime.evalScript('window.addLuaScript("/dynamic-order-a.lua"); window.addLuaScript("/dynamic-order-b.lua");');
      for (let attempt = 0; attempt < 60 && engine.document.getElementById('dynamic-order')?.textContent !== 'AB'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const dynamicOrderedScriptsRan = engine.document.getElementById('dynamic-order')?.textContent === 'AB';
      await engine.loadDocument('<!doctype html><p id="before-dynamic-nav">old</p>', 'https://aurora.test/dynamic-old-page');
      const staleDynamicScript = engine.document.createElement('script');
      staleDynamicScript.setAttribute('type', 'text/lua');
      staleDynamicScript.setAttribute('src', '/stale-dynamic.lua');
      engine.document.body.appendChild(staleDynamicScript);
      for (let attempt = 0; attempt < 20 && !finishStaleDynamic; attempt++) await Promise.resolve();
      const staleDynamicRequestStarted = !!finishStaleDynamic;
      await engine.loadDocument('<!doctype html><p id="after-dynamic-nav">new</p>', 'https://aurora.test/dynamic-new-page');
      finishStaleDynamic?.({
        ok: true,
        text: async () => 'document:getElementById("after-dynamic-nav"):setAttribute("data-stale", "ran")',
      });
      await new Promise(resolve => setTimeout(resolve, 40));
      const staleDynamicDidNotRun = engine.document.getElementById('after-dynamic-nav')?.getAttribute('data-stale') === null;
      return {
        afterDcl,
        dclSnapshot,
        loadBeforeAsync,
        afterLoad: output.textContent,
        loadSnapshot: output.getAttribute('data-load'),
        readyState: readyStateAfterScheduling,
        jsRuntime: bothRuntimes,
        luaRuntime: bothRuntimes,
        navigationWinner,
        currentDocument: currentDocumentAfterCss,
        staleStylesheets: staleStylesheetsAfterCss,
        dynamicInlineRan,
        dynamicOrderedScriptsRan,
        staleDynamicRequestStarted,
        staleDynamicDidNotRun,
      };
    } finally {
      window.fetch = nativeFetch;
    }
  });

  assert.equal(report.afterDcl, 'BIXLD1D2', 'blocking and inline scripts stay ordered; defer runs in document order');
  assert.equal(report.dclSnapshot, 'BIXLD1D2', 'DOMContentLoaded waits for deferred external scripts');
  assert.equal(report.loadBeforeAsync, null, 'the async script does not delay DOMContentLoaded');
  assert.equal(report.afterLoad, 'BIXLD1D2A', 'the async Lua script runs when its source becomes available');
  assert.equal(report.loadSnapshot, 'BIXLD1D2A', 'load waits for async scripts');
  assert.equal(report.readyState, 'complete');
  assert.ok(report.jsRuntime && report.luaRuntime, 'both language runtimes execute their scripts');
  assert.equal(report.navigationWinner, 'B', 'a late response cannot replace a newer navigation');
  assert.equal(report.currentDocument, 'new', 'a stylesheet from an older document cannot replace the current document');
  assert.equal(report.staleStylesheets, 0, 'stale stylesheet completion cannot mutate the current stylesheet list');
  assert.equal(report.dynamicInlineRan, true, 'dynamically inserted inline Lua executes on the shared DOM');
  assert.equal(report.dynamicOrderedScriptsRan, true, 'external dynamic scripts with async=false execute in insertion order');
  assert.equal(report.staleDynamicRequestStarted, true, 'dynamically inserted external Lua begins loading');
  assert.equal(report.staleDynamicDidNotRun, true, 'an external script from an obsolete document cannot execute after navigation');
  console.log('HTML scheduling and document-load races passed');
} finally {
  await browser.close();
}
