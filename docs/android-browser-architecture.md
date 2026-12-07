# Aurora Browser Android architecture

## Current implementation boundary

Aurora owns HTML parsing, its document tree, CSS, layout, paint ordering, hit testing, and the page-facing DOM wrappers. It currently runs inside a browser host. The host supplies the drawing surface, text measurements, DOM probes, image/font loaders, URL base, network, event sources, timing, and QuickJS-WebAssembly loader. `RenderEngine` takes an `HTMLCanvasElement`; `PaintEngine`, SVG, and clip-path code depend on Canvas 2D and offscreen canvases. `text/metrics.ts` additionally uses DOM spans and ranges. `resources/resources.ts` uses `Image`, `FontFace`, `document.fonts`, `fetch`, and `window.location`. The Android app cannot host the existing engine unchanged.

The Android prototype now runs the same TypeScript `RenderEngine` bundle inside a native QuickJS-NG context, sends its batched display list to Android Canvas, and accepts URL, touch-scroll, tap, fragment, and HTTP(S) navigation input. CSS animation frames and Aurora scheduler timers are delivered through Android's `Choreographer`/main handler and returned to the QuickJS owner thread. The web backend remains the default. This is a partial platform port: guest JavaScript is disabled; web fonts still require host APIs; and the native draw list implements only part of Canvas 2D.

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

Backward-compatible `SchedulerBackend`, `NetworkBackend`, and `TextBackend` seams exist in `EngineOptions`, with web implementations preserving the existing frontend. The Android network backend permits header-free GETs, and the Java bridge enforces HTTP(S), Android TLS checks, bounded time/size, redirect limits, cookie omission, and mixed-content restrictions for Android requests. Android runs Aurora's parser, cascade, layout, painting decisions, and hit testing; it does not use a second web engine. The Android Canvas display list batches clear, rectangle, text, line, and path operations. The Android scheduler is lifecycle-aware and only requests frames while Aurora has pending work; guest page scripts and their timers remain disabled. The native text metrics adapter is still approximate. Web fonts, pixel readback/writeback, some effects/compositing, page JS isolation, storage, origin policies, and most browser UI remain unimplemented.

## Host dependency matrix

| Area | Current implementation evidence | Classification | Android direction |
| --- | --- | --- | --- |
| HTML/CSS/DOM/layout | `src/engine/html`, `css`, `dom`, `layout` are TypeScript-owned | Portable directly, with host-boundary cleanup | Bundle the same TS core for the privileged native JS runtime. Keep Aurora's DOM as the only page DOM. |
| Paint surface | `engine.ts` accepts `HTMLCanvasElement`; Android `CanvasRecorder` serializes fill/stroke paths, rectangles, lines, and text to `DisplayList`; `AuroraSurfaceView` rasterizes them on native Canvas | Adapter in place; partial primitive coverage | Add gradients, correct clipping, images, shadows, filters, blending, and offscreen surfaces. Preserve transforms and batching. |
| Text and line metrics | `text/metrics.ts` has a per-engine backend; Android uses heuristic glyph advances and native Android system `Typeface`/Canvas text drawing | Adapter in place; shaping/metrics are approximate | Replace heuristics with measured Android text and verify font fallback, kerning, ligatures, Unicode, bidi, complex scripts, selection, and web fonts. |
| Images and web fonts | `resources/resources.ts` routes text resources through `NetworkBackend`; browser-host `Image` and `FontFace` remain unavailable in the Android bundle | Not implemented on Android; failures resolve as unavailable images | Add bounded native decoding, image commands/cache, MIME checks, and scoped font loading; never expose unrestricted file APIs. |
| Networking and URL | Typed backend routes document, stylesheet/import, and external SVG GETs through JNI; Android Java validates schemes, user-info, TLS, redirects, body size, and timeouts | Partial adapter in place; navigation is experimental | Implement request cancellation, compression/cache, cookies only after isolation, CORS/SOP/CSP, form methods, downloads, and complete URL/origin semantics. HTTPS→HTTP redirects and HTTPS-initiated HTTP subresources are blocked. |
| Event input | Android `MotionEvent` drags become Aurora wheel input; taps become mouse down/up, same-page anchors scroll, HTTP(S) links return to Java | Basic touch input in place | Add pointer/touch event fidelity, pinch/double tap, long press, selection, keyboard/IME, accessibility semantics, and resize/rotation lifecycle. |
| Scheduling | Android `SchedulerBackend` hands bounded frame/timer callbacks to native JNI, `Choreographer`, and the main handler; callbacks return to the single QuickJS owner thread. Frame loops stop when idle and pause/resume with the Activity. | Native scheduling is connected; CSS opacity animation and timer lifecycle have host tests, while API 35 emulator verification is pending | Run the emulator animation fixture; test timer cancellation, lifecycle pause/resume, animated layout properties, and frame-rate/memory behavior on more devices. |
| Page JS runtime | Privileged motor bundle runs as QuickJS-NG JNI with runtime memory/stack/time limits; the browser-host QuickJS-WebAssembly module is excluded | Core runtime runs; guest runtime is deliberately disabled | Create a separate per-document/origin guest context with Aurora DOM bindings and enforce networking, CSP/SOP, timers, lifecycle cleanup, memory, and CPU limits before executing untrusted scripts. |
| Storage/history | Page storage is in-memory and history bindings are partial/no-op | Requires implementation | Add per-origin persistent storage, private-session isolation, navigation history and lifecycle cleanup only behind Browser Core policy. |
| Crypto and integrity | No browser-grade navigation policy layer observed in the audited paths | Requires implementation/specialized platform APIs | Use platform TLS verification and secure storage; define permission and scheme allowlists. Never disable certificate validation to make navigation succeed. |
| Development UI | `src/ui/app.ts` remains the browser-hosted inspector; Android has a native Java address bar, status, and Aurora surface | Small native browser shell in place | Add back/forward/stop/reload, tabs, bookmarks, history, downloads, settings, privacy controls, and Android link handling after the core supports them. |
| Build/test | Bun/npm engine build and Chromium CDP regressions plus APKC/NDK packaging scripts and a GitHub Actions emulator workflow | Reproducible APKC build and emulator workflow in place; emulator evidence pending CI | Run the workflow, retain APK/screenshot/logcat/memory artifacts, inspect APK contents, and add release packaging without inventing signing secrets. |

## Runtime isolation requirements

The engine implementation and each page's JavaScript are separate trust domains. The core runtime receives platform services through explicit host bindings. A page context sees only Aurora's DOM and narrowly granted web APIs. It must never receive a native Android object, privileged core global, raw file access, unrestricted network client, or shared host storage. Each document navigation disposes its context, cancels network work and timers, clears pending callbacks, and releases native resources. CPU and memory budgets remain enforced. Until Android runtime and origin isolation tests pass, the product must be labeled experimental and must not claim safe general-purpose browsing.

## Delivery gates

1. Existing web backend remains green after each port contract is introduced; current unit, feature, interaction, SVG, scheduler, network, text, and Android bridge tests run in CI.
2. Deterministic backend tests cover scheduler lifecycle, network metadata/cancellation, text-cache isolation, URL resolution, script disabling, path serialization, touch scroll, fragment activation, and navigation callbacks.
3. Android APKC packages the same Aurora bundle and native QuickJS-NG for arm64-v8a and x86_64; the emulator workflow installs the APK and instrument tests verify a fixture plus a local HTTP document and stylesheet.
4. External page navigation uses platform TLS validation and redirect/mixed-content limits, but does not establish general browsing safety because origin policies and guest isolation are incomplete.
5. Untrusted-page readiness is blocked on separate guest contexts, origin security enforcement, image/font resource adapters, lifecycle cancellation, and Android instrumentation coverage.
6. APK archive inspection must verify JNI/assets and confirm no prohibited browser engine is packaged; this check is part of the build workflow.
