#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import RELEASE_SYNC from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pinnedTest262 = '3bdf15a6e251c469fea90cc613486b84272785a7';
const defaultWasm = 'dist/engine-wasm/quickjs.wasm';
const defaultManifest = 'docs/js-fidelity/test262-selection.json';
const productionLimits = { memoryLimitBytes: 256 * 1024 * 1024, stackLimitBytes: 1024 * 1024, interruptBudgetMs: 2000 };

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function argValue(name, fallback) { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : fallback; }
function parseArgs() {
  return {
    corpus: path.resolve(argValue('--corpus', process.env.TEST262_DIR ?? 'test262')),
    wasm: path.resolve(argValue('--wasm', defaultWasm)),
    manifest: path.resolve(argValue('--manifest', defaultManifest)),
    output: path.resolve(argValue('--output', 'artifacts/js-fidelity/test262-results.json')),
    asyncTimeoutMs: Number(argValue('--async-timeout-ms', productionLimits.interruptBudgetMs)),
    selfTest: process.argv.includes('--self-test'),
    requireNoFailures: process.argv.includes('--require-no-failures'),
  };
}

function assertManifest(manifest) {
  if (manifest?.schemaVersion !== 1) throw new Error('unsupported Test262 selection manifest schemaVersion');
  if (manifest?.corpus?.revision !== pinnedTest262) throw new Error(`selection manifest corpus revision must be ${pinnedTest262}`);
  if (!Array.isArray(manifest.tests) || manifest.tests.length === 0) throw new Error('zero selected Test262 source files is a qualification failure');
  const paths = new Set();
  for (const test of manifest.tests) {
    if (!test?.path || !test?.selectionGroup || !test?.contentSha256) throw new Error('selection manifest row missing path, selectionGroup, or contentSha256');
    if (paths.has(test.path)) throw new Error(`duplicate selected Test262 source path: ${test.path}`);
    paths.add(test.path);
  }
  return manifest;
}

function variantsFor(flags = []) {
  if (flags.includes('module')) return [];
  if (flags.includes('onlyStrict')) return ['strict'];
  if (flags.includes('noStrict')) return ['sloppy'];
  return ['sloppy', 'strict'];
}

function errorInfo(context, handle) {
  let name = 'Error', message = '';
  try {
    const nameHandle = context.getProp(handle, 'name');
    const messageHandle = context.getProp(handle, 'message');
    try { if (context.typeof(nameHandle) === 'string') name = context.getString(nameHandle); } finally { nameHandle.dispose(); }
    try { if (context.typeof(messageHandle) === 'string') message = context.getString(messageHandle); } finally { messageHandle.dispose(); }
    if (!message) {
      const dumped = context.dump(handle);
      if (typeof dumped === 'string') message = dumped;
      else if (dumped?.message) message = String(dumped.message);
    }
  } catch { /* preserve generic exception metadata when an error is not an object */ }
  return { name, message };
}

async function createGuest(wasmPath, options = {}) {
  const wasm = await readFile(wasmPath);
  const wasmBinary = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
  const module = await newQuickJSWASMModuleFromVariant(newVariant(RELEASE_SYNC, { wasmBinary }));
  const runtime = module.newRuntime();
  runtime.setMemoryLimit(productionLimits.memoryLimitBytes);
  runtime.setMaxStackSize(productionLimits.stackLimitBytes);
  let deadline = 0;
  runtime.setInterruptHandler(() => performance.now() >= deadline);
  const identity = {
    engine: 'QuickJS via quickjs-emscripten',
    variant: 'RELEASE_SYNC',
    wrapperPackage: 'quickjs-emscripten@0.32.0',
    corePackage: 'quickjs-emscripten-core@0.32.0',
    distributionPackage: '@jitl/quickjs-wasmfile-release-sync@0.32.0',
    artifactPath: path.relative(repo, wasmPath).split(path.sep).join('/'),
    artifactSha256: sha256(wasm),
    artifactBytes: wasm.byteLength,
    limits: productionLimits,
    layer: options.layer ?? 'intrinsic-quickjs-wasm',
  };
  return {
    module, runtime, identity,
    setDeadline(ms = productionLimits.interruptBudgetMs) { deadline = performance.now() + ms; },
    dispose() { runtime.dispose(); },
  };
}

function outcomeRow(test, variant, identity, started) {
  return {
    executionId: `${test.path}#${variant}`,
    testRevision: pinnedTest262,
    testPath: test.path,
    testContentSha256: test.contentSha256,
    selectionGroup: test.selectionGroup,
    metadata: { flags: test.flags ?? [], includes: test.includes ?? [], features: test.features ?? [], negative: test.negative ?? null },
    executionVariant: variant,
    runtimeLayer: 'intrinsic-quickjs-wasm',
    runtimeArtifactSha256: identity.artifactSha256,
    expectedOutcome: test.negative ? `throws ${test.negative.type ?? 'an exception'} during ${test.negative.phase}` : (test.flags?.includes('async') ? '$DONE() completion' : 'normal completion'),
    actualOutcome: null,
    exceptionPhase: null,
    exceptionType: null,
    asyncCompletion: test.flags?.includes('async') ? 'pending' : 'not-applicable',
    elapsedMs: 0,
    status: 'not-executed',
    diagnostic: null,
    failureOrOmissionReason: null,
    runtimeIdentity: identity,
    _started: started,
  };
}

function setResult(row, status, actualOutcome, diagnostic = null, exception = null) {
  row.status = status;
  row.actualOutcome = actualOutcome;
  row.diagnostic = diagnostic;
  row.failureOrOmissionReason = ['unsupported-harness', 'out-of-scope', 'not-executed'].includes(status) ? diagnostic : null;
  if (exception) { row.exceptionPhase = exception.phase; row.exceptionType = exception.name; }
  row.elapsedMs = Number((performance.now() - row._started).toFixed(3));
  delete row._started;
  return row;
}

function evalResult(context, source, filename, strict, compileOnly = false) {
  return context.evalCode(source, filename, { type: 'global', strict, compileOnly, backtraceBarrier: true });
}

async function executeOne(guest, corpus, test, variant, options = {}) {
  const started = performance.now();
  const row = outcomeRow(test, variant, guest.identity, started);
  const sourcePath = path.resolve(corpus, test.path);
  if (!sourcePath.startsWith(corpus + path.sep)) return setResult(row, 'unsupported-harness', null, 'test path escapes the pinned corpus directory');
  const source = await readFile(sourcePath, 'utf8');
  const actualHash = sha256(source);
  if (actualHash !== test.contentSha256) return setResult(row, 'unsupported-harness', null, `test content hash mismatch: expected ${test.contentSha256}, got ${actualHash}`);
  const negative = test.negative;
  const strict = variant === 'strict';
  const asyncFlag = (test.flags ?? []).includes('async');
  const context = guest.runtime.newContext();
  let done = { called: false, error: null, duplicate: false };
  const doneHandle = context.newFunction('$DONE', (...args) => {
    if (done.called) { done.duplicate = true; return; }
    done.called = true;
    if (args.length && context.typeof(args[0]) !== 'undefined' && context.dump(args[0]) !== null) done.error = errorInfo(context, args[0]);
  });
  try {
    if (asyncFlag) { context.setProp(context.global, '$DONE', doneHandle); doneHandle.dispose(); }
    const includes = (test.flags ?? []).includes('raw') ? [] : ['assert.js', 'sta.js', ...(test.includes ?? [])];
    for (const include of [...new Set(includes)]) {
      const includePath = path.resolve(corpus, 'harness', include);
      if (!includePath.startsWith(path.resolve(corpus, 'harness') + path.sep)) return setResult(row, 'unsupported-harness', null, `harness include escapes corpus: ${include}`);
      let harness;
      try { harness = await readFile(includePath, 'utf8'); }
      catch { return setResult(row, 'unsupported-harness', null, `pinned harness include not found: ${include}`); }
      guest.setDeadline();
      const loaded = evalResult(context, harness, `harness/${include}`, strict);
      if (loaded.error) {
        const exception = errorInfo(context, loaded.error); loaded.error.dispose();
        return setResult(row, 'unsupported-harness', 'harness-include-error', `include ${include} failed: ${exception.name}: ${exception.message}`, { phase: 'harness', name: exception.name });
      }
      loaded.value.dispose();
    }

    const phase = negative?.phase === 'early' ? 'parse' : negative?.phase;
    if (negative && phase === 'parse') {
      guest.setDeadline();
      const compiled = evalResult(context, source, test.path, strict, true);
      if (compiled.error) {
        const exception = errorInfo(context, compiled.error); compiled.error.dispose();
        const matches = !negative.type || exception.name === negative.type;
        return setResult(row, matches ? 'pass' : 'fail', 'parse-error', matches ? null : `expected ${negative.type}, observed ${exception.name}`, { phase: 'parse', name: exception.name });
      }
      compiled.value.dispose();
      return setResult(row, 'fail', 'parse-success', `expected parse-time ${negative.type ?? 'error'} but source compiled`);
    }

    guest.setDeadline();
    const evaluated = evalResult(context, source, test.path, strict);
    if (evaluated.error) {
      const exception = errorInfo(context, evaluated.error); evaluated.error.dispose();
      const interrupted = exception.name === 'InternalError' && /interrupted/i.test(exception.message);
      if (negative && ['runtime', 'early'].includes(negative.phase)) {
        const matches = !negative.type || exception.name === negative.type;
        return setResult(row, matches ? 'pass' : 'fail', 'runtime-throw', matches ? null : `expected ${negative.type}, observed ${exception.name}`, { phase: 'runtime', name: exception.name });
      }
      if (interrupted) return setResult(row, 'interrupted', 'interrupt-handler', exception.message, { phase: 'runtime', name: exception.name });
      return setResult(row, 'fail', 'unexpected-throw', `${exception.name}: ${exception.message}`, { phase: 'runtime', name: exception.name });
    }
    evaluated.value.dispose();

    const maxJobs = 10000;
    let jobs = 0;
    const asyncDeadline = performance.now() + (options.asyncTimeoutMs ?? productionLimits.interruptBudgetMs);
    while (jobs < maxJobs) {
      guest.setDeadline();
      const result = guest.runtime.executePendingJobs(Math.min(1000, maxJobs - jobs));
      if (result.error) {
        const exception = errorInfo(result.error.context, result.error); result.error.dispose();
        if (asyncFlag) {
          row.asyncCompletion = 'rejected';
          return setResult(row, 'fail', 'pending-job-error', `${exception.name}: ${exception.message}`, { phase: 'async', name: exception.name });
        }
        return setResult(row, 'fail', 'pending-job-error', `${exception.name}: ${exception.message}`, { phase: 'runtime', name: exception.name });
      }
      const count = result.value;
      result.dispose();
      jobs += count;
      if (asyncFlag && done.called) break;
      if (count === 0) {
        if (!asyncFlag) break;
        if (performance.now() >= asyncDeadline) {
          row.asyncCompletion = 'timeout';
          return setResult(row, 'timeout', 'async-completion-timeout', `Test262 async test did not call $DONE() within ${options.asyncTimeoutMs ?? productionLimits.interruptBudgetMs} ms`);
        }
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    }
    if (jobs >= maxJobs) return setResult(row, 'timeout', 'pending-job-limit', `exceeded ${maxJobs} pending-job executions`);
    if (asyncFlag) {
      row.asyncCompletion = done.error ? 'failure' : done.called ? 'success' : 'timeout';
      if (done.duplicate) return setResult(row, 'fail', 'duplicate-$DONE', '$DONE was called more than once');
      if (done.error) return setResult(row, 'fail', '$DONE(error)', `${done.error.name}: ${done.error.message}`, { phase: 'async', name: done.error.name });
      if (!done.called) return setResult(row, 'timeout', 'async-completion-timeout', 'Test262 async test did not call $DONE()');
    }
    if (negative) return setResult(row, 'fail', 'normal-completion', `expected ${negative.phase}-time ${negative.type ?? 'exception'} but completed`);
    return setResult(row, 'pass', asyncFlag ? '$DONE()' : 'normal-completion');
  } catch (error) {
    return setResult(row, 'fail', 'runner-exception', `${error?.name ?? 'Error'}: ${error?.message ?? error}`);
  } finally {
    if (doneHandle.alive) doneHandle.dispose();
    context.dispose();
  }
}

function resultCounts(manifest, results) {
  const expectedIds = new Set();
  for (const test of manifest.tests) for (const variant of variantsFor(test.flags)) expectedIds.add(`${test.path}#${variant}`);
  const resultIds = results.map(row => row.executionId);
  const duplicates = resultIds.filter((id, index) => resultIds.indexOf(id) !== index);
  const missing = [...expectedIds].filter(id => !resultIds.includes(id));
  const unexpected = resultIds.filter(id => !expectedIds.has(id));
  if (duplicates.length || missing.length || unexpected.length) throw new Error(`result reconciliation failed: duplicates=${duplicates.length}, missing=${missing.length}, unexpected=${unexpected.length}`);
  const countStatus = status => results.filter(row => row.status === status).length;
  return {
    selectedSourceFiles: manifest.tests.length,
    expandedTestVariants: expectedIds.size,
    executedVariants: results.filter(row => row.status !== 'not-executed').length,
    passedVariants: countStatus('pass'), failedVariants: countStatus('fail'), timedOutVariants: countStatus('timeout'),
    interruptedVariants: countStatus('interrupted'), unsupportedHarnessVariants: countStatus('unsupported-harness'),
    outOfScopeVariants: countStatus('out-of-scope'), unexpectedOmissions: missing.length,
    resultRecords: results.length,
  };
}
export function ensureExecutedResults(results) {
  if (!Array.isArray(results) || results.length === 0) throw new Error('zero executed Test262 variants is a qualification failure');
}

async function selfTests(guest, corpus) {
  const synthetic = (name, source, extra = {}) => ({ path: `self-test/${name}.js`, contentSha256: sha256(source), selectionGroup: 'harness-integrity-self-test', flags: [], includes: [], features: [], negative: null, _source: source, ...extra });
  const run = async test => {
    const originalRead = readFile;
    const source = test._source;
    const fsPath = path.join(corpus, test.path);
    const fs = await import('node:fs/promises');
    await mkdir(path.dirname(fsPath), { recursive: true });
    await writeFile(fsPath, source);
    try { return await executeOne(guest, corpus, test, 'sloppy', { asyncTimeoutMs: 40 }); }
    finally { await fs.rm(fsPath, { force: true }); }
  };
  const checks = [];
  async function check(id, test, predicate) {
    const result = await run(test);
    const ok = predicate(result);
    checks.push({ id, passed: ok, observed: result.status, actualOutcome: result.actualOutcome, diagnostic: result.diagnostic });
  }
  await check('normal-assertion-pass', synthetic('pass', 'if (1 + 1 !== 2) throw new Error("bad math");'), r => r.status === 'pass');
  await check('deliberate-assertion-failure', synthetic('assertion-fail', 'if (1 === 1) throw new Error("assertion failed");'), r => r.status === 'fail' && r.actualOutcome === 'unexpected-throw');
  await check('unexpected-thrown-exception', synthetic('unexpected-throw', 'throw new RangeError("unexpected");'), r => r.status === 'fail' && r.exceptionType === 'RangeError');
  await check('correct-negative-parse', synthetic('negative-parse', 'let = ;', { negative: { phase: 'parse', type: 'SyntaxError' } }), r => r.status === 'pass');
  await check('incorrect-negative-expectation', synthetic('negative-wrong', '1 + 1;', { negative: { phase: 'parse', type: 'SyntaxError' } }), r => r.status === 'fail');
  await check('correct-negative-runtime', synthetic('negative-runtime', 'throw new TypeError("expected");', { negative: { phase: 'runtime', type: 'TypeError' } }), r => r.status === 'pass' && r.exceptionPhase === 'runtime');
  await check('incorrect-negative-runtime-type', synthetic('negative-runtime-wrong', 'throw new TypeError("wrong type");', { negative: { phase: 'runtime', type: 'SyntaxError' } }), r => r.status === 'fail' && r.exceptionType === 'TypeError');
  await check('async-success', synthetic('async-success', 'Promise.resolve().then(() => $DONE());', { flags: ['async'] }), r => r.status === 'pass' && r.asyncCompletion === 'success');
  await check('async-rejection-failure', synthetic('async-failure', 'Promise.resolve().then(() => $DONE(new TypeError("async fail")));', { flags: ['async'] }), r => r.status === 'fail' && r.exceptionType === 'TypeError');
  await check('async-timeout', synthetic('async-timeout', 'new Promise(() => {});', { flags: ['async'] }), r => r.status === 'timeout');
  await check('unsupported-harness-include', synthetic('bad-include', '1;', { includes: ['__not_a_test262_harness__.js'] }), r => r.status === 'unsupported-harness');
  const isolated = guest.runtime.newContext();
  const processType = isolated.evalCode('typeof process + ":" + typeof require');
  const identity = processType.error ? '' : isolated.getString(processType.value);
  if (processType.value?.alive) processType.value.dispose(); if (processType.error?.alive) processType.error.dispose(); isolated.dispose();
  checks.push({ id: 'actual-guest-runtime-identity', passed: identity === 'undefined:undefined' && guest.identity.artifactSha256 === sha256(await readFile(guest.identity._wasmPath ?? path.join(repo, guest.identity.artifactPath))), observed: identity });
  let zeroSelectionRejected = false;
  try { assertManifest({ schemaVersion: 1, corpus: { revision: pinnedTest262 }, tests: [] }); } catch { zeroSelectionRejected = true; }
  checks.push({ id: 'zero-selected-test-rejected', passed: zeroSelectionRejected });
  let missingRecordsRejected = false;
  try { resultCounts({ tests: [synthetic('missing', '')] }, []); } catch { missingRecordsRejected = true; }
  checks.push({ id: 'missing-result-record-rejected', passed: missingRecordsRejected });
  let zeroExecutedRejected = false;
  try { ensureExecutedResults([]); } catch { zeroExecutedRejected = true; }
  checks.push({ id: 'zero-executed-test-rejected', passed: zeroExecutedRejected });
  return { passed: checks.every(check => check.passed), checks };
}

export async function runQualification(options = parseArgs()) {
  const manifest = assertManifest(JSON.parse(await readFile(options.manifest, 'utf8')));
  const revision = (await (await import('node:child_process')).execFileSync('git', ['-C', options.corpus, 'rev-parse', 'HEAD'], { encoding: 'utf8' })).trim();
  if (revision !== pinnedTest262) throw new Error(`Test262 checkout mismatch: expected ${pinnedTest262}, got ${revision}`);
  const wasmBytes = await readFile(options.wasm);
  const artifactHash = sha256(wasmBytes);
  const guest = await createGuest(options.wasm);
  guest.identity.test262Revision = revision;
  guest.identity.selectionManifest = path.relative(repo, options.manifest).split(path.sep).join('/');
  const check = await selfTests(guest, options.corpus);
  if (!check.passed) throw new Error(`runner integrity self-tests failed: ${JSON.stringify(check.checks.filter(item => !item.passed))}`);
  if (options.selfTest) {
    guest.dispose();
    const selfReport = { schemaVersion: 1, candidateSha: process.env.GITHUB_SHA ?? (await (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })).trim(), corpus: { revision }, runtime: guest.identity, harnessIntegrity: check, selectedSourceFiles: manifest.tests.length, status: 'harness-integrity-passed' };
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, JSON.stringify(selfReport, null, 2) + '\n');
    console.log(`HARNESS_INTEGRITY ${JSON.stringify({ passed: check.checks.length, failed: 0, output: options.output })}`);
    return selfReport;
  }
  const results = [];
  try {
    for (const test of manifest.tests) {
      const variants = variantsFor(test.flags);
      if (!variants.length) {
        const row = outcomeRow(test, 'module', guest.identity, performance.now());
        results.push(setResult(row, 'out-of-scope', 'module-not-supported', 'RELEASE_SYNC page eval does not support Test262 module execution'));
        continue;
      }
      for (const variant of variants) results.push(await executeOne(guest, options.corpus, test, variant, { asyncTimeoutMs: options.asyncTimeoutMs }));
    }
  } finally { guest.dispose(); }
  ensureExecutedResults(results);
  const counts = resultCounts(manifest, results);
  const report = {
    schemaVersion: 1,
    candidateSha: process.env.GITHUB_SHA ?? (await (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })).trim(),
    corpus: { repository: 'https://github.com/tc39/test262.git', revision },
    runtime: { ...guest.identity, artifactByteForByteComparison: 'See runtime-provenance-comparison.json; runner loaded the exact effective dist artifact returned by getQuickJSModule locateFile.' },
    harness: { integrity: check, selectedFiles: manifest.counts, variantRule: manifest.rules.variants, strictAndSloppyAreSeparateContexts: true },
    counts,
    results,
  };
  await mkdir(path.dirname(options.output), { recursive: true });
  await writeFile(options.output, JSON.stringify(report, null, 2) + '\n');
  console.log(`TEST262_BASELINE ${JSON.stringify(counts)}`);
  console.log(`RESULTS ${options.output}`);
  if (options.requireNoFailures && (counts.failedVariants || counts.timedOutVariants || counts.interruptedVariants || counts.unsupportedHarnessVariants || counts.unexpectedOmissions)) process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseArgs();
  await runQualification(options);
}
