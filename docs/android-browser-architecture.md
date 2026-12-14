# Aurora Browser Android architecture

## Current implementation boundary

Aurora owns HTML parsing, its document tree, CSS, layout, paint ordering, hit testing, and the page-facing DOM wrappers. It currently runs inside a browser host. The host supplies the drawing surface, text measurements, DOM probes, image/font loaders, URL base, network, event sources, timing, and QuickJS-WebAssembly loader. `RenderEngine` takes an `HTMLCanvasElement`; `PaintEngine`, SVG, and clip-path code depend on Canvas 2D and offscreen canvases. `text/metrics.ts` additionally uses DOM spans and ranges. `resources/resources.ts` uses `Image`, `FontFace`, `document.fonts`, `fetch`, and `window.location`. The Android app cannot host the existing engine unchanged.

The Android prototype runs the same TypeScript `RenderEngine` bundle inside a privileged native QuickJS-NG context, sends its batched display list to Android Canvas, and accepts URL, touch-scroll, tap, fragment, and HTTP(S) navigation input. Classic page scripts run in a separate per-document QuickJS-NG context with heap, stack, source, RPC, and execution limits. Its bounded JSON bridge maps Aurora DOM, synchronous synthetic events, timers, observers, multiline/transform-aware geometry, selection/traversal, page Canvas 2D (including platform-backed `measureText`), URL/forms, Fetch/XHR, history, and memory-only storage. The web backend remains the default. This is still a partial platform port: ES modules, credentialed requests, full DOM/Web API parity, web fonts, CSP and complete origin security, Canvas pixel readback/patterns, and several Canvas effects remain disconnected or incomplete.

## Intended layers

```text
Native Android browser UI
  tabs, address/search, navigation controls, lifecycle, permissions
Browser Core
  navigation, origin policy, history, sessions, downloads, tab isolation
Aurora Engine
  parser, custom DOM, CSS, layout, paint decisions, hit testing, page JS bindings
Platform contracts
  surface/graphics, text/fonts, resources/images, network, storage,
  input, scheduling, URL/origin, isolated script runtimes
Web backend                         Android backend
  DOM/Canvas 2D/Fetch/QuickJS-WASM    Kotlin/Android APIs + native runtime
```

No Android path may instantiate WebView, Chromium/Blink, Gecko, WebKit, a remote rendering service, or an embedded browser. Native Canvas/Skia may rasterize Aurora's display commands. The native app shell owns browser controls only. Aurora remains responsible for page interpretation, layout, hit-testing and display-list decisions.

Backward-compatible `SchedulerBackend`, `NetworkBackend`, and `TextBackend` seams exist in `EngineOptions`, with web implementations preserving the existing frontend. The renderer's Android `NetworkBackend` remains header-free GET; page Fetch/XHR use a separate bounded asynchronous JNI/Java path with standard methods, headers, string bodies, redirect handling, and CORS preflight, while cookies and credentials stay disabled. Android enforces HTTP(S), platform TLS checks, time/size limits, redirect limits, and mixed-content restrictions. Aurora still owns parsing, cascade, layout, paint decisions, and hit testing. Page Canvas contexts record into a bounded display list rasterized by Android Canvas. The scheduler is lifecycle-aware and page timers and animation frames use that scheduler. Remaining renderer gaps include web fonts, pixel readback/writeback, Canvas patterns and several effects/compositing modes, broad DOM/Web API parity, and most browser UI.

## Host dependency matrix

| Area | Current implementation evidence | Classification | Android direction |
| --- | --- | --- | --- |
| HTML/CSS/DOM/layout | `src/engine/html`, `css`, `dom`, `layout` are TypeScript-owned | Portable directly, with host-boundary cleanup | Bundle the same TS core for the privileged native JS runtime. Keep Aurora's DOM as the only page DOM. |
| Paint surface | `engine.ts` accepts `HTMLCanvasElement`; Android `CanvasRecorder` serializes fill/stroke paths, rectangles, lines, text, gradients, clips, bounded images, and nested recorder-owned canvases to `DisplayList`; page Canvas contexts use the same recorder | Adapter in place; partial primitive coverage | Add Canvas pixel readback/writeback, patterns, and remaining shadow/filter/blend semantics. Preserve transforms and batching. |
| Text and line metrics | `text/metrics.ts` has a per-engine backend; Android uses heuristic glyph advances and native Android system `Typeface`/Canvas text drawing | Adapter in place; shaping/metrics are approximate | Replace heuristics with measured Android text and verify font fallback, kerning, ligatures, Unicode, bidi, complex scripts, selection, and web fonts. |
| Images and web fonts | `resources/resources.ts` loads raster images through Android `BitmapFactory`, a bounded bitmap cache, and display-list IDs; page `Image` instances resolve through the same resource path. Bounded TTF/OTF CSS `@font-face` and guest `FontFace` loads use Android `Typeface`; guest `document.fonts` includes asynchronous load status, readiness, and load lifecycle events. | Raster images and bounded web-font loading are connected with decode/cache caps; format and FontFaceSet semantics remain partial | Expand font format/shaping compatibility and verify event timing; keep native decoding and cache bounded. Animated formats, video, WOFF/WOFF2, and exact browser parity remain open. |
| Networking and URL | Renderer resources use typed GET backend; page Fetch/XHR use a separate asynchronous native bridge for GET/HEAD/POST/PUT/DELETE/OPTIONS, bounded string bodies/headers, redirects, and CORS preflight | Partial adapter in place; no cookies/credentials; CORS covers page fetch responses, not the whole renderer | Add request cancellation, compression/cache, CSP and comprehensive SOP/origin policy, binary/form bodies, downloads, and complete URL semantics. HTTPS→HTTP redirects and HTTPS-initiated HTTP subresources are blocked. |
| Event input | Android `MotionEvent` drags become Aurora wheel input; page scripts receive bridged mouse/pointer/keyboard/wheel/input/focus/form events; taps activate links and controls | Basic event bridge and keyboard/IME input are in place; fidelity remains partial | Add complete touch/pointer sequences, pinch/double tap, long press, caret hit-testing, accessibility semantics, and broader lifecycle coverage. |
| Scheduling | Android `SchedulerBackend` hands bounded frame/timer callbacks to native JNI, `Choreographer`, and the main handler; callbacks return to the single QuickJS owner thread. Frame loops stop when idle and pause/resume with the Activity. | Native scheduling is connected; CSS opacity animation and timer lifecycle have host tests, while API 35 emulator verification is pending | Run the emulator animation fixture; test timer cancellation, lifecycle pause/resume, animated layout properties, and frame-rate/memory behavior on more devices. |
| Page JS runtime | Privileged motor bundle and per-document classic scripts run in separate QuickJS-NG contexts; the browser-host QuickJS-WebAssembly module is excluded. Guest eval has heap/stack/deadline/source limits and crosses to host only as bounded JSON RPC. | Broad classic-script bridge in place for DOM, events, selection/traversal, Canvas 2D, timers, observers, Fetch/XHR, URL/forms, history, styles, and memory storage; exact parity and emulator verification remain | Continue closing Aurora API gaps and validating lifecycle, event and request semantics; add ES modules only with safe resolver and complete CSP/SOP policy. |
| Storage/history | `localStorage` is process-memory and origin-keyed; `sessionStorage` clears when the page runtime is disposed. JS history state can update same-origin URLs and request navigation. | Minimal page APIs in place; native browser controls and durable session policy are absent | Add browser back/forward UI, persistence only behind explicit profile/privacy policy, quotas, cleanup and origin/security tests. |
| Crypto and integrity | No browser-grade navigation policy layer observed in the audited paths | Requires implementation/specialized platform APIs | Use platform TLS verification and secure storage; define permission and scheme allowlists. Never disable certificate validation to make navigation succeed. |
| Development UI | `src/ui/app.ts` remains the browser-hosted inspector; Android has a native Java address bar, status, and Aurora surface | Small native browser shell in place | Add back/forward/stop/reload, tabs, bookmarks, history, downloads, settings, privacy controls, and Android link handling after the core supports them. |
| Build/test | Bun/npm engine build and Chromium CDP regressions plus APKC/NDK packaging scripts and a GitHub Actions emulator workflow | APKC build, archive/signature verification, and host guest-runtime tests pass locally; latest page-network and API work still needs emulator CI | Run the workflow, retain APK/screenshot/logcat/memory artifacts, inspect APK contents, and add release packaging without inventing signing secrets. |

## Runtime isolation requirements

The engine implementation and each page's JavaScript are separate trust domains. The core runtime receives platform services through explicit host bindings. A page context sees only Aurora's DOM and narrowly granted web APIs. It must never receive a native Android object, privileged core global, raw file access, unrestricted network client, or shared host storage. Each document navigation disposes its guest context, cancels Android scheduler callbacks, removes DOM event listeners and mutation observers, clears pending callbacks, and requests native context disposal. CPU and memory budgets remain enforced. Page Fetch has bounded CORS checks/preflight, while cookies/credentials, CSP, complete renderer-wide SOP and full browser security policy remain absent; the product must remain experimental and must not claim safe general-purpose browsing.

## Delivery gates

1. Existing web backend remains green after each port contract is introduced; current unit, feature, interaction, SVG, scheduler, network, text, and Android bridge tests run in CI.
2. Deterministic backend tests cover scheduler lifecycle, network metadata/cancellation, text-cache isolation, URL resolution, script disabling, path serialization, touch scroll, fragment activation, and navigation callbacks.
3. Android APKC packages the same Aurora bundle and native QuickJS-NG for arm64-v8a and x86_64; the emulator workflow installs the APK and instrument tests verify a fixture plus a local HTTP document and stylesheet.
4. External page navigation uses platform TLS validation and redirect/mixed-content limits, but does not establish general browsing safety because origin policies and guest isolation are incomplete.
5. Untrusted-page readiness remains blocked on complete origin/CSP policy, request cancellation, font/image edge cases, lifecycle/security testing, and broad Android instrumentation.
6. APK archive inspection must verify JNI/assets and confirm no prohibited browser engine is packaged; this check is part of the build workflow.
