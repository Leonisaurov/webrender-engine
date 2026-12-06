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
      ['/app/mods/cycle/a.lua', `return require("./b.lua")`],
      ['/app/mods/cycle/b.lua', `return require("./a.lua")`],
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
        return {
          ok: true,
          url: 'https://host.app/private.lua',
          headers: { get: () => null },
          text: async () => { redirectedBodyReads++; return moduleSources.get(url.pathname); },
        };
      }
      const source = moduleSources.get(url.pathname);
      if (source === undefined) throw new Error(`unexpected host request: ${url.href}`);
      return {
        ok: true,
        url: url.href,
        headers: { get: () => null },
        text: async () => source,
      };
    };

    try {
      await engine.loadDocument(`<!doctype html><body>
        <script type="text/lua-module" src="/app/mods/main.lua"></script>
        <script type="text/lua-module" src="/app/mods/nested.lua"></script>
        <script type="text/lua-module" src="/app/mods/empty.lua"></script>
        <script type="text/lua-module" src="/app/mods/cycle/a.lua"></script>
        <script type="text/lua-module" src="/app/mods/cycle/b.lua"></script>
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

          local cycleOk, cycleError = pcall(require, "./mods/cycle/a.lua")
          assert(not cycleOk and string.find(tostring(cycleError), "circular require", 1, true), "cycle was not clearly rejected: " .. tostring(cycleError))
          local cycleAgain = pcall(require, "./mods/cycle/a.lua")
          assert(not cycleAgain, "failed circular modules must clear their loading marker")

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

      return {
        passed: engine.document.getElementById('module-result')?.getAttribute('data-passed') === 'yes',
        recovered: recoveryAccepted && engine.document.getElementById('module-result')?.getAttribute('data-recovered') === 'yes',
        awaitRejected: engine.document.getElementById('module-result')?.getAttribute('data-await') === 'yes',
        overBudgetAccepted,
        overBudgetError: engine.consoleEntries.filter((entry) => entry.level === 'error').at(-1)?.parts.map(String).join(' '),
        luaRuntime: engine.luaRuntime !== null,
        calls,
        redirectedBodyReads,
        moduleCount: engine.preloadedLuaModuleSources?.size ?? -1,
        errors: engine.consoleEntries.filter((entry) => entry.level === 'error').map((entry) => entry.parts),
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
  console.log('Lua modules: same-origin preload, relative require, identity, cycles and text-only execution passed');
} finally {
  await browser.close();
}
