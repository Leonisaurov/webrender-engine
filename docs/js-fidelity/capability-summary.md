# JS-0A source inventory summary

All totals below are derived from `inventory.json` by `scripts/validate-js-fidelity-inventory.mjs`. The row count is an inventory record count, not a count of independent supported Web APIs. CSS property accessors, constants and wrapper rows are included.

| Dimension | Count |
| --- | ---: |
| Families | 7 |
| Interface groups | 61 |
| Member rows | 1,750 |
| Canonical methods | 435 |
| Canonical accessors | 835 |
| Constants | 329 |
| Other member/property/global-function rows | 71 |
| Aliases explicitly marked | 0 |
| Constructors | 80 |
| CSSStyleDeclaration accessor rows | 685 |
| Conditional member rows | 134 |
| Publicly exposed on at least one platform by source classification | 1,750 |
| Explicitly internal-only member rows | 0 |
| Rows with an existing test reference | 11 |
| Member/platform records pending dynamic execution | 2,759 |
| Generated binding table declarations | 7 |
| Generated tables currently source-reconciled by validator | 1 (Canvas, four platform registries) |

`Other member/property/global-function rows` is the disjoint sum of `member`, `property`, and `global function` kinds. `Publicly exposed` includes implemented, partial and conditional installation on either platform. `Member/platform records pending dynamic execution` counts each source-present web or Android row separately; it is not a member count. No aliases are currently identified as aliases in the schema; that does not prove that the source has no semantic alias relationships.

## Implementation totals by family

Numbers are implemented member rows, web / Android. Conditional and absent rows are reported separately in the JSON summary.

| Family | Members | Web implemented | Android implemented | Conditional rows (either platform) | Existing-test referenced rows |
| --- | ---: | ---: | ---: | ---: | ---: |
| Runtime and ECMAScript | 61 | 33 | 59 | 0 | 1 |
| DOM and document | 182 | 109 | 177 | 1 | 4 |
| Events and interaction | 25 | 20 | 25 | 0 | 2 |
| CSSOM and geometry | 726 | 726 | 726 | 0 | 2 |
| Network, resources and state | 51 | 32 | 51 | 0 | 2 |
| Graphics | 567 | 554 | 71 | 0 | 0 |
| Media | 138 | 15 | 5 | 134 | 0 |

Across platforms, 976 rows are implemented on both, 502 are web-only, 138 Android-only, and 134 have conditional/partial platform status. These categories are not a universal partition because conditional rows can overlap with a status on the other platform. No row is absent on both platforms.

## Inventory changes from checkpoint bd52854

- Expanded the prior 1,745 rows to 1,750 (+5) by adding source-present Android Request/Response body methods (`bytes`, `blob`, `formData`) that were missing from the member universe.
- Added an explicit coverage disposition to every row: 11 `assertion-referenced`, 1,739 `no-known-coverage`.
- Corrected `XMLHttpRequest.open` and `.send` locators to owner-qualified class ranges on both platforms. The prior locators pointed at dialog `open` attribute logic and `navigator.sendBeacon`.
- Reclassified Android `CanvasRenderingContext2D.direction` from implemented to absent based on the source guest property allowlist. This changes shared implemented from 977 to 976 and web-only from 501 to 502.
- Corrected the existing `Response.blob()` row: Android implements it at guest bootstrap line 908; web does not. Android-only implemented rises from 132 to 138 after adding five Android body methods and correcting blob.
- Added four source registry extraction descriptors for Canvas and stricter execution-evidence validation.

## Generated source surfaces

Canvas web methods/properties and Android methods/properties are parsed from their exact source sets and checked against platform-specific inventory membership. Other generated table declarations remain an audit register; their prior expansion descriptions are not machine-verified. See the stable dispositions in `findings.md`. In particular, CSS source-universe membership, WebGL/WebGPU/media sets, Android nodeHas property names and its dynamic handler prefix still need reproducible source-derived manifests and validation.

## Static versus dynamic evidence

`source-inspected` says a registration/forwarding source path was inspected. It does not assert that descriptors, inheritance, options, coercion, errors or execution conform. No member is dynamically verified in this inventory. The exact candidate/runtime identity and outcome are required by the validator before a future `dynamically-verified` claim can be accepted.

JS-0A remains incomplete because explicit web/Android bootstrap, WebGPU, Media, RPC and generated-table census surfaces remain open. The remaining list and stable IDs are in `findings.md`.
