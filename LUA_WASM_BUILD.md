# Lua 5.4.9 WebAssembly build foundation

This isolated build smoke harness compiles the official Lua 5.4.9 C sources; it
does not use the Seis Tonos AST interpreter or QuickJS to execute the sample.
The generated files are build artifacts and default to
`/tmp/aurora-lua-5.4.9-wasm`.

## Upstream source and license

- Source: <https://www.lua.org/ftp/lua-5.4.9.tar.gz>
- SHA-256: `2335b6c582a52654f94612bf10d2f4672805d05329aa6568b1d8cd9e5c6fb8e6`
- License: Lua.org, PUC-Rio, MIT license, reproduced with the source at
  `doc/readme.html` and <https://www.lua.org/license.html>.
- The build script verifies the archive checksum and the source version before
  compiling. It accepts `LUA_SRC=/path/to/lua-5.4.9/src` to use a local source
  tree, including `/workspace/work/lua-5.4.9/src` when present.

## Build and smoke test

Requires a locally activated Emscripten SDK (`emcc`) and Node.js. No npm
dependencies are added. Run:

```sh
scripts/build-lua-wasm.sh
```

The script emits a modularized Emscripten JavaScript loader and Wasm module,
exports the Lua C API entry points needed by the prototype adapter, then runs
`tests/lua-wasm-smoke.mjs`. Set `OUT_DIR` to change the output directory and
`LUA_SRC` to select a local source tree.

The C harness creates a state with a 12 MiB custom allocator quota, opens only
the base, table, string, math, UTF-8, and coroutine libraries, removes
`loadfile`, `dofile`, and `collectgarbage`, and asserts that `io`, `os`, `debug`,
`package`, and `require` are absent. It also exercises source loading,
metatables, Lua integer semantics, printing, allocator failure, and an
instruction-count hook. Lua 5.4.9 copies the installed hook and extraspace when
creating standard coroutines, which the smoke test checks.

These controls demonstrate the C API and are not a complete page sandbox. The
hook cannot interrupt a blocking C/host callback, separate Lua states in one
Wasm instance share the instance's linear memory ceiling, and callbacks or
custom-created threads need review when integrated into Aurora. The harness
does not implement Aurora bindings, async script scheduling, or Android JNI.
