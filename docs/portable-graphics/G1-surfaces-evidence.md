# G1 nested-surface web proof — exact qualification

- Implementation: `e8fe21b7e5f6809871fe4690cd0a90699686ca88`, tree `66cb18ce3ed48a51482a577be8107bf74556bcfc`.
- Isolated source branch `diagnostic/portable-graphics-g1-surfaces`, G0 foundation `34f3e043a4a48fd4e33b5ed0bcde09e9b403274c`. No activation, no main/consolidation/Pages/Android changes.
- GitHub Actions [52907752193](https://github.com/Leonisaurov/webrender-engine/actions/runs/52907752193), job 163797559952: success. Typecheck; 13/13 Node tests including the original V1/native Java vector byte equality; actual pinned Chromium and Firefox.
- Raw measured distributions and pixel assertions: [artifact 18305932928](https://github.com/Leonisaurov/webrender-engine/actions/runs/52907752193/artifacts/18305932928), SHA-256 `d9581d4806a8e0601431f2f86f3ae2de43f57159ff75b51d21c8d65a6b74b1b8`.

## Result

576 warm measured frames across 24 browser/fixture/DPR combinations (24 per combination). 480 admitted solid, rounded-background and linear-gradient frames; 96 radial-gradient frames refused rather than approximated. 80 same-browser, same-layout, same-DPR direct/AGDL2 raster pairs exactly zero changed pixels; 2 extra nested snapshot mutation, crop/scale, fractional translation and alpha pairs (6,144 pixels each) also zero changed. 16 negative radial pixel-phase probes refused before replay. Pattern source lifetime pinned, explicit capability required, ordered pattern/source release, recursive resource/generation/geometry/budget/corruption preflight tested. V1 wire vector unchanged. This does not qualify native Android binary transport, GPU presentation, or general Canvas/CSS conformance.

P50/P95 are synchronous browser timings (milliseconds); Firefox timer granularity is 1ms in this run. Occasional zero means below reported resolution, not literally zero work. Record+encode+replay measures actual planner on existing CanvasRecorder, AGDL/2 admission/encoding, and browser replay; separate legacy JSON encode is in the raw artifact and not included in that total. Layout shared and timed separately. Readbacks in a separate deterministic phase do not establish display latency. Raw JSON contains both host/browser versions, sample repetitions and first-load time.

| Browser | Fixture/count | DPR | Admitted | Pixel parity / refusal | Direct p50/p95 ms | Record+admit+replay p50/p95 ms | Example AGDL2 bytes | Example JSON bytes |
|---|---|---:|---:|---|---:|---:|---:|---:|
| chromium | solid 12 | 1 | 24/24 | 0 changed | 0.20 / 0.30 | 0.50 / 0.60 | 2608 | 3960 |
| chromium | solid 12 | 2 | 24/24 | 0 changed | 0.10 / 0.30 | 0.30 / 0.50 | 2608 | 3975 |
| chromium | solid 72 | 1 | 24/24 | 0 changed | 0.50 / 0.60 | 1.10 / 1.60 | 11248 | 18705 |
| chromium | solid 72 | 2 | 24/24 | 0 changed | 0.50 / 0.80 | 1.00 / 1.40 | 11248 | 18780 |
| chromium | rounded 12 | 1 | 24/24 | 0 changed | 0.20 / 0.30 | 1.20 / 1.40 | 11728 | 10938 |
| chromium | rounded 12 | 2 | 24/24 | 0 changed | 0.20 / 0.30 | 1.10 / 1.60 | 11728 | 10988 |
| chromium | rounded 72 | 1 | 24/24 | 0 changed | 2.80 / 3.10 | 4.70 / 6.00 | 66688 | 60815 |
| chromium | rounded 72 | 2 | 24/24 | 0 changed | 3.40 / 3.60 | 5.10 / 6.70 | 66688 | 61051 |
| chromium | gradient 4 | 1 | 24/24 | 0 changed | 0.20 / 0.30 | 0.50 / 0.60 | 2524 | 2856 |
| chromium | gradient 4 | 2 | 24/24 | 0 changed | 0.20 / 0.40 | 0.50 / 0.60 | 2524 | 2863 |
| chromium | unsupported 4 | 1 | 0/24 | refused | 0.30 / 0.50 | N/A | 0 | 2979 |
| chromium | unsupported 4 | 2 | 0/24 | refused | 0.30 / 0.30 | N/A | 0 | 2986 |
| firefox | solid 12 | 1 | 24/24 | 0 changed | 1.00 / 1.00 | 1.00 / 1.00 | 2608 | 3960 |
| firefox | solid 12 | 2 | 24/24 | 0 changed | 1.00 / 1.00 | 2.00 / 2.00 | 2608 | 3975 |
| firefox | solid 72 | 1 | 24/24 | 0 changed | 1.00 / 1.00 | 2.00 / 2.00 | 11248 | 18705 |
| firefox | solid 72 | 2 | 24/24 | 0 changed | 2.00 / 3.00 | 2.00 / 3.00 | 11248 | 18780 |
| firefox | rounded 12 | 1 | 24/24 | 0 changed | 0.00 / 1.00 | 2.00 / 4.00 | 11728 | 10938 |
| firefox | rounded 12 | 2 | 24/24 | 0 changed | 1.00 / 2.00 | 2.00 / 4.00 | 11728 | 10988 |
| firefox | rounded 72 | 1 | 24/24 | 0 changed | 4.00 / 7.00 | 9.00 / 12.00 | 66688 | 60815 |
| firefox | rounded 72 | 2 | 24/24 | 0 changed | 6.00 / 8.00 | 9.00 / 17.00 | 66688 | 61051 |
| firefox | gradient 4 | 1 | 24/24 | 0 changed | 1.00 / 1.00 | 1.00 / 2.00 | 2524 | 2856 |
| firefox | gradient 4 | 2 | 24/24 | 0 changed | 1.00 / 2.00 | 2.00 / 3.00 | 2524 | 2863 |
| firefox | unsupported 4 | 1 | 0/24 | refused | 1.00 / 1.00 | N/A | 0 | 2979 |
| firefox | unsupported 4 | 2 | 0/24 | refused | 1.00 / 2.00 | N/A | 0 | 2986 |

The V2 f64 geometry costs bytes relative to V1 but preserves the measured rounded and gradient raster exactly. 72 solid shapes DPR1: 11,248 bytes versus 18,705 JSON (39.9% smaller); 72 rounded shapes 66,688 vs 60,815 (9.7% larger). Nested snapshot test 1,644 vs 3,564 (53.9% smaller). Linear gradient 2,524 vs 2,856 (11.6% smaller). Measured browser route remains no faster: direct Canvas2D remains the selected production web path.

## Preserved negative evidence

- [52907203929](https://github.com/Leonisaurov/webrender-engine/actions/runs/52907203929): TypeScript nullable resource narrowing rejected; fixed without changing byte contract.
- [52907354761](https://github.com/Leonisaurov/webrender-engine/actions/runs/52907354761): nested-image and rounded/solid parity worked; actual linear-gradient planner path correctly refused missing surface-backed pattern semantics. Added explicit pattern capability, affine/repetition, dependent lifetime, and guarded replay rather than bypassing the negative test.
- [52906304543](https://github.com/Leonisaurov/webrender-engine/actions/runs/52906304543): qualified G0 V1 baseline, rounded/gradient explicit legacy failure via nested image; this was the motivation, not a production defect.

## Remaining boundaries

No native V2 parser or JNI bridge, no cross-platform presentation/memory timing, no production binary route. The experimental producer admits normalized surface-space linear gradients and opaque stops; this does not assert arbitrary creation-transform equivalence where the recorder loses information. No radial/conic/pattern external resources/text/strokes/shadows/filter/blends beyond source-over/GL/GPU. Need resource ownership and transport/presentation measurements before any production integration. The exact approved source remains in the isolated branch; this file is evidence only.
