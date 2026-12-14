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
      ['/defer-module.js', { delay: 0, code: `const moduleScopedName = 'external'; export {}; globalThis.__externalModuleScope = typeof moduleScopedName; document.getElementById('out').textContent += 'E';` }],
      ['/module-scope-check.js', { delay: 0, code: `globalThis.__moduleScopeAfterModule = typeof moduleScopedName; document.getElementById('out').textContent += 'Q';` }],
      ['/async.lua', { delay: 160, code: `local out = document:getElementById("out"); out.textContent = out.textContent .. "A"` }],
      ['/module-graph/root.mjs', { delay: 0, code: `/* import './module-graph/comment-decoy.mjs' */
        const stringDecoy = "import './string-decoy.mjs'";
        const regexDecoy = /import\\s+["']\\.\\/regex-decoy\\.mjs["']/;
        const templateDecoy = \`import './template-decoy.mjs'\`;
        globalThis.__staticModuleOrder.push('root');
        import { nestedValue } from './nested/part.mjs';
        import { forwardedValue } from './reexport.mjs';
        import { readRootValue } from './cycle/child.mjs';
        export const rootCycleValue = 'R';
        document.getElementById('module-graph').setAttribute('data-value', nestedValue + '|' + forwardedValue);
        document.getElementById('module-graph').setAttribute('data-cycle', readRootValue());` }],
      ['/module-graph/nested/part.mjs', { delay: 0, code: `import { leafValue } from '../leaf.mjs';
        globalThis.__staticModuleOrder.push('part');
        export const nestedValue = 'P' + leafValue;` }],
      ['/module-graph/leaf.mjs', { delay: 0, code: `globalThis.__staticModuleOrder.push('leaf'); export const leafValue = 'L';` }],
      ['/module-graph/reexport.mjs', { delay: 0, code: `export { leafValue as forwardedValue } from './leaf.mjs';` }],
      ['/module-graph/cycle/child.mjs', { delay: 0, code: `import { rootCycleValue } from '../root.mjs';
        export function readRootValue() { return rootCycleValue; }` }],
      ['/module-graph/second-root.mjs', { delay: 0, code: `import { leafValue } from './leaf.mjs';
        globalThis.__staticModuleOrder.push('second');
        document.getElementById('module-graph').setAttribute('data-second-root', leafValue);` }],
      ['/module-graph/dynamic-preloader.mjs', { delay: 0, code: `import { targetMarker } from './dynamic-target.mjs';
        globalThis.__dynamicPreloadedMarker = targetMarker;` }],
      ['/module-graph/dynamic-target.mjs', { delay: 0, code: `globalThis.__dynamicTargetEvaluations = (globalThis.__dynamicTargetEvaluations || 0) + 1;
        export const namedValue = 'named-export';
        export const targetMarker = 'static-graph-source';
        export default 'default-export';` }],
      ['/module-graph/dynamic-root.mjs', { delay: 0, code: `const namespace = await import('./dynamic-target.mjs');
        const missing = await import('./dynamic-not-preloaded.mjs')
          .then(() => 'unexpectedly-resolved', error => String(error?.message ?? error));
        const crossOrigin = await import('https://foreign.aurora.test/blocked-dynamic.mjs')
          .then(() => 'unexpectedly-resolved', error => String(error?.message ?? error));
        globalThis.__dynamicImportResult = {
          named: namespace.namedValue,
          default: namespace.default,
          marker: globalThis.__dynamicPreloadedMarker,
          evaluations: globalThis.__dynamicTargetEvaluations,
          missing,
          crossOrigin,
        };` }],
      ['/module-graph/dynamic-csp-root.mjs', { delay: 0, code: `const blocked = await import('./dynamic-csp-target.mjs')
          .then(() => 'unexpectedly-resolved', error => String(error?.message ?? error));
        globalThis.__dynamicCspImportResult = blocked;` }],
      ['/module-graph/async-root.mjs', { delay: 35, code: `import { asyncValue } from './async-dependency.mjs';
        globalThis.__asyncModuleGraphValue = asyncValue;` }],
      ['/module-graph/async-dependency.mjs', { delay: 0, code: `await new Promise(resolve => setTimeout(resolve, 15));
        export const asyncValue = 'async-ready';` }],
      ['/module-graph/async-shared-left.mjs', { delay: 0, code: `import { sharedValue } from './async-shared-tla.mjs';
        globalThis.__asyncSharedLeft = sharedValue;` }],
      ['/module-graph/async-shared-right.mjs', { delay: 0, code: `import { sharedValue } from './async-shared-tla.mjs';
        globalThis.__asyncSharedRight = sharedValue;` }],
      ['/module-graph/async-shared-tla.mjs', { delay: 0, code: `globalThis.__asyncSharedTlaEvaluations = (globalThis.__asyncSharedTlaEvaluations || 0) + 1;
        await new Promise(resolve => setTimeout(resolve, 25));
        export const sharedValue = 'shared-ready';` }],
      ['/module-graph/tla-root.mjs', { delay: 0, code: `globalThis.__tlaOrder.push('module-start');
        await new Promise(resolve => setTimeout(resolve, 15));
        globalThis.__tlaOrder.push('module-resume');` }],
      ['/module-graph/missing-root.mjs', { delay: 0, code: `globalThis.__missingRootEffects = (globalThis.__missingRootEffects || 0) + 1;
        import './not-found.mjs';` }],
      ['/module-graph/cross-origin-root.mjs', { delay: 0, code: `globalThis.__crossOriginRootEffects = (globalThis.__crossOriginRootEffects || 0) + 1;
        import 'https://foreign.aurora.test/blocked.mjs';` }],
      ['/module-graph/csp-root.mjs', { delay: 0, code: `globalThis.__moduleCspRootEffect = (globalThis.__moduleCspRootEffect || 0) + 1;
        import './csp-dependency.mjs';` }],
      ['/module-graph/csp-dependency.mjs', { delay: 0, code: `globalThis.__moduleCspDependencyEffect = true; export {};` }],
    ]);
    const moduleGraphFetches = [];
    window.fetch = async input => {
      const url = new URL(String(input), location.href);
      if (url.pathname.startsWith('/module-graph/')) moduleGraphFetches.push(url.pathname);
      if (url.origin === 'https://foreign.aurora.test') moduleGraphFetches.push(url.href);
      if (url.pathname === '/scheduler-fetch') {
        setTimeout(() => {
          const report = engine.document?.getElementById('scheduler-fetch-report');
          if (!report) return;
          const order = report.getAttribute('data-order') || '';
          report.setAttribute('data-order', order ? `${order}|timer-0` : 'timer-0');
        }, 0);
        return {
          url: url.href,
          status: 200,
          ok: true,
          text: async () => 'fetch-complete',
        };
      }
      const source = sources.get(url.pathname);
      if (!source && url.pathname.startsWith('/module-graph/')) {
        return { url: url.href, status: 404, ok: false, text: async () => '' };
      }
      if (!source) return nativeFetch(input);
      await new Promise(resolve => setTimeout(resolve, source.delay));
      return { ok: true, text: async () => source.code };
    };
    try {
      await engine.loadDocument(`<!doctype html>
        <p id="scheduler-target"></p><p id="scheduler-report" data-order=""></p>
        <script>
          (() => {
            const target = document.getElementById('scheduler-target');
            const report = document.getElementById('scheduler-report');
            const record = value => {
              const order = report.getAttribute('data-order') || '';
              report.setAttribute('data-order', order ? order + '|' + value : value);
            };
            const observer = new MutationObserver(records => {
              for (const mutation of records) record('mutation:' + mutation.attributeName);
            });
            observer.observe(target, { attributes: true, attributeFilter: ['data-js-sync', 'data-lua-sync'] });
            document.addEventListener('DOMContentLoaded', () => record('DOMContentLoaded'));
            target.setAttribute('data-js-sync', '1');
            queueMicrotask(() => record('queueMicrotask'));
            record('js-sync');
          })();
        </script>
        <script type="text/lua">
          local target = document:getElementById("scheduler-target")
          target:setAttribute("data-lua-sync", "1")
          task.spawn(function()
            task.wait(0)
            local report = document:getElementById("scheduler-report")
            local order = report:getAttribute("data-order") or ""
            report:setAttribute("data-order", order .. "|lua-wait")
          end)
        </script>`, 'https://aurora.test/scheduling/microtasks');
      const schedulerReport = engine.document.getElementById('scheduler-report');
      const schedulerOrderAtDcl = schedulerReport.getAttribute('data-order');
      for (let attempt = 0; attempt < 80 && !schedulerReport.getAttribute('data-order')?.endsWith('|lua-wait'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const schedulerOrderAfterLuaWait = schedulerReport.getAttribute('data-order');

      const quickJsFifoRuntime = engine.scriptRuntime;
      quickJsFifoRuntime?.evalScript(`
        globalThis.__quickJsJobFifoProbe = { promiseFirst: [], microtaskFirst: [] };
        Promise.resolve().then(() => __quickJsJobFifoProbe.promiseFirst.push('promise'));
        queueMicrotask(() => __quickJsJobFifoProbe.promiseFirst.push('microtask'));
        queueMicrotask(() => __quickJsJobFifoProbe.microtaskFirst.push('microtask'));
        Promise.resolve().then(() => __quickJsJobFifoProbe.microtaskFirst.push('promise'));
      `, 'quickjs-job-fifo-probe.js');
      for (let attempt = 0; attempt < 80 && !quickJsFifoRuntime?.evalScript(
        '__quickJsJobFifoProbe.promiseFirst.length === 2 && __quickJsJobFifoProbe.microtaskFirst.length === 2',
        'quickjs-job-fifo-poll.js',
      ); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const quickJsJobFifoOrder = JSON.parse(quickJsFifoRuntime?.evalScript(
        'JSON.stringify(__quickJsJobFifoProbe)', 'quickjs-job-fifo-result.js',
      ) ?? 'null');

      await engine.loadDocument(`<!doctype html><p id="scheduler-fetch-report" data-order=""></p>
        <script type="text/lua">
          task.spawn(function()
            task.await(fetch('/scheduler-fetch'))
            local report = document:getElementById("scheduler-fetch-report")
            local order = report:getAttribute("data-order") or ""
            report:setAttribute("data-order", order == "" and "lua-fetch" or order .. "|lua-fetch")
          end)
        </script>`, 'https://aurora.test/scheduling/fetch-microtask.html');
      const schedulerFetchReport = engine.document.getElementById('scheduler-fetch-report');
      for (let attempt = 0; attempt < 80 && !schedulerFetchReport.getAttribute('data-order')?.includes('timer-0'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const schedulerFetchOrder = schedulerFetchReport.getAttribute('data-order');

      await engine.loadDocument(`<!doctype html><html><head>
        <script src="/blocking.js"></script>
        <script>document.getElementById('out').textContent += 'I';
          window.addEventListener('DOMContentLoaded', function() {
            document.getElementById('out').setAttribute('data-dcl', document.getElementById('out').textContent);
          });
        </script>
        <script type="module">
          const moduleScopedName = 'inline';
          export {};
          globalThis.__inlineModuleScope = typeof moduleScopedName;
          document.getElementById('out').textContent += 'M';
        </script>
        <script type="module" src="/defer-module.js"></script>
        <script type="text/lua" defer src="/defer-first.lua"></script>
        <script type="application/lua" async src="/async.lua"></script>
        <script defer src="/defer-second.js"></script>
        <script defer>document.getElementById('out').textContent += 'X';</script>
        <script defer src="/module-scope-check.js"></script>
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
      const moduleScopes = {
        inline: engine.scriptRuntime?.evalScript('globalThis.__inlineModuleScope', 'module-scope-inline-check.js'),
        external: engine.scriptRuntime?.evalScript('globalThis.__externalModuleScope', 'module-scope-external-check.js'),
        afterModule: engine.scriptRuntime?.evalScript('globalThis.__moduleScopeAfterModule', 'module-scope-classic-check.js'),
      };
      for (let attempt = 0; attempt < 80 && engine.document.readyState !== 'complete'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      const graphFetchCountBefore = moduleGraphFetches.length;
      await engine.loadDocument(`<!doctype html>
        <script>globalThis.__staticModuleOrder = [];
          window.addEventListener('DOMContentLoaded', () => document.getElementById('module-graph')
            .setAttribute('data-dcl-order', globalThis.__staticModuleOrder.join('|')));</script>
        <script type="module" src="/module-graph/root.mjs"></script>
        <script type="module" src="/module-graph/root.mjs"></script>
        <script type="module" src="/module-graph/second-root.mjs"></script>
        <p id="module-graph"></p>`, 'https://aurora.test/module-graph/page.html');
      const graphNode = engine.document.getElementById('module-graph');
      const staticModuleGraph = {
        value: graphNode.getAttribute('data-value'),
        cycle: graphNode.getAttribute('data-cycle'),
        secondRoot: graphNode.getAttribute('data-second-root'),
        order: graphNode.getAttribute('data-dcl-order'),
        fetched: moduleGraphFetches.slice(graphFetchCountBefore).sort(),
      };

      const dynamicModuleFetchCountBefore = moduleGraphFetches.length;
      await engine.loadDocument(`<!doctype html>
        <script type="module" src="/module-graph/dynamic-preloader.mjs"></script>
        <script type="module" src="/module-graph/dynamic-root.mjs"></script>`,
      'https://aurora.test/module-graph/dynamic-import.html');
      const dynamicImportResult = JSON.parse(engine.scriptRuntime.evalScript(
        'JSON.stringify(globalThis.__dynamicImportResult ?? null)', 'dynamic-import-result.js',
      ) ?? 'null');
      const dynamicImportFetches = moduleGraphFetches.slice(dynamicModuleFetchCountBefore).sort();

      const dynamicCspFetchCountBefore = moduleGraphFetches.length;
      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="script-src https://aurora.test/module-graph/dynamic-csp-root.mjs">
        <script type="module" src="/module-graph/dynamic-csp-root.mjs"></script>`,
      'https://aurora.test/module-graph/dynamic-import-csp.html');
      const dynamicCspImportResult = engine.scriptRuntime.evalScript(
        'globalThis.__dynamicCspImportResult ?? null', 'dynamic-import-csp-result.js',
      );
      const dynamicCspImportFetches = moduleGraphFetches.slice(dynamicCspFetchCountBefore);

      await engine.loadDocument(`<!doctype html><p id="tla-marker" data-dcl=""></p>
        <script>globalThis.__tlaOrder = [];
          window.addEventListener('DOMContentLoaded', () => document.getElementById('tla-marker')
            .setAttribute('data-dcl', globalThis.__tlaOrder.join('|')));</script>
        <script type="module" src="/module-graph/tla-root.mjs"></script>
        <script type="module">globalThis.__tlaOrder.push('following-module');</script>`,
      'https://aurora.test/module-graph/tla.html');
      const topLevelAwaitDclOrder = engine.document.getElementById('tla-marker')?.getAttribute('data-dcl');
      const topLevelAwaitFinalOrder = JSON.parse(engine.scriptRuntime.evalScript(
        'JSON.stringify(globalThis.__tlaOrder)', 'module-graph-tla-check.js',
      ) ?? 'null');

      await engine.loadDocument(`<!doctype html><p id="tla-rejection-marker" data-dcl=""></p>
        <script>window.addEventListener('DOMContentLoaded', () => document.getElementById('tla-rejection-marker')
          .setAttribute('data-dcl', 'fired'));</script>
        <script type="module">await Promise.reject(new Error('expected top-level await rejection'));</script>
        <script type="module">globalThis.__afterRejectedTla = true;</script>`,
      'https://aurora.test/module-graph/tla-rejection.html');
      const rejectedTopLevelAwait = {
        dcl: engine.document.getElementById('tla-rejection-marker')?.getAttribute('data-dcl'),
        followingModuleRan: engine.scriptRuntime.evalScript('globalThis.__afterRejectedTla === true'),
        errorReported: engine.consoleEntries.some(entry => entry.level === 'error' &&
          entry.parts.map(String).join(' ').includes('expected top-level await rejection')),
      };

      const neverSettlingTlaLoad = engine.loadDocument(`<!doctype html>
        <script type="module">globalThis.__neverSettlingTlaStarted = true; await new Promise(() => {});</script>`,
      'https://aurora.test/module-graph/tla-cancelled.html');
      let neverSettlingTlaStarted = false;
      for (let attempt = 0; attempt < 100 && !neverSettlingTlaStarted; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
        neverSettlingTlaStarted = engine.scriptRuntime?.evalScript('globalThis.__neverSettlingTlaStarted === true') === true;
      }
      await engine.loadDocument('<!doctype html><p id="after-tla-cancel">ready</p>',
        'https://aurora.test/module-graph/tla-cancel-winner.html');
      const obsoleteTlaLoadCompleted = await Promise.race([
        neverSettlingTlaLoad.then(() => true),
        new Promise(resolve => setTimeout(() => resolve(false), 1000)),
      ]);
      const cancelledTopLevelAwait = {
        started: neverSettlingTlaStarted,
        staleLoadCompleted: obsoleteTlaLoadCompleted,
        winner: engine.document.getElementById('after-tla-cancel')?.textContent,
      };

      const graphFetchCountBeforeFailures = moduleGraphFetches.length;
      await engine.loadDocument(`<!doctype html>
        <script type="module" src="/module-graph/missing-root.mjs"></script>
        <script type="module" src="/module-graph/cross-origin-root.mjs"></script>`,
      'https://aurora.test/module-graph/failures.html');
      const rejectedModuleEffects = JSON.parse(engine.scriptRuntime.evalScript(
        'JSON.stringify([globalThis.__missingRootEffects ?? 0, globalThis.__crossOriginRootEffects ?? 0])',
        'module-graph-failure-check.js',
      ));
      const failureGraphFetches = moduleGraphFetches.slice(graphFetchCountBeforeFailures);

      const graphFetchCountBeforeCsp = moduleGraphFetches.length;
      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="script-src https://aurora.test/module-graph/csp-root.mjs">
        <script type="module" src="/module-graph/csp-root.mjs"></script>`,
      'https://aurora.test/module-graph/csp.html');
      const cspModuleEffects = JSON.parse(engine.scriptRuntime.evalScript(
        'JSON.stringify([globalThis.__moduleCspRootEffect ?? 0, globalThis.__moduleCspDependencyEffect ?? false])',
        'module-graph-csp-check.js',
      ));
      const cspModuleFetches = moduleGraphFetches.slice(graphFetchCountBeforeCsp);

      const boundedInlineModules = Array.from({ length: 65 }, () =>
        `<script type="module">globalThis.__inlineModuleLimitCount = (globalThis.__inlineModuleLimitCount || 0) + 1;</script>`
      ).join('');
      await engine.loadDocument(`<!doctype html>${boundedInlineModules}`, 'https://aurora.test/module-graph/limits.html');
      const inlineModuleLimitCount = engine.scriptRuntime.evalScript(
        'globalThis.__inlineModuleLimitCount ?? 0', 'module-graph-limit-check.js',
      );

      await engine.loadDocument(`<!doctype html><p id="async-module-marker" data-dcl=""></p>
        <script>window.addEventListener('DOMContentLoaded', () => document.getElementById('async-module-marker')
          .setAttribute('data-dcl', globalThis.__asyncModuleGraphValue ?? 'pending'));</script>
        <script type="module" async src="/module-graph/async-root.mjs"></script>`,
      'https://aurora.test/module-graph/async.html');
      const asyncModuleDclSnapshot = engine.document.getElementById('async-module-marker').getAttribute('data-dcl');
      for (let attempt = 0; attempt < 100
        && engine.scriptRuntime.evalScript('globalThis.__asyncModuleGraphValue ?? ""', 'async-module-check.js') !== 'async-ready'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const asyncModuleGraphValue = engine.scriptRuntime.evalScript(
        'globalThis.__asyncModuleGraphValue ?? null', 'async-module-result.js',
      );
      await engine.loadDocument(`<!doctype html>
        <script type="module" async src="/module-graph/async-shared-left.mjs"></script>
        <script type="module" async src="/module-graph/async-shared-right.mjs"></script>`,
      'https://aurora.test/module-graph/async-shared-tla.html');
      for (let attempt = 0; attempt < 100 && engine.document.readyState !== 'complete'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const asyncSharedTlaResult = JSON.parse(engine.scriptRuntime.evalScript(
        'JSON.stringify([globalThis.__asyncSharedLeft ?? null, globalThis.__asyncSharedRight ?? null, globalThis.__asyncSharedTlaEvaluations ?? 0])',
        'async-shared-tla-check.js',
      ) ?? 'null');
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

      const fetchBeforeFailure = window.fetch;
      window.fetch = input => {
        if (new URL(String(input), location.href).pathname === '/nav-failure') {
          return Promise.reject(new Error('simulated navigation fetch failure'));
        }
        return fetchBeforeFailure(input);
      };
      let queuedWorkRanAfterFailedNavigation = false;
      engine.enqueuePlatformMicrotask(() => { queuedWorkRanAfterFailedNavigation = true; }, {});
      const documentBeforeFailedNavigation = engine.document;
      await engine.loadUrl('https://aurora.test/nav-failure');
      const failedNavigationPreservedQueue = engine.document === documentBeforeFailedNavigation &&
        queuedWorkRanAfterFailedNavigation;
      window.fetch = fetchBeforeFailure;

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
      inlineLuaScript.textContent = 'document:getElementById("dynamic-target"):setAttribute("data-dynamic-clone", "ran")';
      const executedDynamicScriptClone = inlineLuaScript.cloneNode(true);
      engine.document.body.appendChild(executedDynamicScriptClone);
      await new Promise(resolve => setTimeout(resolve, 50));
      const dynamicScriptCloneStayedInert = engine.document.getElementById('dynamic-target')?.getAttribute('data-dynamic-clone') === null;

      const fragmentHtmlTarget = engine.document.createElement('div');
      fragmentHtmlTarget.setAttribute('id', 'fragment-html-target');
      engine.document.body.appendChild(fragmentHtmlTarget);
      fragmentHtmlTarget.innerHTML = `<script>document.getElementById('dynamic-target').setAttribute('data-inner-html-js', 'ran')</script>
        <script type="text/lua">document:getElementById("dynamic-target"):setAttribute("data-inner-html-lua", "ran")</script>`;
      const inertFragmentScriptClone = fragmentHtmlTarget.querySelector('script').cloneNode(true);
      engine.document.body.appendChild(inertFragmentScriptClone);

      const adjacentHtmlTarget = engine.document.createElement('div');
      adjacentHtmlTarget.setAttribute('id', 'adjacent-html-target');
      engine.document.body.appendChild(adjacentHtmlTarget);
      adjacentHtmlTarget.insertAdjacentHTML('beforeend', `<script>document.getElementById('dynamic-target').setAttribute('data-adjacent-html-js', 'ran')</script>
        <script type="text/lua">document:getElementById("dynamic-target"):setAttribute("data-adjacent-html-lua", "ran")</script>`);

      const outerHtmlTarget = engine.document.createElement('p');
      outerHtmlTarget.setAttribute('id', 'outer-html-target');
      engine.document.body.appendChild(outerHtmlTarget);
      outerHtmlTarget.outerHTML = `<div id="outer-html-container"><script>document.getElementById('dynamic-target').setAttribute('data-outer-html-js', 'ran')</script>
        <script type="text/lua">document:getElementById("dynamic-target"):setAttribute("data-outer-html-lua", "ran")</script></div>`;
      const outerHtmlContainer = engine.document.getElementById('outer-html-container');
      await new Promise(resolve => setTimeout(resolve, 50));
      const htmlFragmentScriptsStayedInert = fragmentHtmlTarget.querySelectorAll('script').length === 2 &&
        adjacentHtmlTarget.querySelectorAll('script').length === 2 &&
        outerHtmlContainer?.querySelectorAll('script').length === 2 &&
        ['data-inner-html-js', 'data-inner-html-lua', 'data-adjacent-html-js', 'data-adjacent-html-lua',
          'data-outer-html-js', 'data-outer-html-lua']
          .every(name => engine.document.getElementById('dynamic-target')?.getAttribute(name) === null);
      const htmlFragmentScriptDetails = {
        innerCount: fragmentHtmlTarget.querySelectorAll('script').length,
        adjacentCount: adjacentHtmlTarget.querySelectorAll('script').length,
        outerCount: outerHtmlContainer?.querySelectorAll('script').length ?? 0,
        attributes: ['data-inner-html-js', 'data-inner-html-lua', 'data-adjacent-html-js', 'data-adjacent-html-lua',
          'data-outer-html-js', 'data-outer-html-lua']
          .map(name => [name, engine.document.getElementById('dynamic-target')?.getAttribute(name)]),
        markers: [fragmentHtmlTarget.querySelector('script')?._scriptAlreadyStarted,
          adjacentHtmlTarget.querySelector('script')?._scriptAlreadyStarted,
          outerHtmlContainer?.querySelector('script')?._scriptAlreadyStarted],
      };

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

      let activeExternalScripts = 0;
      let maxActiveExternalScripts = 0;
      let allScriptCredentialsOmitted = true;
      let allScriptRedirectsRejected = true;
      const boundedStaticTags = [];
      const boundedSources = new Map();
      for (let index = 0; index < 10; index++) {
        boundedStaticTags.push(`<script async src="/bounded-static-async-${index}.js"></script>`);
        boundedStaticTags.push(`<script type="text/lua" defer src="/bounded-static-defer-${index}.lua"></script>`);
        boundedSources.set(`/bounded-static-async-${index}.js`, `document.getElementById('bounded').setAttribute('data-static-a${index}', 'ran')`);
        boundedSources.set(`/bounded-static-defer-${index}.lua`, `document:getElementById("bounded"):setAttribute("data-static-d${index}", "ran")`);
      }
      window.fetch = async (input, init = {}) => {
        const requestUrl = new URL(String(input), location.href);
        const source = boundedSources.get(requestUrl.pathname);
        if (source === undefined) return nativeFetch(input, init);
        allScriptRedirectsRejected &&= init.redirect === 'error';
        allScriptCredentialsOmitted &&= init.credentials === 'omit';
        activeExternalScripts++;
        maxActiveExternalScripts = Math.max(maxActiveExternalScripts, activeExternalScripts);
        try {
          await new Promise(resolve => setTimeout(resolve, 15));
          return { ok: true, url: requestUrl.href, headers: { get: () => null }, text: async () => source };
        } finally {
          activeExternalScripts--;
        }
      };
      await engine.loadDocument(`<!doctype html><p id="bounded"></p>${boundedStaticTags.join('')}`, 'https://aurora.test/bounded-static-page');
      for (let attempt = 0; attempt < 100 && engine.document.readyState !== 'complete'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const boundedStaticScriptsRan = [...Array(10)].every((_, index) =>
        engine.document.getElementById('bounded')?.getAttribute(`data-static-a${index}`) === 'ran'
        && engine.document.getElementById('bounded')?.getAttribute(`data-static-d${index}`) === 'ran');
      const maxStaticExternalConcurrency = maxActiveExternalScripts;

      maxActiveExternalScripts = 0;
      const boundedDynamicSources = new Map();
      for (let index = 0; index < 12; index++) {
        boundedDynamicSources.set(`/bounded-dynamic-${index}.js`, `document.getElementById('bounded-dynamic').setAttribute('data-dynamic-${index}', 'ran')`);
      }
      window.fetch = async (input, init = {}) => {
        const requestUrl = new URL(String(input), location.href);
        const source = boundedDynamicSources.get(requestUrl.pathname);
        if (source === undefined) return nativeFetch(input, init);
        allScriptRedirectsRejected &&= init.redirect === 'error';
        allScriptCredentialsOmitted &&= init.credentials === 'omit';
        activeExternalScripts++;
        maxActiveExternalScripts = Math.max(maxActiveExternalScripts, activeExternalScripts);
        try {
          await new Promise(resolve => setTimeout(resolve, 15));
          return { ok: true, url: requestUrl.href, headers: { get: () => null }, text: async () => source };
        } finally {
          activeExternalScripts--;
        }
      };
      await engine.loadDocument('<!doctype html><p id="bounded-dynamic"></p>', 'https://aurora.test/bounded-dynamic-page');
      for (let index = 0; index < 12; index++) {
        const script = engine.document.createElement('script');
        script.setAttribute('src', `/bounded-dynamic-${index}.js`);
        engine.document.body.appendChild(script);
      }
      for (let attempt = 0; attempt < 100 && ![...Array(12)].every((_, index) =>
        engine.document.getElementById('bounded-dynamic')?.getAttribute(`data-dynamic-${index}`) === 'ran'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const boundedDynamicScriptsRan = [...Array(12)].every((_, index) =>
        engine.document.getElementById('bounded-dynamic')?.getAttribute(`data-dynamic-${index}`) === 'ran');
      const maxDynamicExternalConcurrency = maxActiveExternalScripts;

      const oversizedUtf8 = 'é'.repeat(524_289);
      const oversizedJs = `//${oversizedUtf8}\ndocument.getElementById('oversized').setAttribute('data-inline-js', 'ran');`;
      const oversizedLua = `--${oversizedUtf8}\ndocument:getElementById("oversized"):setAttribute("data-inline-lua", "ran")`;
      const oversizedLuaSource = `--${oversizedUtf8}\ndocument:getElementById("oversized"):setAttribute("data-defer-lua", "ran")`;
      const oversizedJsSource = `document.getElementById('oversized').setAttribute('data-async-js', 'ran');\n//${oversizedUtf8}`;
      const oversizedDynamicLuaSource = `--${oversizedUtf8}\ndocument:getElementById("oversized"):setAttribute("data-dynamic-lua", "ran")`;
      const oversizedDynamicJsSource = `//${oversizedUtf8}\ndocument.getElementById('oversized').setAttribute('data-dynamic-js', 'ran');`;
      window.fetch = async (input, init = {}) => {
        const requestUrl = new URL(String(input), location.href);
        if (requestUrl.pathname === '/oversized-async.js') {
          allScriptRedirectsRejected &&= init.redirect === 'error';
          allScriptCredentialsOmitted &&= init.credentials === 'omit';
          return { ok: true, url: requestUrl.href, headers: { get: () => null }, text: async () => oversizedJsSource };
        }
        if (requestUrl.pathname === '/oversized-defer.lua') {
          allScriptRedirectsRejected &&= init.redirect === 'error';
          allScriptCredentialsOmitted &&= init.credentials === 'omit';
          return { ok: true, url: requestUrl.href, headers: { get: () => null }, text: async () => oversizedLuaSource };
        }
        if (requestUrl.pathname === '/oversized-dynamic.js') {
          allScriptRedirectsRejected &&= init.redirect === 'error';
          allScriptCredentialsOmitted &&= init.credentials === 'omit';
          return { ok: true, url: requestUrl.href, headers: { get: () => null }, text: async () => oversizedDynamicJsSource };
        }
        if (requestUrl.pathname === '/oversized-dynamic.lua') {
          allScriptRedirectsRejected &&= init.redirect === 'error';
          allScriptCredentialsOmitted &&= init.credentials === 'omit';
          return { ok: true, url: requestUrl.href, headers: { get: () => null }, text: async () => oversizedDynamicLuaSource };
        }
        if (requestUrl.pathname === '/redirected-origin.js') {
          allScriptRedirectsRejected &&= init.redirect === 'error';
          allScriptCredentialsOmitted &&= init.credentials === 'omit';
          return {
            ok: true,
            url: 'https://redirected-origin.invalid/script.js',
            headers: { get: () => null },
            text: async () => "document.getElementById('oversized').setAttribute('data-redirected-origin', 'ran')",
          };
        }
        return nativeFetch(input, init);
      };
      await engine.loadDocument(`<!doctype html><script>${oversizedJs}</script>
        <script async src="/oversized-async.js"></script>
        <script type="text/lua" defer src="/oversized-defer.lua"></script>
        <script async src="/redirected-origin.js"></script>
        <p id="oversized"></p>`, 'https://aurora.test/oversized-page');
      for (let attempt = 0; attempt < 40 && engine.document.readyState !== 'complete'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      for (const [type, src] of [['text/javascript', '/oversized-dynamic.js'], ['text/lua', '/oversized-dynamic.lua']]) {
        const script = engine.document.createElement('script');
        script.setAttribute('type', type);
        script.setAttribute('src', src);
        engine.document.body.appendChild(script);
      }
      for (const [type, source] of [['text/javascript', oversizedJs], ['text/lua', oversizedLua]]) {
        const script = engine.document.createElement('script');
        script.setAttribute('type', type);
        script.textContent = source;
        engine.document.body.appendChild(script);
      }
      await new Promise(resolve => setTimeout(resolve, 80));
      const oversizedScriptsDidNotRun = ['data-inline-js', 'data-inline-lua', 'data-async-js', 'data-defer-lua']
        .every(attribute => engine.document.getElementById('oversized')?.getAttribute(attribute) === null);
      const oversizedDynamicDidNotRun = engine.document.getElementById('oversized')?.getAttribute('data-dynamic-js') === null
        && engine.document.getElementById('oversized')?.getAttribute('data-dynamic-lua') === null;
      const redirectedScriptOriginBlocked = engine.document.getElementById('oversized')?.getAttribute('data-redirected-origin') === null;

      const pendingScriptSignals = new Map();
      window.fetch = (input, init = {}) => {
        const requestUrl = new URL(String(input), location.href);
        if (!requestUrl.pathname.startsWith('/abort-script-')) return nativeFetch(input, init);
        allScriptRedirectsRejected &&= init.redirect === 'error';
        allScriptCredentialsOmitted &&= init.credentials === 'omit';
        pendingScriptSignals.set(requestUrl.pathname, init.signal);
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
        });
      };
      const oldScriptLoad = engine.loadDocument(`<!doctype html>
        <script async src="/abort-script-async.js"></script>
        <script type="text/lua" defer src="/abort-script-defer.lua"></script>
        <p id="abort-target"></p>`, 'https://aurora.test/abort-scripts-old');
      for (let attempt = 0; attempt < 40 && pendingScriptSignals.size < 2; attempt++) await Promise.resolve();
      const pendingDynamicScript = engine.document.createElement('script');
      pendingDynamicScript.setAttribute('src', '/abort-script-dynamic.js');
      engine.document.body.appendChild(pendingDynamicScript);
      for (let attempt = 0; attempt < 40 && pendingScriptSignals.size < 3; attempt++) await Promise.resolve();
      const startedPendingScriptLoads = pendingScriptSignals.size === 3;
      await engine.loadDocument('<!doctype html><p id="abort-target">new</p>', 'https://aurora.test/abort-scripts-new');
      await oldScriptLoad;
      const pendingScriptLoadsAborted = startedPendingScriptLoads
        && [...pendingScriptSignals.values()].every(signal => signal?.aborted === true);

      const hostOrigin = location.origin;
      let directHostScriptRequests = 0;
      let redirectedHostScriptBodyReads = 0;
      window.fetch = async (input, init = {}) => {
        const requestUrl = new URL(String(input), location.href);
        if (requestUrl.origin === hostOrigin) {
          allScriptRedirectsRejected &&= init.redirect === 'error';
          directHostScriptRequests++;
          return {
            ok: true, status: 200, url: requestUrl.href,
            text: async () => `document.getElementById('host-resource-marker').textContent = 'ran';`,
          };
        }
        if (requestUrl.href === 'https://virtual.test/redirect-to-host.js') {
          allScriptRedirectsRejected &&= init.redirect === 'error';
          return {
            ok: true, status: 200, url: `${hostOrigin}/private-final.js`,
            text: async () => {
              redirectedHostScriptBodyReads++;
              return `document.getElementById('host-resource-marker').textContent = 'ran';`;
            },
          };
        }
        return nativeFetch(input, init);
      };
      await engine.loadDocument(`<!doctype html><p id="host-resource-marker">blocked</p>
        <script src="${hostOrigin}/private.js"></script>`, 'https://virtual.test/direct-host-resource');
      const directHostScriptBlocked = directHostScriptRequests === 0
        && engine.document.getElementById('host-resource-marker')?.textContent === 'blocked';
      await engine.loadDocument(`<!doctype html><p id="host-resource-marker">blocked</p>
        <script src="https://virtual.test/redirect-to-host.js"></script>`, 'https://virtual.test/redirect-host-resource');
      const redirectedHostScriptBlocked = redirectedHostScriptBodyReads === 0
        && engine.document.getElementById('host-resource-marker')?.textContent === 'blocked';

      await engine.loadDocument('<!doctype html><p id="host-resource-marker">blocked</p>', 'https://virtual.test/dynamic-host-resource');
      const dynamicHostScript = engine.document.createElement('script');
      dynamicHostScript.setAttribute('type', 'text/lua');
      dynamicHostScript.setAttribute('src', `${hostOrigin}/private-dynamic.lua`);
      engine.document.body.appendChild(dynamicHostScript);
      for (let attempt = 0; attempt < 20; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
      const dynamicHostScriptBlocked = directHostScriptRequests === 0
        && engine.document.getElementById('host-resource-marker')?.textContent === 'blocked'
        && engine.luaRuntime === null;

      const relativeNavigationUrl = new URL('/relative-navigation.html', location.href).href;
      window.fetch = async input => {
        const requestUrl = new URL(String(input), location.href);
        if (requestUrl.pathname.startsWith('/lua-wasm/')) return nativeFetch(input);
        return {
          ok: true,
          url: requestUrl.href,
          text: async () => `<!doctype html><body><p id="relative-navigation">loaded</p>
            <script>window.addEventListener('popstate', event => document.body.setAttribute('data-js-popstate', String(event.state)))</script>
            <script type="text/lua">window:addEventListener("popstate", function(event) document.body:setAttribute("data-lua-popstate", tostring(event.state)) end)</script>
            <script>window.addEventListener('hashchange', event => document.body.setAttribute('data-js-hashchange', event.oldURL + '|' + event.newURL))</script>
            <script type="text/lua">window:addEventListener("hashchange", function(event) document.body:setAttribute("data-lua-hashchange", event.oldURL .. "|" .. event.newURL) end)</script>
          </body>`,
        };
      };
      await engine.loadUrl('/relative-navigation.html');
      const relativeNavigationHasVirtualOrigin = engine.currentUrl === relativeNavigationUrl
        && engine.document.getElementById('relative-navigation')?.textContent === 'loaded';
      engine.scriptRuntime?.evalScript("history.pushState('restored-state', '', '#history-state')", 'history-state.js');
      const historyUrlWithState = new URL('#history-state', relativeNavigationUrl).href;
      const historyLengthBeforeTraversal = engine.sessionHistory.length;
      await engine.loadUrl('/history-navigation-next.html');
      const historyForwardUrl = engine.currentUrl;
      const historyStackGrew = engine.sessionHistory.length === historyLengthBeforeTraversal + 1;
      const historyBackStarted = await engine.runLuaScript('window.history:back()', 'history-back.lua');
      const hasRestoredPopState = () => engine.document.body?.getAttribute('data-js-popstate') === 'restored-state'
        && engine.document.body?.getAttribute('data-lua-popstate') === 'restored-state';
      for (let attempt = 0; attempt < 80
        && (engine.currentUrl !== historyUrlWithState || !engine.ready || !hasRestoredPopState()); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const historyBackLoadedPreviousDocument = engine.currentUrl === historyUrlWithState
        && engine.document.getElementById('relative-navigation')?.textContent === 'loaded'
        && hasRestoredPopState();
      engine.scriptRuntime?.evalScript('history.forward()');
      const hasEmptyPopState = () => engine.document.body?.getAttribute('data-js-popstate') === 'null'
        && engine.document.body?.getAttribute('data-lua-popstate') === 'nil';
      for (let attempt = 0; attempt < 80
        && (engine.currentUrl !== historyForwardUrl || !engine.ready || !hasEmptyPopState()); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const historyForwardLoadedNextDocument = engine.currentUrl === historyForwardUrl
        && engine.document.getElementById('relative-navigation')?.textContent === 'loaded'
        && hasEmptyPopState();
      const historyTraversalPreservedLength = engine.sessionHistory.length === historyLengthBeforeTraversal + 1;
      engine.scriptRuntime?.evalScript("history.pushState('hash-a', '', '#hash-a'); history.pushState('hash-b', '', '#hash-b')", 'hashchange-state.js');
      const hashAUrl = new URL('#hash-a', historyForwardUrl).href;
      const hashBUrl = new URL('#hash-b', historyForwardUrl).href;
      const hasHashBackEvent = () => {
        const expected = `${hashBUrl}|${hashAUrl}`;
        return engine.document.body?.getAttribute('data-js-hashchange') === expected
          && engine.document.body?.getAttribute('data-lua-hashchange') === expected;
      };
      const hashBackStarted = await engine.runLuaScript('window.history:back()', 'hash-back.lua');
      for (let attempt = 0; attempt < 80
        && (engine.currentUrl !== hashAUrl || !engine.ready || !hasHashBackEvent()); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const hashBackDispatchedChange = hashBackStarted && engine.currentUrl === hashAUrl && hasHashBackEvent();
      const hasHashForwardEvent = () => {
        const expected = `${hashAUrl}|${hashBUrl}`;
        return engine.document.body?.getAttribute('data-js-hashchange') === expected
          && engine.document.body?.getAttribute('data-lua-hashchange') === expected;
      };
      engine.scriptRuntime?.evalScript('history.forward()', 'hash-forward.js');
      for (let attempt = 0; attempt < 80
        && (engine.currentUrl !== hashBUrl || !engine.ready || !hasHashForwardEvent()); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const hashForwardDispatchedChange = engine.currentUrl === hashBUrl && hasHashForwardEvent();
      const jsLocationHashOldUrl = engine.currentUrl;
      const jsLocationHashUrl = new URL('#location-js', jsLocationHashOldUrl).href;
      engine.scriptRuntime?.evalScript("location.hash = '#location-js'", 'location-hash-js.js');
      const hasJsLocationHashEvent = () => {
        const expected = `${jsLocationHashOldUrl}|${jsLocationHashUrl}`;
        return engine.document.body?.getAttribute('data-js-hashchange') === expected
          && engine.document.body?.getAttribute('data-lua-hashchange') === expected;
      };
      for (let attempt = 0; attempt < 80
        && (engine.currentUrl !== jsLocationHashUrl || !engine.ready || !hasJsLocationHashEvent()); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const jsLocationHashDispatchedChange = engine.currentUrl === jsLocationHashUrl && hasJsLocationHashEvent();
      const luaLocationHashOldUrl = engine.currentUrl;
      const luaLocationHashUrl = new URL('#location-lua', luaLocationHashOldUrl).href;
      const luaLocationHashStarted = await engine.runLuaScript("window.location.hash = '#location-lua'", 'location-hash-lua.lua');
      const hasLuaLocationHashEvent = () => {
        const expected = `${luaLocationHashOldUrl}|${luaLocationHashUrl}`;
        return engine.document.body?.getAttribute('data-js-hashchange') === expected
          && engine.document.body?.getAttribute('data-lua-hashchange') === expected;
      };
      for (let attempt = 0; attempt < 80
        && (engine.currentUrl !== luaLocationHashUrl || !engine.ready || !hasLuaLocationHashEvent()); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const luaLocationHashDispatchedChange = luaLocationHashStarted
        && engine.currentUrl === luaLocationHashUrl && hasLuaLocationHashEvent();
      const cspSources = new Map([
        ['/csp-self.js', `document.getElementById('csp-marker').setAttribute('data-self-js', 'ran')`],
        ['/csp-self.lua', `document:getElementById("csp-marker"):setAttribute("data-self-lua", "ran")`],
        ['/csp-dynamic.js', `document.getElementById('csp-marker').setAttribute('data-dynamic-js', 'ran')`],
        ['/csp-default.js', `document.getElementById('csp-default-marker').setAttribute('data-external', 'ran')`],
        ['/csp-default.lua', `document:getElementById("csp-default-marker"):setAttribute("data-external-lua", "ran")`],
        ['/csp-header.js', `document.getElementById('csp-header-marker').setAttribute('data-external-js', 'ran')`],
        ['/csp-header.lua', `document:getElementById("csp-header-marker"):setAttribute("data-external-lua", "ran")`],
        ['/csp-header-combined.js', `document.getElementById('csp-header-marker').setAttribute('data-combined', 'ran')`],
        ['/csp-header-combined-allowed.js', `document.getElementById('csp-header-marker').setAttribute('data-combined-allowed', 'ran')`],
        ['/csp-header-empty-policy.js', `document.getElementById('csp-header-marker').setAttribute('data-empty-policy', 'ran')`],
        ['/csp-header-empty.js', `document.getElementById('csp-header-marker').setAttribute('data-empty-header', 'ran')`],
        ['/csp-header-count.js', `document.getElementById('csp-header-marker').setAttribute('data-too-many', 'ran')`],
        ['/csp-header-policy-size.js', `document.getElementById('csp-header-marker').setAttribute('data-policy-size', 'ran')`],
        ['/csp-header-total-size.js', `document.getElementById('csp-header-marker').setAttribute('data-total-size', 'ran')`],
        ['/csp-strict.js', `document.getElementById('csp-extra-marker').setAttribute('data-strict', 'ran')`],
        ['/csp-nonce.js', `document.getElementById('csp-extra-marker').setAttribute('data-nonce', 'ran')`],
        ['/csp-elem.js', `document.getElementById('csp-extra-marker').setAttribute('data-elem', 'ran')`],
        ['/scripts/app.js', `document.getElementById('csp-extra-marker').setAttribute('data-path', 'ran')`],
        ['/scripts-private.js', `document.getElementById('csp-extra-marker').setAttribute('data-path-private', 'ran')`],
        ['/Scripts/Upper.js', `document.getElementById('csp-extra-marker').setAttribute('data-path-case', 'ran')`],
        ['/scripts/upper.js', `document.getElementById('csp-extra-marker').setAttribute('data-path-lower-case', 'ran')`],
        ['/csp-host.js', `document.getElementById('csp-extra-marker').setAttribute('data-host', 'ran')`],
        ['/csp-wildcard.js', `document.getElementById('csp-extra-marker').setAttribute('data-wildcard', 'ran')`],
        ['/csp-wildcard-apex.js', `document.getElementById('csp-extra-marker').setAttribute('data-wildcard-apex', 'ran')`],
        ['/csp-dynamic-policy.js', `document.getElementById('csp-extra-marker').setAttribute('data-dynamic-policy', 'ran')`],
      ]);
      const cspFetches = [];
      const cspResourceRequests = [];
      const cspResourceSources = new Map([
        ['/csp-style.css', 'body { color: rgb(1, 2, 3); }'],
      ]);
      window.fetch = async (input, init = {}) => {
        const requestUrl = new URL(String(input), location.href);
        if (requestUrl.pathname === '/csp-header-page') {
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? "default-src 'none'; script-src 'self'" : null },
            text: async () => `<!doctype html><p id="csp-header-marker">initial</p>
              <script>document.getElementById('csp-header-marker').setAttribute('data-inline-js', 'ran')</script>
              <script type="text/lua">document:getElementById("csp-header-marker"):setAttribute("data-inline-lua", "ran")</script>
              <script src="/csp-header.js"></script><script type="text/lua" src="/csp-header.lua"></script>`,
          };
        }
        if (requestUrl.pathname === '/csp-inline-handler-header-page') {
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy'
              ? "default-src 'none'; script-src 'none'; script-src-elem 'none'; script-src-attr 'unsafe-inline'" : null },
            text: async () => `<!doctype html><button id="csp-header-handler" onclick="this.setAttribute('data-ran', event.currentTarget.id)"></button>`,
          };
        }
        if (requestUrl.pathname === '/csp-header-combined-page') {
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? "script-src 'self', script-src 'none'" : null },
            text: async () => '<!doctype html><p id="csp-header-marker"></p><script src="/csp-header-combined.js"></script>',
          };
        }
        if (requestUrl.pathname === '/csp-header-combined-allowed-page') {
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? "default-src 'self', script-src 'self'" : null },
            text: async () => '<!doctype html><p id="csp-header-marker"></p><script src="/csp-header-combined-allowed.js"></script>',
          };
        }
        if (requestUrl.pathname === '/csp-header-empty-policy-page') {
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? "script-src 'self', , script-src 'self'" : null },
            text: async () => '<!doctype html><p id="csp-header-marker"></p><script src="/csp-header-empty-policy.js"></script>',
          };
        }
        if (requestUrl.pathname === '/csp-header-empty-page') {
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? '' : null },
            text: async () => '<!doctype html><p id="csp-header-marker"></p><script src="/csp-header-empty.js"></script>',
          };
        }
        if (requestUrl.pathname === '/csp-header-count-page') {
          const header = Array(65).fill("default-src 'self'").join(', ');
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? header : null },
            text: async () => '<!doctype html><p id="csp-header-marker"></p><script src="/csp-header-count.js"></script>',
          };
        }
        if (requestUrl.pathname === '/csp-header-policy-size-page') {
          const oversizedPolicy = "default-src 'self'" + " 'self'".repeat(2339);
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? oversizedPolicy : null },
            text: async () => '<!doctype html><p id="csp-header-marker"></p><script src="/csp-header-policy-size.js"></script>',
          };
        }
        if (requestUrl.pathname === '/csp-header-total-size-page') {
          const maxPolicy = "default-src 'self'" + " 'self'".repeat(2338);
          const oversizedHeader = Array(64).fill(maxPolicy).join(', ');
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: name => name.toLowerCase() === 'content-security-policy' ? oversizedHeader : null },
            text: async () => '<!doctype html><p id="csp-header-marker"></p><script src="/csp-header-total-size.js"></script>',
          };
        }
        if (cspResourceSources.has(requestUrl.pathname)) {
          cspResourceRequests.push(requestUrl.pathname);
          const bytes = new TextEncoder().encode(cspResourceSources.get(requestUrl.pathname));
          return {
            ok: true,
            url: requestUrl.href,
            headers: { get: () => null },
            arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          };
        }
        if (requestUrl.pathname.startsWith('/csp-font.') || requestUrl.pathname.startsWith('/csp-connect-')) {
          cspResourceRequests.push(requestUrl.pathname);
          return requestUrl.pathname.startsWith('/csp-font.')
            ? new Response(new Uint8Array([0]), { status: 200, headers: { 'content-type': 'font/woff2' } })
            : new Response('host response', { status: 200 });
        }
        if (!cspSources.has(requestUrl.pathname)) return nativeFetch(input, init);
        cspFetches.push(requestUrl.pathname);
        return { ok: true, url: requestUrl.href, headers: { get: () => null }, text: async () => cspSources.get(requestUrl.pathname) };
      };
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'">
        <p id="csp-marker">initial</p>
        <script>document.getElementById('csp-marker').setAttribute('data-inline-js', 'ran')</script>
        <script type="text/lua">document:getElementById("csp-marker"):setAttribute("data-inline-lua", "ran")</script>
        <script src="/csp-self.js"></script><script type="text/lua" src="/csp-self.lua"></script>`,
      'https://aurora.test/csp-self-page');
      const cspInlineBlocked = engine.document.getElementById('csp-marker')?.getAttribute('data-inline-js') === null
        && engine.document.getElementById('csp-marker')?.getAttribute('data-inline-lua') === null;
      const cspSelfExternalAllowed = engine.document.getElementById('csp-marker')?.getAttribute('data-self-js') === 'ran'
        && engine.document.getElementById('csp-marker')?.getAttribute('data-self-lua') === 'ran';
      const cspMeta = engine.document.getElementsByTagName('meta')[0];
      if (cspMeta?.parentNode) cspMeta.parentNode.removeChild(cspMeta);
      const dynamicCspInline = engine.document.createElement('script');
      dynamicCspInline.textContent = `document.getElementById('csp-marker').setAttribute('data-dynamic-inline', 'ran')`;
      engine.document.body.appendChild(dynamicCspInline);
      const dynamicCspExternal = engine.document.createElement('script');
      dynamicCspExternal.setAttribute('src', '/csp-dynamic.js');
      engine.document.body.appendChild(dynamicCspExternal);
      for (let attempt = 0; attempt < 40 && engine.document.getElementById('csp-marker')?.getAttribute('data-dynamic-js') === null; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const cspDynamicInlineBlocked = engine.document.getElementById('csp-marker')?.getAttribute('data-dynamic-inline') === null;
      const cspDynamicExternalAllowed = engine.document.getElementById('csp-marker')?.getAttribute('data-dynamic-js') === 'ran';
      const cspSelfFetchCount = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
        <p id="csp-extra-marker"></p>
        <script>document.getElementById('csp-extra-marker').setAttribute('data-unsafe-inline-js', 'ran')</script>
        <script type="text/lua">document:getElementById("csp-extra-marker"):setAttribute("data-unsafe-inline-lua", "ran")</script>`,
      'https://aurora.test/csp-unsafe-inline-page');
      const cspUnsafeInlineAllowed = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-unsafe-inline-js') === 'ran'
        && engine.document.getElementById('csp-extra-marker')?.getAttribute('data-unsafe-inline-lua') === 'ran';
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'">
        <p id="csp-default-marker">blocked</p>
        <script>document.getElementById('csp-default-marker').setAttribute('data-inline', 'ran')</script>
        <script type="text/lua">document:getElementById("csp-default-marker"):setAttribute("data-inline-lua", "ran")</script>
        <script src="/csp-default.js"></script><script type="text/lua" src="/csp-default.lua"></script>`,
      'https://aurora.test/csp-default-page');
      const cspDefaultMarker = engine.document.getElementById('csp-default-marker');
      const cspDefaultInlineBlocked = cspDefaultMarker?.getAttribute('data-inline') === null
        && cspDefaultMarker?.getAttribute('data-inline-lua') === null;
      const cspDefaultExternalBlocked = cspDefaultMarker?.getAttribute('data-external') === null
        && cspDefaultMarker?.getAttribute('data-external-lua') === null;
      const cspDefaultBlocked = cspDefaultInlineBlocked && cspDefaultExternalBlocked;
      const cspDefaultFetchCount = cspFetches.length - cspSelfFetchCount;

      const fetchCountBeforeStrict = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'self' 'strict-dynamic'">
        <p id="csp-extra-marker"></p><script src="/csp-strict.js"></script>`, 'https://aurora.test/csp-strict-page');
      const cspStrictDynamicBlocked = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-strict') === null;
      const cspStrictDynamicFetchCount = cspFetches.length - fetchCountBeforeStrict;

      const fetchCountBeforeNonce = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'self' 'nonce-YWJj'">
        <p id="csp-extra-marker"></p><script src="/csp-nonce.js"></script>`, 'https://aurora.test/csp-nonce-page');
      const cspNonceBlocked = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-nonce') === null;
      const cspNonceFetchCount = cspFetches.length - fetchCountBeforeNonce;

      const fetchCountBeforeElem = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; script-src-elem 'self'">
        <p id="csp-extra-marker"></p><script>document.getElementById('csp-extra-marker').setAttribute('data-inline', 'ran')</script>
        <script src="/csp-elem.js"></script>`, 'https://aurora.test/csp-elem-page');
      const cspScriptSrcElemPrecedence = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-inline') === null
        && engine.document.getElementById('csp-extra-marker')?.getAttribute('data-elem') === 'ran';
      const cspScriptSrcElemFetchCount = cspFetches.length - fetchCountBeforeElem;

      const fetchCountBeforePath = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src https://aurora.test/scripts">
        <p id="csp-extra-marker"></p><script src="/scripts/app.js"></script><script src="/scripts-private.js"></script>`,
      'https://aurora.test/csp-path-page');
      const cspPathBoundary = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-path') === 'ran'
        && engine.document.getElementById('csp-extra-marker')?.getAttribute('data-path-private') === null;
      const cspPathFetchCount = cspFetches.length - fetchCountBeforePath;

      const fetchCountBeforePathCase = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src https://aurora.test/Scripts">
        <p id="csp-extra-marker"></p><script src="/Scripts/Upper.js"></script><script src="/scripts/upper.js"></script>`,
      'https://aurora.test/csp-path-case-page');
      const cspPathCaseSensitive = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-path-case') === 'ran'
        && engine.document.getElementById('csp-extra-marker')?.getAttribute('data-path-lower-case') === null;
      const cspPathCaseFetchCount = cspFetches.length - fetchCountBeforePathCase;

      const fetchCountBeforeHost = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src aurora.test">
        <p id="csp-extra-marker"></p><script>document.getElementById('csp-extra-marker').setAttribute('data-inline', 'ran')</script>
        <script src="/csp-host.js"></script>`, 'https://aurora.test/csp-host-page');
      const cspHostSource = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-inline') === null
        && engine.document.getElementById('csp-extra-marker')?.getAttribute('data-host') === 'ran';
      const cspHostFetchCount = cspFetches.length - fetchCountBeforeHost;

      const fetchCountBeforeWildcard = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src *.aurora.test">
        <p id="csp-extra-marker"></p><script src="/csp-wildcard.js"></script>`, 'https://sub.aurora.test/csp-wildcard-page');
      const cspWildcardHost = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-wildcard') === 'ran';
      const cspWildcardFetchCount = cspFetches.length - fetchCountBeforeWildcard;

      const fetchCountBeforeWildcardApex = cspFetches.length;
      await engine.loadDocument(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src *.aurora.test">
        <p id="csp-extra-marker"></p><script src="/csp-wildcard-apex.js"></script>`, 'https://aurora.test/csp-wildcard-apex-page');
      const cspWildcardApexBlocked = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-wildcard-apex') === null;
      const cspWildcardApexFetchCount = cspFetches.length - fetchCountBeforeWildcardApex;

      const fetchCountBeforeDynamicPolicy = cspFetches.length;
      await engine.loadDocument('<!doctype html><p id="csp-extra-marker"></p>', 'https://aurora.test/csp-dynamic-policy-page');
      const dynamicCspMeta = engine.document.createElement('meta');
      dynamicCspMeta.setAttribute('http-equiv', 'Content-Security-Policy');
      dynamicCspMeta.setAttribute('content', "default-src 'none'");
      const cspDynamicParent = engine.document.getElementById('csp-extra-marker').parentNode;
      cspDynamicParent.appendChild(dynamicCspMeta);
      const dynamicPolicyScript = engine.document.createElement('script');
      dynamicPolicyScript.setAttribute('src', '/csp-dynamic-policy.js');
      cspDynamicParent.appendChild(dynamicPolicyScript);
      for (let attempt = 0; attempt < 20; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
      const cspDynamicMetaBlocked = engine.document.getElementById('csp-extra-marker')?.getAttribute('data-dynamic-policy') === null;
      const cspDynamicPolicyFetchCount = cspFetches.length - fetchCountBeforeDynamicPolicy;

      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="script-src 'none'; script-src-elem 'none'; script-src-attr 'unsafe-inline'">
        <button id="inline-handler-initial" onclick="this.setAttribute('data-this', this.id); event.currentTarget.setAttribute('data-event', event.type); return false"></button>
      `, 'https://aurora.test/csp-inline-handler-meta-page');
      const initialHandlerDispatch = engine.scriptRuntime?.evalScript(
        `document.getElementById('inline-handler-initial').dispatchEvent(new Event('click', { cancelable: true }))`,
      );
      const initialHandler = engine.document.getElementById('inline-handler-initial');
      const cspAttrDirectivePrecedence = initialHandlerDispatch === false
        && initialHandler?.getAttribute('data-this') === 'inline-handler-initial'
        && initialHandler?.getAttribute('data-event') === 'click';

      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; script-src-elem 'unsafe-inline'">
        <button id="inline-handler-script-src-fallback" onclick="this.setAttribute('data-ran', 'yes')"></button>
      `, 'https://aurora.test/csp-inline-handler-fallback-page');
      engine.scriptRuntime?.evalScript(`document.getElementById('inline-handler-script-src-fallback').dispatchEvent(new Event('click'))`);
      const cspScriptSrcElemDoesNotAllowAttr = engine.document
        .getElementById('inline-handler-script-src-fallback')?.getAttribute('data-ran') === null;

      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="script-src-attr 'unsafe-inline' 'unsafe-hashes'">
        <button id="inline-handler-unsafe-hashes" onclick="this.setAttribute('data-ran', 'yes')"></button>
      `, 'https://aurora.test/csp-inline-handler-unsafe-hashes-page');
      engine.scriptRuntime?.evalScript(`document.getElementById('inline-handler-unsafe-hashes').dispatchEvent(new Event('click'))`);
      const cspUnsafeHashesFailClosed = engine.document
        .getElementById('inline-handler-unsafe-hashes')?.getAttribute('data-ran') === null;

      await engine.loadDocument('<!doctype html><button id="inline-handler-dynamic"></button>',
        'https://aurora.test/csp-inline-handler-dynamic-page');
      const inlineDynamicRuntime = engine.scriptRuntime;
      inlineDynamicRuntime?.evalScript(`(() => {
        const target = document.getElementById('inline-handler-dynamic');
        globalThis.__inlineHandlerOrder = '';
        target.addEventListener('click', () => { __inlineHandlerOrder += 'L'; });
        target.setAttribute('onclick', "__inlineHandlerOrder += 'H'; this.setAttribute('data-ran', 'first')");
        target.dispatchEvent(new Event('click'));
        target.setAttribute('onclick', "__inlineHandlerOrder += 'R'; this.setAttribute('data-ran', 'second')");
        target.dispatchEvent(new Event('click'));
        target.removeAttribute('onclick');
        target.dispatchEvent(new Event('click'));
        target.setAttribute('onclick', "__inlineHandlerOrder += 'S'; this.setAttribute('data-self', 'first'); this.setAttribute('onclick', \\\"__inlineHandlerOrder += 'T'; this.setAttribute('data-self', 'second')\\\")");
        target.dispatchEvent(new Event('click'));
        target.dispatchEvent(new Event('click'));
        target.setAttribute('onclick', "__inlineHandlerOrder += 'X'; this.setAttribute('data-self', 'removed'); this.removeAttribute('onclick')");
        target.dispatchEvent(new Event('click'));
        target.dispatchEvent(new Event('click'));
      })()`);
      const cspDynamicAttributeMutation = engine.document.getElementById('inline-handler-dynamic')?.getAttribute('data-ran') === 'second'
        && engine.document.getElementById('inline-handler-dynamic')?.getAttribute('data-self') === 'removed'
        && inlineDynamicRuntime?.evalScript('__inlineHandlerOrder') === 'LHLRLLSLTLXL'
        && inlineDynamicRuntime?.inlineEventHandlerHandles.size === 0;
      const oversizedInlineHandler = engine.document.createElement('button');
      oversizedInlineHandler.id = 'inline-handler-oversized';
      engine.document.body.appendChild(oversizedInlineHandler);
      oversizedInlineHandler.setAttribute('onclick', `this.setAttribute('data-ran', 'yes');${' '.repeat(1024 * 1024)}`);
      oversizedInlineHandler.click();
      const cspInlineHandlerSourceLimit = engine.scriptRuntime?.inlineEventHandlerHandles.size === 0
        && engine.scriptRuntime?.inlineEventHandlerBytes === 0
        && oversizedInlineHandler.getAttribute('data-ran') === null;

      await engine.loadDocument(`<!doctype html>
        <button id="inline-handler-dispose" onclick="this.setAttribute('data-ran', 'yes')"></button>
      `, 'https://aurora.test/csp-inline-handler-dispose-page');
      const inlineDisposeRuntime = engine.scriptRuntime;
      const disposeHandlerRetained = inlineDisposeRuntime?.inlineEventHandlerHandles.size === 1;
      const disposeHandlerTarget = engine.document.getElementById('inline-handler-dispose');
      inlineDisposeRuntime?.dispose();
      disposeHandlerTarget?.click();
      const cspInlineHandlerDisposeReleases = disposeHandlerRetained
        && inlineDisposeRuntime?.inlineEventHandlerHandles.size === 0
        && inlineDisposeRuntime?.activeEventListenerCount === 0
        && disposeHandlerTarget?.getAttribute('data-ran') === null;

      await engine.loadDocument(`<!doctype html>
        <button id="inline-handler-late-policy" onclick="this.setAttribute('data-ran', String(Number(this.getAttribute('data-ran') || 0) + 1))"></button>
      `, 'https://aurora.test/csp-inline-handler-late-policy-page');
      const latePolicyRuntime = engine.scriptRuntime;
      latePolicyRuntime?.evalScript(`document.getElementById('inline-handler-late-policy').dispatchEvent(new Event('click'))`);
      const latePolicyTarget = engine.document.getElementById('inline-handler-late-policy');
      const latePolicyMeta = engine.document.createElement('meta');
      latePolicyMeta.setAttribute('http-equiv', 'Content-Security-Policy');
      latePolicyMeta.setAttribute('content', "script-src 'unsafe-inline'; script-src-attr 'none'");
      const latePolicyContainer = engine.document.createElement('div');
      latePolicyContainer.appendChild(latePolicyMeta);
      engine.document.body?.appendChild(latePolicyContainer);
      const latePolicyAllowsHandler = engine.allowsCspResource('script-attr', null);
      latePolicyRuntime?.evalScript(`document.getElementById('inline-handler-late-policy').dispatchEvent(new Event('click'))`);
      const cspLateMetaRestrictsCompiledHandler = latePolicyTarget?.getAttribute('data-ran') === '1'
        && !latePolicyAllowsHandler;

      await engine.loadDocument(`<!doctype html>
        <button id="csp-meta-increment" onclick="this.setAttribute('data-ran', String(Number(this.getAttribute('data-ran') || 0) + 1))"></button>
      `, 'https://aurora.test/csp-meta-cache-page');
      const cspMetaCacheRuntime = engine.scriptRuntime;
      const cspMetaCacheTarget = engine.document.getElementById('csp-meta-increment');
      const cspDocument = engine.document;
      const originalGetElementsByTagName = cspDocument.getElementsByTagName;
      let cspMetaTraversalCount = 0;
      cspDocument.getElementsByTagName = function(tag, ...args) {
        if (String(tag).toLowerCase() === 'meta') cspMetaTraversalCount++;
        return originalGetElementsByTagName.call(this, tag, ...args);
      };
      cspMetaCacheRuntime?.evalScript(`for (let i = 0; i < 5; i++) document.getElementById('csp-meta-increment').dispatchEvent(new Event('click'))`);
      cspDocument.getElementsByTagName = originalGetElementsByTagName;
      const cspHandlerChecksDoNotRescanMeta = cspMetaTraversalCount === 0
        && cspMetaCacheTarget?.getAttribute('data-ran') === '5';

      const connectedAttributeMeta = engine.document.createElement('meta');
      engine.document.body?.appendChild(connectedAttributeMeta);
      connectedAttributeMeta.setAttribute('http-equiv', 'Content-Security-Policy');
      connectedAttributeMeta.setAttribute('content', "script-src-attr 'none'");
      cspMetaCacheRuntime?.evalScript(`document.getElementById('csp-meta-increment').dispatchEvent(new Event('click'))`);
      const cspConnectedMetaAttributeRestrictsHandler = cspMetaCacheTarget?.getAttribute('data-ran') === '5';
      connectedAttributeMeta.removeAttribute('content');
      connectedAttributeMeta.removeAttribute('http-equiv');
      cspMetaCacheRuntime?.evalScript(`document.getElementById('csp-meta-increment').dispatchEvent(new Event('click'))`);
      const cspRemovedMetaDoesNotRelaxPolicy = cspMetaCacheTarget?.getAttribute('data-ran') === '5';

      const pageScriptingBeforeInlineDisabled = engine.pageScripting;
      engine.pageScripting = { javascript: false, lua: pageScriptingBeforeInlineDisabled.lua };
      await engine.loadDocument(`<!doctype html>
        <button id="inline-handler-disabled" onclick="this.setAttribute('data-ran', 'yes')"></button>
      `, 'https://aurora.test/csp-inline-handler-disabled-page');
      engine.document.getElementById('inline-handler-disabled')?.click();
      const cspJavascriptDisabledHandlersBlocked = engine.scriptRuntime === null
        && engine.document.getElementById('inline-handler-disabled')?.getAttribute('data-ran') === null;
      engine.pageScripting = { javascript: true, lua: pageScriptingBeforeInlineDisabled.lua };

      await engine.loadUrl('https://aurora.test/csp-inline-handler-header-page');
      engine.scriptRuntime?.evalScript(`document.getElementById('csp-header-handler').dispatchEvent(new Event('click'))`);
      const cspHeaderInlineHandlerAllowed = engine.document.getElementById('csp-header-handler')?.getAttribute('data-ran') === 'csp-header-handler';

      const resourceRequestsBeforeDefaultBlock = cspResourceRequests.length;
      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'">
        <link rel="stylesheet" href="/csp-style.css"><style>body { color: red; }</style>
        <p id="csp-resource-marker">blocked</p>`, 'https://aurora.test/csp-resource-default-page');
      const cspDefaultStylesBlocked = engine.styleSheets.length === 0
        && cspResourceRequests.length === resourceRequestsBeforeDefaultBlock;

      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="style-src 'unsafe-inline'; style-src-attr 'none'">
        <style>#csp-style-attr-marker { display: block; }</style>
        <div id="csp-style-attr-marker" style="display: none"></div>`,
      'https://aurora.test/csp-style-attr-blocked-page');
      const cspStyleAttrDirectiveWins = engine.getComputedStyleInfo(
        engine.document.getElementById('csp-style-attr-marker'),
      )?.computed.some(([property, value]) => property === 'display' && value === 'block');

      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="style-src 'none'; style-src-attr 'unsafe-inline'">
        <style>#csp-style-attr-marker { display: block; }</style>
        <div id="csp-style-attr-marker" style="display: none"></div>`,
      'https://aurora.test/csp-style-attr-allowed-page');
      const cspStyleAttrUnsafeInlineAllowed = engine.getComputedStyleInfo(
        engine.document.getElementById('csp-style-attr-marker'),
      )?.computed.some(([property, value]) => property === 'display' && value === 'none');
      const cspStyleElementStillBlocked = engine.styleSheets.length === 0;

      let cspImageConstructions = 0;
      const NativeImage = window.Image;
      window.Image = new Proxy(NativeImage, {
        construct(target, args, newTarget) {
          cspImageConstructions++;
          return Reflect.construct(target, args, newTarget);
        },
      });
      await engine.loadDocument(`<!doctype html>
        <meta http-equiv="Content-Security-Policy" content="style-src 'none'; style-src-elem 'self' 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'">
        <link rel="stylesheet" href="/csp-style.css">
        <style>@font-face { font-family: CspBlocked; src: url('/csp-font.woff2'); }</style>
        <img id="csp-blocked-image" src="/csp-image.png"><p id="csp-resource-marker"></p>
        <script>fetch('/csp-connect-js').then(
          () => document.getElementById('csp-resource-marker').setAttribute('data-connect-js', 'ran'),
          () => document.getElementById('csp-resource-marker').setAttribute('data-connect-js', 'blocked'))</script>
        <script type="text/lua">task.spawn(function()
          local ok = pcall(function() task.await(fetch('/csp-connect-lua')) end)
          document:getElementById('csp-resource-marker'):setAttribute('data-connect-lua', ok and 'ran' or 'blocked')
        end)</script>`, 'https://aurora.test/csp-resource-directives-page');
      for (let attempt = 0; attempt < 100
        && engine.document.getElementById('csp-resource-marker')?.getAttribute('data-connect-lua') === null; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      window.Image = NativeImage;
      const resourceMarker = engine.document.getElementById('csp-resource-marker');
      const cspStyleSourceAllowed = engine.styleSheets.some(sheet => sheet.url === 'https://aurora.test/csp-style.css');
      const cspInlineStyleAllowed = engine.styleSheets.some(sheet =>
        sheet.rules.some(rule => 'family' in rule && rule.family === 'CspBlocked'));
      const cspFontBlocked = !cspResourceRequests.includes('/csp-font.woff2');
      const cspImageBlocked = cspImageConstructions === 0;
      const cspConnectBlocked = resourceMarker?.getAttribute('data-connect-js') === 'blocked'
        && resourceMarker?.getAttribute('data-connect-lua') === 'blocked'
        && !cspResourceRequests.some(path => path.startsWith('/csp-connect-'));
      const cspResourceFetchCount = cspResourceRequests.length - resourceRequestsBeforeDefaultBlock;

      const fetchCountBeforeHeader = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-page');
      const cspHeaderInlineBlocked = engine.document.getElementById('csp-header-marker')?.getAttribute('data-inline-js') === null
        && engine.document.getElementById('csp-header-marker')?.getAttribute('data-inline-lua') === null;
      const cspHeaderExternalAllowed = engine.document.getElementById('csp-header-marker')?.getAttribute('data-external-js') === 'ran'
        && engine.document.getElementById('csp-header-marker')?.getAttribute('data-external-lua') === 'ran';
      const cspHeaderFetchCount = cspFetches.length - fetchCountBeforeHeader;
      const fetchCountBeforeCombinedHeader = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-combined-page');
      const cspCombinedHeaderIntersectionBlocks = engine.document.getElementById('csp-header-marker')?.getAttribute('data-combined') === null;
      const cspCombinedHeaderIntersectionFetchCount = cspFetches.length - fetchCountBeforeCombinedHeader;
      const fetchCountBeforeCombinedHeaderAllowed = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-combined-allowed-page');
      const cspCombinedHeaderAllowed = engine.document.getElementById('csp-header-marker')?.getAttribute('data-combined-allowed') === 'ran';
      const cspCombinedHeaderAllowedFetchCount = cspFetches.length - fetchCountBeforeCombinedHeaderAllowed;
      const fetchCountBeforeEmptyPolicyHeader = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-empty-policy-page');
      const cspEmptyPolicyHeaderBlocked = engine.document.getElementById('csp-header-marker')?.getAttribute('data-empty-policy') === null;
      const cspEmptyPolicyHeaderFetchCount = cspFetches.length - fetchCountBeforeEmptyPolicyHeader;
      const fetchCountBeforeEmptyHeader = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-empty-page');
      const cspEmptyHeaderBlocked = engine.document.getElementById('csp-header-marker')?.getAttribute('data-empty-header') === null;
      const cspEmptyHeaderFetchCount = cspFetches.length - fetchCountBeforeEmptyHeader;
      const fetchCountBeforeTooManyPolicies = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-count-page');
      const cspTooManyPoliciesBlocked = engine.document.getElementById('csp-header-marker')?.getAttribute('data-too-many') === null;
      const cspTooManyPoliciesFetchCount = cspFetches.length - fetchCountBeforeTooManyPolicies;
      const fetchCountBeforeOversizedPolicy = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-policy-size-page');
      const cspOversizedPolicyBlocked = engine.document.getElementById('csp-header-marker')?.getAttribute('data-policy-size') === null;
      const cspOversizedPolicyFetchCount = cspFetches.length - fetchCountBeforeOversizedPolicy;
      const fetchCountBeforeOversizedHeader = cspFetches.length;
      await engine.loadUrl('https://aurora.test/csp-header-total-size-page');
      const cspOversizedHeaderBlocked = engine.document.getElementById('csp-header-marker')?.getAttribute('data-total-size') === null;
      const cspOversizedHeaderFetchCount = cspFetches.length - fetchCountBeforeOversizedHeader;
      return {
        afterDcl,
        dclSnapshot,
        loadBeforeAsync,
        afterLoad: output.textContent,
        loadSnapshot: output.getAttribute('data-load'),
        readyState: readyStateAfterScheduling,
        jsRuntime: bothRuntimes,
        luaRuntime: bothRuntimes,
        moduleScopes,
        staticModuleGraph,
        dynamicImportResult,
        dynamicImportFetches,
        dynamicCspImportResult,
        dynamicCspImportFetches,
        topLevelAwaitDclOrder,
        topLevelAwaitFinalOrder,
        rejectedTopLevelAwait,
        cancelledTopLevelAwait,
        rejectedModuleEffects,
        failureGraphFetches,
        cspModuleEffects,
        cspModuleFetches,
        inlineModuleLimitCount,
        asyncModuleDclSnapshot,
        asyncModuleGraphValue,
        asyncSharedTlaResult,
        schedulerOrderAtDcl,
        schedulerOrderAfterLuaWait,
        quickJsJobFifoOrder,
        schedulerFetchOrder,
        navigationWinner,
      failedNavigationPreservedQueue,
        currentDocument: currentDocumentAfterCss,
        staleStylesheets: staleStylesheetsAfterCss,
        dynamicInlineRan,
        dynamicScriptCloneStayedInert,
        htmlFragmentScriptsStayedInert,
        htmlFragmentScriptDetails,
        dynamicOrderedScriptsRan,
        staleDynamicRequestStarted,
        staleDynamicDidNotRun,
        maxStaticExternalConcurrency,
        boundedStaticScriptsRan,
        maxDynamicExternalConcurrency,
        boundedDynamicScriptsRan,
        allScriptCredentialsOmitted,
        allScriptRedirectsRejected,
        oversizedScriptsDidNotRun,
        oversizedDynamicDidNotRun,
        redirectedScriptOriginBlocked,
        pendingScriptLoadsAborted,
        directHostScriptBlocked,
        redirectedHostScriptBlocked,
        dynamicHostScriptBlocked,
        relativeNavigationHasVirtualOrigin,
        historyBackStarted,
        historyStackGrew,
        historyBackLoadedPreviousDocument,
        historyForwardLoadedNextDocument,
        historyTraversalPreservedLength,
        hashBackDispatchedChange,
        hashForwardDispatchedChange,
        jsLocationHashDispatchedChange,
        luaLocationHashDispatchedChange,
        cspInlineBlocked,
        cspSelfExternalAllowed,
        cspDynamicInlineBlocked,
        cspDynamicExternalAllowed,
        cspSelfFetchCount,
        cspUnsafeInlineAllowed,
        cspDefaultBlocked,
        cspDefaultInlineBlocked,
        cspDefaultExternalBlocked,
        cspDefaultFetchCount,
        cspStrictDynamicBlocked,
        cspStrictDynamicFetchCount,
        cspNonceBlocked,
        cspNonceFetchCount,
        cspScriptSrcElemPrecedence,
        cspScriptSrcElemFetchCount,
        cspPathBoundary,
        cspPathFetchCount,
        cspPathCaseSensitive,
        cspPathCaseFetchCount,
        cspHostSource,
        cspHostFetchCount,
        cspWildcardHost,
        cspWildcardFetchCount,
        cspWildcardApexBlocked,
        cspWildcardApexFetchCount,
        cspDynamicMetaBlocked,
        cspDynamicPolicyFetchCount,
        cspAttrDirectivePrecedence,
        cspScriptSrcElemDoesNotAllowAttr,
        cspUnsafeHashesFailClosed,
        cspDynamicAttributeMutation,
        cspInlineHandlerSourceLimit,
        cspInlineHandlerDisposeReleases,
        cspLateMetaRestrictsCompiledHandler,
        cspHandlerChecksDoNotRescanMeta,
        cspConnectedMetaAttributeRestrictsHandler,
        cspRemovedMetaDoesNotRelaxPolicy,
        cspJavascriptDisabledHandlersBlocked,
        cspHeaderInlineHandlerAllowed,
        cspDefaultStylesBlocked,
        cspStyleAttrDirectiveWins,
        cspStyleAttrUnsafeInlineAllowed,
        cspStyleElementStillBlocked,
        cspStyleSourceAllowed,
        cspInlineStyleAllowed,
        cspFontBlocked,
        cspImageBlocked,
        cspConnectBlocked,
        cspResourceFetchCount,
        cspHeaderInlineBlocked,
        cspHeaderExternalAllowed,
        cspHeaderFetchCount,
        cspCombinedHeaderIntersectionBlocks,
        cspCombinedHeaderIntersectionFetchCount,
        cspCombinedHeaderAllowed,
        cspCombinedHeaderAllowedFetchCount,
        cspEmptyPolicyHeaderBlocked,
        cspEmptyPolicyHeaderFetchCount,
        cspEmptyHeaderBlocked,
        cspEmptyHeaderFetchCount,
        cspTooManyPoliciesBlocked,
        cspTooManyPoliciesFetchCount,
        cspOversizedPolicyBlocked,
        cspOversizedPolicyFetchCount,
        cspOversizedHeaderBlocked,
        cspOversizedHeaderFetchCount,
      };
    } finally {
      window.fetch = nativeFetch;
    }
  });

  assert.equal(report.afterDcl, 'BIXLMED1D2Q', 'static modules run in module scope and document order before DOMContentLoaded');
  assert.equal(
    report.schedulerOrderAtDcl,
    'js-sync|mutation:data-js-sync|queueMicrotask|mutation:data-lua-sync|DOMContentLoaded',
    'host microtasks and MutationObserver delivery remain ordered before DOMContentLoaded',
  );
  assert.equal(
    report.schedulerOrderAfterLuaWait,
    `${report.schedulerOrderAtDcl}|lua-wait`,
    'Lua task.wait resumes from a timer after DOMContentLoaded',
  );
  assert.deepEqual(report.quickJsJobFifoOrder, {
    promiseFirst: ['promise', 'microtask'],
    microtaskFirst: ['microtask', 'promise'],
  }, 'Chromium observes FIFO ordering between QuickJS Promise jobs and queueMicrotask in both enqueue orders');
  assert.equal(report.schedulerFetchOrder, 'lua-fetch|timer-0',
    'Lua task.await(fetch()) resumes on the Engine microtask queue before a timer scheduled during fetch');
  assert.equal(report.dclSnapshot, 'BIXLMED1D2Q', 'DOMContentLoaded waits for deferred classic scripts and modules');
  assert.equal(report.loadBeforeAsync, null, 'the async script does not delay DOMContentLoaded');
  assert.equal(report.afterLoad, 'BIXLMED1D2QA', 'the async Lua script runs when its source becomes available');
  assert.equal(report.loadSnapshot, 'BIXLMED1D2QA', 'load waits for async scripts');
  assert.equal(report.readyState, 'complete');
  assert.ok(report.jsRuntime && report.luaRuntime, 'both language runtimes execute their scripts');
  assert.deepEqual(report.moduleScopes, { inline: 'string', external: 'string', afterModule: 'undefined' },
    'inline and external static modules support export syntax and keep lexical declarations out of classic scripts');
  assert.equal(report.staticModuleGraph.value, 'PL|L', 'static module imports resolve relative to each importer, including re-exports');
  assert.equal(report.staticModuleGraph.cycle, 'R', 'a dependency can import the active root module through a cycle');
  assert.equal(report.staticModuleGraph.secondRoot, 'L', 'a later static module can import a previously loaded source');
  assert.equal(report.staticModuleGraph.order, 'leaf|part|root|second', 'shared dependencies evaluate once before DOMContentLoaded');
  assert.deepEqual(report.staticModuleGraph.fetched, [
    '/module-graph/cycle/child.mjs',
    '/module-graph/leaf.mjs',
    '/module-graph/nested/part.mjs',
    '/module-graph/reexport.mjs',
    '/module-graph/root.mjs',
    '/module-graph/second-root.mjs',
  ], 'comments, strings, regular expressions, and templates do not create false module requests or duplicate shared source requests');
  assert.deepEqual(report.dynamicImportResult, {
    named: 'named-export',
    default: 'default-export',
    marker: 'static-graph-source',
    evaluations: 1,
    missing: 'ES module source was not preloaded: https://aurora.test/module-graph/dynamic-not-preloaded.mjs',
    crossOrigin: 'cross-origin module import is blocked',
  }, 'dynamic import() returns exports from the statically preloaded graph and rejects missing or cross-origin sources');
  assert.deepEqual(report.dynamicImportFetches, [
    '/module-graph/dynamic-preloader.mjs',
    '/module-graph/dynamic-root.mjs',
    '/module-graph/dynamic-target.mjs',
  ], 'dynamic imports reuse the preloaded source and never fetch missing or cross-origin targets');
  assert.match(report.dynamicCspImportResult, /Content Security Policy/,
    'dynamic import() rejects a destination blocked by the current script-src policy');
  assert.deepEqual(report.dynamicCspImportFetches, ['/module-graph/dynamic-csp-root.mjs'],
    'CSP blocks dynamic module sources before any host fetch');
  assert.deepEqual(report.rejectedModuleEffects, [0, 0], 'linking failures reject modules before running any module body');
  assert.ok(report.failureGraphFetches.includes('/module-graph/not-found.mjs'), 'missing static module sources are fetched before rejection');
  assert.ok(!report.failureGraphFetches.includes('https://foreign.aurora.test/blocked.mjs'),
    'cross-origin module imports are rejected before fetch');
  assert.deepEqual(report.cspModuleEffects, [0, false], 'CSP blocks a dependency before any module in that graph executes');
  assert.ok(report.cspModuleFetches.includes('/module-graph/csp-root.mjs'), 'CSP permits the root module source');
  assert.ok(!report.cspModuleFetches.includes('/module-graph/csp-dependency.mjs'), 'CSP blocks a module dependency before fetch');
  assert.equal(report.inlineModuleLimitCount, 64, 'the per-document module source count is capped at 64');
  assert.equal(report.asyncModuleDclSnapshot, 'pending', 'async module graphs do not delay DOMContentLoaded');
  assert.equal(report.asyncModuleGraphValue, 'async-ready', 'async external modules resolve static imports after DCL');
  assert.deepEqual(report.asyncSharedTlaResult, ['shared-ready', 'shared-ready', 1],
    'concurrent async module roots share one top-level-await dependency evaluation before load');
  assert.equal(report.topLevelAwaitDclOrder, 'module-start|module-resume|following-module',
    'DOMContentLoaded waits for top-level await and later deferred modules run afterward');
  assert.deepEqual(report.topLevelAwaitFinalOrder, ['module-start', 'module-resume', 'following-module'],
    'top-level await resumes its module before the next deferred module');
  assert.deepEqual(report.rejectedTopLevelAwait, {
    dcl: 'fired', followingModuleRan: true, errorReported: true,
  }, 'a rejected top-level await reports an error and does not strand DOMContentLoaded or later modules');
  assert.deepEqual(report.cancelledTopLevelAwait, {
    started: true, staleLoadCompleted: true, winner: 'ready',
  }, 'navigation cancels a never-settling top-level await without blocking the new document');
  assert.equal(report.navigationWinner, 'B', 'a late response cannot replace a newer navigation');
  assert.equal(report.failedNavigationPreservedQueue, true,
    'a failed navigation request keeps pending work for the still-active document');
  assert.equal(report.currentDocument, 'new', 'a stylesheet from an older document cannot replace the current document');
  assert.equal(report.staleStylesheets, 0, 'stale stylesheet completion cannot mutate the current stylesheet list');
  assert.equal(report.dynamicInlineRan, true, 'dynamically inserted inline Lua executes on the shared DOM');
  assert.equal(report.dynamicScriptCloneStayedInert, true,
    'clones of dynamically started scripts stay inert when their source is edited later');
  assert.equal(report.htmlFragmentScriptsStayedInert, true,
    `scripts parsed by innerHTML, outerHTML, and insertAdjacentHTML remain inert, including cloned fragments: ${JSON.stringify(report.htmlFragmentScriptDetails)}`);
  assert.equal(report.dynamicOrderedScriptsRan, true, 'external dynamic scripts with async=false execute in insertion order');
  assert.equal(report.staleDynamicRequestStarted, true, 'dynamically inserted external Lua begins loading');
  assert.equal(report.staleDynamicDidNotRun, true, 'an external script from an obsolete document cannot execute after navigation');
  assert.ok(report.maxStaticExternalConcurrency <= 8, 'static async/defer external script loads stay under the per-document concurrency cap');
  assert.equal(report.boundedStaticScriptsRan, true, 'all bounded static async/defer JS and Lua scripts execute');
  assert.ok(report.maxDynamicExternalConcurrency <= 8, 'dynamic external script loads stay under the per-document concurrency cap');
  assert.equal(report.boundedDynamicScriptsRan, true, 'all bounded dynamic external scripts execute');
  assert.equal(report.allScriptCredentialsOmitted, true, 'external scripts never send host-app credentials');
  assert.equal(report.allScriptRedirectsRejected, true, 'external scripts reject redirects before following them');
  assert.equal(report.oversizedScriptsDidNotRun, true, 'oversized UTF-8 inline/async/defer/dynamic scripts never execute');
  assert.equal(report.oversizedDynamicDidNotRun, true, 'oversized dynamic JS and Lua scripts never execute');
  assert.equal(report.redirectedScriptOriginBlocked, true, 'external scripts redirected across origins are rejected');
  assert.equal(report.pendingScriptLoadsAborted, true, 'pending static async/defer and dynamic script fetches are aborted on navigation');
  assert.equal(report.directHostScriptBlocked, true, 'a virtual cross-origin page cannot read or execute scripts from the embedding host');
  assert.equal(report.redirectedHostScriptBlocked, true, 'script redirects to the embedding host are rejected before reading the body');
  assert.equal(report.dynamicHostScriptBlocked, true, 'a dynamically inserted Lua script cannot bypass virtual-origin checks');
  assert.equal(report.relativeNavigationHasVirtualOrigin, true, 'relative document URLs resolve against the embedding page before loading');
  assert.equal(report.historyBackStarted && report.historyStackGrew && report.historyBackLoadedPreviousDocument
    && report.historyForwardLoadedNextDocument && report.historyTraversalPreservedLength,
  true, 'Lua and QuickJS traverse the shared bounded session history');
  assert.equal(report.hashBackDispatchedChange && report.hashForwardDispatchedChange, true,
    'same-document history traversal emits hashchange with oldURL/newURL in QuickJS and Lua');
  assert.equal(report.jsLocationHashDispatchedChange && report.luaLocationHashDispatchedChange, true,
    'QuickJS and Lua Location.hash setters navigate and emit hashchange with complete URLs');
  assert.equal(report.cspInlineBlocked, true, 'script-src self blocks inline JavaScript and Lua');
  assert.equal(report.cspSelfExternalAllowed, true, 'script-src self permits same-origin external JavaScript and Lua');
  assert.equal(report.cspDynamicInlineBlocked, true, 'document script policy also blocks later dynamic inline scripts');
  assert.equal(report.cspDynamicExternalAllowed, true, 'document script policy permits same-origin dynamic external scripts');
  assert.equal(report.cspUnsafeInlineAllowed, true, 'unsafe-inline explicitly permits inline JavaScript and Lua');
  assert.equal(report.cspSelfFetchCount, 3, 'allowed same-origin external scripts load; CSP-blocked inline scripts do not fetch');
  assert.equal(report.cspDefaultInlineBlocked, true, 'default-src none blocks both inline script languages');
  assert.equal(report.cspDefaultExternalBlocked, true, 'default-src none blocks both external script languages');
  assert.equal(report.cspDefaultBlocked, true, 'default-src none blocks both script languages when script-src is absent');
  assert.equal(report.cspDefaultFetchCount, 0, 'CSP-blocked external scripts are rejected before fetch');
  assert.equal(report.cspStrictDynamicBlocked, true, 'unimplemented strict-dynamic source semantics fail closed');
  assert.equal(report.cspStrictDynamicFetchCount, 0, 'strict-dynamic cannot fetch scripts through a host-source fallback');
  assert.equal(report.cspNonceBlocked, true, 'unimplemented nonce source semantics fail closed');
  assert.equal(report.cspNonceFetchCount, 0, 'nonce-protected scripts are rejected before fetch when nonce matching is unavailable');
  assert.equal(report.cspScriptSrcElemPrecedence, true, 'script-src-elem takes precedence over script-src and default-src for script elements');
  assert.equal(report.cspScriptSrcElemFetchCount, 1, 'script-src-elem permits its matching same-origin external script');
  assert.equal(report.cspPathBoundary, true, 'URL source paths match directory boundaries rather than arbitrary prefixes');
  assert.equal(report.cspPathFetchCount, 1, 'only a script under the allowed URL source path is fetched');
  assert.equal(report.cspPathCaseSensitive, true, 'CSP URL paths preserve case when matching resource paths');
  assert.equal(report.cspPathCaseFetchCount, 1, 'only the resource with matching path case is fetched');
  assert.equal(report.cspHostSource, true, 'scheme-less host sources inherit the document scheme');
  assert.equal(report.cspHostFetchCount, 1, 'a matching host-source fetches its same-origin script');
  assert.equal(report.cspWildcardHost, true, 'wildcard host sources permit matching subdomains');
  assert.equal(report.cspWildcardFetchCount, 1, 'a matching wildcard-host script is fetched');
  assert.equal(report.cspWildcardApexBlocked, true, 'wildcard host sources do not match the apex host');
  assert.equal(report.cspWildcardApexFetchCount, 0, 'an apex host outside the wildcard source is rejected before fetch');
  assert.equal(report.cspDynamicMetaBlocked, true, 'a CSP meta tag added after document load constrains later scripts');
  assert.equal(report.cspDynamicPolicyFetchCount, 0, 'scripts blocked by a dynamically added CSP meta tag are rejected before fetch');
  assert.equal(report.cspAttrDirectivePrecedence, true,
    'script-src-attr allows an inline handler with this/event/return-false semantics even when script-src and script-src-elem deny');
  assert.equal(report.cspScriptSrcElemDoesNotAllowAttr, true,
    'script-src-elem does not authorize inline event handlers when script-src fallback denies them');
  assert.equal(report.cspUnsafeHashesFailClosed, true,
    'unsafe-hashes does not widen inline-handler execution until matching hashes are implemented');
  assert.equal(report.cspDynamicAttributeMutation, true,
    'setting, replacing and removing an on* attribute updates synchronously, preserves listener order, and defers disposal for self-mutation');
  assert.equal(report.cspInlineHandlerSourceLimit, true,
    'oversized event-handler source is rejected before QuickJS compilation or handle retention');
  assert.equal(report.cspInlineHandlerDisposeReleases, true,
    'disposing a runtime releases every active inline handler handle and removes its host listener');
  assert.equal(report.cspLateMetaRestrictsCompiledHandler, true,
    'a meta policy added after handler compilation blocks subsequent invocations');
  assert.equal(report.cspHandlerChecksDoNotRescanMeta, true,
    'repeated handler invocations consult accumulated CSP policies without rescanning document metas');
  assert.equal(report.cspConnectedMetaAttributeRestrictsHandler, true,
    'setting CSP meta attributes on a connected element synchronously restricts inline handlers');
  assert.equal(report.cspRemovedMetaDoesNotRelaxPolicy, true,
    'removing or editing an observed CSP meta cannot relax the accumulated policy');
  assert.equal(report.cspJavascriptDisabledHandlersBlocked, true,
    'pageScripting.javascript=false prevents inline handlers and avoids creating a JavaScript runtime');
  assert.equal(report.cspHeaderInlineHandlerAllowed, true,
    'a response CSP header with script-src-attr unsafe-inline permits a compiled handler');
  assert.equal(report.cspDefaultStylesBlocked, true, 'default-src none blocks inline and external stylesheets before fetch');
  assert.equal(report.cspStyleAttrDirectiveWins, true, 'style-src-attr overrides style-src for inline style attributes');
  assert.equal(report.cspStyleAttrUnsafeInlineAllowed, true, 'style-src-attr unsafe-inline permits inline declarations independently');
  assert.equal(report.cspStyleElementStillBlocked, true, 'style-src-attr does not override style-src for style elements');
  assert.equal(report.cspStyleSourceAllowed, true, 'style-src permits a matching same-origin stylesheet');
  assert.equal(report.cspInlineStyleAllowed, true, 'style-src unsafe-inline permits a style block');
  assert.equal(report.cspFontBlocked, true, 'font-src none blocks @font-face before fetch');
  assert.equal(report.cspImageBlocked, true, 'img-src none blocks images before creating a host Image');
  assert.equal(report.cspConnectBlocked, true, 'connect-src none rejects JS and Lua fetch before host requests');
  assert.equal(report.cspResourceFetchCount, 1, 'only the stylesheet allowed by CSP reaches the host');
  assert.equal(report.cspHeaderInlineBlocked, true, 'a response CSP header blocks inline JavaScript and Lua');
  assert.equal(report.cspHeaderExternalAllowed, true, 'a response CSP header permits matching same-origin external JavaScript and Lua');
  assert.equal(report.cspHeaderFetchCount, 2, 'only the two external scripts allowed by the response header are fetched');
  assert.equal(report.cspCombinedHeaderIntersectionBlocks, true, 'all serialized CSP policies must allow a resource');
  assert.equal(report.cspCombinedHeaderIntersectionFetchCount, 0, 'a restrictive second policy blocks before fetch');
  assert.equal(report.cspCombinedHeaderAllowed, true, 'several compatible policies permit a matching resource');
  assert.equal(report.cspCombinedHeaderAllowedFetchCount, 1, 'a valid combined header fetches the resource once');
  assert.equal(report.cspEmptyPolicyHeaderBlocked, true, 'an empty policy in a combined header fails closed');
  assert.equal(report.cspEmptyPolicyHeaderFetchCount, 0, 'malformed combined headers block before fetch');
  assert.equal(report.cspEmptyHeaderBlocked, true, 'an explicitly empty CSP header fails closed');
  assert.equal(report.cspEmptyHeaderFetchCount, 0, 'an empty CSP header blocks before fetch');
  assert.equal(report.cspTooManyPoliciesBlocked, true, 'a header above the policy count quota fails closed');
  assert.equal(report.cspTooManyPoliciesFetchCount, 0, 'an oversized policy list blocks before fetch');
  assert.equal(report.cspOversizedPolicyBlocked, true, 'an individual policy above 16 KiB fails closed');
  assert.equal(report.cspOversizedPolicyFetchCount, 0, 'an oversized individual policy blocks before fetch');
  assert.equal(report.cspOversizedHeaderBlocked, true, 'a serialized header above 1 MiB fails closed');
  assert.equal(report.cspOversizedHeaderFetchCount, 0, 'an oversized serialized header blocks before fetch');
  console.log('HTML scheduling and document-load races passed');
} finally {
  await browser.close();
}
