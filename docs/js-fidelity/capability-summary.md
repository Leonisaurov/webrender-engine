# JS capability inventory summary

All counts are derived from `docs/js-fidelity/inventory.json` by `scripts/validate-js-fidelity-inventory.mjs`. Rows are source-backed inventory records, not independent claims of standards conformance.

| Dimension | Count |
| --- | ---: |
| Families | 7 |
| Interface groups | 64 |
| Member rows | 1,848 |
| Methods | 446 |
| Accessors | 835 |
| Constants | 345 |
| Constructors | 138 |
| Global functions | 22 |
| Properties | 28 |
| Other member rows | 34 |
| Explicit aliases | 0 |
| CSSStyleDeclaration accessor rows | 685 |
| Conditional member rows | 134 |
| Publicly exposed on at least one platform by source classification | 1,848 |
| Exact inventory rows with test references | 13 |
| Member/platform records pending dynamic verification | 2,909 |
| Generated table declarations | 7 |
| Generated tables fully checked by validator | 1 (the four Canvas method/property registries) |

The source-platform implementation split is 1,028 shared, 501 web-only, 185 Android-only, and 134 conditional/partial rows. These categories reflect implementation source status and do not establish runtime conformance. Web verification statuses are 1,663 source-inspected, 183 not-executed, and 2 observed-failure; Android verification statuses are 1,246 source-inspected and 602 not-executed.

## Family totals

| Family | Rows | Web implemented | Android implemented | Conditional/partial | Test-referenced |
| --- | ---: | ---: | ---: | ---: | ---: |
| Runtime and ECMAScript | 61 | 33 | 60 | 0 | 1 |
| DOM and document | 265 | 152 | 260 | 1 | 5 |
| Events and interaction | 25 | 20 | 25 | 0 | 3 |
| CSSOM and geometry | 740 | 731 | 740 | 0 | 2 |
| Network, resources and state | 52 | 35 | 52 | 0 | 2 |
| Graphics | 567 | 554 | 71 | 0 | 0 |
| Media | 138 | 15 | 5 | 134 | 0 |

## JS-0D.1 reconciliation delta

Compared with the 1,790-row JS-0C.2 validator baseline, this increment adds 58 `GlobalThis` member rows for source-present web or Android registrations and corrects four existing platform implementation classifications. The total is now 1,848 rows. `Node` and `EventTarget` global exposure are explicitly split by platform: Android source registers each global, while the web bootstrap scope has no corresponding global registration. Their web availability failures link to the exact JS-0C.2 assertions and candidate evidence. The 0C.2 assertion IDs, expected values and normative references are unchanged.

`core-bootstrap-census.json` records exact web and Android bootstrap scopes. The extracted Android set has 165 registration entries representing 164 unique global names; the web set has 67. Across the selected core scope, 153 unique global names reconcile to inventory rows with zero missing rows or source/status contradictions. The Android guest emits 119 unique RPC operations, and every operation matches a dispatch handler. Five dispatch handlers have no literal call in the scanned guest bootstrap; they remain listed as handler-only internal transport cases, not public API entries.

The validator tests source register omissions, unexpected operations, duplicates, owner/consumer association errors, and public/internal classification errors. It also checks source globals against their platform inventory dispositions and retains the existing Canvas registry reconciliation. The three bootstrap/RPC findings remain partial because prototype/member owner ranges, web callback consumers, Android native consumers, and dynamic wrapper/property routes still need reconciliation. The other six source-census findings remain unchanged and open/partial. See `findings.md` for exact remaining scopes.

## Dynamic evidence boundary

`source-inspected` records a source path; it does not establish descriptor values, inheritance identity, coercion, exception behavior or runtime conformance. The pinned JS-0C.2 artifact has 35 executed case records and 120 selected assertions: 34 measured cases, 119 measured assertions, 100 Aurora passes, 19 Aurora failures, zero Chromium normative failures, and one unsupported prerequisite. The unsupported assertion is excluded from measured agreement after the JS-0D.1 accounting correction. Historical artifacts keep their originally reported count.

JS-0A and JS-0 remain open; this summary does not close the remaining source census or claim full Web API conformance.
