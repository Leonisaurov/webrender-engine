import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateBenchmark } from '../scripts/validate-js1d-benchmark.mjs';

const sha = 'a'.repeat(40);
const stages = ['before-document', 'initialized', 'after-uninstrumented-workload', 'after-workload',
  'after-cancel-disconnect', 'stale-callback-armed', 'after-replacement', 'after-disposal'];
const finalState = 'hit js1d-bench';
const finalStateSha256 = createHash('sha256').update(finalState).digest('hex');
const counters = Object.fromEntries(['guestExecutionNs', 'hostWallNs', 'cpuNs', 'guestHostCrossings', 'jniCrossings', 'requestBytes', 'responseBytes', 'bridgeCopyOperations', 'bridgeCopiedBytes', 'guestMemoryBytes', 'engineMemoryBytes', 'processMemoryBytes', 'ownedReferences', 'schedulerRegistrations'].map(key => [key, { status: 'measured', value: 1, scope: 'validator fixture' }]));
const route = name => ({ route: name, sourceSha: sha, runtime: { identity: 'quickjs-pin+toolchain+abi' }, artifactHashes: { bundle: sha }, workload: { name: 'classlist-80-plus-geometry', operations: 81, fixtureSha256: sha, finalStateSha256, observedFinalState: finalState }, timing: { p50Ms: 1, p95Ms: 2 }, resources: structuredClone(counters), ownershipQualification: { complete: false }, ownershipSnapshots: stages.map(stage => ({ stage,
  ownedGuestReferenceCount: stage === 'before-document'
    ? { status: 'not-applicable', reason: 'No guest document exists.' }
    : stage === 'after-disposal'
      ? { status: 'unavailable', reason: 'Runtime context was destroyed before guest maps could be queried.' }
      : { status: 'measured', value: 1, scope: 'test fixture live-context count' } })) });
const block = blockId => {
  const snap = (stage, guestTimers = 0, timerIds = []) => ({ stage, closed: stage === 'after-disposal',
    pendingTimerCount: stage === 'after-disposal' ? 0 : undefined,
    pendingFrameCount: stage === 'after-disposal' ? 0 : undefined,
    documentGeneration: stage === 'after-replacement' ? 5 : stage === 'stale-callback-armed' ? 4 : 3,
    engineOwnership: { guestOwnership: { guestTimers }, schedulerOwnership: { timerIds } } });
  return { blockId, classListFinalState: finalState, uninstrumentedClassListFinalState: finalState,
    postDueQualificationTimerId: 7, postDueObservationCompleted: true, cancelledTimerStillSuppressedAfterDue: true,
    expectedCallbackExceptionObserved: true, pendingQuickJsJobsAfterWorkload: { enginePending: false, pageGuestPending: false },
    pageErrorsAfterWorkload: ['expected callback diagnostic'],
    staleTimerId: 8, staleSourceGeneration: 4, replacementGeneration: 5,
    ownershipSnapshots: stages.map(stage => snap(stage,
      stage === 'after-workload' ? 1 : stage === 'stale-callback-armed' ? 1 : 0,
      stage === 'after-workload' ? [7] : stage === 'stale-callback-armed' ? [8] : [])) };
};
const rawSamples = ['legacy', 'shared'].flatMap(routeName => [true, false].flatMap(diagnosticsEnabled =>
  Array.from({ length: 42 }, (_, sampleIndex) => ({ route: routeName, diagnosticsEnabled, sampleIndex, guestMs: 1 }))));
const sample = () => ({ schemaVersion: 2, level: 'paired-resource', platform: 'android-native', workload: { name: 'classlist-80-plus-geometry', operations: 81, fixtureSha256: sha, finalStateSha256, observedFinalState: finalState }, routes: { legacy: route('legacy'), shared: route('shared') }, measurement: { clock: 'monotonic', order: ['legacy', 'shared'], warmupCount: 3, sampleCount: 168, rawSamples }, blocks: Array.from({ length: 4 }, (_, index) => block(`block-${index + 1}`)), qualification: { verified: true, complete: false, notes: [] } });

assert.deepEqual(validateBenchmark(sample()), []);
const diagnostic = sample();
diagnostic.level = 'candidate-only-diagnostic';
diagnostic.routes = { shared: diagnostic.routes.shared };
diagnostic.qualification.verified = false;
assert.deepEqual(validateBenchmark(diagnostic), []);
const rejects = (mutate, match) => {
  const invalid = sample();
  mutate(invalid);
  assert.ok(validateBenchmark(invalid).some(error => error.includes(match)), `${match} should be rejected`);
};
rejects(record => { delete record.routes.legacy; }, 'legacy and shared');
rejects(record => { record.routes.shared.workload.operations++; }, 'route workloads differ');
rejects(record => { record.routes.shared.runtime.identity = 'other-runtime'; }, 'runtime identities differ');
rejects(record => { record.routes.shared.resources.processMemoryBytes = { status: 'unavailable', value: 0 }; }, 'must have a reason and no value');
rejects(record => { record.routes.shared.ownershipSnapshots = []; }, 'ownership snapshot missing');
rejects(record => { delete record.routes.shared.ownershipSnapshots.at(-1).ownedGuestReferenceCount; }, 'guest-reference measurement status is missing');
rejects(record => { record.routes.shared.ownershipSnapshots.at(-1).ownedGuestReferenceCount.value = 0; }, 'unavailable guest-reference count needs a reason');
rejects(record => { record.qualification.complete = true; }, 'cannot be complete while post-disposal ownership is unavailable');
rejects(record => { record.measurement.rawSamples = record.measurement.rawSamples.filter(sample => sample.route === 'legacy'); }, 'shared route has fewer than two');
rejects(record => { record.routes.shared.workload.observedFinalState = 'hit'; }, 'same observed final DOM state');
rejects(record => { record.blocks[0].ownershipSnapshots.find(snapshot => snapshot.stage === 'after-workload').engineOwnership.schedulerOwnership.timerIds = []; }, 'post-due timer is not the sole measured guest timer');
rejects(record => { record.measurement.rawSamples.pop(); record.measurement.sampleCount--; }, 'sample count must equal 168');

const wasmStages = ['before-document', 'after-document-created', 'initialized', 'after-callbacks-before-disconnect',
  'after-cancel-disconnect', 'after-workload', 'stale-callback-armed', 'before-replacement',
  'after-replacement', 'replacement-positive-control', 'after-disposal'];
const wasmResources = Object.fromEntries([
  'guestExecutionNs', 'pendingJobExecutionNs', 'hostWallNs', 'rendererCpuNs', 'rendererTaskDurationNs', 'rendererScriptDurationNs',
  'hostToGuestEvaluations', 'hostToGuestFunctionInvocations', 'guestToHostBindingCallbacks', 'wasmFfiOperations',
  'hostToGuestStringConversions', 'hostToGuestUtf8Bytes', 'guestToHostStringConversions', 'guestToHostUtf8Bytes',
  'quickJsRuntimeMemoryUsedBytes', 'wasmLinearMemoryCapacityBytes', 'browserJsHeapUsedBytes', 'browserJsHeapTotalBytes',
  'rendererProcessMemoryBytes', 'ownedQuickJsHandles', 'schedulerRegistrations', 'engineGuestRafRegistrations',
  'engineRenderLoopFrameRegistrations',
].map(key => [key, { status: 'measured', value: 1, scope: 'validator fixture' }]));
wasmResources.jniCrossings = { status: 'not-applicable', reason: 'No Java/native boundary in WASM' };
wasmResources.androidGuestHostJsonRpc = { status: 'not-applicable', reason: 'No Android JSON RPC in WASM' };
const wasmRoute = name => ({
  route: name, sourceSha: sha, runtime: { identity: 'same production wasm pin' },
  artifactHashes: { wasmSha256: 'b'.repeat(64), appBundleSha256: name === 'legacy' ? 'c'.repeat(64) : 'd'.repeat(64) },
  workload: { name: 'trusted input and DOMTokenList toggle plus geometry', operations: 81, fixtureSha256: 'e'.repeat(64), observedFinalState: finalState, finalStateSha256 },
  resources: structuredClone(wasmResources),
  ownershipSnapshots: wasmStages.map(stage => ({
    stage,
    guestOwnership: stage === 'after-disposal'
      ? { status: 'unavailable', reason: 'QuickJS context destroyed' }
      : { status: 'measured', persistentOwnedHandles: 2, guestTimerRegistrations: stage === 'stale-callback-armed' ? 1 : 0 },
    ...(stage === 'after-replacement' ? { disposal: { attempted: true, succeeded: true, runtimeAliveAfterDispose: false, contextAliveAfterDispose: false } } : {}),
    ...(stage === 'after-disposal' ? { disposal: { attempted: true, succeeded: true, runtimeAliveAfterDispose: false, contextAliveAfterDispose: false } } : {}),
  })),
  ownershipQualification: { afterDisposalGuestHeap: { status: 'unavailable', reason: 'destroyed context' } },
});
const wasmSample = () => {
  const observedFinalState = finalState;
  const blocks = ['shared', 'legacy', 'legacy', 'shared'].map((routeName, index) => ({
    blockId: `block-${index + 1}`, route: routeName, status: 'completed', staleTimerId: 91 + index,
    modeRecords: [{ sampleCount: 21 }, { sampleCount: 21 }],
    lifecycleChecks: { observerDelivery: true, cancellationSuppressedAfterDue: true,
      documentReplacement: { staleTimerArmed: true, staleCallbackSuppressedBeyondDue: true, replacementCallbackRan: true },
      repeatedGenerationTeardown: Array.from({ length: 3 }, (_, generation) => ({ index: generation,
        disposal: { attempted: true, succeeded: true, runtimeAliveAfterDispose: false, contextAliveAfterDispose: false }, replacementWorkloadPassed: true })) },
  }));
  const rawSamples = ['legacy', 'shared'].flatMap(routeName => ['instrumented', 'uninstrumented'].flatMap(mode =>
    Array.from({ length: 42 }, (_, index) => ({ route: routeName, mode, hostWallNs: 1000 + index, ...(mode === 'instrumented' ? { guestExecutionNs: 100 } : {}) }))));
  const workload = { name: 'trusted input and DOMTokenList toggle plus geometry', operations: 81,
    fixtureSha256: 'e'.repeat(64), observedFinalState, finalStateSha256 };
  return { schemaVersion: 2, level: 'paired-resource', platform: 'web-wasm', workload,
    routes: { legacy: wasmRoute('legacy'), shared: wasmRoute('shared') }, blocks,
    measurement: { sampleCount: 168, rawSamples }, qualification: { verified: true, complete: false } };
};
assert.deepEqual(validateBenchmark(wasmSample()), []);
const rejectsWasm = (mutate, match) => {
  const invalid = wasmSample(); mutate(invalid);
  assert.ok(validateBenchmark(invalid).some(error => error.includes(match)), `${match} should be rejected for WASM evidence`);
};
rejectsWasm(record => { record.routes.shared.route = 'legacy'; }, 'mismatched route label');
rejectsWasm(record => { record.routes.legacy.workload.observedFinalState = 'different'; }, 'route workloads differ');
rejectsWasm(record => { record.measurement.rawSamples.pop(); record.measurement.sampleCount--; }, 'sample count must equal 168');
rejectsWasm(record => { delete record.routes.shared.resources.rendererCpuNs; }, 'rendererCpuNs status is missing');
rejectsWasm(record => { record.routes.shared.resources.rendererCpuNs = { status: 'not-applicable', reason: 'fake N/A' }; }, 'cannot be not-applicable');
rejectsWasm(record => { record.routes.shared.resources.rendererCpuNs = { status: 'unavailable', value: 0, reason: 'missing' }; }, 'must have a reason and no value');
rejectsWasm(record => { record.routes.shared.ownershipSnapshots.pop(); }, 'ownership snapshot missing after-disposal');
rejectsWasm(record => { record.blocks[0].lifecycleChecks.documentReplacement.staleTimerArmed = false; }, 'lacks observer, cancellation');
rejectsWasm(record => { record.blocks[0].lifecycleChecks.repeatedGenerationTeardown.pop(); }, 'lacks three successful repeated-generation teardown controls');
rejectsWasm(record => { record.routes.shared.ownershipSnapshots.find(snapshot => snapshot.stage === 'after-disposal').disposal.succeeded = false; }, 'failed or incomplete runtime disposal');
const wasmWithAcceptedRssLimit = wasmSample();
wasmWithAcceptedRssLimit.qualification.complete = true;
for (const routeName of ['legacy', 'shared']) {
  wasmWithAcceptedRssLimit.routes[routeName].ownershipQualification.complete = true;
  wasmWithAcceptedRssLimit.routes[routeName].resources.rendererProcessMemoryBytes = {
    status: 'unavailable', reason: 'SystemInfo.getProcessInfo did not expose renderer process RSS in this Chromium build; browser JS heap and WASM memory remain measured independently.' };
}
assert.deepEqual(validateBenchmark(wasmWithAcceptedRssLimit), []);
rejectsWasm(record => {
  record.qualification.complete = true;
  for (const routeName of ['legacy', 'shared']) {
    record.routes[routeName].ownershipQualification.complete = true;
    record.routes[routeName].resources.rendererProcessMemoryBytes = { status: 'unavailable', reason: 'RSS unsupported' };
  }
}, 'cannot contain unavailable resource shared.rendererProcessMemoryBytes');
console.log('JS-1D benchmark validator regressions passed');
