# XVI-CSS cumulative engineering ledger

## Phase XVI-CSS-0 checkpoint

- Common foundation: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a` (verified `origin/main`).
- Branch: `consolidation/css-fidelity`, created from that exact clean checkout.
- Inventory extraction: `npm run inventory:css`; validation: `npm run check:css-inventory`.
- Inventory revision: the SHA-256 digest embedded as `sourceRevision` in `inventory.json`, computed from `cascade.ts`, `supports.ts`, and `gap-rules.ts` source bytes.
- Scope: 295 canonical longhands, 71 shorthand names, 3 explicit aliases, 1 extra recognition key, and 2 internal implementation keys; 372 records total with category overlap retained. There are 366 distinct canonical longhand/shorthand names before alias normalization. Matrix coverage is 372/372 entries, 9 dimensions each, currently UNTESTED pending case-level mappings.
- Preliminary count reconciliation: approximately 372 was a preliminary overlapping-name estimate and happens to equal this record total, but its categories do not reconcile (preliminary 302 longhands / 73 shorthands versus this 297 canonical longhands / 71 shorthand names). The old 355/496 MDN comparison is unreproducible without a pinned snapshot and counting rules. Do not infer 75.6% conformance from it.
- Stable existing qualifications on the common foundation: core/Lua run `52662465748`, Graphics `52662465735`, Media `52662465792`, Android `52662465718`; each completed successfully at the common foundation SHA. These establish suite-level historical evidence only.
- Reused focused evidence to map in the generated README: `tests/property-syntax.mjs`; `tests/css-flex-gap-decorations.mjs`; `tests/css-grid-gap-decorations.mjs`; `tests/multicol-breaks.mjs`; `tests/css-writing-mode-blocks.mjs`; existing geometry, visual, interaction, feature, media, SVG and CSS focused suites. Their assertions have not been exhaustively linked to individual property/dimension records, so no matrix row is upgraded from UNTESTED.
- Historical `.github/workflows/aurora-css-supports-baseline.yml` targets `40287b2e35974b0114c2149b467948bd6fa5f154` and `86fa3b2a869d5d4036340d20ec779de525df6eb6`; preserve it as historical diagnostic evidence, not current main qualification.

## Confirmed discrepancies and limitations

- No new behavioral discrepancy has been established by this source census. All unmeasured behavior remains UNTESTED.
- Source has no complete grammar/consumer registry. Initial-value keys and `supports.ts` recognition branches do not prove correct semantics.
- Static shorthand expansion targets are not resolved for every dynamically dispatched shorthand.
- No pinned WPT revision or specification-section fixture mapping currently exists in this baseline.
- The planned matched Aurora/Chromium runner with environment manifest, case-level outcomes, controlled fonts/resources, and visual/geometry artifacts is not implemented by the source inventory alone. Browser tests presently use the CDP helper in `tests/cdp.mjs`; existing tests vary in their control and evidence output.
- No inventory-wide audit of test false positives, helper-only assertions, tolerances, skips, or browser measurement target has been completed. No broad test rewrite is authorized by this phase.
- A local direct invocation of `node tests/property-syntax.mjs` timed out waiting for `window.__ENGINE__.ready` because no fixture server/build was running; it is an invalid local setup attempt and is not evidence of an engine failure. The new CI workflow builds and starts the server before running this case.
- CSS-0 is therefore at an inventory checkpoint, not closed.

## CSS-1 candidate backlog (evidence-gated)

1. Build a checked name/dispatch registry across declaration parsing, CSS.supports, shorthand expansion, cascade, computed values, layout, paint/SVG, invalidation, animation and descriptors; retain explicit unresolved dynamic-dispatch exceptions.
2. Add production-path cases for valid/invalid declarations, `CSS.supports`, shorthand/longhand precedence, variables and computed values, each with normative references and expected/observed results.
3. Map existing and new case identifiers independently to matrix dimensions; add harness self-checks for empty selection, missing measurement/artifact, unexplained skip, duplicate case and intentional known-failure reporting.
4. Implement a pinned, reproducible browser differential environment only after requirements for browser/font/resource control are captured in CI artifacts. Record Chromium as an oracle and investigate specification divergences.
5. Prioritize semantic changes only after reproducible findings. Do not treat missing evidence as a failure.

## Cross-workstream dependencies

- Keep shared engine, DOM, scheduler, CSSOM and event files unchanged during CSS-0. Coordinate any future shared-file change with JavaScript fidelity work.
- CSS-0 inventory changes are generated from CSS source declarations and have no production runtime dependency.

## Phase record

| Phase | Status | Evidence |
|---|---|---|
| XVI-CSS-0 | Inventory checkpoint; not closed | Generated JSON, matrix and methodology; focused workflow pending Actions qualification |
| XVI-CSS-1 | Deferred | Backlog above |
| XVI-CSS-2 through XVI-CSS-6 | Deferred | No work started |
