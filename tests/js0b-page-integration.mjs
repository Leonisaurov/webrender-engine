import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(async () => {
    const create = () => new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 },
    });
    const first = create();
    await first.loadDocument('<html><body><div id="probe"></div><script>globalThis.__js0bClassic=41; Promise.resolve().then(() => { globalThis.__js0bPromise=42 }); (async () => { await Promise.resolve(); globalThis.__js0bAwait=43 })(); throw new TypeError("js0b page exception")</script></body></html>', 'https://js0b.invalid/first');
    await first.ensureScriptRuntime();
    const classic = first.scriptRuntime.evalScript('globalThis.__js0bClassic');
    const exceptionObserved = first.consoleEntries.some(e => e.parts.join(' ').includes('js0b page exception'));
    let promiseValue, awaitValue;
    const until = Date.now() + 1500;
    while (Date.now() < until) {
      promiseValue = first.scriptRuntime.evalScript('globalThis.__js0bPromise ?? null');
      awaitValue = first.scriptRuntime.evalScript('globalThis.__js0bAwait ?? null');
      if (promiseValue === 42 && awaitValue === 43) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const second = create();
    await second.loadDocument('<html><body><script>globalThis.__js0bIsolation = typeof globalThis.__js0bClassic</script></body></html>', 'https://js0b.invalid/second');
    await second.ensureScriptRuntime();
    const isolated = second.scriptRuntime.evalScript('globalThis.__js0bIsolation');
    const beforeInterrupt = first.consoleEntries.length;
    first.scriptRuntime.evalScript('while (true) {}', 'js0b-interrupt.js');
    const interruption = first.consoleEntries.slice(beforeInterrupt).map(e => e.parts.join(' ')).join('\n');
    first.destroy();
    const disposed = first.scriptRuntime === null;
    second.destroy();
    return { classic, promiseValue, awaitValue, exceptionObserved, isolated, disposed, interruption };
  });
  assert.equal(result.classic, 41, 'classic guest script executed');
  assert.equal(result.promiseValue, 42, 'QuickJS pending Promise job completed');
  assert.equal(result.awaitValue, 43, 'async/await completed');
  assert.equal(result.exceptionObserved, true, 'page-script exception reached Aurora error reporting');
  assert.equal(result.isolated, 'undefined', 'independent page context did not inherit guest globals');
  assert.equal(result.disposed, true, 'destroy disposed the page runtime');
  assert.match(result.interruption, /interrupt/i, 'production interrupt budget stopped an infinite guest loop');
  const microtasks = await page.evaluate(async () => {
    const create = () => new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 },
    });
    const engine = create();
    await engine.loadDocument('<html><body><script>globalThis.__js1Order=["first"];Promise.resolve().then(()=>__js1Order.push("microtask"));throw new TypeError("js1 classic throw")</script><script>globalThis.__js1SecondSaw=__js1Order.slice();__js1Order.push("second")</script></body></html>', 'https://js1.invalid/classic');
    await engine.ensureScriptRuntime();
    const runtime = engine.scriptRuntime;
    const order = JSON.parse(runtime.evalScript('JSON.stringify({order:__js1Order,secondSaw:__js1SecondSaw})'));

    runtime.evalScript(`globalThis.__js1CallbackOrder=[];addEventListener('js1-throwing-callback',()=>{__js1CallbackOrder.push('callback');Promise.resolve().then(()=>__js1CallbackOrder.push('reaction'));throw new TypeError('js1 callback throw')})`);
    runtime.fireWindowEvent({ type: 'js1-throwing-callback', defaultPrevented: false, propagationStopped: false, immediateStopped: false, bubbles: false, cancelable: false });
    const callbackOrder = JSON.parse(runtime.evalScript('JSON.stringify(__js1CallbackOrder)'));
    runtime.evalScript(`globalThis.__js1HostEventOrder=[];document.body.addEventListener('scroll',()=>{__js1HostEventOrder.push('listener-1');queueMicrotask(()=>__js1HostEventOrder.push('microtask'))});document.body.addEventListener('scroll',()=>__js1HostEventOrder.push('listener-2'))`);
    engine.dispatchScrollEvent(engine.document.body);
    const hostEventOrder = JSON.parse(runtime.evalScript('JSON.stringify(__js1HostEventOrder)'));

    runtime.evalScript(`globalThis.__js1Fifo=[];Promise.resolve().then(()=>__js1Fifo.push('promise-1'));queueMicrotask(()=>__js1Fifo.push('queue'));Promise.resolve().then(()=>__js1Fifo.push('promise-2'))`);
    const fifo = JSON.parse(runtime.evalScript('JSON.stringify(__js1Fifo)'));
    runtime.evalScript(`globalThis.__js1Nested=[];queueMicrotask(()=>{__js1Nested.push('outer');queueMicrotask(()=>__js1Nested.push('nested'))});queueMicrotask(()=>__js1Nested.push('queued'))`);
    const nested = JSON.parse(runtime.evalScript('JSON.stringify(__js1Nested)'));
    runtime.evalScript(`globalThis.__js1Async=[];(async()=>{await Promise.resolve();__js1Async.push('await')})();Promise.resolve().then(()=>__js1Async.push('promise'))`);
    const asyncOrder = JSON.parse(runtime.evalScript('JSON.stringify(__js1Async)'));
    runtime.evalScript(`globalThis.__js1Throwing=[];queueMicrotask(()=>{throw new Error('js1 microtask throw')});queueMicrotask(()=>__js1Throwing.push('continued'))`);
    const afterThrow = JSON.parse(runtime.evalScript('JSON.stringify(__js1Throwing)'));
    const callbackErrorObserved = engine.consoleEntries.some(entry => entry.parts.join(' ').includes('js1 callback throw'));
    const microtaskErrorObserved = engine.consoleEntries.some(entry => entry.parts.join(' ').includes('js1 microtask throw'));
    engine.destroy();
    const disposedCall = runtime.evalScript('globalThis.__js1Order.push("stale")');
    const loopEngine = create();
    await loopEngine.loadDocument('<html><body><p>microtask limit</p></body></html>', 'https://js1.invalid/loop');
    await loopEngine.ensureScriptRuntime();
    const loopRuntime = loopEngine.scriptRuntime;
    const loopStart = performance.now();
    loopRuntime.evalScript('globalThis.__js1Loop=()=>queueMicrotask(__js1Loop);queueMicrotask(__js1Loop)', 'js1-recursive-microtasks.js');
    const loopElapsedMs = performance.now() - loopStart;
    const loopDiagnostic = loopEngine.consoleEntries.map(entry => entry.parts.join(' ')).find(text => text.includes('interrupt')) ?? null;
    loopEngine.destroy();
    return { order, callbackOrder, hostEventOrder, fifo, nested, asyncOrder, afterThrow, callbackErrorObserved, microtaskErrorObserved, disposedContext: runtime.ctx === null, disposedCall,
      recursiveLoopBounded: loopElapsedMs < 3500, recursiveLoopElapsedMs: loopElapsedMs, interruptionReported: !!loopDiagnostic, loopDiagnostic };
  });
  console.log('JS1A_PAGE_MICROTASKS_OBSERVED ' + JSON.stringify(microtasks));
  assert.deepEqual(microtasks.order.secondSaw, ['first', 'microtask'], 'the throwing classic script gets a microtask checkpoint before the next classic script');
  assert.deepEqual(microtasks.order.order, ['first', 'microtask', 'second'], 'classic scripts and the checkpoint retain task order');
  assert.deepEqual(microtasks.callbackOrder, ['callback', 'reaction'], 'a throwing host-invoked guest callback gets its checkpoint');
  assert.deepEqual(microtasks.hostEventOrder, ['listener-1', 'listener-2', 'microtask'], 'DOM listeners share one event task and pump at dispatch completion');
  assert.deepEqual(microtasks.fifo, ['promise-1', 'queue', 'promise-2'], 'queueMicrotask shares FIFO order with guest Promise reactions');
  assert.deepEqual(microtasks.nested, ['outer', 'queued', 'nested'], 'nested microtasks append behind already queued jobs');
  assert.deepEqual(microtasks.asyncOrder, ['await', 'promise'], 'async/await continuations retain guest job ordering');
  assert.deepEqual(microtasks.afterThrow, ['continued'], 'a throwing queueMicrotask callback does not suppress later jobs');
  assert.equal(microtasks.callbackErrorObserved, true, 'callback exceptions remain reported');
  assert.equal(microtasks.microtaskErrorObserved, true, 'microtask exceptions remain reported');
  assert.equal(microtasks.disposedContext, true, 'teardown disposed the guest context');
  assert.equal(microtasks.disposedCall, undefined, 'a disposed context cannot invoke a stale guest callback');
  assert.equal(microtasks.recursiveLoopBounded, true, 'recursive guest microtasks stay within a bounded production execution budget');
  assert.equal(microtasks.interruptionReported, true, 'recursive guest microtask interruption is reported');
  console.log('JS1A_PAGE_MICROTASKS ' + JSON.stringify({ passed: 14, failed: 0, result: microtasks }));
  console.log('JS0B_PAGE_INTEGRATION ' + JSON.stringify({ passed: 7, failed: 0, result }));
} finally {
  await browser.close();
}
