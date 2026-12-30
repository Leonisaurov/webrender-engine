# JS-0C.1 Web API differential baseline

## Scope and provenance

The first JS-0C corpus is pinned to WPT `542a238f92a317d1c6bb0e4a172f8d75904b3435`. `wpt-selection.json` enumerates 14 upstream source files; all 14 are explicitly WPT-derived adaptations. No adapted fixture is counted as a full upstream WPT file pass. The 15 deterministic fixtures in `differential-fixtures.json` cover 57 typed assertions across exposure/descriptors, DOM mutation and identity, selectors, mutation records, events, traversal, Range, script text and ordering, and controlled pointer/keyboard input.

Normative references are in `web-api-normative-references.json`. Every assertion carries one or more reference IDs. Aurora runs through the built RenderEngine and its production QuickJS `ScriptRuntime`; Chromium runs the paired case using native page JavaScript and Web APIs. A guest sentinel confirms `QuickJSRuntime` execution and checks that guest globals do not appear on the host `window`. The runtime artifact is the production `dist/engine-wasm/quickjs.wasm` loaded by Aurora's `getQuickJSModule()` path. Its SHA-256 is `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`.

The oracle is Chrome for Testing 158.0.8127.88, revision `1727472`, archive SHA-256 `59e3b43f8b3aaa292238fbdcfb36a93127debd53e212510dcdc2cc8812b4b57e`; executable SHA-256 `1ce7865c612bd8a55b4a07b2df89350e408d603a52763b5902b48143b8033903`. The CDP product revision observed locally was `@0cefb18236a23db1ebb6b2bc040fbbaf8cbe759e`. Fixtures use the same local origin and document bytes, 640×480 viewport, DPR 1, default zoom/scroll, reduced-motion and light color-scheme preferences, and no external resources. The resolved local sans-serif font was OpenAI Sans (`6b99d0284d5ed15733ea855fdacc8503d1f5e1b3945b02317d27773daa21d9dc`); assertions do not depend on layout geometry.

## Prepublication execution

A local execution of the selected corpus completed all 15 cases and all 57 assertions. Aurora matched the pinned normative expectations for 38 assertions and failed 19. Chromium matched all 57. There were no timeouts, unsupported prerequisites, omitted cases, omitted assertions, or harness execution failures. The timer cancellation case confirms a guest timeout callback is canceled and both timer globals are present. The 19 mismatches remain a failing conformance result and are not hidden by the oracle. The standalone integrity suite has 19 executable checks; the differential runner also performs actual QuickJS guest assertion, exception-capture and guest/host isolation checks before corpus execution.

The candidate selection was frozen before exact-SHA CI execution. Preliminary local exploration found an incorrect expected value for capture-phase `stopPropagation()`; the pinned WPT source `Event-stopPropagation-cancel-bubbling.html` and DOM event dispatch algorithm were inspected, and the expected value was corrected with no cases removed. The added timer cancellation fixture came from the required lifecycle coverage audit. These refinements are disclosed here; the preliminary run is not represented as exact-SHA evidence. The exact-SHA CI run and uploaded artifact are recorded below and in `reproducibility.json`.

## Observed Aurora discrepancies

- Web IDL exposure: no guest `EventTarget` global/prototype or `Node` global/prototype was available to the probe. `Event` was available. Their actual constructor and descriptor observations are retained as `undefined`/`null` values.
- DOM argument/error paths: `appendChild(null)`, `removeChild` with a missing child, and `removeChild` with a non-Node did not produce the expected TypeError/NotFoundError values.
- Event dispatch error paths: dispatching an uninitialized Event and `null` did not produce the expected InvalidStateError/TypeError values. In the normative capture-phase stop case, Aurora still invoked the same-target bubble listener, while the pinned WPT-derived expectation and Chromium both suppress it.
- Range: invalid start offset produced `RangeError` where the normative expectation is `IndexSizeError`.
- Page lifecycle: the classic inline script ran and its thrown TypeError was observed; its queued Promise microtask had not run when the paired lifecycle observation completed.
- Timer cancellation: guest `setTimeout` and `clearTimeout` are exposed, and a cleared callback did not run in either environment.
- Real host input: Chromium recorded trusted pointerdown/pointerup/click and keyboard sequences. Aurora recorded no corresponding guest event records for the controlled CDP mouse and key inputs. Synthetic dispatch results remain separate from these real-input cases.

The result artifact contains each exact expected, Aurora, and Chromium value plus its category. The CSS workstream’s latest remote evidence uses Chromium 158.0.8127.0; this JS workstream pins 158.0.8127.88. The same major line is used, but the patch versions remain distinct and are recorded separately pending cumulative cross-workstream coordination. Matching Chromium behavior is not used as the normative authority; all selected Chromium observations matched the fixture's cited normative expectation in this run.

## Guest exposure reconciliation

The exact-CI `guest-exposure-reconciliation.json` links 23 observed inventory capability IDs across the one selected web-bootstrap source surface: 18 rows have all linked assertions pass and 5 rows have at least one observed failure. Eight runtime exposure candidates have no exact inventory row and remain unrepresented. These counts describe only the linked assertion scope. The sidecar links execution assertions to the existing web inventory capability IDs. Only member rows with explicit assertion links receive execution statuses; the report does not mark a whole interface verified from an exposure probe. Constructor/prototype candidates that lack exact inventory rows remain in the selection's unrepresented-candidate list. The inventory source-census findings for CSSOM, WebGPU, Media, Android, and other unselected surfaces remain open.

## Test262 failure dispositions

`test262-failure-dispositions.json` preserves all 29 failures from the accepted JS-0B run with stable execution IDs, test hashes, metadata, original diagnostic, and classification. The register has 10 unresolved Error.stack/source-specification discrepancies, 8 cases outside the initially evidenced API boundary, 1 documented unsupported module case, 6 explicit resource-management cases outside the documented language scope, and 4 staging async-syntax cases pending proposal/specification disposition. The original 507 passed / 29 failed baseline is unchanged.

## Reproduction

```sh
npm run build
scripts/install-js-fidelity-chromium.sh /path/to/chrome-for-testing
node scripts/serve.mjs --port 3000 --dir dist
CHROMIUM_PATH=/path/to/chrome-for-testing/chrome-linux64/chrome \
  node scripts/js-differential-lab.mjs --wpt /path/to/pinned-wpt \
  --output artifacts/js-fidelity/results.json
node scripts/validate-js-differential-evidence.mjs artifacts/js-fidelity
node --test tests/js-differential-lab.test.mjs
```

A nonzero laboratory exit is expected when Aurora conformance assertions fail. The completed result and sidecar artifacts are still written and uploaded by CI.


## Exact candidate-SHA CI evidence

Candidate `1523d45d23d00c191c4e1d8e2b0823598d5965c4` ran workflow `52696039490`, job `163083956234`. The workflow completed 15/15 cases and 57/57 assertions: 38 Aurora passes, 19 Aurora failures, 57 Chromium expected-result passes, zero timeouts, zero unsupported cases, and zero omissions. The runner’s conformance step failed on the observed Aurora results as designed; the evidence integrity validator passed and the 19/19 harness integrity suite passed. The full artifact is `18218331171`, named `js-fidelity-differential-1523d45d23d00c191c4e1d8e2b0823598d5965c4`, SHA-256 `8a865f2392b0e4af73f62350741ef0c8d4506996e75144c871bfaa2ef951ede2`.

The same candidate’s CI provenance comparison found all four artifacts byte-identical using `Buffer.equals`: shipped public WASM, installed package distribution, effective `dist/engine-wasm/quickjs.wasm`, and secondary production copy. Each is 503,134 bytes with SHA-256 `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232` and Git blob `1815757b9a01a3e9a2eac80fc6e6ef3a6db566b9`. Package README provenance identifies QuickJS `2025-09-13+f1139494`, commit `f1139494d18a2053630c5ed3384a42bb70db3c53`; that is distribution metadata provenance, not a binary reconstruction claim. Production limits remained 256 MiB memory, 1 MiB stack, and 2,000 ms interrupt budget.

The same candidate passed inventory validation in run `52696039434`, job `163083955837`, with 15/15 tests. The unchanged Test262 workflow ran automatically after push: run `52696039424`, job `163083956037`, artifact `18217518821`; it preserved the 536-variant baseline at 507 pass and 29 fail, with its page integration and artifact upload successful. Existing exact-candidate browser regression checks passed: `features.mjs` 187/187, `interactions.mjs` 13/13, and `script-runtime-lazy.mjs` passed.
