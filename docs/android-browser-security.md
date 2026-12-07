# Aurora Android prototype security report

## What runs where

The application executes the privileged Aurora motor bundle in one QuickJS-NG JNI context, confined to a dedicated Java worker thread. The browser context is capped at a 64 MiB heap and a 512 KiB stack, with an evaluation deadline. JNI rejects calls from another thread. The bundle captures privileged native callbacks during startup and removes their public global properties before document processing.

Classic page JavaScript runs in a separate QuickJS-NG runtime/context for each document. It is capped at 16 MiB, a 512 KiB stack, 250 ms per evaluation, 256 KiB of source, 16 KiB per host request, and 64 KiB per host response. Its only host operation is a synchronous JSON RPC with an explicit allowlist; it cannot access the privileged AuroraAndroid object, native JNI methods, Java objects, or raw file/network APIs. Navigation disposes the guest context and removes page listeners, observers, timers, frames and callbacks. Native instrumentation now checks global isolation, RPC, masked exceptions, context recreation and infinite-loop interruption; the first rebuilt APKs compile, but the emulator run is still pending.

The bridge covers classic scripts, Aurora DOM queries/mutations and selected properties, geometry, selection/traversal, events, timers/rAF, `MutationObserver`, page Canvas contexts, `FormData`, URL parsing, same-origin history state, computed styles, console and process-memory storage. Page Fetch/XHR support bounded string requests over HTTP(S), no cookies or credentials, and CORS checks including preflight for non-simple cross-origin requests. Response bodies and headers are filtered and bounded. Page-authored synthetic `dispatchEvent()` now runs synchronously within the guest context. Renderer-originated listener callbacks are deferred if they arrive while a guest evaluation is active, to avoid re-entering QuickJS; event cancellation from the native input path remains synchronous. ES modules, binary request/response bodies, full DOM collections, CSP, full browser security policy, and several standard APIs are still missing.

## Network boundary

Android renderer-resource requests remain header-free GETs for HTTP(S) documents, scripts, stylesheets/imports, SVG, images and other resources. Separately, page `fetch`/`XMLHttpRequest` can use bounded GET/HEAD/POST/PUT/DELETE/OPTIONS requests with string bodies and headers. The Java bridge rejects unsupported methods, non-HTTP(S) schemes, missing hosts, user-info, privileged headers, and unsupported destinations. It uses platform certificate and hostname verification, connect/read timeouts, a 30-second total deadline, a 512 KiB page-body limit, and at most eight redirects. HTTPS redirect chains cannot downgrade to HTTP. CORS preflight and response checks cover page fetch; CORS is not yet applied to the full renderer resource graph.

The app permits cleartext because the user explicitly requested HTTP support. The Aurora Android adapter rejects HTTP subresources whose initiator document is HTTPS. Explicit user navigation to an HTTP URL remains possible and must be treated as unencrypted. The bridge does not send or persist cookies and removes `Set-Cookie` response headers.

This policy is not a complete browser security model. CSP, comprehensive renderer-wide SOP/CORS, cookie protections, complete mixed-content enforcement, download safety, and native cancellation of page requests remain missing. Page `mode: "same-origin"` is enforced and cross-origin `mode: "cors"` is checked, but this does not yet make every renderer resource origin-safe. `localStorage` is an in-process origin-keyed map with a total quota; `sessionStorage` clears when the page runtime closes. Neither is encrypted or persisted. No local-file URLs are accepted by the native bridge. The app remains experimental and unsafe for untrusted general browsing.

## Rendering and platform boundaries

Aurora owns HTML parsing, style cascade, layout, paint ordering, and hit testing. Native Android Canvas rasterizes a batched display list, including bounded raster-image IDs, gradients, clipping and nested canvases. Page Canvas 2D calls feed the same recorder. The APK is built with APKC and pinned QuickJS-NG JNI for arm64-v8a and x86_64; it does not package WebView, Chromium/Blink, Gecko, or WebKit. Web fonts, Canvas pixel readback/writeback, patterns, filters, several blend/compositing cases, and some drawing methods remain incomplete.

## Verification and open risks

- JVM/engine tests verify QuickJS evaluation, Unicode, promises, interrupt handling, runtime recovery, script disabling, network request metadata, URL resolution, touch scroll, same-page anchors, and native display-list primitives.
- The Android worker now uses a bounded task queue, coalesces rapid scroll/resize events, limits display lists before JNI copies them, and discards stale queued input on navigation. These guards address a credible memory-growth path observed during rapid gestures; the reported YouTube failure has not yet been reproduced on that site, and the updated stress test is still pending an emulator run.
- The APKC build verifies the APK archive and signature. The GitHub Actions workflow boots API 35 x86_64, installs both APKs, renders app fixtures, and records screenshots, logcat, and memory output. The newest Fetch/CORS instrumentation must pass in Actions before it is considered emulator-verified.
- Local typecheck, guest DOM/network/event tests, Canvas page-context tests, native text-backend tests, and APKC packaging passed for this change set. This managed Cloud machine cannot boot its Android emulator locally.
- General-purpose browsing remains blocked on full page API parity, CSP and renderer-wide origin policy, native cancellation, font loading, compatibility testing, and malicious-document tests.

Do not use this experimental APK for sensitive sessions or untrusted general browsing until the open security work is implemented and verified.
