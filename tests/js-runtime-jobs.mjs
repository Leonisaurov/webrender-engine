import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import releaseSync from '@jitl/quickjs-wasmfile-release-sync';
import {
  DisposableResult,
  newQuickJSWASMModuleFromVariant,
  newVariant,
} from 'quickjs-emscripten-core';

const scratch = mkdtempSync(join(tmpdir(), 'aurora-js-jobs-'));
const bundledRuntime = join(scratch, 'runtime.mjs');
const bundledScheduler = join(scratch, 'scheduler.mjs');
let vm;
let ctx;

try {
  await build({
    entryPoints: ['src/engine/js/runtime.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node24'],
    outfile: bundledRuntime,
    logLevel: 'silent',
  });
  await build({
    entryPoints: ['src/engine/scheduler.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node24'],
    outfile: bundledScheduler,
    logLevel: 'silent',
  });
  const { PlatformMicrotaskQueue } = await import(pathToFileURL(bundledScheduler).href);
  const schedulerOrder = [];
  const queue = new PlatformMicrotaskQueue({ maxCallbacksPerDrain: 3, maxDrainMs: 1000 });
  for (let index = 1; index <= 4; index++) queue.enqueue(() => schedulerOrder.push(`job${index}`));
  setTimeout(() => schedulerOrder.push('timer'), 0);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(schedulerOrder.join(','), 'job1,job2,job3,timer,job4',
    'the shared FIFO queue yields to a timer after its per-drain callback budget');
  queue.dispose();

  const discardedQueue = new PlatformMicrotaskQueue();
  const owner = {};
  let ownerCallbackRan = false;
  let ownerCallbackDiscarded = false;
  let staleCallbackRan = false;
  let staleCallbackDiscarded = false;
  discardedQueue.enqueue(() => { ownerCallbackRan = true; }, {
    owner,
    onDiscard: () => { ownerCallbackDiscarded = true; },
  });
  discardedQueue.cancelOwner(owner);
  discardedQueue.enqueue(() => { staleCallbackRan = true; }, {
    onDiscard: () => { staleCallbackDiscarded = true; },
  });
  discardedQueue.advanceGeneration();
  await Promise.resolve();
  assert.equal(ownerCallbackRan, false, 'cancelOwner prevents a disposed runtime callback from entering its VM');
  assert.equal(ownerCallbackDiscarded, true, 'cancelOwner releases retained callback state immediately');
  assert.equal(staleCallbackRan, false, 'document generation changes discard stale work');
  assert.equal(staleCallbackDiscarded, true, 'document generation changes release stale callback state');
  discardedQueue.dispose();

  const wakeupQueue = new PlatformMicrotaskQueue({ maxCallbacksPerDrain: 1, maxDrainMs: 1000 });
  const wakeupOrder = [];
  wakeupQueue.enqueue(() => wakeupOrder.push('first'));
  wakeupQueue.enqueue(() => wakeupOrder.push('stale-second'));
  await Promise.resolve();
  assert.equal(wakeupOrder.join(','), 'first', 'the first bounded batch schedules a later drain');
  wakeupQueue.advanceGeneration();
  wakeupQueue.enqueue(() => wakeupOrder.push('new-generation'));
  setTimeout(() => wakeupOrder.push('timer'), 0);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(wakeupOrder.join(','), 'first,new-generation,timer',
    'an invalidated yield timer cannot delay or consume a new generation batch');
  wakeupQueue.dispose();

  const { ScriptRuntime } = await import(pathToFileURL(bundledRuntime).href);
  const wasmPath = resolve('node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm');
  const variant = newVariant(releaseSync, {
    emscriptenModule: {
      locateFile: (path) => path.endsWith('.wasm') ? wasmPath : path,
    },
  });
  const quickJs = await newQuickJSWASMModuleFromVariant(variant);
  vm = quickJs.newRuntime();
  ctx = vm.newContext();

  const errors = [];
  const runtime = Object.create(ScriptRuntime.prototype);
  const asyncQueue = new PlatformMicrotaskQueue({ maxCallbacksPerDrain: 8, maxDrainMs: 1000 });
  Object.assign(runtime, {
    vm,
    ctx,
    taskBudgetMs: 2000,
    taskStartTime: performance.now(),
    engine: {
      enqueuePlatformMicrotask(callback, owner, onDiscard) {
        return asyncQueue.enqueue(callback, { owner, onDiscard });
      },
      cancelPlatformMicrotasks(owner) { asyncQueue.cancelOwner(owner); },
    },
    disposed: false,
    promisePumpQueued: false,
    promisePumpTicket: 0,
    moduleEvaluationCancels: new Set(),
    pendingMicrotaskHandles: new Map(),
    fetchRequests: new Map(),
    timerEngineIds: new Map(),
    dialogCloseEventTimerIds: new Set(),
    timerHandles: new Map(),
    timerArgs: new Map(),
    windowListeners: new Map(),
    mediaQueryLists: new Set(),
    listenerHandles: new Map(),
    inlineEventHandlerHandles: new Map(),
    inlineEventHandlerBytes: 0,
    mutationObserverHandles: new Map(),
    nodeWrappers: new Map(),
    nodeByUid: new Map(),
    activeListenerCount: 0,
    listenerEquals: null,
    legacyEventFactory: null,
    mediaQueryEventFactory: null,
    mutationRecordFactory: null,
    domProxyFactories: null,
    microtaskSeq: 1,
    onError(error, source) { errors.push({ error, source }); },
  });
  runtime.installQueueMicrotask(ctx);

  const waitForRuntimeIdle = async (timeoutMs = 5000) => {
    const deadline = performance.now() + timeoutMs;
    while ((vm.hasPendingJob() || runtime.promisePumpQueued || asyncQueue.pendingCount > 0) && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    assert.equal(vm.hasPendingJob(), false, 'QuickJS pending jobs drain before timeout');
    assert.equal(runtime.promisePumpQueued, false, 'no QuickJS checkpoint remains queued');
    assert.equal(asyncQueue.pendingCount, 0, 'no Engine callbacks remain queued');
  };

  const originalExecutePendingJobs = vm.executePendingJobs.bind(vm);
  const maxJobsPerCall = [];
  let disposedJobResults = 0;
  let nextResultOverride = null;
  let asyncPumpOrder = null;
  vm.executePendingJobs = (maxJobsToExecute) => {
    maxJobsPerCall.push(maxJobsToExecute);
    const result = nextResultOverride ?? originalExecutePendingJobs(maxJobsToExecute);
    if (asyncPumpOrder) asyncPumpOrder.push('quickjs-pump');
    nextResultOverride = null;
    const dispose = result.dispose.bind(result);
    result.dispose = () => {
      disposedJobResults++;
      dispose();
    };
    return result;
  };

  assert.equal(runtime.evalScript(`
    globalThis.jobOrder = ['script'];
    Promise.resolve().then(() => jobOrder.push('promise'));
    queueMicrotask(() => jobOrder.push('microtask'));
    jobOrder.push('sync-end');
    'eval-result';
  `, 'promise-job.js'), 'eval-result');
  await waitForRuntimeIdle();
  assert.equal(runtime.evalScript('JSON.stringify(jobOrder)', 'promise-order.js'),
    '["script","sync-end","promise","microtask"]',
    'Promise.then queued before queueMicrotask preserves the QuickJS FIFO after script completion');

  runtime.evalScript(`
    globalThis.reverseJobOrder = [];
    queueMicrotask(() => reverseJobOrder.push('microtask'));
    Promise.resolve().then(() => reverseJobOrder.push('promise'));
  `, 'reverse-promise-job.js');
  await waitForRuntimeIdle();
  assert.equal(runtime.evalScript('JSON.stringify(reverseJobOrder)', 'reverse-promise-order.js'),
    '["microtask","promise"]', 'queueMicrotask queued before Promise.then preserves the QuickJS FIFO');

  runtime.evalScript(`
    const originalResolve = Promise.resolve;
    const originalThen = Promise.prototype.then;
    Promise.resolve = () => { throw new Error('patched resolve used'); };
    Promise.prototype.then = () => { throw new Error('patched then used'); };
    globalThis.patchedIntrinsicProbe = null;
    queueMicrotask(function(...args) { patchedIntrinsicProbe = args.length; });
    Promise.resolve = originalResolve;
    Promise.prototype.then = originalThen;
  `, 'patched-promise-intrinsics.js');
  await waitForRuntimeIdle();
  assert.equal(runtime.evalScript('patchedIntrinsicProbe', 'patched-promise-result.js'), 0,
    'queueMicrotask captures native Promise intrinsics and calls the callback with no arguments');

  const longChainLength = 2000;
  assert.equal(runtime.evalScript(`
    globalThis.jobsCompleted = 0;
    let chain = Promise.resolve();
    for (let index = 0; index < ${longChainLength}; index++) {
      chain = chain.then(() => { jobsCompleted++; });
    }
    globalThis.chainSetupComplete = true;
  `, 'long-promise-chain.js'), true);
  let fairnessPumpCount = null;
  setTimeout(() => { fairnessPumpCount = maxJobsPerCall.length; }, 0);
  await waitForRuntimeIdle();
  const longChainCount = runtime.evalScript('jobsCompleted', 'long-promise-chain-count.js');
  assert.equal(longChainCount, longChainLength,
    'a long Promise chain drains across repeated asynchronous one-job checkpoints');
  assert.ok(maxJobsPerCall.length >= longChainLength, 'the long chain required multiple job pumps');
  assert.ok(maxJobsPerCall.every((limit) => limit === 1), 'each pump executes at most one QuickJS job');
  assert.equal(disposedJobResults, maxJobsPerCall.length, 'every pending-job result is disposed');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(fairnessPumpCount > 0 && fairnessPumpCount < maxJobsPerCall.length,
    'timer zero runs between bounded QuickJS checkpoints before the Promise chain completes');

  const asyncQueueOrder = [];
  const checkpointQueue = new PlatformMicrotaskQueue({ maxCallbacksPerDrain: 1, maxDrainMs: 1000 });
  runtime.engine = {
    enqueuePlatformMicrotask(callback, owner, onDiscard) {
      return checkpointQueue.enqueue(callback, { owner, onDiscard });
    },
    cancelPlatformMicrotasks(owner) { checkpointQueue.cancelOwner(owner); },
  };
  const pendingPromiseJobs = ctx.evalCode(`
    globalThis.asyncJobOrder = [];
    Promise.resolve().then(() => { asyncJobOrder.push('one'); })
      .then(() => { asyncJobOrder.push('two'); });
  `, 'async-promise-jobs.js');
  const pendingPromiseResult = ctx.unwrapResult(pendingPromiseJobs);
  pendingPromiseResult.dispose();
  const asyncJobsBefore = maxJobsPerCall.length;
  asyncPumpOrder = asyncQueueOrder;
  checkpointQueue.enqueue(() => asyncQueueOrder.push('engine-microtask'));
  runtime.enqueueAsyncPromiseJobPump(ctx);
  setTimeout(() => asyncQueueOrder.push('timer'), 0);
  await new Promise(resolve => setTimeout(resolve, 30));
  asyncPumpOrder = null;
  assert.equal(runtime.evalScript('JSON.stringify(asyncJobOrder)', 'async-promise-order.js'), '["one","two"]',
    'host-settled QuickJS Promise jobs still run in order');
  assert.ok(maxJobsPerCall.length - asyncJobsBefore >= 2, 'async Promise chains use repeated bounded job pumps');
  assert.ok(maxJobsPerCall.slice(asyncJobsBefore).every((limit) => limit === 1),
    'each asynchronous QuickJS checkpoint executes at most one job');
  assert.ok(asyncQueueOrder.indexOf('timer') >= 0 &&
    asyncQueueOrder.indexOf('timer') < asyncQueueOrder.indexOf('quickjs-pump'),
  'the Engine queue yields to a timer between asynchronous QuickJS Promise checkpoints');
  checkpointQueue.dispose();
  runtime.engine = {
    enqueuePlatformMicrotask(callback, owner, onDiscard) {
      return asyncQueue.enqueue(callback, { owner, onDiscard });
    },
    cancelPlatformMicrotasks(owner) { asyncQueue.cancelOwner(owner); },
  };
  await waitForRuntimeIdle();

  runtime.evalScript('queueMicrotask(() => { throw new Error("queued microtask failure"); })', 'microtask-error.js');
  await waitForRuntimeIdle();
  assert.match(errors.at(-1)?.error?.message ?? '', /queued microtask failure/,
    'queueMicrotask reports callback errors without creating a rejected Promise');
  assert.equal(errors.at(-1)?.source, 'queueMicrotask');

  const errorHandle = Object.assign(ctx.newError('pending job failure'), { context: ctx });
  const failingResult = DisposableResult.fail(errorHandle, (error) => ctx.unwrapResult(error));
  let failureResultDisposed = false;
  const disposeFailure = failingResult.dispose.bind(failingResult);
  failingResult.dispose = () => {
    failureResultDisposed = true;
    disposeFailure();
  };
  nextResultOverride = failingResult;
  const errorsBeforeJobFailure = errors.length;
  const pendingFailureJob = ctx.evalCode('Promise.resolve().then(() => {})', 'job-error.js');
  const pendingFailureValue = ctx.unwrapResult(pendingFailureJob);
  pendingFailureValue.dispose();
  runtime.enqueueAsyncPromiseJobPump(ctx);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(errors.length, errorsBeforeJobFailure + 1, 'a pending-job failure is reported to the host');
  assert.match(String(errors.at(-1).error?.message ?? errors.at(-1).error), /pending job failure/);
  assert.equal(errors.at(-1).source, 'promise');
  assert.equal(failureResultDisposed, true, 'a failing pending-job result is disposed in finally');
  assert.equal(errorHandle.alive, false, 'disposing the failing result releases its QuickJS error handle');

  let disposedCallbackRan = false;
  const disposalMarker = ctx.newFunction('__markDisposedMicrotask', () => {
    disposedCallbackRan = true;
    return ctx.undefined;
  });
  ctx.setProp(ctx.global, '__markDisposedMicrotask', disposalMarker);
  disposalMarker.dispose();
  runtime.evalScript('queueMicrotask(() => __markDisposedMicrotask())', 'dispose-microtask.js');
  const pendingMicrotaskHandle = [...runtime.pendingMicrotaskHandles.values()][0];
  assert.equal(pendingMicrotaskHandle?.alive, true, 'pending queueMicrotask retains its callback handle');
  runtime.dispose();
  ctx = null;
  vm = null;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(disposedCallbackRan, false, 'dispose cancels the queued QuickJS checkpoint');
  assert.equal(runtime.pendingMicrotaskHandles.size, 0, 'dispose clears pending queueMicrotask references');
  assert.equal(pendingMicrotaskHandle?.alive, false, 'dispose releases the retained callback handle');
  asyncQueue.dispose();

  console.log('Platform microtask queue: FIFO, drain fairness, owner cancellation, and generation cleanup passed');
  console.log('QuickJS Promise/queueMicrotask jobs: FIFO both ways, captured intrinsics, one-job checkpoints, fairness, errors, and cleanup passed');
} finally {
  try { ctx?.dispose(); } finally { vm?.dispose(); }
  rmSync(scratch, { recursive: true, force: true });
}
