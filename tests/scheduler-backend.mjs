import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const result = await page.evaluate(() => {
    const frames = new Map();
    const timeouts = new Map();
    const intervals = new Map();
    const cancelledFrames = [];
    const cancelledTimeouts = [];
    const cancelledIntervals = [];
    let nextHandle = 1;
    const scheduler = {
      now: () => 17,
      requestFrame(callback) {
        const handle = nextHandle++;
        frames.set(handle, callback);
        return handle;
      },
      cancelFrame(handle) {
        cancelledFrames.push(handle);
        frames.delete(handle);
      },
      setTimeout(callback) {
        const handle = nextHandle++;
        timeouts.set(handle, callback);
        return handle;
      },
      clearTimeout(handle) {
        cancelledTimeouts.push(handle);
        timeouts.delete(handle);
      },
      setInterval(callback) {
        const handle = nextHandle++;
        intervals.set(handle, callback);
        return handle;
      },
      clearInterval(handle) {
        cancelledIntervals.push(handle);
        intervals.delete(handle);
      },
    };

    const engine = new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'),
      viewport: { width: 320, height: 480 },
      scheduler,
    });
    engine.document = window.__ENGINE__.document;
    const errorTarget = engine.document.documentElement;
    const originalOwnerEngine = errorTarget._engine;
    let errorEventCalls = 0;
    const throwingErrorListener = () => { errorEventCalls++; throw null; };
    errorTarget._engine = engine;
    errorTarget.addEventListener('error', throwingErrorListener);
    let reportErrorPropagated = false;
    try { engine.reportError(new Error('outer report test'), 'scheduler-test'); }
    catch { reportErrorPropagated = true; }
    errorTarget.removeEventListener('error', throwingErrorListener);
    errorTarget._engine = originalOwnerEngine;
    const unprintableError = Object.defineProperty({}, 'message', { get() { throw null; } });
    let errorFormattingPropagated = false;
    try { engine.reportError(unprintableError, 'scheduler-format-test'); }
    catch { errorFormattingPropagated = true; }
    const ticks = [];
    engine.tick = timestamp => ticks.push(timestamp);
    const timerId = engine.scheduleTimeout(() => {}, 10);
    const timerHandle = engine.timers.get(timerId).handle;
    if (engine.timers.get(timerId).kind !== 'timeout') throw new Error('timeout record kind missing');
    const timeoutCallback = timeouts.get(timerHandle);
    timeouts.delete(timerHandle);
    timeoutCallback();
    const timeoutCompleted = !engine.timers.has(timerId);

    let staleTimeoutFired = false;
    const pendingTimeoutId = engine.scheduleTimeout(() => { staleTimeoutFired = true; }, 100);
    const pendingTimeoutHandle = engine.timers.get(pendingTimeoutId).handle;
    const staleTimeoutCallback = timeouts.get(pendingTimeoutHandle);
    let staleIntervalFired = false;
    const intervalId = engine.scheduleInterval(() => { staleIntervalFired = true; }, 10);
    const intervalHandle = engine.timers.get(intervalId).handle;
    if (engine.timers.get(intervalId).kind !== 'interval') throw new Error('interval record kind missing');
    const staleIntervalCallback = intervals.get(intervalHandle);
    engine.scheduleRaf(() => {});
    engine.ensureLoop();
    const takeFrame = () => {
      const entry = frames.entries().next().value;
      if (!entry) throw new Error('scheduler did not queue the expected frame');
      return entry;
    };
    const [firstFrameHandle, firstFrame] = takeFrame();
    frames.delete(firstFrameHandle);
    firstFrame(123);
    const [queuedFrameHandle, queuedFrame] = takeFrame();

    const pendingTimeoutAfterFrameId = engine.scheduleTimeout(() => {}, 100);
    const pendingTimeoutAfterFrameHandle = engine.timers.get(pendingTimeoutAfterFrameId).handle;
    const timeoutAfterFrame = timeouts.get(pendingTimeoutAfterFrameHandle);
    engine.destroy();
    queuedFrame?.(456);
    staleTimeoutCallback?.();
    staleIntervalCallback?.();
    timeoutAfterFrame?.();

    return {
      now: scheduler.now(),
      errorEventCalls,
      reportErrorPropagated,
      errorFormattingPropagated,
      ticks,
      timeoutCompleted,
      clearedFrame: cancelledFrames.includes(queuedFrameHandle),
      clearedTimeout: cancelledTimeouts.includes(pendingTimeoutAfterFrameHandle),
      clearedInterval: cancelledIntervals.includes(intervalHandle),
      noPendingHandles: frames.size === 0 && timeouts.size === 0 && intervals.size === 0,
      noPendingCallbacks: engine.rafCallbacks.size === 0 && engine.timers.size === 0,
      stoppedAfterDestroy: ticks.length === 1 && ticks[0] === 123,
      staleTimeoutFired,
      staleIntervalFired,
    };
  });

  assert.equal(result.now, 17);
  assert.equal(result.errorEventCalls, 1, 'an error listener failure must not recursively redispatch error events');
  assert.equal(result.reportErrorPropagated, false, 'reportError must contain failures while dispatching its error event');
  assert.equal(result.errorFormattingPropagated, false, 'error formatting must not throw through the frame scheduler');
  assert.deepEqual(result.ticks, [123]);
  assert.equal(result.timeoutCompleted, true);
  assert.equal(result.clearedFrame, true);
  assert.equal(result.clearedTimeout, true);
  assert.equal(result.clearedInterval, true);
  assert.equal(result.noPendingHandles, true);
  assert.equal(result.noPendingCallbacks, true);
  assert.equal(result.stoppedAfterDestroy, true);
  assert.equal(result.staleTimeoutFired, false);
  assert.equal(result.staleIntervalFired, false);
  console.log('Scheduler backend lifecycle checks passed');
} finally {
  await browser.close();
}
