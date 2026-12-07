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
  vm.executePendingJobs = (maxJobsToExecute) => {
    maxJobsPerCall.push(maxJobsToExecute);
    const result = nextResultOverride ?? originalExecutePendingJobs(maxJobsToExecute);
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

  console.log('QuickJS pending jobs: Promise order, one-job pump limit, and error disposal passed');
} finally {
  try { ctx?.dispose(); } finally { vm?.dispose(); }
  rmSync(scratch, { recursive: true, force: true });
}
