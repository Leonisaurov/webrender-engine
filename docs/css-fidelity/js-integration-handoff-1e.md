# CSS-1E JavaScript integration handoff

## Revisions inspected

- CSS workstream: `consolidation/css-fidelity` at `93566943979cd23a5f23a01376c0b17aceade721` (CSS-1E executable candidate; exact CSS qualification passed in run `52827823641`, artifact `18271398761`).
- JavaScript workstream: `consolidation/js-fidelity` at `0f9342eb4591d257583b9a9072b4f2c56f6cf773`.
- Common foundation: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`.

The inspected JavaScript branch does not independently change `src/engine/css/cascade.ts`, `src/engine/js/runtime.ts`, `android/engine/guest-runtime.ts`, `src/engine/css/styledecl.ts`, or `src/engine/css/parser.ts` relative to the common foundation. Its versions therefore retain the foundation behavior; absence of the CSS workstream helpers is not evidence that the JavaScript work intentionally removed them.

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
- `src/engine/js/runtime.ts`: the JS branch has the foundation adapter and lacks CSS resolved-sizing/registered-property delegation. Merge the CSS helper call into the current JS binding without overwriting wrapper descriptors, identity caches, or property normalization.
- `android/engine/guest-runtime.ts`: similarly retain the existing RPC schema and delegate only the value lookup to the CSS helper. Do not add native host state or a duplicate resolver.
- `styledecl.ts` and `parser.ts`: their current branch changes preserve custom-property name case while keeping ordinary property normalization. The inspected JS branch leaves these files at foundation behavior; reconcile the CSS-only edits explicitly during joint integration.

## Required joint-integration regressions

Run `tests/css-registered-lengths.mjs --assert`, `tests/css-registered-custom-properties.mjs --assert`, `tests/css-resolved-sizing.mjs`, `tests/css-sizing-validation.mjs`, `tests/property-syntax.mjs`, and `tests/android-guest-runtime.mjs` after integration. Also run exact CSS fidelity and the normal cumulative web/Android controls. The Node Android guest host-contract test is not a substitute for native Android instrumentation.

This handoff describes the integration requirements; no JavaScript branch files were modified, rebased, cherry-picked, or pushed for CSS-1E. The latest candidate passed the CSS workflow's web and Android guest adapter checks. The independent JavaScript branch remains at the separately verified revision above; joint integration remains a later gate.
