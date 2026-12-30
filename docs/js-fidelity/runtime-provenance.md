# Runtime provenance and configuration

Base: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`.

## Web QuickJS distribution

| Property | Verified value | Source |
| --- | --- | --- |
| Wrapper / core / distribution | `quickjs-emscripten` 0.32.0 / `quickjs-emscripten-core` 0.32.0 / `@jitl/quickjs-wasmfile-release-sync` 0.32.0 | `bun.lock` |
| Selected variant | `RELEASE_SYNC` | `src/engine/js/runtime.ts:getQuickJSModule` |
| Runtime settings | 268,435,456-byte memory limit; 1,048,576-byte stack limit; 2,000 ms interrupt budget | `ScriptRuntime.create`; `taskBudgetMs` |
| Evaluation / jobs | `evalCode`; `evalModule` delegates to script evaluation; pending jobs drain up to 10,000 iterations per pump | `evalScript`, `evalModule`, `pumpJobs` |
| Shipped artifact | `public/engine-wasm/quickjs.wasm`; 503,134 bytes; SHA-256 `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`; Git blob `1815757b9a01a3e9a2eac80fc6e6ef3a6db566b9` | Recomputed from checkout |
| Production copies | Build copies shipped artifact to `dist/engine-wasm/quickjs.wasm`; separately copies installed distribution's `dist/emscripten-module.wasm` to `dist/assets/emscripten-module.wasm` when present | `scripts/build.mjs` |

The pinned package versions identify the wrapper and WASM distribution package. They do **not** establish the exact upstream QuickJS version or commit embedded in that distribution. The `public/engine-wasm/quickjs.wasm` file is the artifact the build ships. Its byte-for-byte identity with the installed package's `dist/emscripten-module.wasm` has not been established; dependencies are not installed in this workspace, so that comparison is pending JS-0B. No provenance match is inferred.

## Android QuickJS-NG runtime layers

The Android configuration has two runtime layers. Values below separate the generic Java defaults from the browser's explicit constructor arguments and the limits JNI applies to page guest runtimes.

| Layer | Memory | Stack | Time | Actual consumer |
| --- | ---: | ---: | ---: | --- |
| Generic `NativeQuickJsRuntime` defaults | 32 MiB | 512 KiB | 250 ms | No-argument Java constructor delegates to the explicit constructor with these values |
| Android browser engine runtime | 64 MiB | 512 KiB | 40,000 ms per `evaluate`/`evaluateAwaitingPromise` call | `AuroraNativePageLoader.ensureRuntimeLoaded()` passes 64 MiB and the generic stack default; loader passes `EVALUATION_BUDGET_MS` to evaluation calls |
| Page guest runtime defaults | 16 MiB | **512 KiB** | 250 ms | Java constructor passes guest defaults to JNI `nativeCreate`; native host state retains them |
| Effective JNI guest cap | up to 16 MiB | up to 512 KiB | up to 250 ms per guest evaluation | `create_guest_runtime()` applies `JS_SetMemoryLimit`, `JS_SetMaxStackSize`, and `JS_SetInterruptHandler`; native creation clamps requested limits to compile-time maxima |

Evidence: `android/runtime/src/com/aurora/runtime/NativeQuickJsRuntime.java` (constants and constructors), `android/browser/src/dev/aurora/browser/AuroraNativePageLoader.java` (`PAGE_MEMORY_LIMIT_BYTES`, `EVALUATION_BUDGET_MS`, and `ensureRuntimeLoaded`), and `android/runtime/native/quickjs_jni.c` (`nativeCreate`, `create_guest_runtime`, and guest deadline handler). The Java guest stack default is 512 KiB, not 256 KiB. Generic runtime values are defaults; the browser engine memory is explicitly overridden to 64 MiB. Candidate native execution has not been performed in JS-0A.

The upstream QuickJS-NG source pin is `6ec23107805f2bec02cd06d70eceee037c6095b9`, recorded by `scripts/build-android-runtime-smoke.sh` and `android/runtime/THIRD_PARTY_NOTICES.md`. `android/runtime/native/CMakeLists.txt` builds `qjs` statically, disables libc, examples, CLI and install targets, and links `aurora_qjs_jni` against it.
