import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`${BASE}/?vw=800&vh=600`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    engine.pageScripting = { javascript: false, lua: true };
    const nativeFetch = window.fetch;
    const moduleSources = new Map([
      ['/app/mods/main.lua', `
        module_execution_count = (module_execution_count or 0) + 1
        local nested = require("./nested.lua")
        return { answer = nested.answer + 1 }
      `],
      ['/app/mods/nested.lua', `
        nested_execution_count = (nested_execution_count or 0) + 1
        return { answer = 41 }
      `],
      ['/app/mods/empty.lua', `empty_execution_count = (empty_execution_count or 0) + 1`],
      ['/app/mods/implicit-exports.lua', `
        implicit_exports_count = (implicit_exports_count or 0) + 1
        local exports = ...
        exports.answer = 42
      `],
      ['/app/mods/cycle/a.lua', `
        cycle_a_count = (cycle_a_count or 0) + 1
        local exports, module = ...
        exports.name = "a"
        local b = require("./b.lua")
        module.exports = { name = "a", partner = b.name, readB = b.readA }
        return module.exports
      `],
      ['/app/mods/cycle/b.lua', `
        cycle_b_count = (cycle_b_count or 0) + 1
        local exports = ...
        exports.name = "b"
        local a = require("./a.lua")
        assert(a.name == "a", "cycle must expose partial exports during initialization")
        exports.readA = function() return a.name end
        return exports
      `],
      ['/app/mods/cycle/bad-a.lua', `
        bad_cycle_a_count = (bad_cycle_a_count or 0) + 1
        local exports = ...
        exports.name = "bad-a"
        require("./bad-b.lua")
        return 17
      `],
      ['/app/mods/cycle/bad-b.lua', `
        bad_cycle_b_count = (bad_cycle_b_count or 0) + 1
        local exports = ...
        local a = require("./bad-a.lua")
        exports.name = "bad-b"
        exports.partial = a.name
        return exports
      `],
      ['/app/mods/yield-root.lua', `
        local yielded, yieldError = pcall(require, "./yielding.lua")
        assert(not yielded and string.find(tostring(yieldError), "cannot yield", 1, true),
          "module initialization must not yield")
        local waitOk, waitError = pcall(task.wait, 0)
        assert(not waitOk and string.find(tostring(waitError), "cannot yield", 1, true),
          "task.wait must not yield during module initialization")
        return require("./nested.lua")
      `],
      ['/app/mods/yielding.lua', `coroutine.yield("suspended")`],
      ['/app/mods/await-root.lua', `return task.await(fetch("/unused"))`],
      ['/app/mods/overbudget.lua', `
        local total = 0
        for i = 1, 1000000 do total = total + i end
        return total
      `],
      ['/app/mods/recovery/root.lua', `return require("../nested.lua")`],
      ['/app/mods/redirect.lua', `return { secret = true }`],
    ]);
    const calls = [];
    let redirectedBodyReads = 0;
    window.fetch = async (input, init = {}) => {
      const url = new URL(String(input), location.href);
      if (url.pathname.startsWith('/lua-wasm/')) return nativeFetch(input, init);
      calls.push({ url: url.href, credentials: init.credentials, redirect: init.redirect });
      if (url.pathname === '/app/mods/redirect.lua') {
        if (init.redirect === 'error') throw new TypeError('redirect mode error');
        return {
          status: 200,
          ok: true,
          url: 'https://host.app/private.lua',
          headers: { get: () => null, *entries() {} },
          text: async () => { redirectedBodyReads++; return moduleSources.get(url.pathname); },
        };
      }
      const source = moduleSources.get(url.pathname);
      if (source === undefined) throw new Error(`unexpected host request: ${url.href}`);
      return {
        status: 200,
        ok: true,
        url: url.href,
        headers: { get: () => null, *entries() {} },
        text: async () => source,
      };
    };

    try {
      await engine.loadDocument(`<!doctype html><body>
        <script type="text/lua-module" src="/app/mods/main.lua"></script>
        <script type="text/lua-module" src="/app/mods/nested.lua"></script>
        <script type="text/lua-module" src="/app/mods/empty.lua"></script>
        <script type="text/lua-module" src="/app/mods/implicit-exports.lua"></script>
        <script type="text/lua-module" src="/app/mods/cycle/a.lua"></script>
        <script type="text/lua-module" src="/app/mods/cycle/b.lua"></script>
        <script type="text/lua-module" src="/app/mods/cycle/bad-a.lua"></script>
        <script type="text/lua-module" src="/app/mods/cycle/bad-b.lua"></script>
        <script type="text/lua-module" src="/app/mods/yield-root.lua"></script>
        <script type="text/lua-module" src="/app/mods/yielding.lua"></script>
        <script type="text/lua-module" src="/app/mods/await-root.lua"></script>
        <script type="text/lua-module" src="/app/mods/overbudget.lua"></script>
        <script type="text/lua-module" src="/app/mods/recovery/root.lua"></script>
        <script type="text/lua-module" src="/app/mods/redirect.lua"></script>
        <script type="text/lua-module" src="https://host.app/private.lua"></script>
        <p id="module-result"></p>
        <script type="text/lua">
          assert(package == nil and io == nil and os == nil and debug == nil and load == nil, "unsafe globals exposed")
          assert(require ~= nil and __aurora_resolve_lua_module == nil and __aurora_load_lua_module == nil, "internal loader globals exposed")
          assert(module_execution_count == nil and nested_execution_count == nil,
            "module declaration must not execute its chunk")

          local first = require("./mods/main")
          assert(first.answer == 42, "relative nested require failed")
          assert(require("mods/main.lua") == first, "aliases must share module identity and cache")
          assert(module_execution_count == 1 and nested_execution_count == 1, "module executed more than once")

          assert(require("./mods/empty") == true)
          assert(require("./mods/empty.lua") == true and empty_execution_count == 1,
            "a module with no return value is cached as true")
          local implicitExports = require("./mods/implicit-exports.lua")
          assert(implicitExports.answer == 42 and require("./mods/implicit-exports.lua") == implicitExports
            and implicit_exports_count == 1,
            "a module that populates its exports table without return must expose that table")

          local cycleA = require("./mods/cycle/a.lua")
          local cycleB = require("./mods/cycle/b.lua")
          assert(cycleA.name == "a" and cycleA.partner == "b", "cyclic module replacement exports were not merged")
          assert(cycleB.name == "b" and cycleB.readA() == "a" and cycleA.readB() == "a",
            "cyclic modules must retain a live reference to partial exports")
          assert(require("./mods/cycle/a.lua") == cycleA and require("./mods/cycle/b.lua") == cycleB,
            "cyclic modules must preserve cached identity")
          assert(cycle_a_count == 1 and cycle_b_count == 1, "cyclic modules must execute once")

          local badCycleOk, badCycleError = pcall(require, "./mods/cycle/bad-a.lua")
          assert(not badCycleOk and string.find(tostring(badCycleError), "cyclic module must return a table", 1, true),
            "cyclic scalar exports must fail clearly: " .. tostring(badCycleError))
          local badCycleAgain, badCycleAgainError = pcall(require, "./mods/cycle/bad-a.lua")
          assert(not badCycleAgain and string.find(tostring(badCycleAgainError), "cyclic module must return a table", 1, true),
            "failed cyclic modules must clear their cached descendants")
          assert(bad_cycle_a_count == 2 and bad_cycle_b_count == 2,
            "a failed cyclic graph must not leave stale cached modules")

          assert(require("./mods/yield-root").answer == 41,
            "a failed yielding initializer must restore the caller module path and loading state")

          fetch = function() return {} end
          task.spawn(function()
            local awaitOk, awaitError = pcall(require, "./mods/await-root")
            assert(not awaitOk and string.find(tostring(awaitError), "cannot yield", 1, true),
              "task.await must not yield during module initialization")
            document:getElementById("module-result"):setAttribute("data-await", "yes")
          end)

          local missingOk, missingError = pcall(require, "./mods/not-declared.lua")
          assert(not missingOk and string.find(tostring(missingError), "not declared and preloaded", 1, true), "undeclared module was not rejected clearly: " .. tostring(missingError))
          local crossOriginOk = pcall(require, "https://host.app/private.lua")
          assert(not crossOriginOk, "require cannot escape the virtual origin")

          document:getElementById("module-result"):setAttribute("data-passed", "yes")
        </script>
      </body>`, 'https://virtual.test/app/index.html');

      const overBudgetAccepted = engine.luaRuntime.execute('require("./mods/overbudget")', 'https://virtual.test/app/index.html');
      const recoveryAccepted = engine.luaRuntime.execute(`
        local recovered = require("./mods/recovery/root")
        assert(recovered.answer == 41, "module state must recover after an instruction-budget error")
        document:getElementById("module-result"):setAttribute("data-recovered", "yes")
      `, 'https://virtual.test/app/index.html');
      await new Promise((resolve) => setTimeout(resolve, 50));
      const moduleDocumentSnapshot = {
        passed: engine.document.getElementById('module-result')?.getAttribute('data-passed') === 'yes',
        recovered: recoveryAccepted && engine.document.getElementById('module-result')?.getAttribute('data-recovered') === 'yes',
        awaitRejected: engine.document.getElementById('module-result')?.getAttribute('data-await') === 'yes',
        overBudgetAccepted,
        overBudgetError: engine.consoleEntries.filter((entry) => entry.level === 'error').at(-1)?.parts.map(String).join(' '),
        luaRuntime: engine.luaRuntime !== null,
        calls: [...calls],
        redirectedBodyReads,
        moduleCount: engine.preloadedLuaModuleSources?.size ?? -1,
        errors: engine.consoleEntries.filter((entry) => entry.level === 'error').map((entry) => entry.parts),
      };

      let resolveLateFetch;
      let notifyLateFetchStarted;
      const lateFetchStarted = new Promise((resolve) => { notifyLateFetchStarted = resolve; });
      let lateModuleSignal = null;
      let lateModuleBodyReads = 0;
      window.fetch = (input, init = {}) => {
        const requestUrl = new URL(String(input), location.href);
        if (requestUrl.pathname !== '/app/cancel/pending.lua') return nativeFetch(input, init);
        lateModuleSignal = init.signal ?? null;
        notifyLateFetchStarted();
        return new Promise((resolve) => { resolveLateFetch = resolve; });
      };
      const obsoleteDocumentLoad = engine.loadDocument(`<!doctype html><body>
        <script type="text/lua-module" src="/app/cancel/pending.lua"></script>
      </body>`, 'https://virtual.test/app/cancel/index.html');
      await lateFetchStarted;
      await engine.loadDocument('<!doctype html><body><p id="after-module-cancel">new document</p></body>',
        'https://virtual.test/app/after-cancel.html');
      const lateModuleRequestAborted = lateModuleSignal?.aborted === true;
      resolveLateFetch({
        status: 200,
        ok: true,
        url: 'https://virtual.test/app/cancel/pending.lua',
        headers: { get: () => null, *entries() {} },
        text: async () => {
          lateModuleBodyReads++;
          return 'late_module_execution_count = (late_module_execution_count or 0) + 1';
        },
      });
      await obsoleteDocumentLoad;
      const lateModuleNotCached = !engine.preloadedLuaModuleSources?.has('https://virtual.test/app/cancel/pending.lua');
      const replacementDocumentSurvived = engine.document.getElementById('after-module-cancel')?.textContent === 'new document';

      return {
        ...moduleDocumentSnapshot,
        lateModuleRequestAborted,
        lateModuleBodyReads,
        lateModuleNotCached,
        replacementDocumentSurvived,
      };
    } finally {
      engine.pageScripting = { javascript: true, lua: true };
      window.fetch = nativeFetch;
    }
  });

  assert.equal(result.passed, true, JSON.stringify(result));
  assert.equal(result.overBudgetAccepted, false, 'a module cannot exceed the instruction budget');
  assert.match(result.overBudgetError ?? '', /instruction budget exceeded/i);
  assert.equal(result.recovered, true, 'module source/loading state is cleaned after budget exhaustion');
  assert.equal(result.awaitRejected, true, 'task.await rejects suspension during module initialization');
  assert.equal(result.luaRuntime, true);
  assert.equal(result.redirectedBodyReads, 0, 'cross-origin module redirects are rejected before body reads');
  assert.equal(result.calls.some((call) => call.url === 'https://host.app/private.lua'), false,
    'an explicitly cross-origin module declaration is blocked before fetch');
  assert.ok(result.calls.length >= 6, 'declared module sources are prefetched');
  assert.ok(result.calls.every((call) => call.credentials === 'omit' && call.redirect === 'error'),
    'module preloads omit credentials and reject redirects');
  assert.equal(result.lateModuleRequestAborted, true, 'navigation aborts an active external Lua module request');
  assert.equal(result.lateModuleBodyReads, 0, 'a late module response is not read after navigation');
  assert.equal(result.lateModuleNotCached, true, 'a late module response is not cached for the replacement document');
  assert.equal(result.replacementDocumentSurvived, true, 'the replacement document stays current');
  console.log('Lua modules: same-origin preload, relative require, cyclic exports, cancellation and text-only execution passed');
} finally {
  await browser.close();
}
