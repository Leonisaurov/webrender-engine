# Aurora integration readiness

This document records the final consolidation policy for the unified Aurora candidate. It does not authorize a merge or release. The complete engineering history and qualification evidence remain in `/workspace/INT-005-continuation.md`.

## Ownership and provenance

The candidate is based directly on the qualified Phase XII Android checkpoint `64b6b6da170b079e2f6d0f1eaf6cff9b6312f884`. It keeps the staged histories intact and uses selective reconciliation; original feature branches are not merged wholesale.

| Source or PR | Disposition | Evidence in the candidate |
| --- | --- | --- |
| PR #1, `feat/android-browser` | INTEGRATED | `android/engine/entry.ts`, `android/engine/guest-runtime.ts`, `android/runtime/native/quickjs_jni.c`, and `android/browser/` provide the platform adapter and native runtime. `docs/android-browser-compatibility.md` records native boundaries. Phase XII exact-SHA emulator evidence is in the engineering ledger. |
| PR #2, `feat/lua-runtime` | INTEGRATED | `src/engine/lua/`, shared scripting bindings, `public/lua-wasm/`, and Lua suites under `tests/` are included and registered in `package.json` and the Core/Lua workflow. Lua remains a browser-host capability; native Android Lua is unsupported. |
| PR #3, `chore/enable-android-main-sync` | INTENTIONALLY DEFERRED | The old automation synchronizes a separately maintained Android branch from `main`. Android is now in the cumulative candidate. Enabling that workflow would mutate a preserved branch and could duplicate Android smoke work. The workflow is not present or activated here. Keep PR #3 and its branch unchanged pending owner disposition. |
| PR #4, `chatgpt/graphics-engine` | INTEGRATED | `src/engine/graphics/`, `src/engine/paint/painter.ts`, browser-host Canvas/GL/GPU tests, and `android/engine/canvas-recorder.ts` preserve the distinct browser and native rasterization paths. The Phase X and XII records contain differential qualification evidence. |
| PR #5, `codex/multicol-gap-conformance` | INTEGRATED | `src/engine/layout/` and `src/engine/paint/painter.ts` own wrapped physical fragments and gap decoration. `tests/multicol-wrap-spanners.mjs`, `tests/css-flex-gap-decorations.mjs`, and `tests/css-grid-gap-decorations.mjs` cover the qualified cases. The 49-hunk INT-005 reconciliation classified all original hunks as equivalent or superseded. |
| `integration/aurora-core` | SUPERSEDED | Its shared engine foundation is in the cumulative ancestry; later qualified shared engine work is the source of truth. |
| `integration/aurora-geometry` | INTEGRATED | Shared geometry and fragment-aware event traversal are in `src/engine/layout/client-rects.ts`, `src/engine/js/geometry.ts`, `src/engine/events/`, and guest bindings. Later Lua and Android checkpoints preserve these contracts. |
| `integration/aurora-lua` | INTEGRATED | Lua consumes the shared engine, and the Phase IX qualification includes JavaScript/Lua geometry parity and resource-bound regressions. |
| `integration/aurora-graphics` | INTEGRATED | Browser-host Canvas, compositor, WebGL and WebGPU remain services over Aurora paint decisions; Android uses its recorder/display-list rasterizer. |
| `integration/aurora-media` | INTEGRATED | `src/engine/media/` owns browser-host media services, MSE, Web Audio, text tracks, and adaptive fixtures. Native Android media is not implied. |
| `chatgpt/media-engine` | INTEGRATED | Media work was selectively reconciled into the shared engine and qualified at the Phase XI exact SHA; there is no associated original PR among #1–#5. |
| `chatgpt/conformance-lab` | SUPERSEDED | INT-005 records the completed 49-hunk audit: 25 equivalent, 24 superseded, zero unique or incompatible required production hunks. Applicable regressions are registered in package scripts and exact qualification workflows. |

The shared engine owns HTML/DOM/CSS, layout, physical fragments, geometry, event traversal, scheduling, invalidation, and paint ordering. QuickJS and Lua consume those contracts. Graphics and Media are engine services. Android provides platform services, a native runtime boundary, and Canvas/Skia rasterization of Aurora's display list; it does not make page rendering decisions.

## Qualification workflow policy

The four mandatory workflows are `aurora-core-qualification.yml`, `graphics-engine.yml`, `media-engine.yml`, and `android-runtime-smoke.yml`.

- Each workflow supports `workflow_dispatch`, which is the path for running all four suites on `integration/aurora-consolidation` without also launching a duplicate push run.
- Each workflow runs for pull requests targeting `main`. On a PR, `GITHUB_SHA` and `CHECKED_OUT_SHA` identify GitHub's merge-ref checkout; `PR_HEAD_SHA` and `PR_BASE_SHA` identify the source and base commits. A PR result must not be presented as a run on the source branch HEAD.
- Each workflow runs after pushes to `main`, providing post-merge qualification. No workflow publishes or deploys artifacts automatically.
- Checkout verification compares the checked-out commit with the event SHA. Frozen dependencies and pinned platform toolchains remain in place. Read-only `contents` permissions remain the default.
- The Core/Lua matrix retains its full standalone layout, CSS, geometry, multicolumn, gap, CDP, and Lua coverage. Graphics retains Canvas, compositor, WebGL, WebGPU, and reference comparisons. Media retains binary Fetch/XHR, playback, MSE, audio, captions, adaptive modes, lifecycle and cleanup. Android retains host checks, APKC/native build, APK verification, and full emulator instrumentation.
- Do not count a failed, canceled, skipped, or still-running mandatory job as a pass. Retry only an evidenced infrastructure failure, and record both attempts.

For the consolidation candidate, dispatch all four workflows against the exact published branch head. Capture the workflow run IDs, job IDs, checked-out SHA, conclusions, assertion totals, and artifacts in the engineering ledger. The final PR checks are separate merge-ref evidence. Historical workflows pinned to earlier integration branches remain available as immutable baseline records. The text-justify diagnostic may be dispatched when needed; it is not a substitute for the mandatory gates.

## Capability boundaries and known differences

Browser-host Graphics and Media qualification does not imply native Android WebGL, WebGPU, MSE, Web Audio, or Lua. Android's qualified emulator path is API 35 Google APIs x86_64. Physical ARM device execution has not been established. Android Canvas/Skia output has its own native-reference tests and does not establish pixel identity with browser-host rasterizers. Software-reference GL/GPU qualification is limited to the supported service subset.

Aurora is not universally browser conformant. The accepted `overflow: clip` / preserve-3d painter and hit-test behavior intentionally differs from Chromium in the documented fixture; its DOM geometry remains separately checked. Other CSS and platform gaps are tracked in the compatibility and security documents. Consult those records before making broader compatibility claims.

## Promotion and rollback proposal

The proposed promotion unit is one reviewable draft PR from `integration/aurora-consolidation` to `main`, after all four mandatory workflows pass at its exact head. Preserve this branch and all previous branch heads. The owner should inspect the source-provenance matrix, workflow results, capability boundaries, and repository policy, then explicitly decide whether to merge. PRs #1–#5 require a separate owner decision and remain untouched by this candidate.

If a post-merge regression is found, stop further promotion and roll back with a reviewed, forward-moving revert of the consolidation merge or the smallest offending commits. Do not reset or rewrite `main`; rerun all affected required gates on the revert candidate. Branch protection and required-check configuration must be confirmed by a repository owner because API access to protection details may be unavailable.
