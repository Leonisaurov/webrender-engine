import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const ownershipStages = {
  'android-native': ['before-document', 'initialized', 'after-uninstrumented-workload', 'after-workload',
    'after-cancel-disconnect', 'stale-callback-armed', 'after-replacement', 'after-disposal'],
  'web-wasm': ['before-document', 'after-document-created', 'initialized', 'after-callbacks-before-disconnect',
    'after-cancel-disconnect', 'after-workload', 'stale-callback-armed', 'before-replacement',
    'after-replacement', 'replacement-positive-control', 'after-disposal'],
};
const requiredCounters = {
  'android-native': ['guestExecutionNs', 'hostWallNs', 'cpuNs', 'guestHostCrossings', 'jniCrossings', 'requestBytes', 'responseBytes', 'bridgeCopyOperations', 'bridgeCopiedBytes', 'guestMemoryBytes', 'engineMemoryBytes', 'processMemoryBytes', 'ownedReferences', 'schedulerRegistrations'],
  'web-wasm': ['guestExecutionNs', 'pendingJobExecutionNs', 'hostWallNs', 'rendererCpuNs', 'rendererTaskDurationNs', 'rendererScriptDurationNs',
    'hostToGuestEvaluations', 'hostToGuestFunctionInvocations', 'guestToHostBindingCallbacks', 'wasmFfiOperations',
    'hostToGuestStringConversions', 'hostToGuestUtf8Bytes', 'guestToHostStringConversions', 'guestToHostUtf8Bytes',
    'quickJsRuntimeMemoryUsedBytes', 'wasmLinearMemoryCapacityBytes', 'browserJsHeapUsedBytes', 'browserJsHeapTotalBytes',
    'rendererProcessMemoryBytes', 'ownedQuickJsHandles', 'schedulerRegistrations', 'engineGuestRafRegistrations',
    'engineRenderLoopFrameRegistrations', 'jniCrossings', 'androidGuestHostJsonRpc'],
};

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
      for (const stage of ownershipStages[record.platform] ?? []) if (!stages.has(stage)) fail(`${routeName} ownership snapshot missing ${stage}`);
      for (const snapshot of route.ownershipSnapshots) {
        if (record.platform === 'web-wasm') {
          if (!snapshot.guestOwnership || !['measured', 'unavailable'].includes(snapshot.guestOwnership.status)) {
            fail(`${routeName} ${snapshot.stage} WASM guest ownership status is missing`);
          }
          if (snapshot.guestOwnership?.status === 'unavailable'
              && (Object.hasOwn(snapshot.guestOwnership, 'persistentOwnedHandles') || !snapshot.guestOwnership.reason)) {
            fail(`${routeName} ${snapshot.stage} unavailable WASM guest ownership must have a reason and no fabricated count`);
          }
          continue;
        }
        const owned = snapshot.ownedGuestReferenceCount;
        if (!owned || !['measured', 'unavailable', 'not-applicable'].includes(owned.status)) {
          fail(`${routeName} ${snapshot.stage} guest-reference measurement status is missing`);
        } else if (owned.status === 'measured'
            && (!Number.isInteger(owned.value) || owned.value < 0 || typeof owned.scope !== 'string')) {
          fail(`${routeName} ${snapshot.stage} measured guest-reference count is invalid`);
        } else if ((owned.status === 'unavailable' || owned.status === 'not-applicable')
            && (Object.hasOwn(owned, 'value') || typeof owned.reason !== 'string' || !owned.reason)) {
          fail(`${routeName} ${snapshot.stage} unavailable guest-reference count needs a reason and no value`);
        }
      }
      for (const key of requiredCounters[record.platform] ?? []) {
        const counter = route.resources?.[key];
        if (!counter || !['measured', 'unavailable', 'not-applicable'].includes(counter.status)) {
          fail(`${routeName} resource ${key} status is missing or invalid`);
        } else if (counter.status === 'measured'
            && (!Number.isFinite(counter.value) || counter.value < 0 || typeof counter.scope !== 'string' || !counter.scope)) {
          fail(`${routeName} measured resource ${key} is invalid`);
        } else if ((counter.status === 'unavailable' || counter.status === 'not-applicable')
            && (Object.hasOwn(counter, 'value') || typeof counter.reason !== 'string' || !counter.reason)) {
          fail(`${routeName} ${counter.status} resource ${key} must have a reason and no value`);
        }
        if (counter?.status === 'not-applicable') {
          const allowed = record.platform === 'web-wasm'
            ? new Set(['jniCrossings', 'androidGuestHostJsonRpc'])
            : new Set();
          if (!allowed.has(key)) fail(`${routeName} resource ${key} cannot be not-applicable on ${record.platform}`);
        }
        const acceptedWasmRssDisposition = record.platform === 'web-wasm'
          && key === 'rendererProcessMemoryBytes'
          && counter?.status === 'unavailable'
          && /SystemInfo\.getProcessInfo/i.test(counter.reason ?? '')
          && record.routes?.legacy?.resources?.rendererProcessMemoryBytes?.status === 'unavailable'
          && /SystemInfo\.getProcessInfo/i.test(record.routes.legacy.resources.rendererProcessMemoryBytes.reason ?? '');
        if (record?.qualification?.complete === true && counter?.status === 'unavailable' && !acceptedWasmRssDisposition) {
          fail(`complete qualification cannot contain unavailable resource ${routeName}.${key}`);
        }
      }
    }
    if (record.platform === 'android-native') {
      const legacyState = routes?.legacy?.workload?.observedFinalState;
      const sharedState = routes?.shared?.workload?.observedFinalState;
      if (typeof legacyState !== 'string' || !legacyState || legacyState !== sharedState) {
        fail('Android legacy/shared routes must report the same observed final DOM state');
      } else {
        const stateHash = createHash('sha256').update(legacyState, 'utf8').digest('hex');
        if (record.workload?.observedFinalState !== legacyState || record.workload?.finalStateSha256 !== stateHash) {
          fail('Android workload final-state hash does not match the observed DOM state');
        }
      }
      const raw = record.measurement?.rawSamples ?? [];
      for (const routeName of ['legacy', 'shared']) {
        const instrumented = raw.filter(sample => sample.route === routeName && sample.diagnosticsEnabled === true).length;
        const uninstrumented = raw.filter(sample => sample.route === routeName && sample.diagnosticsEnabled === false).length;
        if (instrumented !== 42 || uninstrumented !== 42) fail(`${routeName} Android paired denominator must be 42 instrumented and 42 uninstrumented samples`);
      }
      if (record.measurement?.sampleCount !== raw.length || raw.length !== 168) fail('Android paired sample count must equal 168 raw warm samples');
      for (const block of record.blocks ?? []) {
        if (block.expectedCallbackExceptionObserved !== true
            || block.pendingQuickJsJobsAfterWorkload?.enginePending !== false
            || block.pendingQuickJsJobsAfterWorkload?.pageGuestPending !== false
            || !Array.isArray(block.pageErrorsAfterWorkload)) {
          fail(`${block.blockId ?? 'Android block'} is missing actual callback-exception or pending-job evidence`);
        }
        const snapshots = new Map((block.ownershipSnapshots ?? []).map(snapshot => [snapshot.stage, snapshot]));
        const stageGuest = stage => snapshots.get(stage)?.engineOwnership?.guestOwnership;
        const workloadGuest = stageGuest('after-workload');
        const workloadScheduler = snapshots.get('after-workload')?.engineOwnership?.schedulerOwnership;
        const postDueId = block.postDueQualificationTimerId;
        if (!Number.isInteger(postDueId) || !workloadGuest || !workloadScheduler) {
          fail(`${block.blockId ?? 'Android block'} is missing measured post-due timer ownership`);
        } else if (workloadGuest.guestTimers === 1 && !(workloadScheduler.timerIds ?? []).includes(postDueId)) {
          fail(`${block.blockId ?? 'Android block'} post-due timer is not the sole measured guest timer`);
        } else if (workloadGuest.guestTimers !== 0 && workloadGuest.guestTimers !== 1) {
          fail(`${block.blockId ?? 'Android block'} has unintended timers after workload`);
        }
        if (block.postDueObservationCompleted !== true || block.cancelledTimerStillSuppressedAfterDue !== true) {
          fail(`${block.blockId ?? 'Android block'} did not complete its beyond-due cancellation observation`);
        }
        if (stageGuest('after-cancel-disconnect')?.guestTimers !== 0
            || (snapshots.get('after-cancel-disconnect')?.engineOwnership?.schedulerOwnership?.timerIds ?? []).length !== 0) {
          fail(`${block.blockId ?? 'Android block'} retained guest timers after cancellation observation`);
        }
        const armedGuest = stageGuest('stale-callback-armed');
        const armedIds = snapshots.get('stale-callback-armed')?.engineOwnership?.schedulerOwnership?.timerIds ?? [];
        const replacementIds = snapshots.get('after-replacement')?.engineOwnership?.schedulerOwnership?.timerIds ?? [];
        if (armedGuest?.guestTimers !== 1 || !Number.isInteger(block.staleTimerId)
            || !armedIds.includes(block.staleTimerId) || replacementIds.includes(block.staleTimerId)
            || block.staleSourceGeneration === block.replacementGeneration) {
          fail(`${block.blockId ?? 'Android block'} lacks armed stale timer and replacement-generation evidence`);
        }
        const disposed = snapshots.get('after-disposal');
        if (disposed?.closed !== true || disposed?.pendingTimerCount !== 0 || disposed?.pendingFrameCount !== 0) {
          fail(`${block.blockId ?? 'Android block'} disposal ownership snapshot is incomplete`);
        }
      }
      if (record.qualification?.complete === true
          && ['legacy', 'shared'].some(routeName => routes?.[routeName]?.ownershipQualification?.complete !== true)) {
        fail('resource qualification cannot be complete while post-disposal ownership is unavailable');
      }
      if (record.qualification?.complete === true
          && ['legacy', 'shared'].some(routeName => routes?.[routeName]?.ownershipQualification?.complete !== true)) {
        fail('resource qualification cannot be complete while post-disposal ownership is unavailable');
      }
    }
    if (record.platform === 'web-wasm') validateWebWasm(record, routes, fail);
  }
  if (record?.qualification?.verified === true && errors.length) fail('qualification cannot be verified with incomplete evidence');
  return errors;
}

function validateWebWasm(record, routes, fail) {
  const stateHash = typeof record.workload?.observedFinalState === 'string'
    ? createHash('sha256').update(record.workload.observedFinalState, 'utf8').digest('hex') : null;
  if (!stateHash || record.workload.finalStateSha256 !== stateHash) fail('WASM final-state hash does not match the observed DOM state');
  if (!/^[0-9a-f]{64}$/.test(record.workload?.fixtureSha256 ?? '')) fail('WASM fixture hash is invalid');
  if (record.measurement?.sampleCount !== 168 || (record.measurement?.rawSamples ?? []).length !== 168) fail('WASM paired sample count must equal 168 raw warm samples');
  for (const routeName of ['legacy', 'shared']) {
    const route = routes?.[routeName];
    if (!route) continue;
    if (!/^[0-9a-f]{64}$/.test(route.artifactHashes?.wasmSha256 ?? '')) fail(`${routeName} WASM hash is missing or invalid`);
    if (!/^[0-9a-f]{64}$/.test(route.artifactHashes?.appBundleSha256 ?? '')) fail(`${routeName} app bundle hash is missing or invalid`);
    if (route.artifactHashes?.wasmSha256 !== routes?.legacy?.artifactHashes?.wasmSha256) fail('legacy/shared WASM runtime identities differ');
    if (route.workload?.observedFinalState !== record.workload?.observedFinalState
        || route.workload?.finalStateSha256 !== record.workload?.finalStateSha256
        || route.workload?.operations !== record.workload?.operations
        || route.workload?.fixtureSha256 !== record.workload?.fixtureSha256) {
      fail(`${routeName} WASM route did not report the same observed state and workload`);
    }
    if (!Array.isArray(route.ownershipSnapshots)) continue;
    const snapshots = new Map(route.ownershipSnapshots.map(snapshot => [snapshot.stage, snapshot]));
    const stale = snapshots.get('stale-callback-armed');
    const replacement = snapshots.get('after-replacement');
    const disposed = snapshots.get('after-disposal');
    const blocks = record.blocks ?? [];
    const routeBlock = blocks.find(block => block.route === routeName);
    if (stale?.guestOwnership?.guestTimerRegistrations < 1 || !Number.isInteger(routeBlock?.staleTimerId)) {
      fail(`${routeName} WASM lifecycle did not prove the stale timer was armed before replacement`);
    }
    if (replacement?.disposal?.attempted !== true || replacement?.disposal?.succeeded !== true
        || replacement?.disposal?.runtimeAliveAfterDispose !== false || replacement?.disposal?.contextAliveAfterDispose !== false) {
      fail(`${routeName} WASM old-generation runtime disposal did not report successful QuickJS destruction`);
    }
    if (disposed?.disposal?.attempted !== true || disposed?.disposal?.succeeded !== true
        || disposed?.disposal?.runtimeAliveAfterDispose !== false || disposed?.disposal?.contextAliveAfterDispose !== false) {
      fail(`${routeName} WASM final runtime disposal did not report successful QuickJS destruction`);
    }
    if (route.ownershipQualification?.afterDisposalGuestHeap?.status !== 'unavailable'
        || typeof route.ownershipQualification?.afterDisposalGuestHeap?.reason !== 'string') {
      fail(`${routeName} WASM after-disposal guest state must be explicitly unavailable with its reason`);
    }
    const disposalSnapshots = [replacement?.disposal, disposed?.disposal];
    if (disposalSnapshots.some(disposal => disposal?.succeeded !== true)) {
      fail(`${routeName} WASM lifecycle has a failed or incomplete runtime disposal`);
    }
  }
  const raw = record.measurement?.rawSamples ?? [];
  const expectedOrder = ['shared', 'legacy', 'legacy', 'shared'];
  const blocks = record.blocks ?? [];
  if (blocks.length !== 4 || blocks.some((block, index) => block.route !== expectedOrder[index] || block.status !== 'completed')) {
    fail('WASM benchmark must complete four counterbalanced route blocks');
  }
  for (const routeName of ['legacy', 'shared']) {
    for (const mode of ['instrumented', 'uninstrumented']) {
      const samples = raw.filter(sample => sample.route === routeName && sample.mode === mode);
      if (samples.length !== 42) fail(`${routeName} WASM denominator must be 42 ${mode} warm samples`);
      if (samples.some(sample => !Number.isFinite(sample.hostWallNs) || sample.hostWallNs <= 0)) fail(`${routeName} WASM ${mode} raw host sample is invalid`);
      if (mode === 'instrumented' && samples.some(sample => !Number.isFinite(sample.guestExecutionNs) || sample.guestExecutionNs < 0)) {
        fail(`${routeName} WASM instrumented guest execution sample is missing`);
      }
    }
  }
  for (const block of blocks) {
    if (!Array.isArray(block.modeRecords) || block.modeRecords.length !== 2
        || block.modeRecords.some(mode => mode.sampleCount !== 21)) fail(`${block.blockId ?? 'WASM block'} lacks the 21 sample instrumented/uninstrumented mode controls`);
    if (block.lifecycleChecks?.observerDelivery !== true || block.lifecycleChecks?.cancellationSuppressedAfterDue !== true
        || block.lifecycleChecks?.documentReplacement?.staleTimerArmed !== true
        || block.lifecycleChecks?.documentReplacement?.staleCallbackSuppressedBeyondDue !== true
        || block.lifecycleChecks?.documentReplacement?.replacementCallbackRan !== true) {
      fail(`${block.blockId ?? 'WASM block'} lacks observer, cancellation, stale-callback, or replacement positive controls`);
    }
    const repeated = block.lifecycleChecks?.repeatedGenerationTeardown;
    if (!Array.isArray(repeated) || repeated.length !== 3 || repeated.some(generation =>
      generation.disposal?.attempted !== true || generation.disposal?.succeeded !== true
      || generation.disposal.runtimeAliveAfterDispose !== false || generation.disposal.contextAliveAfterDispose !== false
      || generation.replacementWorkloadPassed !== true)) {
      fail(`${block.blockId ?? 'WASM block'} lacks three successful repeated-generation teardown controls`);
    }
  }
}

if (process.argv[1]?.endsWith('validate-js1d-benchmark.mjs')) {
  const record = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const errors = validateBenchmark(record);
  if (errors.length) {
    console.error(`JS-1D benchmark invalid:\n- ${errors.join('\n- ')}`);
    process.exitCode = 1;
  } else console.log(`JS-1D benchmark valid (${record.level})`);
}
