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
