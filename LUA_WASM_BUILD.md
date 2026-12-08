# Lua 5.4.9 WebAssembly runtime

Aurora compiles the official Lua 5.4.9 C sources to Wasm and runs Lua page
source in that VM. Neither the Seis Tonos AST interpreter nor QuickJS executes
Lua page programs. The production C adapter is
`src/engine/lua/wasm/aurora_lua.c`; a separate CLI-free C smoke harness checks
the underlying Lua C API and resource controls.

## Upstream source and license

- Source: <https://www.lua.org/ftp/lua-5.4.9.tar.gz>
- SHA-256: `2335b6c582a52654f94612bf10d2f4672805d05329aa6568b1d8cd9e5c6fb8e6`
- License: Lua.org, PUC-Rio, MIT license, reproduced with the source at
  `doc/readme.html` and <https://www.lua.org/license.html>.
- The build script verifies the archive checksum and the source version before
  compiling. It accepts `LUA_SRC=/path/to/lua-5.4.9/src` to use a local source
  tree, including `/workspace/work/lua-5.4.9/src` when present.
The compiler uses Lua's upstream default `-DLUA_COMPAT_5_3` profile, matching
the official 5.4.9 CLI build for compatibility behaviors such as `__le` falling
back to `__lt`.

## Build and smoke test

Requires a locally activated Emscripten SDK (`emcc`) and Node.js. No npm
dependencies are added. Run:

```sh
scripts/build-lua-wasm.sh
```

The script builds a Node smoke module under `${TMPDIR}/aurora-lua-5.4.9-wasm`,
runs `tests/lua-wasm-smoke.mjs`, and generates the production Emscripten loader
and Wasm module under `public/lua-wasm/`. The production artifact exposes a
narrow `aurora_lua_*` adapter plus selected C API functions for stack values.
`scripts/build.mjs` copies those artifacts to `dist/lua-wasm/`.

Set `OUT_DIR` to change the temporary smoke output, `RUNTIME_OUT_DIR` to change
the production artifact directory, and `LUA_SRC` to select a local source tree.
The runtime factory is instantiated once per document, giving each Lua runtime
its own Wasm memory.

Both the smoke harness and production state use a 12 MiB per-state allocator
quota and a host-owned instruction-count hook. The production module starts at
16 MiB and has a 128 MiB Wasm memory ceiling per document. It opens only base,
table, string, math, UTF-8, and coroutine libraries; removes file loading,
`load`, and `collectgarbage`; and replaces `print` with Aurora's console bridge.
The smoke harness also asserts `io`, `os`, `debug`, `package`, and `require` are
absent, and exercises source loading, metatables, integer semantics, allocator
failure, ordering metamethods, and hook inheritance by coroutines.

These controls do not establish a complete page sandbox. Aurora applies partial,
restrictive origin checks to `fetch`/XHR, classic scripts, and resources whose
text or bytes the engine reads; it rejects redirects before following them on
those bridges, validates final URLs before exposing response bodies, and omits
host credentials for virtual-origin requests. `FontFace.load()` does not expose
redirect-mode control. This is not a complete Same-Origin Policy or CSP
implementation.
Browser CORS still sees Aurora's real host origin, the hook cannot interrupt a
blocking C/host callback, total memory has no cross-document quota, and the host
bindings still need adversarial review. The web runtime includes DOM userdata,
event/timer references, `task.spawn`, and `task.wait`; Android JNI and a native
backend are out of scope for this branch.
