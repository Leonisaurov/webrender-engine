# Backdrop snapshot reference: admission contract and stop condition

Status: design-only blocker record. No recorder, native host, web path, Android
transport, PR, Pages content, or release candidate is changed by this checkpoint.

## Evidence checked

- Checkout: `b1babadf12dff0490c9ee3250942e605dc311ad9`, branch
  `diagnostic/backdrop-snapshot-reference-contract`.
- Exact failed-frame source: GitHub Actions run
  [53122967857](https://github.com/Leonisaurov/webrender-engine/actions/runs/53122967857),
  artifact `18395655011`, ZIP SHA-256
  `f796e19e8f038992c5524b5a8fbcdf471d0697fbd54ea2be271a4d8e19663325`.
  `observation/light-1100x700/failed-scroll-display.json` SHA-256 is
  `1fccbcc9f38c4b8a78165662d884c96c1fec95dfe35f521097ba99c79605c611`.
  Its trace records 182 accepted scroll frames and then the 1 MiB exception
  through `append → drawImage → paintBackdropFilter → paintFrame`. Its raw
  failed-frame JSON has 723 root commands and 30 nested snapshots. This file
  is retained by the Actions artifact; it is not copied into this repository.
- Independent native memo-demand observation: run
  [53119554760](https://github.com/Leonisaurov/webrender-engine/actions/runs/53119554760),
  artifact `18393527921`, ZIP SHA-256
  `bb9e863b475c136cc233d7644dbefc9cd674a96728f4e95fa6bdb85f7498f1f3`.
  Its `observation/desktop/failed-scroll-display.json` SHA-256 is
  `66fab8d834f4ebddd4c0426610bd6aab7235f3964dcf2717460bfb5f04eaed17`.
  That separate native failure frame has 672 root commands, 57 nested
  snapshots and 32 structurally unique nested command arrays. The file itself
  is 903,978 UTF-8 JSON bytes; this is a native raster-budget failure frame,
  not the 1 MiB serialization exception above.
- The native trace shows an image with `canvasWidth=1100`, `canvasHeight=700`,
  source crop `(0,0,1100,88)`, destination `(0,0,138,11)`, alpha `1`,
  source-over, identity transform and low smoothing. The native memo already
  attempted exact structural raster reuse and still refused this image under
  the existing cumulative pixel budget.
- `android/engine/canvas-recorder.ts` currently defines `CanvasSnapshot` with
  width, height, origin-clean, commands and accounting only. `snapshotForImage`
  caches by recorder mutation version, but does not serialize an owner token,
  canvas generation, frame epoch, or exact source-prefix index. The failed
  native JSON has no `imageId`, canvas/source ID, generation, epoch or frame ID
  on its nested image commands. Crop and draw state are present; identity is
  not.
- The existing `linux/native/image_memo.h` experiment hashes then recursively
  compares the full immutable child JSON and accounts logical commands even on
  a raster hit. It can save replay work within one root frame; it cannot
  shrink the recorder's serialized prefix duplication and it has no source
  ownership token to validate.
- PR #10's `docs/portable-graphics/G0-G1.md` ledger describes AGDL/1 and
  AGDL/2 as an isolated paint-output experiment. It reports native transport
  payload and timing evidence for different fixtures, explicitly leaves
  production JSON as default, and does not establish this backdrop source
  identity. That work is not evidence for enabling a backdrop alias.

## Stop condition

Do not emit a compact source reference from the current serialized recorder
format. A dimensions-plus-content match, structural hash, or command-array
equality is insufficient to prove that a draw's source is the already-painted
root canvas generation at the intended prefix. Reusing the raster memo's
structural equality would duplicate its existing experiment and would still
not establish ownership. No candidate byte, time, peak-memory, or pixel-parity
measurement is claimed: there is no valid reference to exercise, and silently
inventing one would weaken the current refusal policy.

## Minimal versioned interface for a future bounded proof

This is the smallest admission surface that would make a test-only proof
possible. It is not an implementation or production wire format.

1. The recorder creates an opaque `sourceId` for each owned canvas and a
   monotonically increasing `generation` on reset/resize. A frame carries a
   fresh `frameId`. Snapshot metadata binds all three to exact integer source
   dimensions.
2. A nested snapshot reference names the exact prior root command/prefix
   index, the source identity and generation, source dimensions, and the
   captured active-save normalization depth/policy. The reference is emitted
   only after that source prefix is immutable. It cannot point into a later
   command, itself, another frame, or another canvas generation.
3. The referring draw retains its exact source crop, destination rectangle,
   alpha, composite mode, transform, smoothing flags, clip context and filter
   semantics. The host validates these fields with the reference before it
   touches a surface. No pointer or unvalidated resource handle crosses the
   boundary.
4. A frame-local DAG validator requires strictly prior indices and rejects
   forward/self references, cycles, stale frame/source/generation, dimension
   disagreement, invalid crop/state, unbalanced or mismatched save
   normalization, unsupported effects, and any logical command/depth/byte/
   pixel/work budget overflow. It charges the fully expanded logical command
   count and existing limits even when physical bytes or raster work are
   reused. The serialized byte budget remains 1 MiB.
5. Host support is explicit and version-negotiated before encoding. A capable
   Linux native test host may copy the requested crop from a validated,
   already-painted root surface while preserving draw state. A host without
   the negotiated contract receives legacy expansion or the existing strict
   refusal. It must never strip an effect or guess that two snapshots alias.
   Android stays design-only until its host contract is independently
   coordinated and tested; direct web Canvas2D remains unchanged.
6. The proof must pair the exact owned Nébula frame with legacy expansion and
   the reference form, compare exact pixels (including clip, transform,
   alpha, crop and save state), test malformed/stale/over-budget references,
   verify fallback/refusal, and measure bytes, logical commands, peak memory
   and time through the actual GTK entry point. Native GTK/Chromium validation
   belongs in hosted Actions. Until those gates pass, no production default
   changes.

## Next source prerequisite

The JS/CanvasRecorder owner must provide source identity, generation, frame
scope and prefix-index metadata at snapshot creation, with a documented reset
and lifetime rule. That is a shared recorder/host interface change and is
outside this isolated assignment's safe scope. After that prerequisite is
coordinated, the compact reference can be implemented in a fresh diagnostic
branch and qualified without changing CSS PR #7, JS PR #9, graphics PR #10,
Android candidates or release artifacts.

## Follow-up: independent test-only recorder proof

The branch follow-up does not change the stop condition for production or the
native host. It adds `tests/backdrop-snapshot-reference.mjs`, a test-only
adapter that calls actual `CanvasRecorder` contexts and observes the source
object in the same `drawImage` call before the recorder captures its snapshot.
The adapter assigns frame-local source identity and reset/resize generation,
and only emits a reference when the actual source prefix exactly equals the
already-emitted root prefix. The reference carries version, frame/source IDs,
generation, dimensions, last prior index/exclusive prefix count, prefix digest,
state-only suffix digest, and active save normalization. The receiver gets the
trusted object-identity map out of band, validates capability/version and all
metadata/budgets, then expands the reference for parity. It does not accept a
reference reconstructed from JSON without that trusted map.

Run locally with:

```sh
node --experimental-transform-types tests/backdrop-snapshot-reference.mjs /workspace/backdrop-snapshot-reference-report.json
```

The positive fixture uses the real recorder API for two 32×24 canvases: 476
colored `fillRect` calls, six open saves, a root-only `save`/`clip` suffix,
then canvas-to-canvas `drawImage`. It reproduces the supplied structural
shape at root command 484: 482 recursively identical source-prefix commands,
488 nested commands after six snapshot-closing restores, and an exact source
object observed before snapshot capture. The receiver's expanded output
exactly equals actual legacy `CanvasRecorder.toJSON()` including crop, alpha,
transform, smoothing, clip and stack commands.

Local Node v24.22.3 run passed. This is a controlled recorder fixture, not the
original Nébula recording or a native pixel benchmark.

| Measurement | Expanded legacy | Reference proof |
|---|---:|---:|
| UTF-8 display bytes including reference metadata | 131,467 | 66,497 |
| Logical commands | 980 | 980 |
| Median time, 60 samples after 12 warmups per arm | 2.908 ms for existing `toJSON()` | 8.780 ms for test adapter projection plus strict receiver validation/expansion |
| Isolated child-process peak RSS | 84,040 KiB | 85,328 KiB |

The payload is 64,970 bytes (49.42%) smaller in this fixture. The measured
adapter is slower and its peak RSS is 1,288 KiB higher; it provides no
performance win. These Node timings and RSS include different work (legacy
serialization versus compact projection plus full validation/expansion), so
they are diagnostic costs, not a native or production comparison. The report
also records one-shot producer/receiver values and current process memory.

Negative gates passed for missing/wrong owner, wrong dimensions, stale
generation, resize invalidation, forward/self and cycle-like references,
wrong prefix digest, save normalization mismatch, over-depth normalization,
logical-command overflow, nesting overflow, and byte overflow. Missing host
negotiation and nonmatching recorder prefixes kept the exact expanded JSON
fallback.

Native GTK pixel validation was not run: this workspace has no GTK4,
json-glib, Pango development packages or `xvfb-run`. No native build was
attempted, and the existing host has no reference receiver. The no-public-
branch-update constraint also prevents triggering a new hosted native job.
Accordingly this is a source-backed producer/receiver projection proof only;
actual Nébula pixels, native crop copying, and native performance remain open.
