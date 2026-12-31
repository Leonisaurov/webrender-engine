import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  page.on('console', message => {
    const text = typeof message.text === 'function' ? message.text() : message.text;
    if (typeof text === 'string' && text.startsWith('JS1C_PHASE ')) console.log(text);
  });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const observed = await page.evaluate(async () => {
    const createEngine = options => new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 }, ...options,
    });

    let holdOldScript;
    let oldScriptRequested;
    const oldScriptStarted = new Promise(resolve => { oldScriptRequested = resolve; });
    const scriptEngine = createEngine({ networkBackend: { async request(request) {
      if (request.destination === 'script' && request.url.endsWith('/old.js')) {
        oldScriptRequested();
        return new Promise(resolve => { holdOldScript = resolve; });
      }
      if (request.destination === 'script' && request.url.endsWith('/throw.js')) {
        return { status: 200, statusText: 'OK', headers: {}, body:
          'globalThis.__js1cOrder.push("throwing"); Promise.resolve().then(()=>__js1cOrder.push("microtask-throwing")); throw new Error("js1c script throw");', url: request.url };
      }
      if (request.destination === 'script' && request.url.endsWith('/missing.js')) {
        return { status: 404, statusText: 'Not Found', headers: {}, body: '', url: request.url };
      }
      if (request.destination === 'script' && request.url.endsWith('/valid.js')) {
        return { status: 200, statusText: 'OK', headers: {}, body:
          'globalThis.__js1cOrder.push("valid"); globalThis.__js1cValidCurrent=document.currentScript?.id; Promise.resolve().then(()=>__js1cOrder.push("microtask-valid"));', url: request.url };
      }
      return { status: 200, statusText: 'OK', headers: {}, body: '', url: request.url };
    } } });
    const loadingA = scriptEngine.loadDocument('<html><body><script src="/old.js"></script></body></html>', 'https://js1c.invalid/a/');
    await oldScriptStarted;
    const oldRuntime = scriptEngine.scriptRuntime;
    await scriptEngine.loadDocument(`<html><body><script id="b-inline">
      globalThis.__js1cB=true;
      document.addEventListener('DOMContentLoaded',()=>globalThis.__js1cDcl=(globalThis.__js1cDcl||0)+1);
      window.addEventListener('load',()=>globalThis.__js1cLoad=(globalThis.__js1cLoad||0)+1);
      console.log('js1c-b-owner');
    </script><script id="throw-inline">globalThis.__js1cOrder=['first']; Promise.resolve().then(()=>__js1cOrder.push('microtask-first'));</script>
    <script id="throw-file" src="/throw.js"></script><script id="missing-file" src="/missing.js"></script>
    <script id="valid-file" src="/valid.js"></script>
    <script id="last-inline">__js1cOrder.push('last'); globalThis.__js1cLastCurrent=document.currentScript?.id;</script></body></html>`, 'https://js1c.invalid/b/');
    await Promise.resolve();
    const beforeRelease = {
      bReady: scriptEngine.scriptRuntime?.evalScript('globalThis.__js1cB === true'),
      dcl: scriptEngine.scriptRuntime?.evalScript('globalThis.__js1cDcl || 0'),
      load: scriptEngine.scriptRuntime?.evalScript('globalThis.__js1cLoad || 0'),
      readyState: scriptEngine.document?.readyState,
    };
    holdOldScript({ status: 200, statusText: 'OK', headers: {}, body:
      'globalThis.__js1cStale=true; document.body.textContent="stale A mutated B"; console.log("js1c-stale-a");',
      url: 'https://js1c.invalid/a/old.js' });
    await loadingA;
    const scriptAfterRelease = {
      bReady: scriptEngine.scriptRuntime?.evalScript('globalThis.__js1cB === true'),
      staleRan: scriptEngine.scriptRuntime?.evalScript('globalThis.__js1cStale === true'),
      order: scriptEngine.scriptRuntime?.evalScript('JSON.stringify(__js1cOrder)'),
      currentScript: scriptEngine.currentScript?.id ?? null,
      readyState: scriptEngine.document?.readyState,
      dcl: scriptEngine.scriptRuntime?.evalScript('globalThis.__js1cDcl || 0'),
      load: scriptEngine.scriptRuntime?.evalScript('globalThis.__js1cLoad || 0'),
      bodyText: scriptEngine.document?.body.textContent,
      currentSources: [
        scriptEngine.scriptRuntime?.evalScript('__js1cValidCurrent'),
        scriptEngine.scriptRuntime?.evalScript('__js1cLastCurrent'),
      ],
      documentCurrentScriptType: scriptEngine.scriptRuntime?.evalScript('typeof document.currentScript'),
      staleConsole: scriptEngine.consoleEntries.some(entry => JSON.stringify(entry.parts).includes('js1c-stale-a')),
      throwDiagnostic: scriptEngine.consoleEntries.some(entry => JSON.stringify(entry.parts).includes('/throw.js') && JSON.stringify(entry.parts).includes('js1c script throw')),
      missingDiagnostic: scriptEngine.consoleEntries.some(entry => JSON.stringify(entry.parts).includes('missing.js')),
      oldRuntimeDisposed: oldRuntime?.ctx === null,
    };
    console.log('JS1C_PHASE external-script-replacement ' + JSON.stringify({ staleRan: scriptAfterRelease.staleRan, oldRuntimeDisposed: scriptAfterRelease.oldRuntimeDisposed }));
    scriptEngine.destroy();

    let holdDocument;
    let oldDocumentRequested;
    const oldDocumentStarted = new Promise(resolve => { oldDocumentRequested = resolve; });
    const navigationEngine = createEngine({ networkBackend: { async request(request) {
      if (request.destination === 'document' && request.url.endsWith('/old-document')) {
        oldDocumentRequested();
        return new Promise(resolve => { holdDocument = resolve; });
      }
      return { status: 200, statusText: 'OK', headers: {}, body: '<html><body><script>globalThis.__js1cNavigationB=true</script></body></html>', url: request.url };
    } } });
    await navigationEngine.loadDocument('<html><body><p>before navigation</p></body></html>', 'https://js1c.invalid/current');
    const oldLoadUrl = navigationEngine.loadUrl('https://js1c.invalid/old-document');
    await oldDocumentStarted;
    await navigationEngine.loadDocument('<html><body><script>globalThis.__js1cNavigationB=true</script></body></html>', 'https://js1c.invalid/replacement');
    holdDocument({ status: 200, statusText: 'OK', headers: {}, body:
      '<html><body><script>globalThis.__js1cNavigationA=true</script></body></html>', url: 'https://js1c.invalid/old-document' });
    await oldLoadUrl;
    const staleNavigation = {
      url: navigationEngine.currentUrl,
      replacementRan: navigationEngine.scriptRuntime?.evalScript('__js1cNavigationB === true'),
      staleDocumentRan: navigationEngine.scriptRuntime?.evalScript('globalThis.__js1cNavigationA === true'),
      bodyText: navigationEngine.document?.body.textContent,
    };
    console.log('JS1C_PHASE navigation-supersession ' + JSON.stringify(staleNavigation));
    navigationEngine.destroy();

    let releaseImageA;
    const imageEngine = createEngine();
    const originalImages = imageEngine.resources.loadDocumentImages.bind(imageEngine.resources);
    imageEngine.resources.loadDocumentImages = (doc, url) => url.endsWith('/image-a')
      ? new Promise(resolve => { releaseImageA = resolve; })
      : originalImages(doc, url);
    let resourceNotifications = 0;
    imageEngine.on('resources-loaded', () => resourceNotifications++);
    await imageEngine.loadDocument('<html><body><p>A</p></body></html>', 'https://js1c.invalid/image-a');
    const documentA = imageEngine.document;
    await imageEngine.loadDocument('<html><body><p>B</p></body></html>', 'https://js1c.invalid/image-b');
    await Promise.resolve();
    const bReadyBeforeOldImage = imageEngine.document?.readyState;
    releaseImageA();
    await Promise.resolve();
    await Promise.resolve();
    const staleImageCompletion = {
      replacementReadyState: imageEngine.document?.readyState,
      oldDocumentReadyState: documentA?.readyState,
      notifications: resourceNotifications,
      currentUrl: imageEngine.currentUrl,
      bReadyBeforeOldImage,
    };
    console.log('JS1C_PHASE image-completion ' + JSON.stringify(staleImageCompletion));
    imageEngine.destroy();

    const disabled = createEngine({ pageScripting: { javascript: false, lua: false } });
    await disabled.loadDocument('<html><body><script>globalThis.__js1cDisabledRan=true</script></body></html>', 'https://js1c.invalid/disabled');
    const scriptingDisabled = { runtimeAbsent: disabled.scriptRuntime === null, documentReady: disabled.ready,
      scriptSourceRetained: disabled.document?.getElementsByTagName('script')[0]?.textContent.includes('__js1cDisabledRan') === true };
    disabled.destroy();
    console.log('JS1C_PHASE scripting-disabled ' + JSON.stringify(scriptingDisabled));

    const runtimeGates = [];
    let signalFirstRuntime, signalSecondRuntime;
    const firstRuntimeStarted = new Promise(resolve => { signalFirstRuntime = resolve; });
    const secondRuntimeStarted = new Promise(resolve => { signalSecondRuntime = resolve; });
    const gatedEngine = createEngine({ scriptRuntimeFactory: () => new Promise(resolve => {
      runtimeGates.push(resolve);
      if (runtimeGates.length === 1) signalFirstRuntime();
      else if (runtimeGates.length === 2) signalSecondRuntime();
    }) });
    const makeStubRuntime = label => ({ label, disposed: false, consoleSink: null, onError: null,
      evalScript() {}, evalModule() {}, fireWindowEvent() {}, dispose() { this.disposed = true; } });
    const loadGateA = gatedEngine.loadDocument('<html><body><script>globalThis.__gatedA=true</script></body></html>', 'https://js1c.invalid/gated-a');
    await firstRuntimeStarted;
    const loadGateB = gatedEngine.loadDocument('<html><body><script>globalThis.__gatedB=true</script></body></html>', 'https://js1c.invalid/gated-b');
    await secondRuntimeStarted;
    const gatedA = makeStubRuntime('A'), gatedB = makeStubRuntime('B');
    runtimeGates[1](gatedB);
    await loadGateB;
    runtimeGates[0](gatedA);
    await loadGateA;
    const initializationRace = { replacementRuntimeOwnsEngine: gatedEngine.scriptRuntime === gatedB,
      staleRuntimeDisposed: gatedA.disposed, replacementRuntimeLive: !gatedB.disposed, currentUrl: gatedEngine.currentUrl };
    console.log('JS1C_PHASE runtime-initialization-race ' + JSON.stringify(initializationRace));
    gatedEngine.destroy();

    return { scriptAfterRelease, beforeRelease, staleNavigation, staleImageCompletion, scriptingDisabled, initializationRace };
  });

  const checks = [
    ['replacement guest positive control ran', observed.beforeRelease.bReady === true],
    ['delayed external script from replaced document did not run in replacement global', observed.scriptAfterRelease.staleRan === false],
    ['replacement DOM and script order survived stale response', observed.scriptAfterRelease.bodyText.includes('B') && observed.scriptAfterRelease.order === '["first","microtask-first","throwing","microtask-throwing","valid","microtask-valid","last"]'],
    ['classic-script source errors are attributed and internal currentScript is restored; guest Document.currentScript remains absent', observed.scriptAfterRelease.throwDiagnostic && observed.scriptAfterRelease.currentScript === null && observed.scriptAfterRelease.documentCurrentScriptType === 'undefined'],
    ['throwing classic script does not stop later scripts or their microtasks', observed.scriptAfterRelease.order.includes('"valid"') && observed.scriptAfterRelease.order.endsWith('"last"]') && observed.scriptAfterRelease.throwDiagnostic],
    ['failed external resource does not stop later scripts', observed.scriptAfterRelease.missingDiagnostic && observed.scriptAfterRelease.order.includes('"valid"')],
    ['stale script did not change lifecycle state or dispatch duplicate lifecycle events', observed.scriptAfterRelease.readyState === 'complete' && observed.scriptAfterRelease.dcl === 1 && observed.scriptAfterRelease.load === 1],
    ['stale script did not claim replacement console ownership', !observed.scriptAfterRelease.staleConsole],
    ['old runtime was disposed after replacement', observed.scriptAfterRelease.oldRuntimeDisposed],
    ['runtime initialization completing out of order cannot replace the newer guest', observed.initializationRace.replacementRuntimeOwnsEngine && observed.initializationRace.staleRuntimeDisposed && observed.initializationRace.replacementRuntimeLive && observed.initializationRace.currentUrl === 'https://js1c.invalid/gated-b'],
    ['late document navigation response cannot replace a newer direct document', observed.staleNavigation.url === 'https://js1c.invalid/replacement' && observed.staleNavigation.replacementRan === true && observed.staleNavigation.staleDocumentRan === false],
    ['old image completion cannot mutate replacement readyState or notify its resources', observed.staleImageCompletion.replacementReadyState === 'complete' && observed.staleImageCompletion.notifications === 1 && observed.staleImageCompletion.currentUrl === 'https://js1c.invalid/image-b'],
    ['scripting-disabled documents retain but do not execute scripts without initializing a guest runtime', observed.scriptingDisabled.runtimeAbsent && observed.scriptingDisabled.documentReady && observed.scriptingDisabled.scriptSourceRetained],
  ];
  const failed = checks.filter(([, passed]) => !passed);
  console.log('JS1C_SCRIPT_ISOLATION ' + JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks, observed }));
  assert.equal(failed.length, 0, `${failed.length}/${checks.length} JS-1C script isolation checks failed`);
} finally {
  await browser.close();
}
