import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Document } from '../src/engine/dom/nodes';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { cases } from '../src/engine/lua/vendor/seis-tonos/tests/lua-cases.mjs';
import { luaWasmCases } from './lua-wasm-cases.mjs';

const luaBin = process.env.LUA_BIN;
assert.ok(luaBin && existsSync(luaBin), 'Define LUA_BIN con la ruta al binario oficial Lua 5.4.');
const version = execFileSync(luaBin, ['-v'], { encoding: 'utf8' });
assert.match(version, /Lua 5\.4\./, `Se esperaba Lua oficial 5.4; se encontró: ${version.trim()}`);
const nameFilter = process.env.LUA_CASE_FILTER;

const intentionalLimits = new Map<string, string>([
  ['os.time y os.date', 'la biblioteca os no se expone a páginas'],
  ['os.clock y difftime', 'la biblioteca os no se expone a páginas'],
  ['load', 'la carga dinámica de código se deshabilitó por seguridad'],
  ['load error de sintaxis', 'la carga dinámica de código se deshabilitó por seguridad'],
  ['bucle de tres millones', 'supera deliberadamente el presupuesto de 250.000 instrucciones'],
  ['aplazado: hilo muerto que nadie cierra no cierra nada', 'collectgarbage no se expone a páginas'],
]);

type Actual = { ok: boolean; out: string; error?: string };
type DifferentialCase = (typeof cases)[number];

function reference(source: string): Actual {
  try {
    return { ok: true, out: execFileSync(luaBin!, ['-'], {
      input: source,
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, LUA_INIT: '' },
    }) };
  } catch (error: any) {
    return { ok: false, out: String(error.stdout ?? ''), error: String(error.stderr ?? error.message) };
  }
}

function matches(actual: string, expected: unknown): boolean {
  if (typeof expected === 'function') return Boolean((expected as (value: string) => unknown)(actual));
  if (expected instanceof RegExp) return expected.test(actual);
  return actual === expected;
}

function createEngine(logs: string[][], errors: string[]) {
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const document = new Document();
  const engine: any = {
    document,
    viewport: { width: 800, height: 600 },
    invalidateGuard: 0,
    invalidateScopedDom() {},
    invalidate() {},
    requestPaint() {},
    reportError(error: unknown) { errors.push(String((error as Error)?.message ?? error)); },
    log(parts: unknown[]) { logs.push(parts.map(String)); },
    scheduleTimeout(callback: () => void) { const id = nextTimer++; timers.set(id, callback); return id; },
    scheduleInterval(callback: () => void) { const id = nextTimer++; timers.set(id, callback); return id; },
    scheduleRaf(callback: (time: number) => void) { const id = nextTimer++; timers.set(id, () => callback(16)); return id; },
    clearTimer(id: number) { timers.delete(id); },
    cancelRaf(id: number) { timers.delete(id); },
  };
  document._engine = engine;
  return engine;
}

const allCases = [...cases, ...luaWasmCases] as DifferentialCase[];
const selectedCases = allCases.filter((test) => !nameFilter || test.name.includes(nameFilter));
let passed = 0;
let skipped = 0;
const failures: Array<{ name: string; problem: string }> = [];
for (const test of selectedCases) {
  const policyReason = intentionalLimits.get(test.name);
  if (policyReason) {
    skipped++;
    continue;
  }

  const logs: string[][] = [];
  const errors: string[] = [];
  const runtime = await LuaScriptRuntime.create(createEngine(logs, errors));
  let actual: Actual;
  try {
    const ok = await runtime.execute(test.source, 'stdin');
    actual = { ok, out: logs.map((parts) => `${parts.join('\t')}\n`).join(''), error: errors.join('\n') };
  } finally {
    runtime.dispose();
    (globalThis as any).gc?.();
  }

  let problem = '';
  if (test.expect !== undefined) {
    const actualValue = test.expectError ? actual.error ?? '' : actual.out;
    if ((test.expectError ? actual.ok : !actual.ok) || !matches(actualValue, test.expect)) {
      problem = `esperado ${String(test.expect)}; obtenido ${JSON.stringify(actualValue)}`;
    }
  } else {
    const expected = reference(test.source);
    if (expected.ok !== actual.ok) {
      problem = `Lua oficial ok=${expected.ok}; VM Aurora ok=${actual.ok}${actual.error ? ` (${actual.error})` : ''}`;
    } else if (expected.ok && expected.out !== actual.out) {
      problem = `salida oficial ${JSON.stringify(expected.out)}; VM Aurora ${JSON.stringify(actual.out)}`;
    }
  }
  if (problem) failures.push({ name: test.name, problem });
  else passed++;
}

for (const failure of failures) console.error(`FAIL ${failure.name}: ${failure.problem}`);
console.log(`Aurora Lua/Wasm diferencial ${version.trim()}: ${passed}/${selectedCases.length - skipped} pasan; ${skipped} omisiones por políticas de seguridad o cuota.`);
if (skipped) {
  for (const [name, reason] of intentionalLimits) console.log(`OMITIDA ${name}: ${reason}`);
}
if (failures.length) process.exitCode = 1;
