# CSS-1E JavaScript integration handoff

## Revisions inspected

- CSS workstream: `consolidation/css-fidelity` at `93566943979cd23a5f23a01376c0b17aceade721` (CSS-1E executable candidate; exact CSS qualification passed in run `52827823641`, artifact `18271398761`).
- JavaScript workstream: `consolidation/js-fidelity` at `21320c3dc1666641906bf8d45252b9765fb9ebfa` (reverified during final delivery; the earlier CSS-1E checkpoint SHA `0f9342e` is no longer its current HEAD).
- Common foundation: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`.

Relative to the common foundation, the inspected JavaScript branch changes `src/engine/js/runtime.ts` for guest task/microtask scheduling and error reporting, and adds/updates `docs/js-fidelity/shared-contracts.md`. It does not change `src/engine/css/cascade.ts`, `android/engine/guest-runtime.ts`, `src/engine/css/styledecl.ts`, or `src/engine/css/parser.ts`. Its `runtime.ts` changes are in task execution, `pumpJobs()`, `callFunction()`, `queueMicrotask`, and event bracketing; the CSS branch's `computedStyleValue()` adapter change is a distinct hunk, but both workstreams edit the same file. Preserve both changes during joint integration and reconcile imports/context carefully. The JavaScript branch lacks the CSS resolved-sizing and registered-property helper calls; this reflects its separate adapter state and does not imply intentional removal.

## CSS-owned semantics to retain

- `ComputedStyle.registeredCustomProps` stores the registered typed computed representation separately from `customProps`, which retains the existing raw/internal diagnostic representation.
- `StyleEngine.getComputedCustomPropertyValue(style, name)` is the CSS-owned serialization boundary. It returns the registered computed representation for registered names and preserves unregistered token-stream serialization.
- `StyleEngine.computeStyle()` resolves selected registered length, percentage, and length-percentage values with the element's font/root-font/viewport context before re-substituting them into ordinary property consumers.
- `customPropertiesForInheritance()` passes a parent's registered computed value to an inheriting child, so an inherited `em` value is not recomputed against the child's font size.
- CSS-1A sizing validation, CSS-1B resolved sizing, and CSS-1C custom-property identity/cascade behavior remain in the CSS branch.

## Adapter contract expected at integration

Keep the existing CSS-owned signature:

```ts
getComputedCustomPropertyValue(style: ComputedStyle, name: string): string
```

The web adapter should call it for custom-property reads from `getComputedStyle(element).getPropertyValue(name)` and the supported property accessor. The Android `computedStyle.get` adapter should call the same helper after obtaining the element's `ComputedStyle`. Neither adapter should duplicate registration syntax, unit, or inheritance logic. Existing web wrapper identity/descriptors and Android RPC request/response shapes remain unchanged.

The CSS branch's web `computedStyleValue()` orders `resolvedSizingCssomValue()` before custom-property serialization, then delegates names beginning `--` to this helper. Android's `computedStyle()` similarly delegates registered names to the helper and uses the existing resolved-sizing utility for ordinary sizing properties. Preserve that ordering unless a focused test demonstrates a contract issue.

## Overlap and conflict risks

- `src/engine/css/cascade.ts`: the CSS branch adds a typed computed map and modifies `computeStyle()` and registered serialization. Keep CSS as owner of those semantics; do not replace it with bindings-level conversion.
- `src/engine/js/runtime.ts`: both branches now modify this file. The JS branch adds guest execution depth/budget handling, `pumpJobs()`, `runHostTask()`, queueMicrotask error handling, and event bracketing. The CSS branch changes `computedStyleValue()` to delegate resolved sizing and registered custom-property reads to CSS-owned helpers. These edits appear in distinct function regions in the compared revisions, but whole-file cherry-picks or replacement can discard one workstream's behavior. Merge function-scoped changes while preserving the JavaScript scheduling changes, wrapper descriptors, identity caches, and property normalization.
- `android/engine/guest-runtime.ts`: similarly retain the existing RPC schema and delegate only the value lookup to the CSS helper. Do not add native host state or a duplicate resolver.
- `styledecl.ts` and `parser.ts`: their current branch changes preserve custom-property name case while keeping ordinary property normalization. The inspected JS branch leaves these files at foundation behavior; reconcile the CSS-only edits explicitly during joint integration.

## Required joint-integration regressions

Run `tests/css-registered-lengths.mjs --assert`, `tests/css-registered-custom-properties.mjs --assert`, `tests/css-resolved-sizing.mjs`, `tests/css-sizing-validation.mjs`, `tests/property-syntax.mjs`, and `tests/android-guest-runtime.mjs` after integration. Also run exact CSS fidelity and the normal cumulative web/Android controls. The Node Android guest host-contract test is not a substitute for native Android instrumentation.

This handoff describes the integration requirements; no JavaScript branch files were modified, rebased, cherry-picked, or pushed for CSS-1E. The latest candidate passed the CSS workflow's web and Android guest adapter checks. Joint integration remains a later gate.

## CSS-1E-Q Android lifecycle diagnostic handoff

The JavaScript branch was first reverified at `bcb35fc3bd2e795aec8c18117a911b9f19dc5d51` and advanced during this checkpoint. Its final reverified HEAD is `b70e2834de0b671b5bb3a1cfd181370f04f4265f`. The latest branch includes timer/frame ownership per document and timer cleanup/navigation race coverage, in addition to guest task/microtask execution, `pumpJobs()`, `runHostTask()`, and event bracketing in `src/engine/js/runtime.ts`. These are relevant areas for a future scheduler/lifecycle comparison, but no causal relationship to the Android incident has been established. The branch does not modify `android/engine/guest-runtime.ts` or the CSS-owned value/cascade modules.

On PR synthetic checkout `0070979ca5da5371937c67b4cad025804aa72b1b`, Android run `52829601406` attempt 1/job `163535646232` passed web browser tests 152/152, then native instrumentation failed while evaluating `file-reader.html` with `Android guest script exceeded its execution budget`. Timer and animation-frame callback errors and `timers=0, frames=1` were logged afterward. Same-candidate run `52827833984` had passed native instrumentation. The one authorized retry, run `52829601406` attempt 2/job `163709331780`, passed 152/152 and emitted `QUICKJS_INSTRUMENTATION_OK`; artifact `18294699311`. The retry log also shows two transient `adb: device offline` startup responses that recovered. The first native failure remains an intermittent incident with unresolved cause; do not infer a CSS semantic defect or infrastructure-only cause from these records.

The diagnostic path crosses Android native QuickJS evaluation/deadline handling in `android/runtime/native/quickjs_jni.c`, the Android `evaluateGuest()` and callback delivery paths in `android/engine/guest-runtime.ts`, and the page's async file-reader/API probe. The JavaScript and Android runtime owners should compare execution budget, queued callback, and lifecycle ordering using the preserved artifacts and original failure logs before proposing a fix. Keep CSS adapters and registered-value semantics unchanged unless a focused reproduction implicates them. Required follow-up evidence should include the first thrown guest exception, evaluation counters, timer/frame queues before and after callback delivery, lifecycle ordering, and runner/emulator metadata. No execution budget increase, probe suppression, extra retries beyond the one authorized same-checkout retry, production edits, or branch integration were made as part of CSS-1E-Q.
