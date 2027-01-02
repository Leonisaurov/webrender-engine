# Parallel layout integration staging record

## Scope and pinned revisions

- Common foundation: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`
- Canonical starting checkpoint: `a3f59611e0d62d4d26c481dd7d4ab3c251eccce0`
- Isolated qualified source candidate: `89ed594656ecb4ee64b3bb0b09a5da6b315e13a4`
- Staging branch: `consolidation/css-fidelity-parallel-layout-integration`
- Historical parallel branch remains unchanged at `89ed594656ecb4ee64b3bb0b09a5da6b315e13a4`.

At the canonical starting checkpoint, `src/engine/layout/layout.ts` and `src/engine/layout/table.ts` were byte-identical to the common foundation. The two focused table/float fixtures were absent. The canonical branch had advanced to the requested checkpoint and was pinned here; the staging branch will not chase later canonical commits during this qualification.

## Selective source transfer

The following source commits were selected from the qualified parallel branch. The staging commit hashes are new because they apply to the canonical checkpoint.

| Parallel source commit | Staging commit | Purpose |
|---|---|---|
| `d8de69d4` | `acb7c237` | Establish paired table fixture and anonymous-table references |
| `9929a5ab` | `f0d00423` | Preserve direct table child boxes and anonymous grouping |
| `7549f650` | `b43f13a0` | Keep table-boundary whitespace from creating boxes |
| `3cb09263` | `03202f09` | Cover `display:contents` table text |
| `48c0cc81` | `7b9b1875` | Preserve inherited styles for anonymous table text |
| `7815d0f0` | `4a9f3e0b` | Retarget anonymous text hit testing to author nodes |
| `3787ca02` | `676f6814` | Share float exclusions across normal sibling blocks |
| `a1830157` | `d2cb50f7` | Reuse the existing anonymous layout inheritance policy |
| `6c9c7f80` | `e11da379` | Add production-path float and whitespace assertions |
| `89da112c` | `6d11464b` | Add pinned float normative references |
| `723eadab` | `cdeaede8` | Wrap line regions around every active float band |
| `3fe3e5f7` | `e21e9740` | Assert line-band intersections |
| `89ed5946` | `ba99347d` | Verify anonymous image painting after scroll |

The staging follow-up `13c2dd3d` adds the canonical inherited `text-underline-offset` value to the anonymous layout policy and separates engine document width, CSSOM scroll width, and layout bounds in both paired fixtures. It does not change the float or table sizing algorithms.

Branch-only qualification workflow is `89e2ee1b` and remains separate from canonical workflow files. Old parallel qualification wiring and unrelated CSS declaration, generated inventory, or preview changes were not imported.

## Historical isolated visual measurements

Artifact `18440181184`, SHA-256 `810ddeb2582356c55d22c78d1af6405f2a6dd8365e4c5c72c238966b20a53f79`, contains the completed isolated qualification at candidate `89ed5946…`. Preserve these values as historical results from that isolated run, separate from this canonical integration run:

| Comparison | Desktop baseline | Desktop candidate | Mobile baseline | Mobile candidate |
|---|---:|---:|---:|---:|
| Same-offset viewport pixels differing | 5.00% | 2.81% | 15.68% | 6.55% |
| Element-aligned region pixels differing | 16.61% | 16.79% | 10.39% | 5.80% |

The mobile controlled fixture uses fixed-width 440px sections plus margins. The isolated measurements report Aurora engine width 390px, Aurora CSSOM scroll width 390px, Chromium scrollable width 452px, and Aurora rightmost internal layout bound 452px. This is recorded as a separate CSSOM/layout-bound discrepancy; it is not labeled as 62px of Aurora engine document overflow. The fixed-width fixture sections remain unchanged.

## Canonical inventory and evidence state

Canonical inventory tooling regenerated the source fingerprints and matrix after the layout source changes. Counts remain 538 records and 4,842 matrix rows. The derived evidence currently contains 62 case records and 180 assertion groups. Regeneration moved source-linked findings that no longer match the new source fingerprints into stale evidence; the current derived matrix reports 654 stale subcases. No historical outcomes were promoted back to current status in this staging commit.

Add the exact CI run, checkout, job, artifact, measured candidate results, and any new scoped evidence record here only after the pinned canonical-before and combined-candidate workflow completes successfully.

## Integration boundary

No canonical branch ref or PR #7 was modified. The candidate is bounded to the existing anonymous table box and float exclusion mechanisms, its paired regression assertions, additive normative references, regenerated fingerprints, and staging qualification workflow. It does not establish CSS-2 conformance or CSS-1 closure.
