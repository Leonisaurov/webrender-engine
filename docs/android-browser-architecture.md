# Aurora Browser Android architecture

## Current audit boundary

Aurora owns HTML parsing, its document tree, CSS, layout, paint ordering, hit testing, and the page-facing DOM wrappers. It currently runs inside a browser host. The host supplies the drawing surface, text measurements, DOM probes, image/font loaders, URL base, network, event sources, timing, and QuickJS-WebAssembly loader. `RenderEngine` takes an `HTMLCanvasElement`; `PaintEngine`, SVG, and clip-path code depend on Canvas 2D and offscreen canvases. `text/metrics.ts` additionally uses DOM spans and ranges. `resources/resources.ts` uses `Image`, `FontFace`, `document.fonts`, `fetch`, and `window.location`. The Android app cannot host the existing engine unchanged.

The audit found these host APIs referenced in `src/engine` and `src/ui`. A full port requires migrating each dependency through a host contract while preserving the current browser implementation as the default backend.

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

Backward-compatible `SchedulerBackend` and `NetworkBackend` seams now exist in `EngineOptions`, with web implementations preserving current behavior. The scheduler covers engine timing and cleanup. The network seam currently covers documents, scripts, stylesheets/imports and external SVG; it still returns the web `Response` type and does not cover image decoding, font loading, guest `fetch`/XHR or network policy. Next migrate URL resolution, all resource loading, text measurement, image decode, offscreen surfaces and input behind host-neutral contracts. Android graphics should batch Aurora's paint operations into display lists rather than call JNI once per primitive.

## Host dependency matrix

| Area | Current implementation evidence | Classification | Android direction |
| --- | --- | --- | --- |
| HTML/CSS/DOM/layout | `src/engine/html`, `css`, `dom`, `layout` are TypeScript-owned | Portable directly, with host-boundary cleanup | Bundle the same TS core for the privileged native JS runtime. Keep Aurora's DOM as the only page DOM. |
| Paint surface | `engine.ts` accepts `HTMLCanvasElement`; `paint/painter.ts`, `svg/svgrender.ts`, `css/clip-path.ts` use 2D contexts and offscreen canvases | Replaceable by adapter; specialized graphics work required | Define surface and graphics contracts that cover paths, transforms, clips, gradients, patterns, filters, composition, image data and offscreen layers. Implement a batched Android Canvas/Skia backend. |
| Text and line metrics | `text/metrics.ts` uses `measureText`, DOM spans and `Range`; resources use host `FontFace` | Replaceable by adapter; specialized text shaping required | Use Android text APIs or HarfBuzz/FreeType behind a `TextBackend` and `FontProvider`, preserving shaping, bidi, Unicode, fallback and layout metrics. |
| Images and web fonts | `resources/resources.ts` uses `Image`, `FontFace`, `document.fonts` | Replaceable by resource/image/font adapters | Load through the browser's request policy, decode natively, provide pixel data/surfaces to Aurora, and scope font caches. |
| Networking and URL | top-level load, scripts, stylesheets, SVG, images, page `fetch`/XHR use host fetch or image APIs | Replaceable by adapter; browser policy must be implemented | Typed requests and responses, cancellation and redirect handling, TLS validation, URL resolution, CORS/SOP, CSP, mixed-content and origin-scoped cookies/storage. Do not inherit host UI-origin CORS behavior. |
| Event input | `events/input.ts` binds DOM pointer/mouse/keyboard/wheel events and reads canvas geometry | Replaceable by input adapter | Map Android touch, stylus, keyboard/IME and accessibility actions into Aurora's input model. Preserve CSS-pixel, viewport and device-pixel-ratio conversions. |
| Scheduling | `engine.ts` uses `requestAnimationFrame`, `performance`, timers; page timers share engine state | Replaceable by scheduler | Inject frame clock, timeout/interval and cancellation; pause/resume with Android lifecycle. Cancel callbacks and release QuickJS handles on navigation/destruction. |
| Page JS runtime | `js/runtime.ts` creates QuickJS through a WebAssembly module and browser loader | Requires runtime adaptation/specialized dependency | Maintain separate privileged core and guest contexts. Native QuickJS does not automatically execute the current Emscripten WebAssembly loader. Do not expose host or Android objects to page JS. |
| Storage/history | Page storage is in-memory and history bindings are partial/no-op | Requires implementation | Add per-origin persistent storage, private-session isolation, navigation history and lifecycle cleanup only behind Browser Core policy. |
| Crypto and integrity | No browser-grade navigation policy layer observed in the audited paths | Requires implementation/specialized platform APIs | Use platform TLS verification and secure storage; define permission and scheme allowlists. Never disable certificate validation to make navigation succeed. |
| Development UI | `src/ui/app.ts` and `index.html` are browser-hosted inspector/workbench | Replaceable; not reusable as the Android shell | Build a native Kotlin UI. The Android shell must have real functional controls and a direct Aurora-backed surface. |
| Build/test | TypeScript/Bun scripts and Chromium CDP tests only; no Android app project or workflows | Requires implementation/toolchain | Use the user-required `Leonisaurov/apkc` build system without Gradle, Android SDK/NDK as needed, emulator CI, install/smoke/instrumentation checks and APK inspection. |

## Runtime isolation requirements

The engine implementation and each page's JavaScript are separate trust domains. The core runtime receives platform services through explicit host bindings. A page context sees only Aurora's DOM and narrowly granted web APIs. It must never receive a native Android object, privileged core global, raw file access, unrestricted network client, or shared host storage. Each document navigation disposes its context, cancels network work and timers, clears pending callbacks, and releases native resources. CPU and memory budgets remain enforced. Until Android runtime and origin isolation tests pass, the product must be labeled experimental and must not claim safe general-purpose browsing.

## Delivery gates

1. Existing web backend remains green after each port contract is introduced.
2. A test backend proves deterministic clock, frame, resource and network behavior without host globals.
3. Native Android app builds and loads a local fixture through Aurora on an Android surface. This is an integration milestone, not general web readiness.
4. External navigation is enabled only after TLS, scheme, redirect, origin, cookie and cancellation policy tests pass.
5. Untrusted-page readiness requires guest isolation, interrupt/memory limits, lifecycle cleanup, origin security tests and Android instrumentation.
6. APK contents and dependency graph are inspected to confirm no prohibited browser engine is packaged.
