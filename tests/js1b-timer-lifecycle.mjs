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
    const makeEngine = async (options = {}) => {
      const scheduler = makeScheduler();
      const engine = new window.__ENGINE__.constructor({
        canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 }, scheduler, ...options,
      });
      await engine.loadDocument('<html><body><div id="probe"></div></body></html>', 'https://js1b.invalid/first');
      const runtime = await engine.ensureScriptRuntime();
      return { engine, runtime, scheduler };
    };
    const fireTimerFor = (engine, scheduler, guestId) => {
      const guestRecord = engine.scriptRuntime?.timerHandles.get(guestId);
      const engineTimer = guestRecord ? engine.timers.get(guestRecord.schedulerId) : undefined;
      const handle = engineTimer?.handle;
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
    const guestHandle = runtime.timerHandles.get(guestId)?.schedulerId;
    result.hostAndGuestIdsDiverged = hostId !== guestHandle;
    for (const [handle, callback] of [...scheduler.timers]) { scheduler.timers.delete(handle); callback(); }
    cancelledGuest = runtime.evalScript('__js1bCancelledGuest');
    result.crossIdClear = { hostOnly, cancelledGuest };

    // A live timeout executes once, receives extra args, and sees Window as this.
    runtime.evalScript('globalThis.__js1bTimeout=[]; globalThis.__js1bOnce=setTimeout(function(a,b){__js1bTimeout.push([a,b,this===globalThis])},0,"alpha",7)');
    const onceId = runtime.evalScript('__js1bOnce');
    const onceRecord = runtime.timerHandles.get(onceId);
    const retainedExtraArgsBeforeDelivery = onceRecord?.extraArgs.length ?? -1;
    const timeoutDidFire = fireTimerFor(engine, scheduler, onceId);
    fireTimerFor(engine, scheduler, onceId);
    result.timeoutOnce = { timeoutDidFire, calls: JSON.parse(runtime.evalScript('JSON.stringify(__js1bTimeout)')),
      retainedExtraArgsBeforeDelivery, retainedTimerRecordsAfterDelivery: runtime.timerHandles.size };

    runtime.evalScript('globalThis.__js1bReverseCross=0; globalThis.__js1bReverseId=setTimeout(()=>__js1bReverseCross++,1000); clearInterval(__js1bReverseId)');
    const reverseCrossId = runtime.evalScript('__js1bReverseId');
    const reverseCrossCallbackFired = fireTimerFor(engine, scheduler, reverseCrossId);
    result.crossCancelBothWays = { callbackFired: reverseCrossCallbackFired,
      value: runtime.evalScript('__js1bReverseCross'), retainedTimerRecords: runtime.timerHandles.size };

    runtime.evalScript('globalThis.__js1bCancelOther=[]; globalThis.__js1bOtherId=0; globalThis.__js1bFirstId=setTimeout(()=>{__js1bCancelOther.push("first");clearTimeout(__js1bOtherId)},0); __js1bOtherId=setTimeout(()=>__js1bCancelOther.push("other"),0)');
    const firstGuestTimer = runtime.evalScript('__js1bFirstId');
    const otherGuestTimer = runtime.evalScript('__js1bOtherId');
    const otherRecord = runtime.timerHandles.get(otherGuestTimer);
    const otherHostRecord = engine.timers.get(otherRecord?.schedulerId);
    const staleOtherCallback = scheduler.timers.get(otherHostRecord?.handle);
    fireTimerFor(engine, scheduler, firstGuestTimer);
    staleOtherCallback?.();
    result.cancelOtherPending = JSON.parse(runtime.evalScript('JSON.stringify(__js1bCancelOther)'));

    // clearTimeout and clearInterval share the timer namespace; interval can clear itself.
    runtime.evalScript('globalThis.__js1bCross=[]; globalThis.__js1bInterval=setInterval(function(){__js1bCross.push("tick");clearTimeout(__js1bInterval)},10)');
    const intervalId = runtime.evalScript('__js1bInterval');
    const intervalRecord = runtime.timerHandles.get(intervalId);
    const intervalSchedulerId = intervalRecord?.schedulerId;
    fireTimerFor(engine, scheduler, intervalId);
    const intervalStillRegistered = runtime.timerHandles.has(intervalId);
    result.intervalSelfCancel = { sequence: JSON.parse(runtime.evalScript('JSON.stringify(__js1bCross)')), stillRegistered: intervalStillRegistered,
      schedulerStillRegistered: scheduler.intervals.has(engine.timers.get(intervalSchedulerId)?.handle) };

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
    runtime.evalScript('globalThis.__js1bFrameOrder=[]; globalThis.__js1bSecondFrame=0; requestAnimationFrame(()=>{__js1bFrameOrder.push("first");cancelAnimationFrame(__js1bSecondFrame)}); __js1bSecondFrame=requestAnimationFrame(()=>__js1bFrameOrder.push("second"))');
    engine.tick(200.25);
    result.cancelDuringFrame = JSON.parse(runtime.evalScript('JSON.stringify(__js1bFrameOrder)'));

    // A callback may schedule work for the following frame only.
    runtime.evalScript('globalThis.__js1bFrameTurns=[]; requestAnimationFrame(t=>{__js1bFrameTurns.push(["first",t]);requestAnimationFrame(t2=>__js1bFrameTurns.push(["second",t2]))})');
    engine.tick(300.5);
    const afterFirstFrame = JSON.parse(runtime.evalScript('JSON.stringify(__js1bFrameTurns)'));
    engine.tick(316.75);
    result.nextFrame = { afterFirstFrame, afterSecondFrame: JSON.parse(runtime.evalScript('JSON.stringify(__js1bFrameTurns)')) };

    // Timer callback exceptions still get the JS-1A guest task checkpoint.
    runtime.evalScript('globalThis.__js1bThrowOrder=[]; globalThis.__js1bThrowId=setTimeout(()=>{Promise.resolve().then(()=>__js1bThrowOrder.push("microtask"));throw new Error("timer throw")},0)');
    const throwId = runtime.evalScript('__js1bThrowId');
    fireTimerFor(engine, scheduler, throwId);
    result.throwThenMicrotask = JSON.parse(runtime.evalScript('JSON.stringify(__js1bThrowOrder)'));
    result.timerExceptionReported = engine.consoleEntries.some(entry => entry.parts.join(' ').includes('timer throw'));

    // Navigation and disposal must detach document-owned host registrations.
    runtime.evalScript('globalThis.__js1bStale=0; globalThis.__js1bPending=setTimeout(()=>{__js1bStale++;document.querySelector("#probe").textContent="stale"},1000); globalThis.__js1bPendingFrame=requestAnimationFrame(()=>{__js1bStale++;document.querySelector("#probe").textContent="stale"})');
    const oldGuestTimerId = runtime.evalScript('__js1bPending');
    const oldGuestFrameId = runtime.evalScript('__js1bPendingFrame');
    const oldTimerRecord = runtime.timerHandles.get(oldGuestTimerId);
    const oldTimerHandle = engine.timers.get(oldTimerRecord?.schedulerId)?.handle;
    const oldTimerCallback = scheduler.timers.get(oldTimerHandle);
    const oldFrameRecord = runtime.timerHandles.get(oldGuestFrameId);
    const oldFrameCallback = engine.rafCallbacks.get(oldFrameRecord?.schedulerId);
    const oldProbe = engine.document.querySelector('#probe');
    await engine.loadDocument('<html><body><script>globalThis.__js1bReplacement=true</script></body></html>', 'https://js1b.invalid/second');
    const replacementRuntime = await engine.ensureScriptRuntime();
    oldTimerCallback?.(); oldFrameCallback?.(400);
    result.documentIsolation = {
      oldTimerStillOwned: runtime.timerHandles.has(oldGuestTimerId),
      oldFrameStillOwned: runtime.timerHandles.has(oldGuestFrameId),
      oldDocumentText: oldProbe?.textContent,
      replacementValue: replacementRuntime.evalScript('globalThis.__js1bReplacement === true'),
      liveHostTimers: scheduler.timers.size + scheduler.intervals.size,
    };

    // Repeated allocation/cancellation leaves no callback records or scheduler registrations.
    replacementRuntime.evalScript('globalThis.__js1bStress=[]; for(let i=0;i<128;i++){__js1bStress.push(setTimeout(()=>{},60000, i)); __js1bStress.push(setInterval(()=>{},60000, i)); __js1bStress.push(requestAnimationFrame(()=>{}))} for(const id of __js1bStress){clearTimeout(id);clearInterval(id);cancelAnimationFrame(id)}');
    result.repeatedCancellation = { iterations: 128, retainedGuestRecords: replacementRuntime.timerHandles.size,
      engineTimers: engine.timers.size, engineFrames: engine.rafCallbacks.size,
      hostTimeouts: scheduler.timers.size, hostIntervals: scheduler.intervals.size };

    // Engine instances own separate timer IDs and scheduler registrations.
    const peer = await makeEngine();
    peer.runtime.evalScript('globalThis.__js1bPeer=0;globalThis.__js1bPeerId=setTimeout(()=>__js1bPeer++,0)');
    replacementRuntime.evalScript('globalThis.__js1bLocal=0;globalThis.__js1bLocalId=setTimeout(()=>__js1bLocal++,0)');
    const peerGuestId = peer.runtime.evalScript('__js1bPeerId');
    const localGuestId = replacementRuntime.evalScript('__js1bLocalId');
    fireTimerFor(engine, scheduler, localGuestId);
    fireTimerFor(peer.engine, peer.scheduler, peerGuestId);
    result.multipleEngines = { local: replacementRuntime.evalScript('__js1bLocal'), peer: peer.runtime.evalScript('__js1bPeer'),
      separateSchedulers: scheduler !== peer.scheduler };
    peer.engine.destroy();
    peer.engine.destroy();

    // A real browser scheduler still drives the production QuickJS callback.
    const real = new window.__ENGINE__.constructor({ canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 } });
    await real.loadDocument('<html><body></body></html>', 'https://js1b.invalid/real-scheduler');
    const realRuntime = await real.ensureScriptRuntime();
    realRuntime.evalScript('globalThis.__js1bRealTimer="pending";setTimeout(()=>__js1bRealTimer="delivered",0)');
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline && realRuntime.evalScript('__js1bRealTimer') !== 'delivered') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    result.realScheduler = realRuntime.evalScript('__js1bRealTimer');
    real.destroy();

    const navigationScheduler = makeScheduler();
    const navigating = new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'), viewport: { width: 320, height: 240 }, scheduler: navigationScheduler,
      networkBackend: { async request(request) { return { status: 200, statusText: 'OK', headers: {}, body: '<html><body><script>globalThis.__js1bNavigated=true</script></body></html>', url: request.url }; } },
    });
    await navigating.loadDocument('<html><body><p>old page</p></body></html>', 'https://js1b.invalid/navigate-from-callback');
    const navigatingRuntime = await navigating.ensureScriptRuntime();
    const preNavigationDocument = navigating.document;
    navigatingRuntime.evalScript('globalThis.__js1bNever=0;setTimeout(()=>__js1bNever++,1000);globalThis.__js1bNavigationId=setTimeout(()=>location.reload(),0)');
    const navigationGuestId = navigatingRuntime.evalScript('__js1bNavigationId');
    fireTimerFor(navigating, navigationScheduler, navigationGuestId);
    const navigationDeadline = Date.now() + 1500;
    while (Date.now() < navigationDeadline && navigating.document === preNavigationDocument) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const afterNavigationRuntime = await navigating.ensureScriptRuntime();
    result.navigationFromCallback = { url: navigating.currentUrl, replaced: navigating.document !== preNavigationDocument,
      oldRuntimeDisposed: navigatingRuntime.ctx === null, oldTimerRecords: navigatingRuntime.timerHandles.size,
      replacementExecuted: afterNavigationRuntime?.evalScript('globalThis.__js1bNavigated === true') === true,
      pendingHostTimers: navigationScheduler.timers.size + navigationScheduler.intervals.size };
    navigating.destroy();

    const pendingDestroy = await makeEngine();
    pendingDestroy.runtime.evalScript('globalThis.__js1bDestroyTimer=setTimeout(()=>{},60000);globalThis.__js1bDestroyFrame=requestAnimationFrame(()=>{})');
    const destroyTimerRecord = pendingDestroy.runtime.timerHandles.get(pendingDestroy.runtime.evalScript('__js1bDestroyTimer'));
    const destroyFrameRecord = pendingDestroy.runtime.timerHandles.get(pendingDestroy.runtime.evalScript('__js1bDestroyFrame'));
    const destroyTimerHost = pendingDestroy.engine.timers.get(destroyTimerRecord?.schedulerId);
    const staleDestroyTimeout = pendingDestroy.scheduler.timers.get(destroyTimerHost?.handle);
    const staleDestroyFrame = pendingDestroy.engine.rafCallbacks.get(destroyFrameRecord?.schedulerId);
    pendingDestroy.engine.destroy(); pendingDestroy.engine.destroy();
    staleDestroyTimeout?.(); staleDestroyFrame?.(500);
    result.destroyPendingWork = { guestRecords: pendingDestroy.runtime.timerHandles.size,
      engineTimers: pendingDestroy.engine.timers.size, engineFrames: pendingDestroy.engine.rafCallbacks.size,
      hostTimers: pendingDestroy.scheduler.timers.size + pendingDestroy.scheduler.intervals.size,
      hostFrames: pendingDestroy.scheduler.frames.size, runtimeDisposed: pendingDestroy.runtime.ctx === null };

    engine.destroy();
    engine.destroy();
    return { result, diagnostics: { hostTimerMaps: scheduler.timers.size + scheduler.intervals.size, hostFrameMap: scheduler.frames.size,
      engineTimers: engine.timers.size, engineFrames: engine.rafCallbacks.size, oldTimerHandleType: typeof oldTimerHandle,
      retainedTimerRecords: runtime.timerHandles?.size ?? runtime.timers?.size ?? null, throwId } };
  });

  const chromiumOracle = await page.evaluate(async () => {
    const timer = await new Promise(resolve => {
      window.setTimeout(function (argument) { resolve({ argument, receiverIsWindow: this === window }); }, 0, 'chromium-argument');
    });
    const frame = await new Promise(resolve => window.requestAnimationFrame(timestamp => resolve({ finiteTimestamp: Number.isFinite(timestamp), timestamp })));
    return { timer, frame };
  });

  const checks = [
    ['host/guest identifier divergence', observed.result.hostAndGuestIdsDiverged],
    ['clearTimeout maps to the guest registration', observed.result.crossIdClear.hostOnly === 1 && observed.result.crossIdClear.cancelledGuest === 0],
    ['timeout fires once with arguments and Window receiver', observed.result.timeoutOnce.timeoutDidFire && JSON.stringify(observed.result.timeoutOnce.calls) === '[["alpha",7,true]]'],
    ['timeout callback arguments are released after delivery', observed.result.timeoutOnce.retainedExtraArgsBeforeDelivery === 2 && observed.result.timeoutOnce.retainedTimerRecordsAfterDelivery === 0],
    ['timeout and interval cancellation share one namespace', !observed.result.crossCancelBothWays.callbackFired && observed.result.crossCancelBothWays.value === 0 && observed.result.crossCancelBothWays.retainedTimerRecords === 0],
    ['a callback can cancel another pending timeout', JSON.stringify(observed.result.cancelOtherPending) === '["first"]'],
    ['interval self-cancellation releases its registration', observed.result.intervalSelfCancel.sequence.length === 1 && !observed.result.intervalSelfCancel.stillRegistered && !observed.result.intervalSelfCancel.schedulerStillRegistered],
    ['rAF host and guest IDs diverge', observed.result.rafIdsDiverged],
    ['cancelAnimationFrame maps independently', observed.result.rafCancelByGuestId.hostFrame === 1 && observed.result.rafCancelByGuestId.guest.length === 0],
    ['cancellation during frame delivery is honored', JSON.stringify(observed.result.cancelDuringFrame) === '["first"]'],
    ['new rAF callbacks run on a later frame with the supplied timestamp', JSON.stringify(observed.result.nextFrame) === '{"afterFirstFrame":[["first",300.5]],"afterSecondFrame":[["first",300.5],["second",316.75]]}'],
    ['throwing timer still pumps its guest microtask', JSON.stringify(observed.result.throwThenMicrotask) === '["microtask"]' && observed.result.timerExceptionReported],
    ['navigation detaches stale document timers and frames', !observed.result.documentIsolation.oldTimerStillOwned && !observed.result.documentIsolation.oldFrameStillOwned && observed.result.documentIsolation.replacementValue && observed.result.documentIsolation.liveHostTimers === 0 && observed.result.documentIsolation.oldDocumentText === ''],
    ['repeated cancellation releases guest and host records', observed.result.repeatedCancellation.iterations === 128 && observed.result.repeatedCancellation.retainedGuestRecords === 0 && observed.result.repeatedCancellation.engineTimers === 0 && observed.result.repeatedCancellation.engineFrames === 0 && observed.result.repeatedCancellation.hostTimeouts === 0 && observed.result.repeatedCancellation.hostIntervals === 0],
    ['multiple engines keep callback delivery isolated', observed.result.multipleEngines.local === 1 && observed.result.multipleEngines.peer === 1 && observed.result.multipleEngines.separateSchedulers],
    ['real host scheduler delivers into the QuickJS guest', observed.result.realScheduler === 'delivered'],
    ['navigation initiated from a timer callback tears down its old realm', observed.result.navigationFromCallback.replaced && observed.result.navigationFromCallback.oldRuntimeDisposed && observed.result.navigationFromCallback.oldTimerRecords === 0 && observed.result.navigationFromCallback.replacementExecuted && observed.result.navigationFromCallback.pendingHostTimers === 0],
    ['destroy is idempotent and clears pending guest registrations', observed.result.destroyPendingWork.guestRecords === 0 && observed.result.destroyPendingWork.engineTimers === 0 && observed.result.destroyPendingWork.engineFrames === 0 && observed.result.destroyPendingWork.hostTimers === 0 && observed.result.destroyPendingWork.hostFrames === 0 && observed.result.destroyPendingWork.runtimeDisposed],
    ['pinned Chromium oracle delivers timer arguments, receiver, and frame timestamp', chromiumOracle.timer.argument === 'chromium-argument' && chromiumOracle.timer.receiverIsWindow && chromiumOracle.frame.finiteTimestamp],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  console.log('JS1B_TIMER_LIFECYCLE ' + JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks, observed, chromiumOracle }));
  assert.equal(failed.length, 0, `${failed.length}/${checks.length} JS-1B lifecycle checks failed`);
} finally {
  await browser.close();
}
