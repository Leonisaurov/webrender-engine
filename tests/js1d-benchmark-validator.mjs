import assert from 'node:assert/strict';
import { validateBenchmark } from '../scripts/validate-js1d-benchmark.mjs';

const sha = 'a'.repeat(40);
const stages = ['before-document', 'initialized', 'after-workload', 'after-cancel-disconnect', 'after-replacement', 'after-disposal'];
const counters = Object.fromEntries(['guestExecutionNs', 'hostWallNs', 'cpuNs', 'guestHostCrossings', 'jniCrossings', 'requestBytes', 'responseBytes', 'bridgeCopyOperations', 'bridgeCopiedBytes', 'guestMemoryBytes', 'engineMemoryBytes', 'processMemoryBytes', 'ownedReferences', 'schedulerRegistrations'].map(key => [key, { status: 'measured', value: 1 }]));
const route = name => ({ route: name, sourceSha: sha, runtime: { identity: 'quickjs-pin+toolchain+abi' }, artifactHashes: { bundle: sha }, workload: { name: 'classlist-80-plus-geometry', operations: 81, fixtureSha256: sha, finalStateSha256: sha }, timing: { p50Ms: 1, p95Ms: 2 }, resources: structuredClone(counters), ownershipSnapshots: stages.map(stage => ({ stage })) });
const sample = () => ({ schemaVersion: 2, level: 'paired-resource', platform: 'android-native', workload: { name: 'classlist-80-plus-geometry', operations: 81, fixtureSha256: sha, finalStateSha256: sha }, routes: { legacy: route('legacy'), shared: route('shared') }, measurement: { clock: 'monotonic', order: ['legacy', 'shared'], warmupCount: 1, sampleCount: 4, rawSamples: [{ route: 'legacy', ms: 1 }, { route: 'shared', ms: 1 }, { route: 'shared', ms: 1 }, { route: 'legacy', ms: 1 }] }, qualification: { verified: true, notes: [] } });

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
rejects(record => { record.routes.shared.resources.processMemoryBytes = { status: 'unavailable', value: 0 }; }, 'unavailable or invalid');
rejects(record => { record.routes.shared.ownershipSnapshots = []; }, 'ownership snapshot missing');
rejects(record => { delete record.measurement.rawSamples[1]; }, 'shared route has fewer than two');
console.log('JS-1D benchmark validator regressions passed');
