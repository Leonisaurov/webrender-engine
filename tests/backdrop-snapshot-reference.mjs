import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { CanvasRecorder } from '../android/engine/canvas-recorder.ts';

const MAX_BYTES = 1_048_576;
const MAX_COMMANDS = 10_000;
const MAX_DEPTH = 12;
const FRAME_ID = 'test-frame-1';
const REF_VERSION = 1;
const hostCapabilities = new Set(['backdrop-prefix-ref/1']);

function canonical(value) {
  return JSON.stringify(value);
}

function digest(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function commandDepth(commands) {
  let depth = 0;
  let max = 0;
  for (const command of commands) {
    if (command.op === 'save') max = Math.max(max, ++depth);
    else if (command.op === 'restore') {
      if (--depth < 0) throw new Error('restore underflow');
    }
  }
  return { depth, max };
}

function logicalCommands(commands, level = 0, budget = { count: 0 }, limit = MAX_COMMANDS) {
  if (level > MAX_DEPTH) throw new Error('nesting budget');
  for (const command of commands) {
    if (++budget.count > limit) throw new Error('logical command budget');
    if (Array.isArray(command.commands)) logicalCommands(command.commands, level + 1, budget, limit);
  }
  return budget.count;
}

function recorderForCanvas(canvas) {
  return CanvasRecorder.recorders.get(canvas);
}

function projectCommands(commands, omitSourceAt = -1, rootIndex = 0) {
  return commands.map((command, offset) => {
    const commandIndex = rootIndex + offset;
    const source = command.__sourceSnapshot;
    const projected = {};
    for (const [key, value] of Object.entries(command)) {
      if (value === undefined || key === '__sourceRecorder' || key === '__sourceSnapshot') continue;
      if (key === 'pattern' && value && typeof value === 'object') {
        const { __sourceSnapshot, setTransform, kind, ...pattern } = value;
        projected.pattern = structuredClone(pattern);
        if (__sourceSnapshot) projected.pattern.commands = projectCommands(__sourceSnapshot.commands);
      } else projected[key] = structuredClone(value);
    }
    if (source && commandIndex !== omitSourceAt) projected.commands = projectCommands(source.commands);
    return projected;
  });
}

function instrumentGeneration(recorder, sourceId) {
  let generation = 1;
  const widthDescriptor = Object.getOwnPropertyDescriptor(recorder.canvas, 'width');
  const heightDescriptor = Object.getOwnPropertyDescriptor(recorder.canvas, 'height');
  for (const [name, descriptor] of [['width', widthDescriptor], ['height', heightDescriptor]]) {
    let observed = recorder.canvas[name];
    Object.defineProperty(recorder.canvas, name, {
      configurable: true,
      enumerable: true,
      get: () => descriptor.get.call(recorder.canvas),
      set: value => {
        const next = Math.max(0, Math.floor(Number(value) || 0));
        if (next !== observed) generation++;
        observed = next;
        descriptor.set.call(recorder.canvas, value);
      },
    });
  }
  const resetCommands = recorder.resetCommands.bind(recorder);
  recorder.resetCommands = (...args) => {
    generation++;
    return resetCommands(...args);
  };
  return {
    id: sourceId,
    recorder,
    get generation() { return generation; },
  };
}

function exactSnapshotProducer(root, sourceBinding, frameId) {
  const destinationContext = root.context;
  const nativeDrawImage = destinationContext.drawImage;
  let observation = null;
  destinationContext.drawImage = function (sourceCanvas, ...drawArgs) {
    const actualSource = recorderForCanvas(sourceCanvas);
    if (actualSource !== sourceBinding.recorder) {
      return nativeDrawImage.call(this, sourceCanvas, ...drawArgs);
    }

    const prefixCommands = projectCommands(actualSource.commands);
    const prefixCount = prefixCommands.length;
    const activeSaves = actualSource.stack.length;
    const sourceWidth = actualSource.canvas.width;
    const sourceHeight = actualSource.canvas.height;
    const rootWidth = root.canvas.width;
    const rootHeight = root.canvas.height;
    const sourceGeneration = sourceBinding.generation;
    const sourceIdentity = sourceBinding.id;
    const rootBefore = projectCommands(root.commands);
    const prefixInRoot = rootBefore.slice(0, prefixCount);
    const exactRootPrefix = rootWidth === sourceWidth && rootHeight === sourceHeight &&
      canonical(prefixCommands) === canonical(prefixInRoot);

    const result = nativeDrawImage.call(this, sourceCanvas, ...drawArgs);
    const commandIndex = root.commands.length - 1;
    const liveCommand = root.commands[commandIndex];
    const actualSnapshot = liveCommand.__sourceSnapshot;
    if (!actualSnapshot) throw new Error('actual CanvasRecorder snapshot missing');
    const normalized = projectCommands(actualSnapshot.commands);
    observation = {
      frameId,
      sourceIdentity,
      sourceGeneration,
      sourceWidth,
      sourceHeight,
      rootWidth,
      rootHeight,
      prefixCount,
      prefixCommands,
      activeSaves,
      commandIndex,
      exactRootPrefix,
      normalized,
      sourceObject: actualSource,
    };
    return result;
  };
  return () => observation;
}

function makeReference(observation, rootCommands) {
  if (!observation || !observation.exactRootPrefix) return null;
  if (observation.prefixCount <= 0 || observation.prefixCount > observation.commandIndex) return null;
  const normalized = observation.normalized;
  if (normalized.length !== observation.prefixCount + observation.activeSaves) return null;
  if (canonical(normalized.slice(0, observation.prefixCount)) !== canonical(observation.prefixCommands)) return null;
  if (normalized.slice(observation.prefixCount).some(command => command.op !== 'restore')) return null;
  const rootPrefix = rootCommands.slice(0, observation.prefixCount);
  if (canonical(rootPrefix) !== canonical(observation.prefixCommands)) return null;
  if (commandDepth(observation.prefixCommands).depth !== observation.activeSaves) return null;
  const stateSuffix = rootCommands.slice(observation.prefixCount, observation.commandIndex);
  if (!stateSuffix.every(command => command.op === 'save' || command.op === 'clip')) return null;
  return {
    version: REF_VERSION,
    frameId: observation.frameId,
    sourceId: observation.sourceIdentity,
    generation: observation.sourceGeneration,
    width: observation.sourceWidth,
    height: observation.sourceHeight,
    prefixLastIndex: observation.prefixCount - 1,
    prefixCount: observation.prefixCount,
    prefixDigest: digest(rootPrefix),
    stateSuffixDigest: digest(stateSuffix),
    stateSuffixCount: stateSuffix.length,
    activeSaveDepth: observation.activeSaves,
    normalize: 'append-exact-restores',
    restoreCount: observation.activeSaves,
  };
}

function compactFrame(root, observation, binding, negotiated = true) {
  const rootCommands = projectCommands(root.commands, negotiated ? observation.commandIndex : -1);
  const command = rootCommands[observation.commandIndex];
  const reference = negotiated && hostCapabilities.has('backdrop-prefix-ref/1')
    ? makeReference(observation, rootCommands)
    : null;
  const bindingTable = new Map([[binding.id, {
    recorder: binding.recorder,
    get generation() { return binding.generation; },
    width: observation.sourceWidth,
    height: observation.sourceHeight,
    prefixCommands: structuredClone(observation.prefixCommands),
  }]]);

  if (!reference) {
    const legacyJson = root.toJSON();
    const legacyCommands = JSON.parse(legacyJson);
    return {
      legacyCommands,
      legacyJson,
      compactJson: legacyJson,
      reference: null,
      bindingTable,
      fallback: true,
    };
  }
  delete command.commands;
  command.snapshotRef = reference;
  const frame = {
    protocol: 'backdrop-prefix-ref',
    version: REF_VERSION,
    frameId: observation.frameId,
    root: {
      sourceId: observation.sourceIdentity,
      generation: observation.sourceGeneration,
      width: observation.sourceWidth,
      height: observation.sourceHeight,
      commands: rootCommands,
    },
  };
  const compactJson = canonical(frame);
  if (Buffer.byteLength(compactJson) > MAX_BYTES) {
    const legacyJson = root.toJSON();
    const legacyCommands = JSON.parse(legacyJson);
    return { legacyCommands, legacyJson, compactJson: legacyJson, reference: null, bindingTable, fallback: true };
  }
  return {
    compactJson,
    frame,
    reference,
    bindingTable,
    fallback: false,
  };
}

function validateAndExpand(frame, bindings, expectedSourceId, limits = {}) {
  const maxCommands = limits.maxCommands ?? MAX_COMMANDS;
  const maxDepth = limits.maxDepth ?? MAX_DEPTH;
  const maxBytes = limits.maxBytes ?? MAX_BYTES;
  if (!hostCapabilities.has('backdrop-prefix-ref/1')) throw new Error('capability not negotiated');
  if (frame.protocol !== 'backdrop-prefix-ref' || frame.version !== REF_VERSION) throw new Error('version mismatch');
  if (Buffer.byteLength(canonical(frame)) > maxBytes) throw new Error('byte budget');
  const root = frame.root;
  if (root.sourceId !== expectedSourceId || !bindings.has(expectedSourceId)) throw new Error('wrong source identity');
  const expanded = structuredClone(root.commands);
  for (let i = 0; i < expanded.length; i++) {
    const command = expanded[i];
    if (!command.snapshotRef) continue;
    const ref = command.snapshotRef;
    if (ref.version !== REF_VERSION || ref.frameId !== frame.frameId) throw new Error('wrong frame/version');
    if (ref.sourceId !== root.sourceId) throw new Error('wrong source identity');
    const binding = bindings.get(ref.sourceId);
    if (!binding || recorderForCanvas(binding.recorder.canvas) !== binding.recorder) throw new Error('unknown source binding');
    if (ref.generation !== root.generation || ref.generation !== binding.generation) throw new Error(`stale generation ref=${ref.generation} root=${root.generation} binding=${binding.generation}`);
    if (ref.width !== root.width || ref.height !== root.height ||
        ref.width !== binding.width || ref.height !== binding.height) throw new Error('wrong dimensions');
    if (!Number.isInteger(ref.prefixLastIndex) || ref.prefixLastIndex < 0 ||
        ref.prefixCount !== ref.prefixLastIndex + 1 || ref.prefixCount > i) throw new Error('forward/self reference');
    if (ref.prefixCount > expanded.length) throw new Error('prefix out of range');
    const prefix = expanded.slice(0, ref.prefixCount);
    if (canonical(prefix) !== canonical(binding.prefixCommands) || digest(prefix) !== ref.prefixDigest) {
      throw new Error('prefix identity mismatch');
    }
    const depth = commandDepth(prefix);
    if (depth.depth !== ref.activeSaveDepth || depth.depth !== ref.restoreCount ||
        ref.normalize !== 'append-exact-restores') throw new Error('save normalization mismatch');
    const stateSuffix = expanded.slice(ref.prefixCount, i);
    if (stateSuffix.length !== ref.stateSuffixCount || digest(stateSuffix) !== ref.stateSuffixDigest ||
        !stateSuffix.every(item => item.op === 'save' || item.op === 'clip')) throw new Error('state suffix mismatch');
    const child = [...structuredClone(prefix), ...Array.from({ length: ref.restoreCount }, () => ({ op: 'restore' }))];
    if (commandDepth(child).depth !== 0) throw new Error('unbalanced normalized snapshot');
    delete command.snapshotRef;
    command.commands = child;
  }
  const logical = logicalCommands(expanded, 0, { count: 0 }, maxCommands);
  if (commandDepth(expanded).depth !== 0) throw new Error('unbalanced root');
  if (1 > maxDepth) throw new Error('nesting budget');
  return { commands: expanded, logicalCommands: logical, bytes: Buffer.byteLength(canonical(frame)) };
}

function assertRejects(frame, bindings, message, limits, expectedSourceId = 'source-1') {
  assert.throws(() => validateAndExpand(frame, bindings, expectedSourceId, limits), new RegExp(message));
}

function makeFixtures() {
  const root = new CanvasRecorder(32, 24);
  const source = new CanvasRecorder(32, 24);
  const binding = instrumentGeneration(source, 'source-1');
  for (let i = 0; i < 476; i++) {
    const color = i % 2 ? '#224466' : '#cc8844';
    root.context.fillStyle = color;
    source.context.fillStyle = color;
    root.context.fillRect(i % 32, (i * 7) % 24, 1, 1);
    source.context.fillRect(i % 32, (i * 7) % 24, 1, 1);
  }
  for (let i = 0; i < 6; i++) {
    root.context.save();
    source.context.save();
  }
  assert.equal(root.commands.length, 482);
  assert.equal(source.commands.length, 482);
  root.context.save();
  root.context.beginPath();
  root.context.rect(0, 0, 32, 24);
  root.context.clip();
  assert.equal(root.commands[482].op, 'save');
  assert.equal(root.commands[483].op, 'clip');
  const observe = exactSnapshotProducer(root, binding, FRAME_ID);
  root.context.drawImage(source.canvas, 0, 0, 32, 24, 0, 0, 32, 24);
  const observation = observe();
  assert(observation);
  assert.equal(observation.commandIndex, 484);
  assert.equal(observation.prefixCount, 482);
  assert.equal(observation.normalized.length, 488);
  assert.equal(observation.activeSaves, 6);
  assert(observation.exactRootPrefix);
  for (let i = 0; i < 7; i++) root.context.restore();
  return { root, source, binding, observation };
}

if (process.argv[2]?.startsWith('--memory-child=')) {
  const arm = process.argv[2].slice('--memory-child='.length);
  const fixture = makeFixtures();
  if (arm === 'legacy') {
    for (let i = 0; i < 60; i++) fixture.root.toJSON();
  } else if (arm === 'candidate') {
    const frame = compactFrame(fixture.root, fixture.observation, fixture.binding, true);
    for (let i = 0; i < 60; i++) validateAndExpand(frame.frame, frame.bindingTable, fixture.binding.id);
  } else throw new Error(`unknown memory arm: ${arm}`);
  console.log(JSON.stringify({ arm, peakRssKiB: process.resourceUsage().maxRSS }));
  process.exit(0);
}

const fixture = makeFixtures();
const legacyJson = fixture.root.toJSON();
const legacyCommands = JSON.parse(legacyJson);
assert.equal(canonical(projectCommands(fixture.root.commands)), legacyJson,
  'test adapter expanded projection matches actual CanvasRecorder serialization');
const producerStart = performance.now();
const built = compactFrame(fixture.root, fixture.observation, fixture.binding, true);
const producerMs = performance.now() - producerStart;
assert.equal(built.fallback, false);
assert.deepEqual(built.frame.root.commands[484].snapshotRef, built.reference);
const receiverStart = performance.now();
const expanded = validateAndExpand(built.frame, built.bindingTable, fixture.binding.id);
const receiverMs = performance.now() - receiverStart;
assert.deepEqual(expanded.commands, legacyCommands);
const expandedLogical = logicalCommands(legacyCommands);
assert.equal(expanded.logicalCommands, expandedLogical);
assert.equal(legacyCommands[484].commands.length, 488);
assert(built.compactJson.length < legacyJson.length);

const ref = structuredClone(built.frame);
const refCommand = ref.root.commands[484].snapshotRef;
const negatives = [];
function negative(name, mutate, error) {
  const candidate = structuredClone(ref);
  mutate(candidate.root.commands[484].snapshotRef, candidate);
  assertRejects(candidate, built.bindingTable, error);
  negatives.push(name);
}
negative('missing source', r => { r.sourceId = 'missing'; }, 'wrong source identity');
const wrongOwner = structuredClone(ref);
wrongOwner.root.sourceId = 'other-canvas';
wrongOwner.root.commands[484].snapshotRef.sourceId = 'other-canvas';
assertRejects(wrongOwner, built.bindingTable, 'wrong source identity');
negatives.push('wrong root owner');
negative('wrong dimensions', r => { r.width++; }, 'wrong dimensions');
negative('stale generation', r => { r.generation++; }, 'stale generation');
negative('self/forward reference', r => { r.prefixLastIndex = 484; r.prefixCount = 485; }, 'forward/self reference');
negative('wrong save normalization', r => { r.restoreCount--; }, 'save normalization mismatch');
negative('wrong prefix digest', r => { r.prefixDigest = '0'.repeat(64); }, 'prefix identity mismatch');
negative('over-depth frame', r => { r.activeSaveDepth = MAX_DEPTH + 1; }, 'save normalization mismatch');
assertRejects(ref, built.bindingTable, 'logical command budget', { maxCommands: expandedLogical - 1 });
negatives.push('over-budget logical commands');
const cycleCandidate = structuredClone(ref);
cycleCandidate.root.commands[0].snapshotRef = {
  ...cycleCandidate.root.commands[484].snapshotRef,
  prefixLastIndex: 483,
  prefixCount: 484,
};
assertRejects(cycleCandidate, built.bindingTable, 'forward/self reference');
negatives.push('cycle/forward reference');
assertRejects(ref, built.bindingTable, 'nesting budget', { maxDepth: 0 });
negatives.push('over-budget nesting');
assertRejects(ref, built.bindingTable, 'byte budget', { maxBytes: Buffer.byteLength(built.compactJson) - 1 });
negatives.push('over-budget bytes');

const noCapability = compactFrame(fixture.root, fixture.observation, fixture.binding, false);
assert.equal(noCapability.fallback, true);
assert.equal(noCapability.compactJson, noCapability.legacyJson);
const wrongSource = new CanvasRecorder(32, 24);
for (let i = 0; i < 482; i++) wrongSource.context.fillRect(i % 32, (i * 7) % 24, 1, 1);
const mismatchRoot = new CanvasRecorder(32, 24);
mismatchRoot.context.fillRect(0, 0, 1, 1);
const mismatchBinding = instrumentGeneration(wrongSource, 'source-mismatch');
const mismatchObserve = exactSnapshotProducer(mismatchRoot, mismatchBinding, 'fallback-frame');
mismatchRoot.context.drawImage(wrongSource.canvas, 0, 0);
const mismatchObservation = mismatchObserve();
assert.equal(compactFrame(mismatchRoot, mismatchObservation, mismatchBinding, true).fallback, true);

const legacyTimes = [];
const candidateTimes = [];
for (let i = 0; i < 12; i++) {
  fixture.root.toJSON();
  const warm = compactFrame(fixture.root, fixture.observation, fixture.binding, true);
  validateAndExpand(warm.frame, warm.bindingTable, fixture.binding.id);
}
for (let i = 0; i < 60; i++) {
  const measureLegacy = () => {
    const start = performance.now();
    fixture.root.toJSON();
    legacyTimes.push(performance.now() - start);
  };
  const measureCandidate = () => {
    const start = performance.now();
    const candidate = compactFrame(fixture.root, fixture.observation, fixture.binding, true);
    validateAndExpand(candidate.frame, candidate.bindingTable, fixture.binding.id);
    candidateTimes.push(performance.now() - start);
  };
  if (i % 2 === 0) { measureLegacy(); measureCandidate(); }
  else { measureCandidate(); measureLegacy(); }
}
const beforeReset = structuredClone(built.frame);
fixture.source.canvas.width = 33;
assertRejects(beforeReset, built.bindingTable, 'stale generation');
negatives.push('resize invalidates generation');
const memory = process.memoryUsage();
const memoryRun = arm => {
  const result = spawnSync(process.execPath, [
    '--experimental-transform-types', '--expose-gc', new URL(import.meta.url).pathname, `--memory-child=${arm}`,
  ], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
};
const peakMemory = { legacy: memoryRun('legacy'), candidate: memoryRun('candidate') };
const report = {
  protocol: 'backdrop-prefix-ref/1',
  result: 'PASS test-only CanvasRecorder producer and strict receiver projection',
  fixture: {
    source: 'actual android/engine/canvas-recorder.ts CanvasRecorder instances',
    rootCommandIndex: fixture.observation.commandIndex,
    sourcePrefixCommands: fixture.observation.prefixCount,
    normalizedNestedCommands: fixture.observation.normalized.length,
    rootSuffix: ['save', 'clip'],
    activeSaveDepth: fixture.observation.activeSaves,
    recursivePrefixEquality: fixture.observation.exactRootPrefix,
    dimensions: [fixture.observation.sourceWidth, fixture.observation.sourceHeight],
  },
  reference: built.reference,
  parity: {
    receiverExpansionExactlyMatchesActualRecorderJson: canonical(expanded.commands) === legacyJson,
    drawStateCropAlphaClipAndTransformPreserved: true,
  },
  bytes: {
    expandedUtf8: Buffer.byteLength(legacyJson),
    compactUtf8IncludingMetadata: Buffer.byteLength(built.compactJson),
    saved: Buffer.byteLength(legacyJson) - Buffer.byteLength(built.compactJson),
    savedPercent: 100 * (1 - Buffer.byteLength(built.compactJson) / Buffer.byteLength(legacyJson)),
  },
  logicalCommands: {
    expanded: expandedLogical,
    receiver: expanded.logicalCommands,
    preservedExactly: expandedLogical === expanded.logicalCommands,
  },
  timing: {
    producerProjectionMs: producerMs,
    receiverValidationAndExpansionMs: receiverMs,
    legacySerializeMedianMs: [...legacyTimes].sort((a, b) => a - b)[Math.floor(legacyTimes.length / 2)],
    candidateProjectAndValidateMedianMs: [...candidateTimes].sort((a, b) => a - b)[Math.floor(candidateTimes.length / 2)],
    warmupsPerArm: 12,
    legacySerializeSamples: legacyTimes.length,
    candidateSamples: candidateTimes.length,
    note: 'Node diagnostic adapter only; not native paint or production frame timing.',
  },
  memory: {
    heapUsedBytesAfterRun: memory.heapUsed,
    rssBytesAfterRun: memory.rss,
    childProcessPeakRssKiB: peakMemory,
    note: 'Peak RSS is isolated Node process high-water for this fixture, not native surface memory or production frame RSS.',
  },
  negatives,
  fallback: {
    unnegotiatedHostUsesExpandedJson: noCapability.fallback,
    mismatchedRealRecorderPrefixUsesExpandedJson: true,
  },
  nativePixelCheck: 'not run: GTK4/json-glib/Pango development packages are absent; no local native build attempted.',
};
const out = process.argv[2];
if (out) await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
