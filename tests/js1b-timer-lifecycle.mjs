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
      let next = 1000;
      const timers = new Map(), intervals = new Map(), frames = new Map();
      const scheduler = {
        timers, intervals, frames,
        now: () => 10,
        requestFrame(callback) { const id = next += 7; frames.set(id, callback); return id; },
        cancelFrame(id) { frames.delete(id); },
        setTimeout(callback) { const id = next += 7; timers.set(id, callback); return id; },
        clearTimeout(id) { timers.delete(id); },
        setInterval(callback) { const id = next += 7; intervals.set(id, callback); return id; },
        clearInterval(id) { intervals.delete(id); },
      };
      return scheduler;
    };
    const makeEngine = async () => {
      const scheduler = makeScheduler();
      const engine = new window.__ENGINE__.constructor({
        canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 }, scheduler,
      });
      await engine.loadDocument('<html><body><div id="probe"></div></body></html>', 'https://js1b.invalid/first');
      const runtime = await engine.ensureScriptRuntime();
      return { engine, runtime, scheduler };
    };
    const fireTimerFor = (engine, scheduler, guestId) => {
      const engineTimerId = engine.timers.get(guestId);
      const handle = typeof engineTimerId === 'object' ? engineTimerId.handle : engineTimerId;
      const callback = scheduler.timers.get(handle) ?? scheduler.intervals.get(handle);
      if (!callback) return false;
      if (scheduler.timers.has(handle)) scheduler.timers.delete(handle);
      callback();
      return true;
    };
    const { engine, runtime, scheduler } = await makeEngine();
    const result = {};

    // Reproduce distinct host and guest IDs before testing the corrected contract.
    let hostOnly = 0, cancelledGuest = 0;
    const hostId = engine.scheduleTimeout(() => { hostOnly++; }, 1000);
    runtime.evalScript('globalThis.__js1bCancelledGuest = 0; globalThis.__js1bClearId = setTimeout(() => __js1bCancelledGuest++, 1000); clearTimeout(__js1bClearId)');
    const guestId = runtime.evalScript('__js1bClearId');
    const hostHandle = engine.timers.get(hostId);
    const guestHandle = engine.timers.get(guestId);
    result.hostAndGuestIdsDiverged = hostId !== guestId && hostHandle !== guestHandle;
    for (const [handle, callback] of [...scheduler.timers]) { scheduler.timers.delete(handle); callback(); }
    cancelledGuest = runtime.evalScript('__js1bCancelledGuest');
    result.crossIdClear = { hostOnly, cancelledGuest };

    // A live timeout executes once, receives extra args, and sees Window as this.
    runtime.evalScript('globalThis.__js1bTimeout=[]; globalThis.__js1bOnce=setTimeout(function(a,b){__js1bTimeout.push([a,b,this===globalThis])},0,"alpha",7)');
    const onceId = runtime.evalScript('__js1bOnce');
    const timeoutDidFire = fireTimerFor(engine, scheduler, onceId);
    fireTimerFor(engine, scheduler, onceId);
    result.timeoutOnce = { timeoutDidFire, calls: JSON.parse(runtime.evalScript('JSON.stringify(__js1bTimeout)')) };

    // clearTimeout and clearInterval share the timer namespace; interval can clear itself.
    runtime.evalScript('globalThis.__js1bCross=[]; globalThis.__js1bInterval=setInterval(function(){__js1bCross.push("tick");clearTimeout(__js1bInterval)},10)');
    const intervalId = runtime.evalScript('__js1bInterval');
    fireTimerFor(engine, scheduler, intervalId);
    const intervalStillRegistered = engine.timers.has(intervalId);
    result.intervalSelfCancel = { sequence: JSON.parse(runtime.evalScript('JSON.stringify(__js1bCross)')), stillRegistered: intervalStillRegistered };

    // rAF cancellation is separate from timers even when host and guest IDs diverge.
    let hostFrame = 0;
    const hostFrameId = engine.scheduleRaf(() => { hostFrame++; });
    runtime.evalScript('globalThis.__js1bRaf=[]; globalThis.__js1bRafId=requestAnimationFrame(t=>__js1bRaf.push(["ran",t]))');
    const guestFrameId = runtime.evalScript('__js1bRafId');
    result.rafIdsDiverged = hostFrameId !== guestFrameId;
    runtime.evalScript('cancelAnimationFrame(__js1bRafId)');
    engine.tick(123.5);
    result.rafCancelByGuestId = { hostFrame, guest: JSON.parse(runtime.evalScript('JSON.stringify(__js1bRaf)')) };

    // Cancellation during delivery must prevent later callbacks from the same frame snapshot.
    runtime.evalScript('globalThis.__js1bFrameOrder=[]; globalThis.__js1bSecondFrame=requestAnimationFrame(()=>__js1bFrameOrder.push("second")); requestAnimationFrame(()=>{__js1bFrameOrder.push("first");cancelAnimationFrame(__js1bSecondFrame)})');
    engine.tick(200.25);
    result.cancelDuringFrame = JSON.parse(runtime.evalScript('JSON.stringify(__js1bFrameOrder)'));

    // A callback may schedule work for the following frame only.
    runtime.evalScript('globalThis.__js1bFrameTurns=[]; requestAnimationFrame(t=>{__js1bFrameTurns.push(["first",t]);requestAnimationFrame(t2=>__js1bFrameTurns.push(["second",t2]))})');
    engine.tick(300.5);
    const afterFirstFrame = JSON.parse(runtime.evalScript('JSON.stringify(__js1bFrameTurns)'));
    engine.tick(316.75);
    result.nextFrame = { afterFirstFrame, afterSecondFrame: JSON.parse(runtime.evalScript('JSON.stringify(__js1bFrameTurns)')) };

    // Timer callback exceptions still get the JS-1A guest task checkpoint.
    runtime.evalScript('globalThis.__js1bThrowOrder=[]; setTimeout(()=>{Promise.resolve().then(()=>__js1bThrowOrder.push("microtask"));throw new Error("timer throw")},0)');
    const throwId = runtime.evalScript('__js1bThrowOrder.length');
    const pendingTimerId = [...engine.timers.keys()].find(id => id > 0);
    if (pendingTimerId !== undefined) fireTimerFor(engine, scheduler, pendingTimerId);
    result.throwThenMicrotask = JSON.parse(runtime.evalScript('JSON.stringify(__js1bThrowOrder)'));
    result.timerExceptionReported = engine.consoleEntries.some(entry => entry.parts.join(' ').includes('timer throw'));

    // Navigation and disposal must detach document-owned host registrations.
    runtime.evalScript('globalThis.__js1bStale=0; globalThis.__js1bPending=setTimeout(()=>{__js1bStale++;document.querySelector("#probe").textContent="stale"},1000); globalThis.__js1bPendingFrame=requestAnimationFrame(()=>{__js1bStale++;document.querySelector("#probe").textContent="stale"})');
    const oldGuestTimerId = runtime.evalScript('__js1bPending');
    const oldGuestFrameId = runtime.evalScript('__js1bPendingFrame');
    const oldTimerRecord = engine.timers.get(oldGuestTimerId);
    const oldTimerHandle = typeof oldTimerRecord === 'object' ? oldTimerRecord.handle : oldTimerRecord;
    const oldTimerCallback = scheduler.timers.get(oldTimerHandle);
    const oldFrameCallback = engine.rafCallbacks.get(oldGuestFrameId);
    const oldProbe = engine.document.querySelector('#probe');
    await engine.loadDocument('<html><body><script>globalThis.__js1bReplacement=true</script></body></html>', 'https://js1b.invalid/second');
    const replacementRuntime = await engine.ensureScriptRuntime();
    oldTimerCallback?.(); oldFrameCallback?.(400);
    result.documentIsolation = {
      oldTimerStillOwned: engine.timers.has(oldGuestTimerId),
      oldFrameStillOwned: engine.rafCallbacks.has(oldGuestFrameId),
      oldDocumentText: oldProbe?.textContent,
      replacementValue: replacementRuntime.evalScript('globalThis.__js1bReplacement === true'),
      liveHostTimers: scheduler.timers.size + scheduler.intervals.size,
    };
    engine.destroy();
    return { result, diagnostics: { hostTimerMaps: scheduler.timers.size + scheduler.intervals.size, hostFrameMap: scheduler.frames.size,
      engineTimers: engine.timers.size, engineFrames: engine.rafCallbacks.size, oldTimerHandleType: typeof oldTimerHandle,
      retainedTimerRecords: runtime.timerHandles?.size ?? runtime.timers?.size ?? null, throwId } };
  });

  const checks = [
    ['host/guest identifier divergence', observed.result.hostAndGuestIdsDiverged],
    ['clearTimeout maps to the guest registration', observed.result.crossIdClear.hostOnly === 1 && observed.result.crossIdClear.cancelledGuest === 0],
    ['timeout fires once with arguments and Window receiver', observed.result.timeoutOnce.timeoutDidFire && JSON.stringify(observed.result.timeoutOnce.calls) === '[["alpha",7,true]]'],
    ['interval self-cancellation releases its registration', observed.result.intervalSelfCancel.sequence.length === 1 && !observed.result.intervalSelfCancel.stillRegistered],
    ['rAF host and guest IDs diverge', observed.result.rafIdsDiverged],
    ['cancelAnimationFrame maps independently', observed.result.rafCancelByGuestId.hostFrame === 1 && observed.result.rafCancelByGuestId.guest.length === 0],
    ['cancellation during frame delivery is honored', JSON.stringify(observed.result.cancelDuringFrame) === '["first"]'],
    ['new rAF callbacks run on a later frame with the supplied timestamp', JSON.stringify(observed.result.nextFrame) === '{"afterFirstFrame":[["first",300.5]],"afterSecondFrame":[["first",300.5],["second",316.75]]}'],
    ['throwing timer still pumps its guest microtask', JSON.stringify(observed.result.throwThenMicrotask) === '["microtask"]' && observed.result.timerExceptionReported],
    ['navigation detaches stale document timers and frames', !observed.result.documentIsolation.oldTimerStillOwned && !observed.result.documentIsolation.oldFrameStillOwned && observed.result.documentIsolation.replacementValue && observed.result.documentIsolation.liveHostTimers === 0 && observed.result.documentIsolation.oldDocumentText === ''],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  console.log('JS1B_TIMER_LIFECYCLE ' + JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks, observed }));
  assert.equal(failed.length, 0, `${failed.length}/${checks.length} JS-1B lifecycle checks failed`);
} finally {
  await browser.close();
}
