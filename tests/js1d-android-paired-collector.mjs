import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const collector = new URL('../scripts/collect-js1d-android-paired-benchmark.py', import.meta.url).pathname;
const makeDir = () => mkdtempSync(join(tmpdir(), 'aurora-js1d-pair-'));
const collect = directory => {
  let status = 0;
  try {
    execFileSync('python3', [collector, directory, 'http://127.0.0.1:1/fixture'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    status = error.status ?? 1;
  }
  return { status, evidence: JSON.parse(readFileSync(join(directory, 'js1d-android-paired-benchmark.json'), 'utf8')) };
};

const failureDir = makeDir();
try {
  const failure = { route: 'shared', blockId: 'block-1', failure: 'batch callback interrupted',
    progress: 'JS1D_PROGRESS:mode=uninstrumented:batch=8/21:samples=[1.1,1.2]',
    runtime: '{"pendingQuickJsJobs":{"pageGuestPending":false},"pageErrors":[]}' };
  writeFileSync(join(failureDir, 'js1d-pair-1.log'), `JS1D_PAIRED_NATIVE_FAILURE ${JSON.stringify(failure)}\n`);
  const result = collect(failureDir);
  assert.equal(result.status, 1);
  assert.equal(result.evidence.qualification.complete, false);
  assert.equal(result.evidence.blocks[0].status, 'failed');
  assert.match(result.evidence.blocks[0].failure.progress, /samples=\[1.1,1.2\]/);
  assert.equal(result.evidence.blocks[1].status, 'unexecuted');
} finally {
  rmSync(failureDir, { recursive: true, force: true });
}

const instrumentationFailureDir = makeDir();
try {
  writeFileSync(join(instrumentationFailureDir, 'js1d-pair-1.log'),
    'INSTRUMENTATION_STATUS: failure=java.lang.AssertionError: warm-up state mismatch\n' +
    'INSTRUMENTATION_RESULT: failure=java.lang.AssertionError: warm-up state mismatch\n' +
    'INSTRUMENTATION_RESULT: result=JS1D_PAIRED_NATIVE_FAILED\n');
  const result = collect(instrumentationFailureDir);
  assert.equal(result.status, 1);
  assert.equal(result.evidence.blocks[0].status, 'failed');
  assert.match(result.evidence.blocks[0].failure.failure, /warm-up state mismatch/);
  assert.equal(result.evidence.blocks[0].failure.source,
    'Android InstrumentationResult failure line; structured native failure marker unavailable');
} finally {
  rmSync(instrumentationFailureDir, { recursive: true, force: true });
}

const instrumentationStatusDir = makeDir();
try {
  const record = { route: 'shared', blockId: 'block-1', rawGuestMs: Array(21).fill(1.25),
    rawUninstrumentedGuestMs: Array(21).fill(1.1), warmupCount: 3, operationsPerBatch: 81,
    classListFinalState: 'hit js1d-bench', uninstrumentedClassListFinalState: 'hit js1d-bench',
    expectedCallbackExceptionObserved: true,
    pendingQuickJsJobsAfterWorkload: { enginePending: false, pageGuestPending: false },
    pageErrorsAfterWorkload: ['event callback error'], trustedPointerDelivered: true,
    geometryReadPassed: true };
  writeFileSync(join(instrumentationStatusDir, 'js1d-pair-1.log'),
    `INSTRUMENTATION_STATUS: js1dPairedNative=${JSON.stringify(record)}\n` +
    'INSTRUMENTATION_STATUS: result=JS1D_PAIRED_NATIVE_OK\n' +
    'INSTRUMENTATION_CODE: -1\n');
  const result = collect(instrumentationStatusDir);
  assert.equal(result.status, 1);
  assert.equal(result.evidence.blocks[0].status, 'passed');
  assert.equal(result.evidence.blocks[0].record.blockId, 'block-1');
  assert.equal(result.evidence.blocks[0].record.rawGuestMs.length, 21);
} finally {
  rmSync(instrumentationStatusDir, { recursive: true, force: true });
}

const stateMismatchDir = makeDir();
try {
  for (let index = 0; index < 4; index++) {
    const route = ['shared', 'legacy', 'legacy', 'shared'][index];
    const record = { route, blockId: `block-${index + 1}`, rawGuestMs: Array(21).fill(1),
      rawUninstrumentedGuestMs: Array(21).fill(1), warmupCount: 3, operationsPerBatch: 81,
      classListFinalState: 'hit js1d-bench',
      uninstrumentedClassListFinalState: index === 2 ? 'hit' : 'hit js1d-bench',
      trustedPointerDelivered: true, geometryReadPassed: true };
    writeFileSync(join(stateMismatchDir, `js1d-pair-${index + 1}.log`),
      `JS1D_PAIRED_NATIVE_RESULT ${JSON.stringify(record)}\n`);
  }
  const result = collect(stateMismatchDir);
  assert.equal(result.status, 1);
  assert.equal(result.evidence.blocks[2].status, 'failed-validation');
  assert.match(result.evidence.blocks[2].reason, /different DOM state/);
} finally {
  rmSync(stateMismatchDir, { recursive: true, force: true });
}

console.log('JS-1D Android paired collector regressions passed');
