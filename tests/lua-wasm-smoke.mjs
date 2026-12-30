import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.argv[2];
assert.ok(modulePath, 'Pass the generated Lua smoke module path');
const { default: createLuaWasmSmokeModule } = await import(pathToFileURL(resolve(modulePath)).href);
const module = await createLuaWasmSmokeModule({ noInitialRun: true });
assert.equal(module._lua_wasm_smoke(), 0, 'Official Lua C API and sandbox smoke');
