# JS-0C.2 differential extension

## Fixed corpus and environment

WPT is pinned to `542a238f92a317d1c6bb0e4a172f8d75904b3435`. `wpt-selection.json` explicitly lists 34 upstream source files, each with SHA-256 and byte size. All are reduced adaptations and none claim a full WPT harness pass. Chrome for Testing remains pinned to 158.0.8127.88, revision 1727472, with the existing archive hash. Aurora uses the production built `RELEASE_SYNC` WASM SHA recorded in `runtime-provenance.md` and the existing 256 MiB, 1 MiB and 2,000 ms limits.

## Fixtures

The 35 fixtures include the 15 preserved JS-0C.1 cases and 20 additions covering CSSOM declarations, computed style, matchMedia, geometry/hit testing, Fetch, URLSearchParams and storage. CSS geometry values use a fixed 640×480 CSS-pixel viewport and DPR 1; no font-dependent metric is asserted. Networking uses only the gated local fixture server, and server-side observations are captured in the result environment manifest.

The Fetch probe currently exercises same-origin success with exact response text and a 418 response status. It does not qualify broad CORS, XHR, abort, streaming or navigation semantics. These remain explicitly outside this increment's measured case set. Full upstream WPT remains unexecuted.

## Integrity and outcomes

Schema version 2 has disjoint case categories for execution failure, Aurora conformance failure and Chromium normative discrepancy, plus executed/measured/passed/failed assertion totals. A timeout or unsupported case is not counted as a measured assertion. `guest-exposure-reconciliation.json` leaves exposure unmeasured where probes did not inspect availability/descriptors and records only selected assertion behavior. The result validator requires every selected fixture and assertion record and validates candidate/runtime/source identities.

The exact candidate's actual browser outcomes, result and artifact links are published by `.github/workflows/js-fidelity-differential.yml`; they must not be inferred from this plan or from local static checks.

## Preserved initial execution and fixture correction

The first report that completed all 35 cases was candidate `866e2cbf4d893ff49b70ff33f154b5e63cc1059b`, workflow run `52707010902`, job `163118295003`, artifact `18223230277`. It measured 34 cases and 119 assertions, recorded one source-justified unsupported abort case, 100 Aurora assertion passes and 19 failures, and preserved two Chromium expectation discrepancies. Both Chromium discrepancies came from an incorrect negative hit-test expectation: `(200,200)` and `(400,300)` were inside the 640×480 viewport, where the document root is a valid hit target; `elementFromPoint` returns null only when the coordinates are outside the viewport. The two probes now use `(700,500)`. The original artifact and outcomes remain available; the corrected fixture is qualified under the later candidate SHA.

The report also classifies each assertion as availability, descriptor, direct behavior, negative behavior or integration evidence. Exposure reconciliation now derives `present`, `absent`, `mismatch` or `not-measured` only from the explicit availability/descriptor assertions. Behavior status remains scoped to its selected assertion IDs and never promotes one probe to full interface conformance.

## Exact candidate evidence and agreement accounting correction

The accepted JS-0C.2 exact executable candidate is `0cf386e359b11f0d53fd69fe9eac0c9ac9ad06af`. Differential run `52708860615`, job `163125848422`, artifact `18223606425`, recorded 34 pinned WPT-derived sources, 35 selected/executed cases, 34 measured cases, 120 selected assertions and 119 measured assertions. Aurora recorded 100 passes and 19 failures; Chromium passed all 119 normative expectations. One Fetch-abort assertion was unsupported by the frozen capability boundary; there were zero execution-failure cases, timeouts or omissions. Harness integrity passed 24/24, and the workflow's retained functional and interaction regressions passed 187/187 and 13/13.

Review found that the historical artifact's `exactAuroraChromiumAgreement` count included the unsupported assertion because equal placeholder values were counted without checking measurement status. The historical artifact remains unchanged with its original reported value of 101. The runner and independent result validator now count agreement only when `measurementStatus` is `MEASURED`; the corrected count for this result is 100. A focused negative test now rejects an unsupported assertion that is included in the agreement total. No fixture expectation, assertion ID, normative reference, tolerance or observed value changed.

The same candidate's automatic Test262 workflow remains 536 variants, 507 passed and 29 failed (run `52708860601`, job `163125848232`, artifact `18223725668`). Inventory validation passed at run `52708860750`, job `163125848331`. Core qualification run `52708860589` completed successfully on attempt 2. The `grid-gap-decorations` suite passed as job `163128139306`, with diagnostic artifact `18224065240`; npm passed 152/152 in job `163128138845`. The run API also lists eight duplicate `grid-gap-decorations` job records as queued; they are duplicate entries for the same expected suite and are not counted as separate checks. The run has 31 distinct expected job names, all with successful executions.

The JS oracle remains Chrome for Testing 158.0.8127.88, revision 1727472. The independently maintained CSS branch currently points to remote ref `e84039a4adc13fc97da2cc88394af9f79ab758df`; PR #7 reports head `dd4b6d5b629b336eae5391e9c154b139a1df5dd0` and is still draft/open. Its recorded Chrome patch is 158.0.8127.0, which remains distinct from this JS baseline.
