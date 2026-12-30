# Aurora CSS inventory and fidelity baseline

Source revision: `5f120e34afac6024c235ede93e4db5573aaf898d3984283fcf9372ec568398db`

Inventory revision: `source-derived-v1`

## Counting rules

Canonical longhands are keys in `INITIAL_VALUES` not present in the source shorthand registry. Shorthands are the explicit `SHORTHANDS` set plus statically named gap-rule shorthand entries. Aliases are the explicit `gapPropertyAliases` list. Additional recognition keys come from `supports.ts` and are kept separate. Two implementation keys (`column-height`, `column-wrap`) are marked internal because they are not canonical CSS property names. Custom properties are dynamic and excluded.

The extractor does not scan arbitrary strings. It reads named source declarations and fails if expected source markers or matrix invariants are missing. This is a source census, not an implementation or conformance claim.

## Totals

| Category | Count |
|---|---:|
| additional-recognition-key | 1 |
| alias | 3 |
| canonical-longhand | 295 |
| internal-implementation-key | 2 |
| shorthand | 71 |
| **All inventory entries** | **372** |

Canonical-name totals: 295 canonical longhands, 71 shorthands, 3 aliases, 2 internal implementation keys. 366 distinct canonical longhand/shorthand names before alias normalization.

## Preliminary-count reconciliation

The earlier ~372 total happens to match the 372 source records, but category counts do not reconcile: this extraction has 295 canonical longhand records, 71 shorthand records, 3 aliases, and 2 internal keys. The earlier 302/73 figures differ from this 295/71 classification. Category overlap and separate alias/internal records are reported instead of silently added to a distinct-name total. The 355/496 comparison is not auditable from the repository because the MDN snapshot/revision and inclusion rules were not recorded. It remains an unverified preliminary claim, not a coverage percentage.

## Evidence status

Every inventory record has nine independently represented dimensions in `fidelity-matrix.json`. At this initial baseline all are `UNTESTED`: existing suites are not mapped property-by-property here and passing a related suite is insufficient. This prevents the inventory from implying behavior based on recognition. Exceptions and dimension semantics are described in the matrix schema.

## Execution-layer map

| Layer | Current source | Existing evidence available |
|---|---|---|
| Tokenization/declarations | `src/engine/css/tokenizer.ts`, `parser.ts`, `styledecl.ts` | `tests/property-syntax.mjs`; validates selected @property and CSS.registerProperty paths |
| Property recognition/supports | `supports.ts`, `cascade.ts` | property-syntax and existing focused CSS tests; not exhaustive |
| Shorthand/cascade/defaults | `cascade.ts` | focused property/layout tests; no all-entry mapping |
| Selectors/matching | `selector.ts`, `matcher.ts` | `tests/css-nesting.mjs`, `tests/css-scope-complex.mjs`, interaction suite |
| Layout | `src/engine/layout/` | geometry matrix, flex/grid/multicol focused tests |
| Painting/SVG | `src/engine/paint/`, `src/engine/svg/` | focused SVG and visual tests |
| Dynamic invalidation/animation | engine invalidation, animation modules | interactions and animation suites; case mapping remains incomplete |

## Normative and oracle policy

No upstream WPT cases are imported or silently fetched by this baseline. Use pinned WPT revisions and the applicable CSSWG specification section when adding case-level evidence. Chromium version, font environment, and runtime are not collected in this source-only inventory; a browser comparison runner must emit these before its evidence can be called reproducible. The historical supports workflow remains a diagnostic for its immutable older target SHAs.

## Deferred work

CSS-1 backlog: (1) derive a complete name/alias/shorthand/descriptor registry from actual dispatch and consumer paths; (2) add focused invalid-declaration, supports, cascade precedence, custom-property substitution and computed-value cases with production-path assertions; (3) map those assertions to dimensions and normative references; (4) investigate concrete failures before prioritizing semantics. No CSS-1 behavior changes are included.
