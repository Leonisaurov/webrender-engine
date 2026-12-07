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
  Object.assign(runtime, {
    vm,
    ctx,
    taskBudgetMs: 2000,
    taskStartTime: performance.now(),
    onError(error, source) { errors.push({ error, source }); },
  });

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
    jobOrder.push('sync-end');
    'eval-result';
  `, 'promise-job.js'), 'eval-result');
  assert.equal(runtime.evalScript('JSON.stringify(jobOrder)', 'promise-order.js'),
    '["script","sync-end","promise"]', 'Promise jobs run after the script finishes');

  const longChainLength = 2000;
  assert.equal(runtime.evalScript(`
    globalThis.jobsCompleted = 0;
    let chain = Promise.resolve();
    for (let index = 0; index < ${longChainLength}; index++) {
      chain = chain.then(() => { jobsCompleted++; });
    }
    globalThis.chainSetupComplete = true;
  `, 'long-promise-chain.js'), true);
  const longChainCount = runtime.evalScript('jobsCompleted', 'long-promise-chain-count.js');
  assert.equal(longChainCount, longChainLength,
    'a long Promise chain drains across repeated one-job pumps');
  assert.ok(maxJobsPerCall.length >= longChainLength, 'the long chain required multiple job pumps');
  assert.ok(maxJobsPerCall.every((limit) => limit === 1), 'each pump executes at most one QuickJS job');
  assert.equal(disposedJobResults, maxJobsPerCall.length, 'every pending-job result is disposed');

  const asyncQueue = new PlatformMicrotaskQueue({ maxCallbacksPerDrain: 1, maxDrainMs: 1000 });
  const asyncQueueOrder = [];
  runtime.engine = {
    enqueuePlatformMicrotask(callback, owner, onDiscard) {
      return asyncQueue.enqueue(callback, { owner, onDiscard });
    },
    cancelPlatformMicrotasks(owner) { asyncQueue.cancelOwner(owner); },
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
  asyncQueue.enqueue(() => asyncQueueOrder.push('engine-microtask'));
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
  asyncQueue.dispose();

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
  assert.equal(runtime.evalScript('globalThis.jobErrorProbe = true', 'job-error.js'), undefined);
  assert.equal(errors.length, errorsBeforeJobFailure + 1, 'a pending-job failure is reported to the host');
  assert.match(String(errors.at(-1).error?.message ?? errors.at(-1).error), /pending job failure/);
  assert.equal(errors.at(-1).source, 'job-error.js');
  assert.equal(failureResultDisposed, true, 'a failing pending-job result is disposed in finally');
  assert.equal(errorHandle.alive, false, 'disposing the failing result releases its QuickJS error handle');

  console.log('Platform microtask queue: FIFO, drain fairness, owner cancellation, and generation cleanup passed');
  console.log('QuickJS pending jobs: Promise order, one-job pump limit, and error disposal passed');
} finally {
  try { ctx?.dispose(); } finally { vm?.dispose(); }
  rmSync(scratch, { recursive: true, force: true });
}
