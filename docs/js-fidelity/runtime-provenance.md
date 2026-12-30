# Runtime provenance and configuration

Base: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`.

## Web runtime

| Property | Observed value | Evidence |
| --- | --- | --- |
| Wrapper | `quickjs-emscripten` 0.32.0 | `bun.lock` resolved package entry |
| Core | `quickjs-emscripten-core` 0.32.0 | `bun.lock` resolved package entry |
| WASM package | `@jitl/quickjs-wasmfile-release-sync` 0.32.0 | `bun.lock` resolved package entry |
| Variant | `RELEASE_SYNC` | `src/engine/js/runtime.ts` |
| Effective WASM URL | `/engine-wasm/quickjs.wasm` | `getQuickJSModule()` `locateFile` callback |
| Memory limit | 268,435,456 bytes | `ScriptRuntime.create()` |
| Stack limit | 1,048,576 bytes | `ScriptRuntime.create()` |
| Task interrupt budget | 2,000 ms | `taskBudgetMs` and interrupt handler |
| Evaluation | `evalCode`; modules delegate to classic script evaluation | `evalScript()` / `evalModule()` |
| Pending jobs | `executePendingJobs()` loop, capped at 10,000 iterations per pump | `pumpJobs()` |
| Disposal | abort active fetches, dispose bindings and retained handles, then dispose VM | `dispose()` |
| Shipped artifact SHA-256 | `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232` | `public/engine-wasm/quickjs.wasm` |

The package lock and build script establish the distribution package and effective variant. They do not identify the exact upstream QuickJS source commit embedded in the generated WASM. That provenance remains unresolved. A byte-for-byte comparison against the resolved package distribution has not yet been run in this workspace because dependencies are not installed.

## Android runtime

| Property | Observed value | Evidence |
| --- | --- | --- |
| QuickJS-NG revision | `6ec23107805f2bec02cd06d70eceee037c6095b9` | `scripts/build-android-runtime-smoke.sh`, `android/runtime/THIRD_PARTY_NOTICES.md` |
| Native build | CMake builds upstream `qjs` as a static library and `aurora_qjs_jni` as shared JNI library | `android/runtime/native/CMakeLists.txt` |
| Build flags | `QJS_BUILD_LIBC=OFF`, examples/CLI/install off, `BUILD_SHARED_LIBS=OFF` | CMake source |
| Runtime boundary | Java `NativeQuickJsRuntime` owns native handle and accepts memory/stack limits; Android guest bindings call native evaluation through the guest runtime | `NativeQuickJsRuntime.java`, `android/engine/guest-runtime.ts` |
| Runtime limits | 32 MiB runtime memory, 512 KiB runtime stack; guest limits 16 MiB memory, 256 KiB stack, 250 ms per default time budget | `NativeQuickJsRuntime.java` defaults and JNI `nativeCreate` |
| Evaluation | JNI uses `JS_Eval` in global or module mode; guest runtime supplies source, filename, module flag and origin | `quickjs_jni.c`, `guest-runtime.ts` |
| Native execution in this task | Not run | No candidate CI evidence yet |

The prompt-supplied prior instrumentation result is historical qualification evidence for the base, not execution evidence for this candidate.

