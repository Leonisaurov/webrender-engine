# JS-0B execution baseline and later JS-0C plan

Corpus pins remain unchanged: Test262 `3bdf15a6e251c469fea90cc613486b84272785a7`; WPT `542a238f92a317d1c6bb0e4a172f8d75904b3435`.

| Inventory family | Test262 scope to select | WPT directories / fixture scope |
| --- | --- | --- |
| ECMAScript intrinsics | language, built-ins, classes, closures, accessors, Proxy/Reflect, JSON, RegExp, Promise jobs; positive/negative parse/runtime cases | Not applicable; Test262 owns the language corpus |
| Runtime/lifecycle | async tests only where the guest harness can signal completion; timer/microtask wrappers separately characterized | `html/semantics/scripting-1/`, script ordering and lifecycle fixtures adapted only with preserved identity/assertions |
| DOM/document | no language claims inferred from DOM tests | `dom/`, focused existing-tree/member cases for nodes, mutation, traversal, forms, Range and Selection |
| Events/interaction | not applicable | `dom/events/`, selected `uievents/` with Aurora guest dispatch and input fixture |
| CSSOM/geometry | not applicable | `css/cssom/`, `css/cssom-view/`, `geometry/`; geometry comparisons must identify CSS/layout ownership |
| Network/resources/state | not applicable | `fetch/`, `xhr/`, `url/`, `url/URLSearchParams/`, `webstorage/`; only deterministic local fixtures |
| Graphics/Media | not applicable | Existing Canvas/WebGL/WebGPU/media tests only within the frozen base capability boundary; reuse existing qualification evidence, no expansion |

Every selected Test262 file must retain path and source commit, flags, includes, features, negative metadata, async status, realm requirements, expected result, actual guest result and disposition. `assert.js` and `sta.js` must be loaded from the pinned corpus. Strict and non-strict cases run according to metadata. Negative parse and runtime tests compare expected phase/error. Async tests require completion and bounded timeout. No Node or Chromium substitution may produce an Aurora pass.

The runner must instantiate the actual shipped WASM-backed `ScriptRuntime` for the web guest. The host Chromium may provide a controlled fixture/rendering oracle only; its native DOM must not serve guest behavior. WPT cases requiring unsupported host prerequisites must be reported as unsupported with reasons. Adaptations preserve source identity and assertions and are labeled WPT-derived.

Differential fixtures must pin Chromium and control viewport, DPR, fonts, fixture URL/origin, network responses, time and asynchronous ordering. Compare values/types, descriptors, exceptions, identity/tree, mutation records, event order, async completion, post-mutation geometry and network results. Capture JSON raw outcomes and failure/omission dispositions.

Native-only register: execute selected Android cases in the existing native QuickJS-NG instrumentation path, especially language semantics, guest resource limits/interrupts, disposal/isolation and platform-only APIs. Node execution of `tests/android-guest-runtime.mjs` is host-contract coverage and does not establish native language conformance.

Reuse the existing exact-base Core/Lua, JS-related web regressions, network, scheduler, forms, binary Fetch, geometry and Lua interoperability suites. Do not rerun the old qualified base merely to restate its result. Run candidate source SHA gates in CI and record source HEAD, PR head/base and merge-ref separately.

JS-0B now has a frozen 272-file selection and an executable intrinsic runtime runner; see `test262-selection.json`, `test262-runner.md`, and `test262-baseline.md`. The current local baseline is 536 executed variants with 29 failures retained. The exact candidate-SHA CI run is authoritative for delivery. JS-0C.1 now has a pinned 15-fixture, 57-assertion Web API differential baseline; see `web-api-differential-report.md`, `wpt-selection.json`, and the exact-SHA CI artifacts recorded in `reproducibility.json`. The initial run must preserve implementation failures as a failed conformance verdict. Broader CSSOM/geometry, network/resource/state, Android native verification, Graphics/Media census reconciliation, and cumulative integration remain scheduled. The nine open/partial JS-0A source census findings remain mandatory and unchanged.
