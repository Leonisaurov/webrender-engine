# Aurora Phase XVI-JS ledger

## JS-0 baseline snapshot

Status: **JS-0A partial source inventory; not complete**.

The working branch starts at `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`, which is both the verified `origin/main` and the exact source SHA specified for this assignment. The requested branch did not exist at preflight. The checkout was clean, and no JS-fidelity pull request was found. Phase XV consolidation commit `b6b613f258edab8553f4340fafb2b23284ee8f9c` is the second parent of the qualified merge.

The preliminary seven-row taxonomy has been extended to 1,745 member rows, 61 interface groups and seven generated-table registrations. Runtime facts and known assertion locations are recorded, and a validator with seven negative self-tests has been added. This remains a partial source inventory: the full Android bootstrap, WebGPU object fields, all Media guest members, exact descriptors, and complete member-to-test mapping are not fully enumerated. See `findings.md` for the exact audit gaps. No Test262, WPT, differential, native Android or candidate-SHA regression baseline has run; those are later qualification work, separate from the remaining JS-0A source audit.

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

## JS-0A source-inventory blockers

1. Android bootstrap class/prototype members, WebGPU object fields, and full Media wrapper members remain incompletely enumerated.
2. Web constructor/bootstrap descriptors and all RPC-to-guest mappings need source-level reconciliation.
3. Existing assertion mapping is incomplete beyond 11 member rows.

## Later qualification blockers

1. No executable Test262 harness or selected Test262 cases have been added or run against Aurora's guest runtime.
2. No WPT selection, runner, or Aurora-versus-pinned-Chromium differential has been executed.
3. No structured network/lifecycle fixture baseline or harness-integrity fault injection has been run.
4. Member descriptors and behavior still require execution-backed inventory checks, including the additional source census gaps above.
5. No JS-0 candidate-SHA cumulative Core/Lua workflow has run, and no CI evidence exists for this branch.
6. Android-native execution for this candidate remains pending.
7. No JS-1 defects have been qualified with reproducible baseline results; the candidate register is intentionally empty pending execution evidence.

## Next qualification sequence

1. Implement and fault-inject the bounded guest-runtime Test262/WPT runners and evidence schema.
2. Expand `inventory.json` from the current family-level map using source scans and controlled guest probes, retaining explicit omissions.
3. Execute every selected case on the candidate commit in bounded CI and preserve artifacts even for conformance failures.
4. Run the required existing web regressions on the exact candidate source SHA; allow existing required workflows, including Android, to run unchanged.
5. Record CI run/job IDs, artifacts, counts, failures, and exact checked-out SHAs before deciding whether the evidence is stable enough for a draft PR.

