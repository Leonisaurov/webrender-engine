// Differential corpus copied from Leonisaurov/seis-tonos under its MIT license.
// Run with LUA_BIN pointing to an official Lua 5.4 CLI executable.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Interpreter, LuaError } from '../src/engine/lua/vendor/seis-tonos/interp.ts';
import { fromBytes } from '../src/engine/lua/vendor/seis-tonos/lexer.ts';
import { cases } from '../src/engine/lua/vendor/seis-tonos/tests/lua-cases.mjs';

const luaBin = process.env.LUA_BIN;
if (!luaBin || !existsSync(luaBin)) {
  console.error('Define LUA_BIN con la ruta al binario oficial Lua 5.4.');
  process.exit(2);
}
const version = execFileSync(luaBin, ['-v'], { encoding: 'utf8' });
if (!/Lua 5\.4\./.test(version)) {
  console.error(`Se esperaba Lua oficial 5.4; se encontró: ${version.trim()}`);
  process.exit(2);
}

function reference(source) {
  try {
    return { ok: true, out: execFileSync(luaBin, ['-'], {
      input: source, encoding: 'utf8', timeout: 20_000,
      env: { ...process.env, LUA_INIT: '' },
    }) };
  } catch (error) {
    return { ok: false, out: `${error.stdout ?? ''}`, error: String(error.stderr ?? error.message) };
  }
}

function interpreter(source) {
  const vm = new Interpreter();
  vm.maxSteps = 8_000_000;
  vm.maxMillis = 30_000;
  try {
    vm.loadChunk(source, 'stdin');
    return { ok: true, out: fromBytes(vm.out.join('')) };
  } catch (error) {
    return {
      ok: false,
      out: fromBytes(vm.out.join('')),
      error: error instanceof LuaError ? error.message : String(error?.message ?? error),
    };
  }
}

function matches(actual, expected) {
  if (typeof expected === 'function') return !!expected(actual);
  if (expected instanceof RegExp) return expected.test(actual);
  return actual === expected;
}

let passed = 0;
let skipped = 0;
const failures = [];
for (const test of cases) {
  if (test.skip) {
    skipped++;
    continue;
  }
  const actual = interpreter(test.source);
  let problem = '';
  if (test.expect !== undefined) {
    const actualValue = test.expectError ? actual.error ?? '' : actual.out;
    if ((test.expectError ? actual.ok : !actual.ok) || !matches(actualValue, test.expect)) {
      problem = `esperado ${String(test.expect)}; obtenido ${JSON.stringify(actualValue)}`;
    }
  } else {
    const expected = reference(test.source);
    if (test.compareError) {
      if (expected.ok !== actual.ok) problem = `Lua oficial ok=${expected.ok}, Aurora ok=${actual.ok}`;
    } else if (expected.ok !== actual.ok) {
      problem = `Lua oficial ok=${expected.ok}, Aurora ok=${actual.ok}`;
    } else if (expected.out !== actual.out) {
      problem = `salida oficial ${JSON.stringify(expected.out)}; Aurora ${JSON.stringify(actual.out)}`;
    }
  }
  if (problem) failures.push({ name: test.name, problem });
  else passed++;
}

for (const failure of failures) console.error(`FAIL ${failure.name}: ${failure.problem}`);
console.log(`Lua differential ${version.trim()}: ${passed}/${cases.length - skipped} pasan, ${skipped} omitidas por limitaciones conocidas del intérprete.`);
if (failures.length) process.exit(1);
