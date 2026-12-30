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

The pinned package versions identify the wrapper and WASM distribution package. The installed distribution README identifies embedded upstream QuickJS as `2025-09-13+f1139494`, commit `f1139494d18a2053630c5ed3384a42bb70db3c53`; this is package-published provenance, not an independent reconstruction from the binary. The comparison script hashes the shipped public artifact, installed package distribution, effective build artifact and secondary copied artifact and compares bytes. Its machine-readable output is `artifacts/js-fidelity/runtime-provenance-comparison.json` in CI artifacts. The effective runtime is `dist/engine-wasm/quickjs.wasm`: `getQuickJSModule()` selects `RELEASE_SYNC` and `locateFile` maps `.wasm` to `/engine-wasm/quickjs.wasm`. The runner instantiates the same pinned package variant with those exact effective bytes. The installed-package comparison must be present in the candidate CI artifact; JS-0B must not infer equivalence when that check fails.

The comparison script now performs `Buffer.equals` for each claimed pairwise byte comparison in addition to hashing and size checks. The local JS-0C.1 Chrome for Testing executable SHA-256 is `1ce7865c612bd8a55b4a07b2df89350e408d603a52763b5902b48143b8033903`; archive SHA-256 and CDP revision are recorded per execution artifact.

The local comparison for the 90bb959 starting checkout found all four files byte-identical: 503,134 bytes, SHA-256 `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`, and source Git blob `1815757b9a01a3e9a2eac80fc6e6ef3a6db566b9`. Candidate-SHA CI recomputes this evidence after build.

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
