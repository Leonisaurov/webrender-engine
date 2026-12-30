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
