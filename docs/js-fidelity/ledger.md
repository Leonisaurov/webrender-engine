# Aurora Phase XVI-JS ledger

## JS-0 baseline snapshot

Status: **incomplete; not qualified**.

The working branch starts at `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`, which is both the verified `origin/main` and the exact source SHA specified for this assignment. The requested branch did not exist at preflight. The checkout was clean, and no JS-fidelity pull request was found. Phase XV consolidation commit `b6b613f258edab8553f4340fafb2b23284ee8f9c` is the second parent of the qualified merge.

This ledger currently records source-backed runtime facts and qualification requirements. It does not claim that a Test262, WPT, differential, or candidate-SHA regression baseline has run. Those omissions block JS-0 completion and any draft PR.

## Verified source facts

| Area | Evidence | Status |
| --- | --- | --- |
| Web QuickJS wrapper | `quickjs-emscripten` and `@jitl/quickjs-wasmfile-release-sync` resolve to 0.32.0 in `bun.lock` | Source/lockfile verified |
| Web variant | `RELEASE_SYNC`; WASM loaded from `/engine-wasm/quickjs.wasm` | Source verified |
| Web limits | 256 MiB memory, 1 MiB stack, 2,000 ms interrupt budget | Source verified |
| Web lifecycle | Runtime and context created lazily; `dispose()` aborts fetches and disposes bindings, handles, and VM | Source inspection only |
| ES modules | `evalModule()` delegates to script evaluation; ES module imports are not supported by this variant | Source verified |
| Android QuickJS-NG | Smoke script pins `6ec23107805f2bec02cd06d70eceee037c6095b9` | Script pin verified |
| Android build flags | CMake disables libc, examples, CLI, install; static library is linked into JNI | Source verified |
| Android native conformance | Existing instrumentation evidence is historical base evidence only; this branch has not run native instrumentation | Pending |
| WASM provenance | Shipped artifact SHA-256 is recorded in `runtime-provenance.md`; build path selects `@jitl/quickjs-wasmfile-release-sync` | Distribution match/upstream revision not established |

## Qualification blockers

1. No executable Test262 harness or selected Test262 cases have been added or run against Aurora's guest runtime.
2. No WPT selection, runner, or Aurora-versus-pinned-Chromium differential has been executed.
3. No structured network/lifecycle fixture baseline or harness-integrity fault injection has been run.
4. The capability inventory is a source-backed starting map, not a complete member-level cross-platform universe. Dynamic descriptors and behavior remain unverified.
5. No JS-0 candidate-SHA cumulative Core/Lua workflow has run, and no CI evidence exists for this branch.
6. Android-native execution for this candidate remains pending.
7. No JS-1 defects have been qualified with reproducible baseline results; the candidate register is intentionally empty pending execution evidence.

## Next qualification sequence

1. Implement and fault-inject the bounded guest-runtime Test262/WPT runners and evidence schema.
2. Expand `inventory.json` from the current family-level map using source scans and controlled guest probes, retaining explicit omissions.
3. Execute every selected case on the candidate commit in bounded CI and preserve artifacts even for conformance failures.
4. Run the required existing web regressions on the exact candidate source SHA; allow existing required workflows, including Android, to run unchanged.
5. Record CI run/job IDs, artifacts, counts, failures, and exact checked-out SHAs before deciding whether the evidence is stable enough for a draft PR.

