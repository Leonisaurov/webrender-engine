# Aurora Phase XVI-JS engineering ledger

## JS-0A source-census checkpoint

- Qualified base/current main: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`.
- Previous accepted source-inventory checkpoint: `bd52854b8e3577ed743653b405f7064bc43b7a18`.
- Current working branch: `consolidation/js-fidelity`.
- CSS branch is separate and read-only for this task. Its ref was fetched before work; no checkout, merge or edits were made to it.
- Branch history is preserved and changes are additive. No force push is used.

## Scope and verdict

**JS-0A is incomplete.** This increment fixes the verified XMLHttpRequest provenance errors, adds owner-qualified evidence and negative regressions, reconciles the four Canvas method/property source tables, makes the Android Canvas `direction` omission explicit, adds per-member coverage dispositions, and gives every known census surface a stable ID/disposition. The remaining explicitly enumerable source surfaces are still listed as open in `findings.md`; static completion cannot be claimed.

The inventory now has 7 families, 61 interface groups and 1,750 member rows (up five from 1,745). Totals in `inventory.json` are validator-derived. The five additions are Android Request/Response body methods `bytes`, `blob`, and `formData`; the prior Response.blob row was corrected to Android implemented/web absent. Android `CanvasRenderingContext2D.direction` is absent because the guest property proxy allowlist omits it. Shared implemented is now 976, web-only 502, Android-only 138.

## Source-backed fixes

- `XMLHttpRequest.open`: web `src/engine/js/runtime.ts:2837`, Android `android/engine/guest-runtime.ts:935`.
- `XMLHttpRequest.send`: web `src/engine/js/runtime.ts:2872`, Android `android/engine/guest-runtime.ts:938`.
- The prior web `open` reference pointed at dialog attribute logic; prior web/Android `send` references pointed at `navigator.sendBeacon`.
- Validator provenance now supports owner, exact member key, class source range and installation route. Network Headers/Request/Response/XMLHttpRequest member references are scoped to their class ranges. Candidate negative tests reject each erroneous XMLHttpRequest locator.
- Dynamic verification requires evidence ID, candidate SHA, outcome and runtime identity; historical evidence requires its source SHA.

## Generated sources and validation

The four Canvas registries are extracted from their exact source declarations. The validator reports missing inventory names, unexpected source names and duplicate names separately. Other generated table declarations are explicitly open; the manifest descriptions do not substitute for reproducible extraction.

The source-surface register is required by validator and checked against stable required IDs, so recomputing summary totals cannot hide a missing register entry. Each member must state `assertion-referenced` or `no-known-coverage`. Those dispositions describe known source evidence only and are not execution results.

Focused local checks use Node without Bun install, browser, build or Android emulator. The dedicated CI workflow is `.github/workflows/js-fidelity-inventory-validation.yml`, Node 22, and runs on this branch. Focused GitHub Actions run `52686603804`, job `163053109075`, completed successfully. Its checkout log records exactly `4519d101b697964c86109fe5c7ed918a4715dab1`; Node was `v22.24.0`. The run executed inventory validation, integrity tests and `git diff --check`.

## Preserved provenance and later work

Runtime limits, package pins, WASM SHA/size/Git blob, QuickJS upstream identity gap, Android-native status and Test262/WPT revisions are maintained in `runtime-provenance.md` and `reproducibility.json`. Test262 and WPT revisions remain pinned. No corpus, native candidate runtime, JS-0B, JS-0C or JS-1 work was started.

Required outstanding census groups have stable IDs and explicit dispositions in `findings.md`: web and Android bootstrap members, WebGPU fields/overloads, Media GUEST registrations, scripting/Android RPC ownership, CSS and other generated registries, broad common-name source audit, and mapping all already-identified assertion blocks. Dynamic descriptor, coercion, error, async, platform-parity and intrinsic probes are separately listed there for later subdivisions.

## JS-0B execution baseline (JS-0A remains incomplete)

The coordinator authorized JS-0B runtime execution before closure of the nine source-census findings. Those findings in `findings.md` remain open/partial; this work did not edit their dispositions or change production semantics.

- Authoritative JS-0B starting candidate: `90bb9594e5faa29f674da03dd2e3bcaa3601cace`; qualified base: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`.
- Test262 is pinned to `3bdf15a6e251c469fea90cc613486b84272785a7`. The frozen deterministic manifest selects 272 source files and expands to 536 strict/sloppy variants.
- Actual local WASM execution: 536/536 variants executed, 507 pass, 29 fail, zero timeouts, interruptions, unsupported requirements or omissions. Failures are preserved for later scope/defect triage; no conformance claim is made.
- Harness integrity: 15/15 guest-executed checks pass, including assertion failure, thrown exception, parse/runtime negative cases, async success/failure/timeout, unsupported include, zero counts, missing records and actual guest identity.
- Aurora built page-runtime fixture: 7/7 checks pass, covering classic scripts, exception reporting, Promise and async completion, independent contexts, disposal and the production interrupt budget.
- Provenance: the local `RELEASE_SYNC` WASM loaded through the same `getQuickJSModule()` effective path is byte-identical across shipped public, installed package, effective build and secondary build copy. SHA-256 `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`, size 503,134 bytes, source blob `1815757b9a01a3e9a2eac80fc6e6ef3a6db566b9`. Package README records upstream QuickJS commit `f1139494d18a2053630c5ed3384a42bb70db3c53`.
- Candidate-SHA workflow and CI evidence are pending publication of this increment. The JS-0B verdict remains provisional until those real runs and artifacts are recorded.

Persistent deliverables: `test262-selection.json`, `test262-execution-results.schema.json`, `test262-runner.md`, `test262-baseline.md`, `js1-defect-candidates.json`, `runtime-provenance.md`, `reproducibility.json`, and `.github/workflows/js-fidelity-test262.yml`.

### Candidate-SHA qualification result

On candidate `9857d906dd72e671847d4a3d2c5ae752dbca9f73`, inventory workflow run `52689493172` succeeded (job `163062582225`; the validator reported 15 tests, all passing). JS-0B workflow run `52689493133`, job `163062582682`, checked out the same SHA and completed the provenance comparison, deterministic selection check, 15/15 harness integrity checks, page-runtime integration and artifact upload. The conformance step correctly returned failure after recording 536 executed variants: 507 passed, 29 failed, with zero timeouts, interruptions, unsupported harness requirements, out-of-scope variants or omissions. The page integration passed and the uploaded artifact is `18214578161` (`js-fidelity-js0b-9857d906dd72e671847d4a3d2c5ae752dbca9f73`). This is an observed failing baseline, not a broken harness. Reproducibility details and URLs are in `reproducibility.json`.

## JS-0C.1 matched Web API differential preflight

This entry starts from the accepted JS-0B checkpoint `cf96a0ce48baa081824d77be6371a88c0bd66063` on `consolidation/js-fidelity`; qualified base remains `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`. The latest fetched CSS branch is `5b9ee1cd5609fcf6e572d1c3131959c6a9fcc85c`, read only. No CSS branch or PR files were changed.

- WPT stays pinned to `542a238f92a317d1c6bb0e4a172f8d75904b3435`. The candidate selection contains 14 enumerated upstream sources, all labeled as reduced WPT-derived adaptations, and 15 fixtures with 57 per-assertion records. The pinned selection includes Web IDL/DOM, events and propagation, TreeWalker, Range, script lifecycle, timer cancellation, pointer input and keyboard input. No full upstream WPT file pass is claimed.
- The local prepublication run executed 15/15 fixtures and 57/57 assertions. Aurora matched 38 and failed 19; Chromium matched all 57 normative expectations. There were zero timeouts, unsupported prerequisites, omitted fixtures or omitted assertions. The 19 mismatches remain visible as failures.
- Actual guest integrity checks passed: QuickJS runtime identity, isolated guest global, normal guest assertion behavior, deliberate guest assertion-failure detection, and unexpected guest exception capture. The standalone integrity suite passed 19/19 checks. The result and sidecar validator reconciled all case/assertion totals.
- Chromium is pinned to Chrome for Testing 158.0.8127.88, revision `1727472`, archive SHA-256 `59e3b43f8b3aaa292238fbdcfb36a93127debd53e212510dcdc2cc8812b4b57e`, executable SHA-256 `1ce7865c612bd8a55b4a07b2df89350e408d603a52763b5902b48143b8033903`. The CSS branch’s latest historical record is Chromium 158.0.8127.0; the patch difference is retained rather than masked.
- Preliminary observations include constructor/prototype exposure gaps; DOM and dispatch error-path gaps; Range invalid-offset naming; capture-phase `stopPropagation` propagation; pending-job ordering; and real pointer/keyboard guest delivery. Timer cancellation and timer globals passed. The exact values and per-assertion classifications are in the generated evidence format and `js0c1-defect-candidates.json`.
- All 29 prior Test262 failures have individual source-backed dispositions in `test262-failure-dispositions.json`. The historical JS-0B 507/29 outcome remains unchanged.
- The nine JS-0A findings listed in `findings.md` remain open or partial. Dynamic observations do not close source census work for Android, WebGPU, Media, RPC or generated tables.
- Existing local regressions: `tests/features.mjs` 184/187; `tests/interactions.mjs` 12/13; `tests/script-runtime-lazy.mjs` passed. These files only ran as regression checks; no production source was changed.

Exact candidate-SHA qualification completed on `1523d45d23d00c191c4e1d8e2b0823598d5965c4`. Inventory run `52696039434`, job `163083955837`, passed with 15 validator tests. Differential run `52696039490`, job `163083956234`, completed all 15 fixtures and 57 assertions; the runner correctly returned a failing conformance verdict for 19 Aurora discrepancies, while Chromium had zero normative mismatches. The artifact is `18218331171` (SHA-256 `8a865f2392b0e4af73f62350741ef0c8d4506996e75144c871bfaa2ef951ede2`). Evidence-integrity validation and all 19/19 harness checks passed. Existing candidate CI regressions passed: features 187/187, interactions 13/13, and lazy runtime checks. The unchanged automatic Test262 workflow also ran as a push trigger (`52696039424`, job `163083956037`, artifact `18217518821`): the historical 536 variants remained 507 pass / 29 fail, with harness, integration and artifact upload successful. The prepublication result remains identified separately. No JS-1 remediation or JS-0C.2 work has started.

## JS-0C.2 — differential corpus extension and census reconciliation

Started from the accepted JS-0C.1 exact candidate `63612cddd86f09b5004f39d13d940936ff2542b5`; common foundation remains `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`. CSS branch and draft PR #7 remain read-only. Historical JS-0C.1 (15 fixtures, 57 assertions; Aurora 38/19, Chromium 57 normative passes, 19/19 harness checks), Test262 (536 variants; 507/29), and its candidate-SHA artifacts are preserved.

The JS-0C.2 working candidate adds 20 pinned WPT-derived source references, expanding selection to 34 upstream sources and 35 fixture cases. Adapted fixtures cover CSSStyleDeclaration mutation/priority/removal/indexed properties, computed-style updates, matchMedia, client and bounding rectangles/hit testing, controlled Fetch success and HTTP error status with exact body, repeated URLSearchParams, and isolated storage. The gated deterministic HTTP fixture endpoint records actual requests and response byte identities. Pointer and keyboard cases now verify listener installation, target geometry, canvas visibility, focus, host receipt, negative controls and trusted Chromium receipt. The microtask case records the first observation and the post-pump/task-boundary observations separately.

Schema v2 distinguishes execution failures from measured conformance failures and separates case/assertion denominators. The accepted v1 result remains historical; no prior assertion ID was removed. Local verification: pinned WPT source hashes 34/34; differential lab tests 21/21; inventory validator tests 15/15; validator reports 7 families, 64 interface groups, 1,790 member rows and 7 generated tables; `git diff --check` passes. Candidate browser execution is delegated to exact-SHA GitHub Actions after publication.

The nine source-surface findings remain open with individual reasons in `findings.md`. The new probes do not close generated CSS/other registries, web/Android bootstrap, WebGPU, Media, RPC, generic provenance collision audit or full assertion-to-member mapping. No production engine semantics were changed. JS-0A and JS-0 are not complete; no draft PR closure claim is made.

## JS-0D.1 — core bootstrap and RPC source reconciliation

Starting candidate: `0cf386e359b11f0d53fd69fe9eac0c9ac9ad06af`. Qualified base/main remains `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`. After fetch, `origin/consolidation/js-fidelity` matched the starting candidate and the worktree was clean. The current fetched CSS ref was `e84039a4adc13fc97da2cc88394af9f79ab758df`; PR #7 remains draft/open and reports head `dd4b6d5b629b336eae5391e9c154b139a1df5dd0`. No CSS, main or unrelated branch was changed.

The 0C.2 baseline evidence is synchronized here from exact-SHA Actions records. Candidate `0cf386e359b11f0d53fd69fe9eac0c9ac9ad06af` had differential run `52708860615` / job `163125848422` / artifact `18223606425`: 34 pinned WPT-derived sources, 35 executed cases, 34 measured cases, 120 selected and 119 measured assertions, 100 Aurora passes, 19 failures, 119 Chromium normative passes, one unsupported prerequisite, zero omissions/timeouts/execution-failure cases, and 24/24 harness integrity. Inventory run `52708860750` / job `163125848331` passed. Test262 run `52708860601` / job `163125848232` / artifact `18223725668` preserved 507/29 across 536 variants. Graphics `52708860579` and Media `52708860621` passed. Core run `52708860589` attempt 2 passed with 31 distinct expected job names; grid-gap job `163128139306` passed with diagnostic artifact `18224065240`, and npm passed 152/152 in job `163128138845`. The API lists eight duplicate grid-gap jobs as queued; they are duplicate same-suite records and are not counted as distinct suites.

The newly extracted source register is in `core-bootstrap-census.json`. It covers exact owner scopes in web `ScriptRuntime.installGlobals`, Android `BOOTSTRAP` and `INTERSECTION_OBSERVER_SOURCE`, and the shared traversal, geometry and selection guest sources. It records 67 web global registration names, 165 Android registration entries (164 unique names), 53 web QuickJS host callback names, and 153 unique core global names reconciled to inventory rows. The member inventory grows from 1,790 to 1,848 rows: 58 source-present global registrations were added and four earlier platform classifications were corrected. The validator finds zero missing global rows or source/status contradictions in the declared core scope.

Android RPC extraction finds 119 unique guest operations, each mapped to one `AndroidGuestScriptRuntime.dispatch` handler; missing, duplicate and ambiguous route counts are all zero. Five source-present handlers without literal guest-bootstrap call sites remain explicitly listed: `event.dispatch`, `font.load`, `font.loadMatching`, `intersection.request`, and `text.decoder.release`. They are internal transport/handler records, not public Web API rows. Web callback-to-engine consumer mapping and Android native entry/bridge consumer mapping remain the exact RPC blockers.

`global.Node` and `global.EventTarget` now have explicit web-absent/Android-implemented inventory dispositions. Their web exposure failures link to the exact JS-0C.2 availability assertions on candidate `0cf386e359b11f0d53fd69fe9eac0c9ac9ad06af`. No candidate values, fixture expectations, IDs, normative references or tolerances changed.

The differential count correction is separate from source census work. The old 0C.2 artifact retains its original exact-agreement count of 101. The runner and independent validator now only count agreements for measured assertions, producing 100 for the 119 measured records. A focused negative regression rejects inclusion of the unsupported assertion.

The three requested census surfaces remain partial. Web and Android prototype/member/factory/descriptor routes require further owner-scoped extraction; RPC still needs web callback and Android native-consumer mapping. The specialized Graphics, Media and generated registry findings remain for a separate bounded assignment. The other JS-0A findings remain present. No production source semantics, native host contracts, CSS contracts or differential corpus cases were changed.

The final JS-0D.1 source commit's exact-SHA CI results are recorded below after publication. Older lines in the JS-0B/0C checkpoint entries above preserve the values and artifacts from those historical candidate SHAs; they are not current totals.


Exact-SHA CI completed for JS-0D.1. Source candidate `4e9b61dea34f454d03e1394ab29397720c544e71` ran differential workflow `52720514142`, job `163164828893`, artifact `18227942531`. It checked out the exact SHA, matched the WASM and pinned WPT/Chrome identities, passed the 25/25 integrity checks and evidence reconciliation, and preserved the measured conformance failure: 35 selected/executed cases, 34 measured, 120 selected/119 measured assertions, 100 Aurora passes, 19 Aurora failures, 119 Chromium normative passes, one unsupported prerequisite and zero omissions/timeouts. This is the expected non-green conformance verdict. The automatic Test262 run `52720514007`, job `163164827983`, artifact `18227757844`, preserved the 536-variant 507/29 result, 15/15 harness integrity and 7/7 page integration.

The first exact-SHA inventory attempt (`52720514171`, job `163164828257`, candidate `4e9b61d`) stopped before validation because the Node-only workflow did not install the repository TypeScript parser used by the extractor. The corrective workflow-only commit `c61d67beb4968bcd92351c95527f2dc84eb0261f` installs Bun 1.4.5 dependencies with the frozen lockfile. Inventory run `52720706409`, job `163165485808`, then passed the validator, all 25 inventory tests and `git diff --check`. The push automatically started another frozen Test262 run `52720706398` / job `163165639913` / artifact `18227059945`; it reproduced the same 507/29 and 15/15 + 7/7 results. This duplicate was an automatic branch workflow trigger, not a manual dispatch.

On `c61d67b`, Core run `52720706496` completed all 31 distinct expected jobs successfully (artifacts `18228121906` and `18227782974`). The API listing exposes duplicate queued `grid-gap-decorations` entries; these are not additional distinct suites. npm passed 152/152 in job `163165743824`, Graphics run `52720706433` passed (artifact `18229040333`), and Media run `52720706523` passed (artifact `18227762541`). Local combined integrity tests passed 50/50. The first inventory workflow failure was infrastructure configuration only; the corrected workflow passed. No production JavaScript semantics changed. The workflow-only correction is recorded separately from the executable source candidate.

The JS-0D.1 disposition remains partial: the 119 Android guest RPC operations reconcile to 119 dispatch cases with zero missing, duplicate or ambiguous route records; 67 web global registration names, 165 Android registration entries (164 unique names), and 53 web QuickJS callback names are source-derived. The inventory is 1,848 rows (+58 from 1,790) with four platform classifications corrected. Remaining exact blockers are web callback-to-engine consumers and all web prototype/factory/descriptor member paths; Android prototype/accessor/indexed/prefix/factory member paths; and Android native bridge consumers. Thus the three requested surfaces are still partial and JS-0A/JS-0 remain open.


The documentation-only checkpoint `9fbc4d4ddab74538f00b0580a83e25f50f877527` triggered Core run `52721903956`. Job `163169644296` (`css-clearance-margins`) failed because Chromium DevTools did not become available within the existing 20-second startup budget; diagnostic artifact `18229326682`. This is recorded as infrastructure failure, not a CSS or JavaScript semantic regression. No timeout or check was changed.

### JS-0D.1b — web guest binding and callback census (in progress)

Starting remote candidate was `9fbc4d4ddab74538f00b0580a83e25f50f877527`; foundation/main remains `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`. The source extractor is being extended with TypeScript-AST callback route and embedded guest-source extraction. The current extraction records 77 runtime `ctx.newFunction` occurrences (54 under `installGlobals`, including one dynamic callback name) and retains the 53 literal-named historical `installGlobals` callback occurrences. It also extracts 249 wrapper registration occurrences and parses the embedded source modules without parse errors. Preliminary set reconciliation still has unmatched rows and requires further owner/member normalization; therefore the web bootstrap and web RPC surfaces are not closed. No production source semantics changed.

Exact candidate `a3ac5e479b0f0b8828ed586e4021b3e43b0bb91a` was pushed to `consolidation/js-fidelity`. Inventory validation passed on run `52728689373`, job `163192403624`; the workflow ran the source validator, all 33 validator tests and whitespace checks. Automatic same-SHA qualification preserved Test262 at 507/536 pass and 29 failures (run `52728689452`, job `163192404256`, artifact `18231349321`), with 0 timeouts/omissions and page integration 7/7. Graphics run `52728689467` / job `163192404047` and Media run `52728689419` / job `163192403688` passed. Differential run `52728689435` / job `163192404043` had the expected measured conformance failure and was still running its core regression step at the last check; Core run `52728689447` was still processing queued regression jobs. These automatic workflows do not close the source census. The current census remains partial: 249 extracted source candidates lack exact member rows and 31 historical broad-range locators do not match extracted registrations. No production semantics changed.

## JS-0D.1c — web inventory reconciliation

Starting checkpoint: `c94d2633fd745192bdcad9bc5b166975eec5c76c`; common foundation: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`. Reconciled the existing AST census against the inventory without production changes. The source extractor now retains polarity for negated conditions, resolves `clMethod` against `classListTarget` and `styleMethod` against `styleObj`, expands finite property-name tables, and maps embedded guest ranges to repository file and line ranges.

Before/after denominators: raw source member occurrences 604 → 641 (the increase comes from finite table expansion); unique member candidates 521 → 550; exact public inventory associations 272 → 527; unmatched candidate members 249 → 0; unexpected/broad inventory rows 31 → 0; source-present/web-absent contradictions 6 → 0; ambiguous owner identities 1 → 0. The inventory is now 2,072 rows (1,848 at start; net +224). The 23 explicit internal-only implementation details are not counted as public candidates. One stable historical ID, `dom.node.append`, now owns `ParentNode.append`; the duplicate new row was removed. The shared query/append/prepend/replace and child removal members preserve their historical IDs with corrected interface associations.

The named web absence contradictions (`Node.nodeType`, `Node.data`, `Document.title`, `Element.classList`, `Element.style`, `Element.dataset`) are source-present. `Node.data` is conditional to text nodes; `nodeName` is partial across wrapper kinds. No dynamic behavior was inferred from source inspection. Android implementation for newly discovered web rows remains explicitly `unknown` with a status rationale, pending the independent Android census.

All 77 runtime callback occurrences now carry a terminal-consumer status. Registration/owner links are statically extracted, but 77 terminal engine/service contracts remain unresolved; `JS0A-SURF-RPC` is therefore partial on web, not closed. Web bootstrap is closed by the source-derived set reconciliation. Android bootstrap and specialized census surfaces remain partial/open.

Validation: `node scripts/validate-js-fidelity-inventory.mjs` passed with 7 families, 87 interfaces and 2,072 member rows. `node --test tests/js-fidelity-inventory-validator.mjs` passed 36/36, including classList helper ownership, negated `!isDocument` classification and rejection of RPC closure with unresolved terminal consumers. `node scripts/js-core-source-census.mjs` reports WEB-BOOTSTRAP closed, ANDROID-BOOTSTRAP partial, and RPC partial. Exact-candidate browser/core qualification is pending publication; no CI result is claimed here.
