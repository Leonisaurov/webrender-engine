import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const observed = await page.evaluate(async () => {
    const makeScheduler = () => {
      let next = 400;
      const timers = new Map(), intervals = new Map(), frames = new Map();
      return {
        timers, intervals, frames,
        now: () => 0,
        requestFrame(callback) { const id = ++next; frames.set(id, callback); return id; },
        cancelFrame(id) { frames.delete(id); },
        setTimeout(callback) { const id = ++next; timers.set(id, callback); return id; },
        clearTimeout(id) { timers.delete(id); },
        setInterval(callback) { const id = ++next; intervals.set(id, callback); return id; },
        clearInterval(id) { intervals.delete(id); },
      };
    };
    const makeEngine = async (options = {}) => {
      const scheduler = makeScheduler();
      const engine = new window.__ENGINE__.constructor({ canvas: document.createElement('canvas'),
        viewport: { width: 320, height: 240 }, scheduler, ...options });
      await engine.loadDocument('<html><body><div id="test"></div></body></html>', 'https://js1c.invalid/runtime');
      return { engine, scheduler };
    };

    const initialization = await makeEngine();
    const originalDocument = initialization.engine.document;
    let injectOnce = true;
    initialization.engine.document = new Proxy(originalDocument, {
      get(target, property, receiver) {
        if (property === 'nodeType' && injectOnce) {
          injectOnce = false;
          throw new Error('JS1C injected partial-global initialization failure');
        }
        return Reflect.get(target, property, receiver);
      },
    });
    let initializationFailure = null;
    try { await initialization.engine.ensureScriptRuntime(); }
    catch (error) { initializationFailure = String(error?.message ?? error); }
    const failedRuntimeStayedUnpublished = initialization.engine.scriptRuntime === null;
    initialization.engine.document = originalDocument;
    const retriedRuntime = await initialization.engine.ensureScriptRuntime();
    const initializationRecovered = !!retriedRuntime && initialization.engine.scriptRuntime === retriedRuntime;
    initialization.engine.destroy();

    const failed = await makeEngine();
    const errors = [];
    const runtime = await failed.engine.ensureScriptRuntime();
    runtime.onError = (error, source) => errors.push({ message: String(error?.message ?? error), source });
    const stackResult = runtime.evalScript('function __js1cDeep(){return __js1cDeep()} __js1cDeep()', 'js1c-stack.js');
    const afterStack = runtime.evalScript('6 * 7', 'js1c-after-stack.js');
    const stackDiagnostic = errors.find(error => error.source === 'js1c-stack.js');

    const heapResult = runtime.evalScript('new ArrayBuffer(536870912)', 'js1c-heap.js');
    const heapDiagnostic = errors.find(error => error.source === 'js1c-heap.js');
    const afterHeap = runtime.evalScript('40 + 2', 'js1c-after-heap.js');

    runtime.evalScript('throw new TypeError("js1c source diagnostic")', 'js1c-source-attribution.js');
    const attributedException = errors.find(error => error.source === 'js1c-source-attribution.js');
    const languageScopeObservation = JSON.parse(runtime.evalScript(`JSON.stringify({
      errorPrototypeStackDescriptor: (() => { const d=Object.getOwnPropertyDescriptor(Error.prototype,'stack'); return d ? { get:typeof d.get, set:typeof d.set, enumerable:d.enumerable, configurable:d.configurable } : null; })(),
      errorInstanceOwnStack: Object.prototype.hasOwnProperty.call(new Error('scope probe'),'stack'),
      asyncAwaitIdentifierAccepted: (() => { try { eval('async await => 1;'); return true; } catch { return false; } })(),
      escapedAwaitIdentifierAccepted: (() => { try { eval('async aw\\\\u0061it => 1;'); return true; } catch { return false; } })()
    })`));
    runtime.evalScript('setTimeout(()=>globalThis.__js1cPendingAfterFailure=true,60000)');
    const liveBeforeDestroy = { guestRecords: runtime.timerHandles.size, engineTimers: failed.engine.timers.size };
    failed.engine.destroy();
    const failedRuntimeDisposed = runtime.ctx === null && runtime.vm === null && runtime.timerHandles.size === 0;
    const hostSchedulerEmpty = failed.scheduler.timers.size === 0 && failed.scheduler.intervals.size === 0;

    const peer = await makeEngine();
    const peerRuntime = await peer.engine.ensureScriptRuntime();
    const independentGuest = peerRuntime.evalScript('19 + 23') === 42;
    peer.engine.destroy();

    const disposal = await makeEngine();
    const disposalRuntime = await disposal.engine.ensureScriptRuntime();
    const disposeErrors = [];
    disposalRuntime.onError = (error, source) => disposeErrors.push({ message: String(error?.message ?? error), source });
    const nativeVm = disposalRuntime.vm;
    const nativeContext = disposalRuntime.ctx;
    disposalRuntime.vm = new Proxy(nativeVm, {
      get(target, property) {
        if (property === 'dispose') return () => {
          throw new Error('JS1C injected disposal diagnostic');
        };
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    disposal.engine.destroy();
    const disposalFailureReported = disposeErrors.some(error => error.source === 'runtime-dispose' && error.message.includes('JS1C injected disposal diagnostic'));
    const disposalStateCleared = disposalRuntime.ctx === null && disposalRuntime.vm === null;
    // The injected failure occurs before native cleanup. Release the real
    // context and VM in QuickJS's required ownership order after checking that
    // ScriptRuntime reported the failure and cleared its ownership fields.
    nativeContext.dispose();
    nativeVm.dispose();

    return {
      initialization: { initializationFailure, failedRuntimeStayedUnpublished, initializationRecovered },
      failureContainment: {
        stackResult, stackErrorReported: !!stackDiagnostic, stackSource: stackDiagnostic?.source ?? null,
        afterStack, heapResult, heapErrorReported: !!heapDiagnostic, heapSource: heapDiagnostic?.source ?? null,
        afterHeap, attributedException: attributedException?.message ?? null, attributedSource: attributedException?.source ?? null,
        liveBeforeDestroy, failedRuntimeDisposed, hostSchedulerEmpty, independentGuest, languageScopeObservation,
      },
      disposal: { disposalFailureReported, disposalStateCleared, nativeVmReleased: true },
    };
  });

  const checks = [
    ['partial global initialization failure is propagated', observed.initialization.initializationFailure?.includes('JS1C injected partial-global initialization failure')],
    ['failed initialization does not publish a partial runtime', observed.initialization.failedRuntimeStayedUnpublished],
    ['failed initialization rejects with the original error and a clean retry can initialize', observed.initialization.initializationFailure?.includes('JS1C injected partial-global initialization failure') && observed.initialization.initializationRecovered],
    ['production stack limit contains guest recursion and reports its source', observed.failureContainment.stackErrorReported && observed.failureContainment.stackSource === 'js1c-stack.js'],
    ['guest execution recovers after stack exhaustion', observed.failureContainment.afterStack === 42],
    ['production heap limit rejects an oversized guest ArrayBuffer and reports its source', observed.failureContainment.heapErrorReported && observed.failureContainment.heapSource === 'js1c-heap.js'],
    ['guest execution recovers after bounded heap exhaustion', observed.failureContainment.afterHeap === 42],
    ['guest exceptions preserve source attribution', observed.failureContainment.attributedSource === 'js1c-source-attribution.js' && observed.failureContainment.attributedException?.includes('js1c source diagnostic')],
    ['pending registrations are released on failed-runtime teardown', observed.failureContainment.liveBeforeDestroy.guestRecords === 1 && observed.failureContainment.liveBeforeDestroy.engineTimers === 1 && observed.failureContainment.failedRuntimeDisposed && observed.failureContainment.hostSchedulerEmpty],
    ['a healthy independent engine remains functional after peer failures', observed.failureContainment.independentGuest],
    ['QuickJS disposal failure is reported and ownership fields are cleared', observed.disposal.disposalFailureReported && observed.disposal.disposalStateCleared],
  ];
  const failed = checks.filter(([, passed]) => !passed);
  console.log('JS1C_RUNTIME_FAILURES ' + JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks, observed,
    limits: { memoryBytes: 268435456, stackBytes: 1048576, interruptBudgetMs: 2000 } }));
  assert.equal(failed.length, 0, `${failed.length}/${checks.length} JS-1C runtime failure checks failed`);
} finally {
  await browser.close();
}
