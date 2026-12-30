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

1. Investigate the recorded `columns` shorthand CSS-wide-reset mapping against the pinned CSS Multi-column Layout Level 2 draft, including `column-height` and `column-wrap`, then make semantic corrections only in CSS-1 if normative and test evidence supports them.
2. Investigate parse, cascade, computed-value, layout, paint/SVG, invalidation and animation discrepancies that CSS-0C reproduces, with expected/observed cases and normative references.
3. Prioritize confirmed semantic findings by impact; do not treat missing evidence as a failure.

## Phase XVI-CSS-0B checkpoint — source inventory and persistent evidence

- Starting candidate: `3cdcc12186acc128b44fdbed9449a31f7259b0b1`; common foundation remains `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`. Existing PR #7 remains the workstream PR.
- Counting correction: the prior checkpoint recorded 295 canonical longhands, 71 shorthands, 3 aliases, 1 additional recognition key, and 2 internal keys. The prior extractor also counted two gap-rule names incorrectly and omitted two source-backed property keys (`width` and `column-rule-visibility-items`). It classified `column-height` and `column-wrap` as internal because its standard inventory was not pinned. This checkpoint records the earlier report as historical and does not reinterpret it as a verified count.
- Corrected source counts: 297 canonical longhands, 2 draft properties, 73 shorthands, 3 aliases, 1 additional recognition key, 0 internal implementation keys; 376 property records. There are 370 distinct canonical longhand/shorthand names. Non-property surfaces are separately counted: 162 records (at-rules, descriptors, selectors, combinators, CSS-wide keywords, math functions, units, value families, dynamic custom-property namespace and APIs). Total inventory: 538 records. The earlier preliminary 302/73 and unauditable 355/496 MDN comparison remain historical estimates, not conformance statistics.
- `column-height` and `column-wrap` are classified as draft properties based on CSS Multi-column Layout Level 2, CSSWG commit `af9dbf9145b90082c69d4f2becfdd2a6dda8a59c`, `css-multicol-2/Overview.bs` anchors `#ch` and `#cwr`. The draft marks `column-wrap` with open issue 11754. Their runtime behavior is unchanged.
- Inventory revision is in `css-fidelity/inventory.json`; complete per-file SHA-256 and per-group fingerprints are in `source-surface-manifest.json`. Eight groups cover property registration, tokenization/parsing/selectors, values, CSSOM/API exposure, layout, painting/SVG, dynamic/animation, and font/text. The manifest verifies declared source markers. It does not claim a complete property-to-consumer call graph.
- Known source-level exception: the CSS-wide reset target table for `columns` currently records `column-width` and `column-count`; the pinned Level 2 draft includes the emerging height/wrap behavior. Dynamic value-specific expansion has not been exhaustively reconciled. This is an inventory/review exception, not a confirmed runtime failure.
- Persistent evidence is in `evidence-cases.json`; the generator writes only inventory, source manifest, and README. `scripts/css-evidence.mjs` derives the matrix without editing evidence records. Source-linked evidence with a changed fingerprint is retained as stale and excluded from current matrix aggregation. Historical evidence is separate from newly executed evidence. Scoped passes aggregate to PARTIAL; QUALIFIED requires a complete-dimension assertion; missing evidence stays UNTESTED; NOT_APPLICABLE requires a reason.
- Five historical fixtures map to five assertion groups and 17 inventory-entry subcase references over nine dimensions. They all belong to exact-candidate CSS run `52675720104`, artifact `18209851380`, checkout `3cdcc12186acc128b44fdbed9449a31f7259b0b1`; Chromium was 158.0.8127.0. Evidence is historical. It records PASS output without fabricating unlogged values: property syntax’s combined result is limited; Flex gap’s historical output omits sampled details; Grid emitted 31/31 selected pixel matches; multicol emitted selected zero-pixel comparisons; writing mode emitted rectangles, while its calculated line metrics were not compared.
- Pinned references are in `normative-references.json`: CSS Multi-column Level 2 and CSS Gap Decorations Level 1 at CSSWG commit `af9dbf9145b90082c69d4f2becfdd2a6dda8a59c`; Houdini Properties and Values API at `b3022548996f3f9d049f3823b38c2f4bf728437e`; WPT repository commit `542a238f92a317d1c6bb0e4a172f8d75904b3435` with pinned paths/blob identifiers. Those WPTs are references only, not claimed executions.
- Integrity checks: `npm run check:css-inventory`, `npm run check:css-evidence`, and `npm run test:css-evidence`. The lightweight test has 14 failure/preservation checks including empty selection, duplicate cases, unresolved references, invalid dimension/status, insufficient QUALIFIED evidence, NOT_APPLICABLE without reason, stale source fingerprints, missing outcomes/artifact metadata, unexpected skips, process exit without assertion execution, and evidence preservation on inventory regeneration.
- Status denominator at this checkpoint: 4,842 inventory-entry × dimension rows; 0 current qualified dimensions, 0 current failures, 4,825 current UNTESTED rows and 17 historical PARTIAL subcases carried separately; 0 stale subcases in the current source fingerprints. Five historical fixture processes passed; these counts do not imply broad conformance. No new browser measurement was run in CSS-0B.
- Existing PR synthetic merge qualification remains distinct: checkout `90d1556ae702d48a9df25e58d91cc505e440a152`; CSS `52675709415`, Core/Lua `52675709437` (31/31 jobs; npm 152/152), Graphics `52675709431`, Media `52675709409`, Android `52675709436` passed. Exact branch checkout remains the previous CSS-only run above. CSS-0B qualification runs are pending Actions after push.
- Historical inventory source names did not reconcile fully. Exact preliminary 355/496 inputs are not available, so no replacement recognition percentage is reported.
- CSS-0B limitations moved out of the CSS-1 backlog: exhaustive value/selector grammar enumeration, consumer-edge mapping, expanded paired outcomes, matched browser environment, artifacts and final qualification remain CSS-0C infrastructure work. `inventory.json` explicitly lists unenumerated property-specific branches and the known source-level `columns` exception.
- CSS-0C continuation checkpoint: first complete the matched Aurora/Chromium environment (viewport, DPR, fonts, local resources, media preferences, scroll/input/timestamps, browser/runtime versions); emit paired structured expected/observed results for representative cases across parsing, geometry, formatting contexts, text/paint/SVG and dynamic styling; classify discrepancies against pinned normative sources; test mandatory artifacts and no-skip/no-empty-case behavior; run exact-candidate CSS and cumulative web qualification; then evaluate every CSS-0 acceptance criterion for closure.
- Android status is successful, not pending: `52675709436`; browser regression and native instrumentation passed. No additional Android run was started for this evidence-only increment.
- CSS-0B remains incomplete against the full CSS-0 objective because complete value/selector branch and consumer mapping is not yet established. CSS-0C owns these remaining inventory/laboratory closure items. No CSS-1 implementation began and production source behavior is unchanged.
- Focused qualification for the exact branch candidate `25c0119b74a2996284dbfaae31c5a1adc6a4f43a` passed in workflow-dispatch run `52681659222` (https://github.com/Leonisaurov/webrender-engine/actions/runs/52681659222), which checked out that exact SHA; required artifact `18212311092` was published. The PR-triggered CSS workflow `52681527880` also passed on synthetic checkout `b7833f4499da3eda970888c717b797f642ea710c`, with PR head `25c0119b74a2996284dbfaae31c5a1adc6a4f43a` and base/foundation `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`; artifact `18211987847`. Do not conflate these checkouts.
- The exact branch run used Chromium `158.0.8127.0`; all five selected fixture processes passed, with no skips or failures. The Grid fixture emitted 31/31 matching pixel samples. The multicol fixture emitted three selected zero-pixel comparisons; writing-mode emitted its passing block progression result. These are scoped historical-style fixture outcomes recorded as the new CI execution; they do not upgrade whole dimensions to QUALIFIED.
- An earlier candidate `f3575d596581709603a01566166f526a01bbcdff` failed run `52681452668` before the browser build because the generated README formatting differed from its committed output. Commit `25c0119b74a2996284dbfaae31c5a1adc6a4f43a` moved the formatting into the generator; deterministic inventory verification then passed. This failure and fix remain visible in run history.

## Cross-workstream dependencies

- Keep shared engine, DOM, scheduler, CSSOM and event files unchanged during CSS-0. Coordinate any future shared-file change with JavaScript fidelity work.
- CSS-0 inventory changes are generated from CSS source declarations and have no production runtime dependency.

## Phase record

| Phase | Status | Evidence |
|---|---|---|
| XVI-CSS-0 | In progress; not closed | CSS-0B source/evidence foundation; CSS-0C matched differential lab and cumulative web qualification remain |
| XVI-CSS-0B | Partial checkpoint | Inventory, evidence schema and fixture mappings implemented; exact candidate Actions qualification pending |
| XVI-CSS-1 | Deferred | Backlog above |
| XVI-CSS-2 through XVI-CSS-6 | Deferred | No work started |
