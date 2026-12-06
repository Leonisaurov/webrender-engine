# Aurora Android prototype security report

## What runs where

The application executes the privileged Aurora motor bundle in one QuickJS-NG JNI context, confined to a dedicated Java worker thread. The browser context is capped at an 80 MiB heap and a 512 KiB stack, with an evaluation deadline. JNI rejects calls from another thread. The bundle captures the native resource callback during startup and removes its public global property before document processing.

Page JavaScript is intentionally disabled. Executable inline and external scripts are skipped and logged; the browser never evaluates them in the privileged motor context. There is no isolated guest context yet, so connecting guest JavaScript is a release blocker.

## Network boundary

Android resource requests are header-free GETs for HTTP(S) document, stylesheet, import, and SVG content. The Java bridge rejects unsupported methods, non-HTTP(S) schemes, missing hosts, user-info, and unsupported destinations. It uses the platform's default certificate and hostname verification, connect/read timeouts, a 30-second total deadline, a 4 MiB body limit, and at most eight redirects. HTTPS redirect chains cannot downgrade to HTTP.

The app permits cleartext because the user explicitly requested HTTP support. The Aurora Android adapter rejects HTTP subresources whose initiator document is HTTPS. Explicit user navigation to an HTTP URL remains possible and must be treated as unencrypted. The bridge does not send or persist cookies and removes `Set-Cookie` response headers.

This policy is not a complete browser security model. SOP, CORS, CSP, origin storage, cookie protections, comprehensive mixed-content enforcement, download safety, and request cancellation are missing. Guest Fetch/XHR and scripts are disabled. No local-file URLs are accepted by the native bridge.

## Rendering and platform boundaries

Aurora owns HTML parsing, style cascade, layout, paint ordering, and hit testing. Native Android Canvas rasterizes a batched display list. The APK is built with APKC and pinned QuickJS-NG JNI for arm64-v8a and x86_64; it does not package WebView, Chromium/Blink, Gecko, or WebKit. Raster images and web fonts are not connected. Gradients are reduced to their first color stop; clipping, filters, compositing, and several other Canvas operations are incomplete.

## Verification and open risks

- JVM/engine tests verify QuickJS evaluation, Unicode, promises, interrupt handling, runtime recovery, script disabling, network request metadata, URL resolution, touch scroll, same-page anchors, and native display-list primitives.
- The Android worker now uses a bounded task queue, coalesces rapid scroll/resize events, limits display lists before JNI copies them, and discards stale queued input on navigation. These guards address a credible memory-growth path observed during rapid gestures; the reported YouTube failure has not yet been reproduced on that site, and the updated stress test is still pending an emulator run.
- The APKC build verifies the APK archive and signature. The GitHub Actions workflow is configured to boot API 35 x86_64, install both APKs, render an app fixture, fetch a local HTTP document and stylesheet through the emulator, exercise the Activity address field, and save screenshots, logcat, and memory output.
- The previous baseline Actions run `47634551279` passed. A fresh successful Actions run is still required to validate the new gesture/resize memory assertions. This managed Cloud machine cannot boot its Android emulator locally; ADB also cannot create its cache under the read-only default home.
- General-purpose browsing remains blocked on guest isolation, origin policy enforcement, native image/font resources, lifecycle cancellation, compatibility testing, and malicious document tests.

Do not use this experimental APK for sensitive sessions or untrusted general browsing until the open security work is implemented and verified.
