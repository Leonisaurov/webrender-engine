import { readFileSync } from 'node:fs';

const ownershipStages = ['before-document', 'initialized', 'after-workload', 'after-cancel-disconnect', 'after-replacement', 'after-disposal'];
const requiredCounters = ['guestExecutionNs', 'hostWallNs', 'cpuNs', 'guestHostCrossings', 'jniCrossings', 'requestBytes', 'responseBytes', 'bridgeCopyOperations', 'bridgeCopiedBytes', 'guestMemoryBytes', 'engineMemoryBytes', 'processMemoryBytes', 'ownedReferences', 'schedulerRegistrations'];

export function validateBenchmark(record) {
  const errors = [];
  const fail = message => errors.push(message);
  if (record?.schemaVersion !== 2) fail('schemaVersion must be 2');
  if (!['candidate-only-diagnostic', 'paired-timing', 'paired-resource'].includes(record?.level)) fail('unknown qualification level');
  if (!['android-native', 'web-wasm'].includes(record?.platform)) fail('unknown platform');
  if (!record?.workload || !Number.isInteger(record.workload.operations) || record.workload.operations <= 0) fail('workload operations are missing');
  const routes = record?.routes;
  if (record?.level === 'candidate-only-diagnostic' && !routes?.legacy && !routes?.shared) fail('candidate-only diagnostic requires at least one route record');
  if (record?.level !== 'candidate-only-diagnostic' && (!routes?.legacy || !routes?.shared)) fail('legacy and shared route records are required');
  for (const routeName of ['legacy', 'shared']) {
    const route = routes?.[routeName];
    if (!route) continue;
    if (route.route !== routeName) fail(`${routeName} record has mismatched route label`);
    if (!/^[0-9a-f]{40}$/.test(route.sourceSha ?? '')) fail(`${routeName} sourceSha is invalid`);
    if (!route.runtime?.identity) fail(`${routeName} runtime identity is missing`);
  }
  if (routes?.legacy && routes?.shared) {
    if (JSON.stringify(record.workload) !== JSON.stringify(routes.shared.workload ?? record.workload)) fail('shared workload identity mismatch');
    if (routes.legacy.runtime?.identity !== routes.shared.runtime?.identity) fail('route runtime identities differ');
    if (routes.legacy.workload && JSON.stringify(routes.legacy.workload) !== JSON.stringify(routes.shared.workload)) fail('route workloads differ');
  }
  if (record?.level !== 'candidate-only-diagnostic') {
    if (!Array.isArray(record.measurement?.rawSamples) || record.measurement.rawSamples.length < 2) fail('paired timing requires raw samples for both routes');
    for (const routeName of ['legacy', 'shared']) {
      const samples = record.measurement?.rawSamples?.filter(sample => sample.route === routeName) ?? [];
      if (samples.length < 2) fail(`${routeName} route has fewer than two raw timing samples`);
    }
  }
  if (record?.level === 'paired-resource') {
    for (const routeName of ['legacy', 'shared']) {
      const route = routes?.[routeName];
      if (!route) continue;
      if (!Array.isArray(route.ownershipSnapshots)) {
        fail(`${routeName} ownership snapshots are missing`);
        continue;
      }
      const stages = new Set(route.ownershipSnapshots.map(snapshot => snapshot.stage));
      for (const stage of ownershipStages) if (!stages.has(stage)) fail(`${routeName} ownership snapshot missing ${stage}`);
      for (const key of requiredCounters) {
        const counter = route.resources?.[key];
        if (!counter || counter.status !== 'measured' || !Number.isFinite(counter.value) || counter.value < 0) {
          fail(`${routeName} resource ${key} is unavailable or invalid`);
        }
        if (counter?.status === 'unavailable' && Object.hasOwn(counter, 'value')) fail(`${routeName} unavailable ${key} must not carry a fabricated value`);
      }
    }
  }
  if (record?.qualification?.verified === true && errors.length) fail('qualification cannot be verified with incomplete evidence');
  return errors;
}

if (process.argv[1]?.endsWith('validate-js1d-benchmark.mjs')) {
  const record = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const errors = validateBenchmark(record);
  if (errors.length) {
    console.error(`JS-1D benchmark invalid:\n- ${errors.join('\n- ')}`);
    process.exitCode = 1;
  } else console.log(`JS-1D benchmark valid (${record.level})`);
}
