import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.argv[2];
if (!modulePath) {
  console.error('Usage: node tests/lua-wasm-smoke.mjs /path/to/lua-wasm-smoke.js');
  process.exit(2);
}

const imported = await import(pathToFileURL(resolve(modulePath)).href);
const createModule = imported.default;
assert.equal(typeof createModule, 'function', 'Emscripten module factory is exported');

const wasmModule = await createModule({ noInitialRun: true });
for (const name of [
  '_lua_wasm_smoke',
  '_luaL_newstate',
  '_lua_newstate',
  '_lua_close',
  '_luaL_loadbufferx',
  '_lua_pcallk',
  '_lua_sethook',
  '_luaL_requiref',
]) {
  assert.equal(typeof wasmModule[name], 'function', `${name} is exported from the Wasm module`);
}

assert.equal(wasmModule._lua_wasm_smoke(), 0, 'official Lua C API smoke harness succeeds');
console.log('Lua 5.4.9 WebAssembly exports are callable from JavaScript');
