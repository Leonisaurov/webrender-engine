# Agent F — Multimedia M1 initial increment

Branch: chatgpt/media-engine. Base: a08db2cf246e96a9b46f7dce81d098df64317be2 (main). Core commit: 47daf201a6b0c80144363702ad2dd264d3b8d2f1. Do not merge agent B/C/D branches or change main. 

## Architecture and status
MediaController owns sessions per connected guest element, reconciles source changes and tears down on navigation/removal/destroy. BrowserMediaBackend uses a detached host media element for decoding/audio and Blob URLs. No host page rendering; frames go to Aurora's paintVideo and objectFitRect. The initial interface is host-DOM-shaped; an Android-neutral snapshot/frame/audio contract still needs to replace those types. QuickJS wrapper exposes partial HTMLMediaElement properties, methods, events and promises; agent B owns shared runtime and agent C owns native host. Changes are limited to the named branch.

M1: implemented (unverified browser semantics) bounded same-origin file loading, source selection, frame painting, native clock, pause/play/seek/volume, ended, event bridge, teardown. M2: partial object-fit/object-position via existing painter, simple intrinsic size and custom canvas controls (hit coordinates currently approximate; no keyboard, actual volume slider, fullscreen or accessibility). M3: partial direct property proxy; event/error/readyState sequencing, source fallback after decode failure, promise and detached element behavior, autoplay, preload metadata, src reflection and TimeRanges exceptions need conformance work. M4–M6: not implemented. No YouTube claim.

Security: same-origin relative to both guest document and host, credentials omitted, redirects rejected, 32 MiB compressed input per session and at most eight sessions. No streaming, DRM or arbitrary websites. Blob URL revoked, fetch aborted, native src cleared on teardown. Decoded memory and CPU limits not established. Guest runtime navigation isolation remains a separate pre-existing concern; coordinate with B. 

## Verification
Local typecheck and build passed using the offline build kit and source snapshot from agent D; engine files touched were hash-matched against main before editing. Fixture generation passed with ffmpeg (WebM VP8/Vorbis, WAV PCM, MP4 H.264/AAC). This is NOT proof of browser compatibility. Local Chromium navigation to 127.0.0.1 was blocked by organization policy; no decoded frames, audio, screenshot, FPS or timing verified locally. CI is the gate. 
Run:
  bun install --frozen-lockfile
  bash tests/generate-media-fixtures.sh
  npm run typecheck
  npm run build
  node scripts/serve.mjs --port 3000 --dir dist
  node tests/media-m1.mjs

Workflow media-engine.yml uploads JSON and canvas captures even on failure. The test asserts color changes, actual seek color, guest event and promise, pause clock, audio clock, direct Chromium pixel comparison, conditional MP4 codec test and navigation teardown. No audible-output, A/V drift or full visual parity proof. Next: inspect CI logs and repair actual failures before adding MSE; strengthen source changes/errors, click controls, layout and resource lifecycle; add metrics and real continuous capture, then streaming and audio API. Keep measured results separate from support claims.
