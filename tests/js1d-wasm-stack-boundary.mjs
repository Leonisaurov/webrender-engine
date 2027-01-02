import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const scriptPath = fileURLToPath(import.meta.url);
const pinnedWasmPath = resolve(repoRoot, 'public/engine-wasm/quickjs.wasm');
const expectedWasmSha256 = '105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232';
const wasmSha256 = createHash('sha256').update(readFileSync(pinnedWasmPath)).digest('hex');
assert.equal(wasmSha256, expectedWasmSha256, 'stack experiment must use the qualified shipped WASM bytes');
const writeLine = value => writeSync(1, `${JSON.stringify(value)}\n`);

const parseRecords = stdout => stdout.split(/\r?\n/u).flatMap(line => {
  try { return [JSON.parse(line)]; } catch { return []; }
});

if (process.argv[2] === '--probe') {
  const stackLimitBytes = Number(process.argv[3]);
  const { getQuickJS } = await import('quickjs-emscripten');
  const QuickJS = await getQuickJS();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(256 * 1024 * 1024);
  runtime.setMaxStackSize(stackLimitBytes);
  const context = runtime.newContext();
  const probeStartedNs = process.hrtime.bigint();
  runtime.setInterruptHandler(() => process.hrtime.bigint() - probeStartedNs > 2_000_000_000n);

  const evalAndDispose = (code, filename) => {
    const result = context.evalCode(code, filename);
    if (result.error) {
      const dumped = context.dump(result.error);
      const error = {
        name: String(dumped?.name ?? 'Error').slice(0, 160),
        message: String(dumped?.message ?? dumped).slice(0, 512),
        stack: String(dumped?.stack ?? '').slice(0, 2048),
      };
      result.error.dispose();
      return { error };
    }
    const value = context.dump(result.value);
    result.value.dispose();
    return { value };
  };

  const nested = evalAndDispose(
    'function nestedGuest(level) { return level === 0 ? 42 : nestedGuest(level - 1); } nestedGuest(32)',
    'js1d-stack-valid-nested.js',
  );
  let recursion = null;
  let recovery = null;
  try {
    recursion = evalAndDispose(
      'function finiteDepth(depth) { return depth === 0 ? 0 : finiteDepth(depth - 1) + 1; } finiteDepth(100000)',
      'js1d-stack-finite-recursion.js',
    );
  } catch (error) {
    recursion = { hostException: `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}` };
  }
  try {
    recovery = evalAndDispose('6 * 7', 'js1d-stack-post-recursion-recovery.js');
  } catch (error) {
    recovery = { hostException: `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}` };
  }

  const beforeDispose = {
    stackLimitBytes,
    nested,
    recursion,
    recovery,
    contextAliveBeforeDispose: context.alive,
    runtimeAliveBeforeDispose: runtime.alive,
    runtimeDisposeAttempted: false,
  };
  writeLine({ stage: 'before-context-dispose', ...beforeDispose });

  let contextDisposed = false;
  let contextDisposeError = null;
  try {
    context.dispose();
    contextDisposed = true;
  } catch (error) {
    contextDisposeError = `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}`;
  }
  writeLine({
    stage: 'after-context-dispose',
    stackLimitBytes,
    contextDisposed,
    contextAlive: context.alive,
    contextDisposeError,
  });

  if (!contextDisposed) process.exit(23);
  try {
    runtime.dispose();
    writeLine({
      stage: 'after-runtime-dispose', stackLimitBytes, runtimeDisposed: true, runtimeAlive: runtime.alive,
    });
  } catch (error) {
    writeLine({
      stage: 'runtime-dispose-threw', stackLimitBytes,
      error: `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}`,
    });
    process.exit(24);
  }
  process.exit(0);
}

const bounds = [64, 128, 256, 512, 1024].map(kib => kib * 1024);
const controls = [];
for (const stackLimitBytes of bounds) {
  const child = spawnSync(process.execPath, [scriptPath, '--probe', String(stackLimitBytes)], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, JS1D_STACK_BOUNDARY_CHILD: '1' },
  });
  const records = parseRecords(child.stdout ?? '');
  const beforeDispose = records.find(record => record.stage === 'before-context-dispose');
  const afterContext = records.find(record => record.stage === 'after-context-dispose');
  const afterRuntime = records.find(record => record.stage === 'after-runtime-dispose');
  const recursionError = beforeDispose?.recursion?.error;
  const recursionErrorText = typeof recursionError === 'object'
    ? `${recursionError?.name ?? ''}: ${recursionError?.message ?? ''}`
    : String(recursionError ?? '');
  const hostTrap = Boolean(beforeDispose?.recursion?.hostException?.includes('Maximum call stack size exceeded'));
  const guestOverflow = /stack overflow/iu.test(recursionErrorText);
  const control = {
    stackLimitKiB: stackLimitBytes / 1024,
    wasmSha256,
    quickjsEmscripten: '0.32.0',
    executionEnvironment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      v8: process.versions.v8,
      hostBrowser: 'not applicable; this isolated WASM probe runs in Node.js',
    },
    configuredMemoryLimitBytes: 256 * 1024 * 1024,
    configuredInterruptBudgetMs: 2000,
    validNestedGuestExecution: beforeDispose?.nested ?? null,
    recursion: beforeDispose?.recursion ?? null,
    recovery: beforeDispose?.recovery ?? null,
    guestOverflow,
    hostTrap,
    contextDestroyed: Boolean(afterContext?.contextDisposed && afterContext?.contextAlive === false),
    runtimeDestroyed: Boolean(afterRuntime?.runtimeDisposed && afterRuntime?.runtimeAlive === false),
    runtimeDisposeAttempted: Boolean(afterContext?.contextDisposed),
    childExitCode: child.status,
    childSignal: child.signal,
    childTimedOut: child.error?.code === 'ETIMEDOUT',
    stdout: String(child.stdout ?? '').slice(-12_000),
    stderr: String(child.stderr ?? '').slice(-4_000),
  };
  controls.push(control);
  process.stdout.write(`${JSON.stringify({ stackLimitKiB: control.stackLimitKiB, childExitCode: control.childExitCode,
    childSignal: control.childSignal, guestOverflow, hostTrap, contextDestroyed: control.contextDestroyed,
    runtimeDestroyed: control.runtimeDestroyed, recovery: control.recovery })}\n`);
}

const lowBounds = controls.filter(control => control.stackLimitKiB <= 256);
const highBounds = controls.filter(control => control.stackLimitKiB >= 512);
const report = {
  schemaVersion: 1,
  experiment: 'JS-1D.1e pinned production WASM stack-boundary matrix',
  wasmSha256,
  quickjsEmscripten: '0.32.0',
  runner: { platform: process.platform, arch: process.arch, node: process.version, v8: process.versions.v8 },
  configuredMemoryLimitBytes: 256 * 1024 * 1024,
  configuredInterruptBudgetMs: 2000,
  isolation: 'one OS child process per stack bound; parent process records aborts without sharing runtimes',
  bounds: controls,
};
if (process.env.JS1D_STACK_BOUNDARY_OUTPUT) {
  writeFileSync(process.env.JS1D_STACK_BOUNDARY_OUTPUT, `${JSON.stringify(report, null, 2)}\n`);
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);

assert.equal(lowBounds.length, 3);
for (const control of lowBounds) {
  assert.equal(control.validNestedGuestExecution?.value, 42, `valid nested guest call at ${control.stackLimitKiB} KiB`);
  assert.equal(control.guestOverflow, true, `guest overflow classification at ${control.stackLimitKiB} KiB`);
  assert.equal(control.hostTrap, false, `no host trap at ${control.stackLimitKiB} KiB`);
  assert.deepEqual(control.recovery, { value: 42 }, `guest recovers at ${control.stackLimitKiB} KiB`);
  assert.equal(control.contextDestroyed, true, `context destroyed at ${control.stackLimitKiB} KiB`);
  assert.equal(control.runtimeDestroyed, true, `runtime destroyed at ${control.stackLimitKiB} KiB`);
  assert.equal(control.childExitCode, 0, `child process succeeded at ${control.stackLimitKiB} KiB`);
}
assert.equal(highBounds.length, 2);
for (const control of highBounds) {
  assert.equal(control.validNestedGuestExecution?.value, 42, `valid nested guest call at ${control.stackLimitKiB} KiB`);
  assert.equal(control.hostTrap, true, `host stack trap at ${control.stackLimitKiB} KiB`);
  assert.equal(control.contextDestroyed, true, `context destruction returned at ${control.stackLimitKiB} KiB`);
  assert.equal(control.runtimeDestroyed, false, `fatal runtime destruction is recorded at ${control.stackLimitKiB} KiB`);
  assert.ok(control.childSignal || control.childExitCode !== 0,
    `destructive control must remain isolated and fail nonzero at ${control.stackLimitKiB} KiB`);
}

