import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 920 } });
  await page.goto(`${BASE}/?vw=1000&vh=900`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const initial = await page.evaluate(async (demoUrl) => {
    const engine = window.__ENGINE__;
    const storageBeginCalls = [];
    const originalBeginDocument = engine.storageManager.beginDocument.bind(engine.storageManager);
    engine.storageManager.beginDocument = (url, baseUrl) => {
      storageBeginCalls.push([String(url), String(baseUrl)]);
      return originalBeginDocument(url, baseUrl);
    };
    engine.pageScripting = { javascript: false, lua: true };
    await engine.loadUrl(demoUrl);
    await new Promise((resolve, reject) => {
      let attempts = 0;
      const poll = () => {
        if (engine.document?.getElementById('app')?.getAttribute('data-ready') === 'yes') return resolve();
        if (++attempts >= 500) return reject(new Error('Lua demo did not become ready'));
        setTimeout(poll, 10);
      };
      poll();
    });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const app = engine.document.getElementById('app');
    const badge = engine.document.getElementById('runtime-mode');
    const scriptTypes = engine.document.getElementsByTagName('script').map((script) => script.getAttribute('type') || '');
    return {
      appReady: app.getAttribute('data-ready'),
      runtimeMode: badge.textContent,
      dcl: badge.getAttribute('data-dcl'),
      runtimeMarker: badge.getAttribute('data-runtime'),
      progress: app.getAttribute('data-progress'),
      storageOrigin: engine.storageManager?.originKey ?? null,
      currentUrl: engine.currentUrl,
      parsedCurrentOrigin: new URL(engine.currentUrl).origin,
      storageBeginCalls,
      moduleNote: engine.document.getElementById('module-note').textContent,
      moduleCount: engine.preloadedLuaModuleSources.size,
      scriptRuntime: engine.scriptRuntime,
      luaRuntime: engine.luaRuntime !== null,
      scriptTypes,
      errors: engine.consoleEntries.filter((entry) => entry.level === 'error').map((entry) => entry.parts.map(String).join(' ')),
    };
  }, `${BASE}/target/lua-polyglot.html`);

  assert.equal(initial.appReady, 'yes', JSON.stringify(initial));
  assert.match(initial.runtimeMode, /Solo Lua/);
  assert.equal(initial.runtimeMarker, 'lua-only');
  assert.equal(initial.dcl, 'lua');
  assert.equal(initial.progress, '0/3/0');
  assert.equal(initial.storageOrigin, new URL(`${BASE}/target/lua-polyglot.html`).origin, JSON.stringify(initial));
  assert.match(initial.moduleNote, /módulo del plan ya está en uso/);
  assert.equal(initial.moduleCount, 1, 'HTML should preload the model module');
  assert.equal(initial.scriptRuntime, null, 'Lua-only demo should not create QuickJS');
  assert.equal(initial.luaRuntime, true);
  assert.ok(initial.scriptTypes.every((type) => type === 'text/lua' || type === 'text/lua-module'));
  assert.deepEqual(initial.errors, []);

  const afterClick = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const button = engine.document.getElementById('step-intention');
    const box = button._primaryBox;
    const rect = engine.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const clientX = rect.left + box.x * rect.width * dpr / engine.canvas.width + box.width * rect.width * dpr / engine.canvas.width / 2;
    const clientY = rect.top + box.y * rect.height * dpr / engine.canvas.height + box.height * rect.height * dpr / engine.canvas.height / 2;
    const logicalX = (clientX - rect.left) * engine.canvas.width / rect.width / (window.devicePixelRatio || 1);
    const logicalY = (clientY - rect.top) * engine.canvas.height / rect.height / (window.devicePixelRatio || 1);
    const hit = engine.input?.hit({
      clientX: logicalX, clientY: logicalY,
      docX: logicalX + engine.rootScroll.x, docY: logicalY + engine.rootScroll.y,
    });
    const hitPath = [];
    for (let node = hit?.element; node; node = node.parentElement) hitPath.push(node.id || node.tagName);
    window.__auroraStorageBeforeReload = {
      manager: engine.storageManager,
      area: engine.localStorageArea,
      origin: engine.storageManager?.originKey ?? null,
      url: engine.currentUrl,
    };
    let clickObserved = false;
    button.addEventListener('click', () => { clickObserved = true; });
    const mouse = (type, buttons) => new MouseEvent(type, { clientX, clientY, button: 0, buttons, bubbles: true });
    engine.canvas.dispatchEvent(mouse('mousedown', 1));
    engine.canvas.dispatchEvent(mouse('mouseup', 0));
    return {
      hitPath,
      logicalPoint: [logicalX, logicalY],
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      canvas: { width: engine.canvas.width, height: engine.canvas.height, dpr: engine.dpr, browserDpr: window.devicePixelRatio, rect: [rect.width, rect.height] },
      clickObserved,
      currentUrl: engine.currentUrl,
      storageOrigin: engine.storageManager?.originKey ?? null,
      progress: engine.document.getElementById('app').getAttribute('data-progress'),
      storedIntention: engine.localStorageArea.getItem('aurora-focus:intention'),
      storageLength: engine.localStorageArea.length,
      pressed: button.getAttribute('aria-pressed'),
      fillWidth: engine.document.getElementById('progress-fill').style.getPropertyValue('width'),
    };
  });
  assert.equal(afterClick.progress, '1/3/33', JSON.stringify(afterClick));
  assert.equal(afterClick.storedIntention, 'done', 'Lua click stores state in the current origin: ' + JSON.stringify(afterClick));
  assert.equal(afterClick.pressed, 'true');
  assert.equal(afterClick.fillWidth, '33%');

  const afterReload = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    await engine.loadUrl(engine.currentUrl);
    await new Promise((resolve, reject) => {
      let attempts = 0;
      const poll = () => {
        if (engine.document?.getElementById('app')?.getAttribute('data-ready') === 'yes') return resolve();
        if (++attempts >= 500) return reject(new Error('Lua demo did not reload'));
        setTimeout(poll, 10);
      };
      poll();
    });
    const app = engine.document.getElementById('app');
    return {
      progress: app.getAttribute('data-progress'),
      storedIntention: engine.localStorageArea.getItem('aurora-focus:intention'),
      storageLength: engine.localStorageArea.length,
      currentUrl: engine.currentUrl,
      storageOrigin: engine.storageManager?.originKey ?? null,
      sameStorageManager: engine.storageManager === window.__auroraStorageBeforeReload?.manager,
      sameStorageArea: engine.localStorageArea === window.__auroraStorageBeforeReload?.area,
      priorStorageOrigin: window.__auroraStorageBeforeReload?.origin ?? null,
      priorUrl: window.__auroraStorageBeforeReload?.url ?? null,
      pressed: engine.document.getElementById('step-intention').getAttribute('aria-pressed'),
      scriptRuntime: engine.scriptRuntime,
      luaRuntime: engine.luaRuntime !== null,
    };
  });
  assert.equal(afterReload.progress, '1/3/33', JSON.stringify(afterReload));
  assert.equal(afterReload.pressed, 'true');
  assert.equal(afterReload.scriptRuntime, null);
  assert.equal(afterReload.luaRuntime, true);

  await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const button = engine.document.getElementById('start-pause');
    const box = button._primaryBox;
    const rect = engine.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const clientX = rect.left + (box.x + box.width / 2) * rect.width * dpr / engine.canvas.width;
    const clientY = rect.top + (box.y + box.height / 2) * rect.height * dpr / engine.canvas.height;
    const mouse = (type, buttons) => new MouseEvent(type, { clientX, clientY, button: 0, buttons, bubbles: true });
    engine.canvas.dispatchEvent(mouse('mousedown', 1));
    engine.canvas.dispatchEvent(mouse('mouseup', 0));
  });
  await page.waitForFunction(
    () => window.__ENGINE__?.document?.getElementById('app')?.getAttribute('data-pause') === 'complete',
    null,
    { timeout: 8000 },
  );
  const completedPause = await page.evaluate(() => ({
    pause: window.__ENGINE__.document.getElementById('app').getAttribute('data-pause'),
    text: window.__ENGINE__.document.getElementById('timer-state').textContent,
    scriptRuntime: window.__ENGINE__.scriptRuntime,
  }));
  assert.equal(completedPause.pause, 'complete');
  assert.match(completedPause.text, /Pausa completa/);
  assert.equal(completedPause.scriptRuntime, null);

  console.log('Lua Polyglot demo: preload, metatable component, multiple returns, persistence, Lua-only execution and task.wait coroutine passed');
} finally {
  await browser.close();
}
