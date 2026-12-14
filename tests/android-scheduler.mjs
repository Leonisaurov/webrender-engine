import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundled = await build({
  entryPoints: ['android/engine/scheduler.ts'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString('base64')}`;
const { createAndroidScheduler } = await import(moduleUrl);

const requestedFrames = [];
const cancelledFrames = [];
const scheduledTimers = [];
const cancelledTimers = [];
const scheduler = createAndroidScheduler({
  requestFrame: id => requestedFrames.push(id),
  cancelFrame: id => cancelledFrames.push(id),
  scheduleTimer: (id, delayMs, repeat) => scheduledTimers.push({ id, delayMs, repeat }),
  cancelTimer: id => cancelledTimers.push(id),
}, () => 1234);

let frameTime = 0;
const frame = scheduler.backend.requestFrame(timestamp => { frameTime = timestamp; });
assert.equal(requestedFrames[0], frame);
assert.equal(scheduler.dispatchFrame(Number(frame), 1250), true);
assert.equal(frameTime, 1250);
assert.equal(scheduler.dispatchFrame(Number(frame), 1300), false, 'frame callbacks are delivered once');

const throwingFrame = scheduler.backend.requestFrame(() => { throw null; });
assert.throws(() => scheduler.dispatchFrame(Number(throwingFrame), 1275), error => {
  assert.match(error.message, /Android frame callback \d+ threw object: null at /);
  assert.doesNotMatch(error.message, /requested at <unknown call site>/);
  return true;
}, 'frame failures retain their original scheduling call site even when the callback throws null');

const throwingTimer = scheduler.backend.setTimeout(() => { throw null; }, 10);
assert.throws(() => scheduler.dispatchTimer(Number(throwingTimer)), error => {
  assert.match(error.message, /Android timer callback \d+ threw object: null at /);
  return true;
}, 'timer failures retain the thrown value and scheduling call site');

const failedRequests = [];
const rejectingScheduler = createAndroidScheduler({
  requestFrame: id => { failedRequests.push(id); throw null; },
  cancelFrame() {},
  scheduleTimer() {},
  cancelTimer() {},
});
assert.throws(() => rejectingScheduler.backend.requestFrame(() => {}), error => {
  assert.match(error.message, /Android native frame scheduling callback \d+ threw object: null at /);
  return true;
}, 'native frame scheduling failures retain the native-call phase and thrown value');
assert.equal(rejectingScheduler.dispatchFrame(failedRequests[0], 1300), false,
  'a failed native frame request removes its callback from the pending queue');

const cancelledFrame = scheduler.backend.requestFrame(() => assert.fail('cancelled frame must not fire'));
scheduler.backend.cancelFrame(cancelledFrame);
assert.deepEqual(cancelledFrames, [cancelledFrame]);
assert.equal(scheduler.dispatchFrame(Number(cancelledFrame), 1400), false);

let timeoutCount = 0;
const timeout = scheduler.backend.setTimeout(() => timeoutCount++, -5);
assert.equal(scheduledTimers.at(-1).delayMs, 1, 'timeouts have a positive bounded delay');
assert.equal(scheduler.dispatchTimer(Number(timeout)), true);
assert.equal(scheduler.dispatchTimer(Number(timeout)), false, 'timeouts are one-shot');
assert.equal(timeoutCount, 1);

let intervalCount = 0;
const interval = scheduler.backend.setInterval(() => intervalCount++, 0);
assert.equal(scheduledTimers.at(-1).delayMs, 4, 'intervals are clamped to a safe minimum cadence');
assert.equal(scheduler.dispatchTimer(Number(interval)), true);
assert.equal(scheduler.dispatchTimer(Number(interval)), true);
assert.equal(intervalCount, 2);
scheduler.backend.clearInterval(interval);
assert.deepEqual(cancelledTimers, [interval]);
assert.equal(scheduler.dispatchTimer(Number(interval)), false);

let disposedTimeout = false;
scheduler.backend.setTimeout(() => { disposedTimeout = true; }, 10);
scheduler.dispose();
assert.equal(scheduler.dispatchTimer(scheduledTimers.at(-1).id), false);
assert.equal(disposedTimeout, false);
assert.equal(scheduler.backend.now(), 1234);
console.log('Android frame and timer scheduler lifecycle checks passed');
