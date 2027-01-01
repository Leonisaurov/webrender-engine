# Aurora Android browser shell

This is a small Java project laid out for APKC. It contains a native address field and a native Android `Canvas` surface. The surface consumes one immutable JSON display-list array per frame and draws `clear`, `rect`, `text`, `line` (including dash patterns), filled or stroked `path` (including dash patterns), `save`, `restore`, `clip`, and `image` commands in order. Paths include rounded rectangles and tangent arcs; raster images carry smoothing and supported Porter-Duff composite state. Images can contain a bounded Aurora offscreen-canvas command list or a native bitmap ID for a decoded raster resource. Raster sources are downsampled to at most 1.25 million pixels and held in a 6 MiB least-recently-used cache; draw lists carry only the ID, not encoded image bytes. Replacing the whole list is the bridge boundary. Drawing commands are processed together in `AuroraSurfaceView.onDraw`.

At startup, the Activity asynchronously reads `assets/aurora-engine.js` and `assets/fixtures/hello.html`, creates `NativeQuickJsRuntime` on one confined thread, evaluates the bundle, and awaits `AuroraAndroid.load(html, width, height, url)`. A valid result replaces the initial deterministic Canvas fixture. Missing assets, JNI libraries, runtime errors, and malformed command lists leave the fixture visible and show the reason in the UI. The address field accepts HTTP and HTTPS URLs and routes top-level documents and text resources through Aurora's native network backend.

The page surface forwards touch starts, moves, ends, and cancellations as `PointerEvent`s to Aurora's `InputController`. Moves are coalesced on the QuickJS worker; crossing the touch slop also sends wheel scroll input. Taps additionally send mouse down/up/click events. Focused text, search, email, URL, telephone, number, password, and multiline controls request Android's soft keyboard through a native `InputConnection`; committed/composing text, selection, deletion, and navigation keys return to Aurora's input controller. Fragment links scroll inside the retained page engine. Other HTTP(S) links return a navigation request to Java, which starts the next document load; the Java address bar updates with that URL. Scroll deltas are coalesced on the QuickJS worker, the worker queue is bounded, and each queued frame yields back to navigation and resize work. A new navigation drops stale queued input and viewport updates. The surface also forwards size changes so Aurora reflows when the keyboard, window size, or orientation changes.

Aurora's frame scheduler uses Android `Choreographer` for display frames and a bounded main-handler bridge for timers. JNI posts frame/timer IDs to Android; the loader queues each callback back onto the QuickJS owner thread before Aurora evaluates it. Activity pause removes pending display callbacks, resume restores them, and document close cancels frames and timers. The renderer stops its frame loop when no animation, input, or repaint work remains. CSS keyframes and transitions update the native display list; classic page scripts run in a separate bounded QuickJS-NG context and page timers/rAF use this scheduler.

The renderer-resource bridge carries header-free GET requests for top-level documents, stylesheets/imports, SVG text, scripts, raster images, and TTF/OTF `@font-face` resources. Page `fetch`/`XMLHttpRequest` use a separate asynchronous bridge with bounded HTTP(S) methods, string and binary request bodies, multipart `FormData`, headers, and CORS checks; Fetch preserves response bytes for `Response.arrayBuffer()` and `Response.blob()`, while `text()` and `json()` decode UTF-8. Fetch accepts `ArrayBuffer`, typed array/DataView, `Blob`, and `FormData` bodies; multipart fields support bounded text and `Blob` values (including a filename). XHR accepts the binary bodies through `send()` and exposes `responseType='arraybuffer'` and `responseType='blob'`. `responseText` throws for either binary response type. Guest Blob and network bodies are capped at 512 KiB, and FormData at 1,024 fields. Credentials and cookies are blocked. Android's `BitmapFactory` decodes raster data into the bounded bitmap cache; the display list retains image IDs so every repaint avoids copying base64 or pixel arrays through QuickJS and JNI. Fonts up to 512 KiB are registered with Android `Typeface` and retained in a 6 MiB / 16-entry cache. The renderer bridge uses Android's default TLS certificate and hostname checks, connect/read timeouts, a 30-second total request deadline, a 4 MiB response-body limit, and at most eight redirects. Redirect chains cannot downgrade from HTTPS to HTTP. URLs with user-info, non-HTTP(S) schemes, and methods other than GET are rejected. Cleartext is enabled so explicit HTTP navigation works; the Android engine rejects HTTP subresources initiated by HTTPS pages, and the JNI bridge blocks HTTPS-to-HTTP redirects. Text runs use Android `Paint` metrics and drawing for system or registered web fonts, including letter spacing and font stretch, with bounded measurement caching and an 8,192-call JNI ceiling per evaluation.

This remains an experimental Aurora renderer, not a complete browser. Classic scripts run in an isolated, per-document QuickJS context with a bounded Aurora DOM and event bridge, geometry, selection/traversal, observers, timers, Canvas 2D/Path2D, a FontFace/FontFaceSet subset, Fetch/XHR, URL/FormData, history, and storage. Same-origin HTTP(S) static and dynamic ES module graphs are implemented with source, request, graph-size, and deadline limits. Android touch maps up to ten contacts to pointer and touch events; pointer capture is scoped to active contacts. Page ReadableStream, WritableStream, TransformStream, tee and pipe APIs are implemented over bounded in-memory bodies; network upload and download are still buffered. API 35 instrumentation for recent module, multi-touch, pointer-capture, lifecycle, Blob-image, and memory changes is in progress. Exact DOM/Web API parity, worker APIs, file-input uploads, XHR document response type, CSP, renderer-wide SOP/CORS, credentialed cookies, and complete browser controls remain unsupported or incomplete. Form submission supports validated GET navigation; POST navigation is not connected. Web fonts support bounded TTF/OTF files; WOFF/WOFF2 and exact FontFaceSet parity remain incomplete. Linear, radial, and conic Canvas gradients use Android shaders; focal radial gradients and some visual effects are approximated. Page Canvas includes patterns, bounded pixel readback/writeback, Path2D hit testing, color filters, shadows, stroked text and `maxWidth`, and `miterLimit`. Readback is limited to 8,192 pixels per call and conservatively blocked after raster-image drawing. Android uses one filtered sampler for all `imageSmoothingQuality` values. Advanced blend modes and exact Canvas pixel behavior remain incomplete. Explicit HTTP navigation is unencrypted. Do not use this build for untrusted general-purpose browsing.

## APKC project layout

APKC reads the manifest at this directory's root, Java files under `src/`, resources under `res/`, raw files under `assets/`, JAR dependencies under `jar/`, and prebuilt JNI libraries under `lib/<abi>/`. Native libraries must be built separately with the Android NDK and copied into `lib/`. The APK needs `NativeQuickJsRuntime.java` under `src/com/aurora/runtime/` and `libaurora_qjs_jni.so` under `lib/<abi>/` before the bridge can run. This project uses Java only and has no Gradle files.

## Build

The integrated build script creates the Aurora engine bundle, builds the QuickJS Android JNI library for `arm64-v8a` and `x86_64`, stages the Java runtime wrapper and APKC projects, then builds and verifies both the browser APK and runtime smoke-test APK. It requires the pinned Android SDK, NDK, and CMake packages, Java, Node/npm dependencies, and either the pinned APKC checkout beside this repository or `APKC_BIN` / `APKC_SOURCE_DIR` overrides.

```sh
cd /workspace/webrender-android
export JAVA_HOME=/workspace/.toolchains/temurin21
export PATH="$JAVA_HOME/bin:/workspace/.toolchains/go1.27.4/bin:$PATH"
export GOROOT=/workspace/.toolchains/go1.27.4
export GOPATH=/workspace/.toolchains/go-path
export GOCACHE=/workspace/.toolchains/go-build-cache
export ANDROID_HOME=/workspace/.android-sdk
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
export APKC_SOURCE_DIR=/workspace/apkc
export QUICKJS_NG_SOURCE_DIR=/workspace/quickjs-ng
./scripts/build-android-runtime-smoke.sh
```

The script writes `aurora-browser-smoke.apk` and `aurora-runtime-smoke-test.apk` to `android/runtime/build/runtime-smoke/`. It verifies each APK archive and signature, and checks that the browser APK contains the engine bundle, HTML fixture, and native libraries. For a manual APKC build, stage `NativeQuickJsRuntime.java`, `libaurora_qjs_jni.so`, and `assets/aurora-engine.js` in the paths above first. `apkc run` requires an attached Android device; this managed workspace can build and inspect APKs without launching them.

## Display-list format

The bridge sends a JSON array with CSS-pixel coordinates. The Android view scales those coordinates by the Android display density; the intended engine viewport uses density-independent units and `dpr = 1`. Commands run in array order. A full list replaces the previous frame.

```json
[
  {"op":"clear","color":"#fff"},
  {"op":"rect","x":12,"y":20,"width":100,"height":40,"color":"#abcdef","alpha":1},
  {"op":"text","x":16,"y":42,"text":"Aurora","color":"#111","fontSize":16,"fontFamily":"sans-serif","fontWeight":400,"fontStyle":"normal","align":"left","baseline":"alphabetic"},
  {"op":"line","x1":0,"y1":0,"x2":100,"y2":100,"color":"#000","width":1,"alpha":1},
  {"op":"path","mode":"fill","segments":[["M",10,10],["L",40,10],["Q",48,20,40,30],["Z"]],"color":"#6750a4","alpha":0.8},
  {"op":"save"},
  {"op":"clip","segments":[["M",0,0],["L",64,0],["L",64,64],["Z"]],"fillRule":"nonzero"},
  {"op":"image","x":0,"y":0,"width":32,"height":32,"sourceX":0,"sourceY":0,"sourceWidth":32,"sourceHeight":32,"canvasWidth":32,"canvasHeight":32,"alpha":1,"commands":[{"op":"rect","x":0,"y":0,"width":32,"height":32,"color":"#f00"}]},
  {"op":"image","x":40,"y":0,"width":32,"height":32,"sourceX":0,"sourceY":0,"sourceWidth":32,"sourceHeight":32,"canvasWidth":32,"canvasHeight":32,"alpha":1,"imageId":"<64 lowercase hexadecimal characters>"},
  {"op":"restore"}
]
```

`clear` with only `color` replaces the full surface background. `clear` with `mode:"clear"` clears transparent pixels, optionally bounded by `x`, `y`, `width`, and `height`. A bounded `clear` defaults to transparent clearing to match Canvas `clearRect`. `rect` uses `x`, `y`, `width`, and `height`. `text` uses `x`, `y`, `text`, `fontSize`, and optional `fontFamily`, `fontWeight`, `fontStyle`, `align`, and `baseline`. `line` uses `x1`, `y1`, `x2`, `y2`, and positive `width`. A `path` contains up to 4096 `segments` using `M`, `L`, `Q`, `C`, or `Z` with the expected coordinate pairs; `mode` is `fill` or `stroke`, and strokes may set `width`, `lineCap`, and `lineJoin`. Filled paths may set `fillRule` to `nonzero` or `evenodd`. A `gradient` contains a `type` (`linear`, `radial`, or `conic`), numeric `args`, and ordered `stops` with `offset` and CSS `color`. `save` and `restore` bracket Canvas state, while `clip` applies a path until the matching restore. An `image` embeds the child `commands` array for a recorder-owned offscreen canvas or uses an `imageId` for a cached native raster bitmap; it also carries the source crop, source dimensions, destination rectangle, and alpha. Each drawing operation has a `color`; optional `alpha` is between `0` and `1` and is applied by Android Canvas. Hex CSS colors, comma-form `rgb()`/`rgba()`, and Android named colors are supported. Unsupported operations and malformed input are rejected.

The list is bounded to 1 MiB and 10,000 commands while Aurora records it, before JNI creates a Java copy, and again when Java parses it. Paths are limited to 4,096 segments, text commands to 16,384 characters, gradient stops to 256, save depth to 128, and nested canvas depth to 12. Oversized pages fail with a visible renderer error instead of attempting an unbounded frame allocation. The parser rejects non-finite or excessive coordinates and runs on the runtime worker before the immutable list crosses to the UI thread. `AuroraSurfaceFixtureTest` independently renders a deterministic synthetic list to a Bitmap at Activity startup and checks clear, rectangle, line, path fill, path alpha, clip, and nested offscreen pixels. `AuroraEngineRenderTest` validates the engine-produced list contains the fixture's `Aurora` text and CSS background, renders that exact list to a Bitmap, and checks the background and colored text pixels before the Activity displays it. The Activity logs `AURORA_ENGINE_RENDER_OK` on success and `AURORA_ENGINE_RENDER_FAILED` on error. The runtime loader creates, evaluates, awaits, and closes QuickJS on one dedicated thread. It updates the Android view only on the UI thread.

## Manifest scope

The manifest declares Internet access and a launcher Activity. There are no HTTP(S) intent filters, and the app does not claim to be the Android default browser. The address field accepts HTTP and HTTPS. If `aurora-engine.js` or the JNI library is missing, the startup status explicitly reports the fallback and the view labels the deterministic test fixture as non-page content.


## Native comparison and Lua Playground

The existing **Load** button remains the native browser smoke entry point. Its overflow menu opens **Comparison** and **Lua Playground** as independent Android Activities. Comparison offers the same four mode labels as Pages: **Aurora** (default, no reference WebView instantiated), **Referencia** (full reference), **Lado a lado** (equal-size horizontal panes on wide displays and stacked panes on narrow displays), and **Deslizador** (full-size overlapping views with the WebView clipped to the right of a draggable divider). The accessible native slider and in-view divider control the same split; the uncovered side receives its own touches. The local fixture works offline and both panes load the same selected Pages demo or HTTP(S) address. Both Lado a lado and Deslizador link absolute CSS root scroll positions in both directions; the Android reference converts between CSS pixels and its actual WebView scale, and a shorter document clamps independently without echoing its limit back into Aurora. Aurora-only and reference-only modes are independent. WebView is reference-only and does not execute Aurora Lua. Modes and divider position survive Activity recreation.

The Playground has native HTML/CSS/Lua editors, saved per-example source drafts, an explicit run action, and expandable Aurora Canvas preview. JavaScript page execution is disabled for this screen. Built-in examples use distinct storage origins under `.aurora-playground.invalid`; their original source is restored with the source reset action (it does not erase gameplay storage).

### Catalog synchronization

`scripts/build-android-playground-catalog.mjs` generates the APK asset `aurora-lab-catalog.json` from the actual Pages catalog, not from hand-maintained copies. Its `SOURCE_COMMIT` pins the exact published Pages revision. The generator reads the original selector labels, static example declarations/game modules and comparison labels, and enumerates public demonstration HTML files from that Git tree. It accepts only literal data syntax; it never evaluates the preview host scripts. Shallow checkouts fetch the immutable revision from the Aurora repository if absent. A missing or incompatible source fails the build.

When a new Pages catalog is published, update that pin and run `node --test tests/android-playground-catalog.mjs` before rebuilding. The revision shown in the Android lab identifies its source. Unedited examples refresh from the updated catalog; modified editor drafts remain local. The APK does not require network access to load its bundled Lua examples.

Native entry-point qualification is provided by `AuroraLabInstrumentation` in the existing instrumentation APK. It opens both activities from MainActivity's overflow menu, checks all seven example renders, physically taps the rendered rune button and observes its Lua-driven update, exercises native touch/Lua callback and timer execution with guest JavaScript disabled, and verifies all four Canvas/WebView comparison modes including a physical divider drag.

### Native developer tools

Open **DevTools** from the main browser overflow, the Playground action bar, or the Comparison header (Aurora only). The same native panel has **Elementos**, **Estilos**, and **Consola** tabs, refresh and compact/expand controls. The visual selector briefly compacts the inspector to leave a larger page surface; touch an element to reveal its ancestor path, show the selected row and native box highlight, and inspect its actual engine-computed styles and matching CSS rules. Paged tree nodes are fetched from the actual document, not from a WebView or a copied HTML model. The native inspector reads bounded engine diagnostics and recent console messages; the Console tab updates while open and supports severity filtering. Element rows display text-only tags compactly with closing tags and include real text nodes for mixed children, and selecting an element cannot dispatch a guest click/touch. Authored rules and inline declarations can be edited in separate cards (an empty value removes a property); changes immediately recompute styles and repaint the native view. Editable user-agent rules preserve their origin and are scoped to the current document. Overridden declarations are crossed out using the actual winning cascade trace rather than comparing value strings. The Console supports explicitly entered JS and Lua commands in the associated document VM with bounded results and command history; the Playground still suppresses automatic page JavaScript execution. Disable the selector to scroll or use the document normally. Closing DevTools removes its native highlight and stops console refresh. The Comparison panel always inspects Aurora's document, never the reference WebView.


The **three-dot menu on each screen** has an explicit **Mostrar/Ocultar burbuja DevTools** setting. It is off by default and the user's choice is shared across screens. The compact in-app floating control can be dragged to either edge and its dock is remembered. Its own native menu opens DevTools as a viewport overlay, minimizes to only the bubble, expands/reduces the panel, switches to the normal docked panel and back, or removes the bubble. The usual DevTools entry remains available. Removing the bubble can always be reversed in the three-dot menu. The overlay never requires Android system overlay permission and stays inside the exposed Aurora region (including the clipped wipe mode); it hides in reference-only mode.

Android CI tests the six regular bundled examples, developer tools, bubble menu/drag/mode actions, and comparison on one cold AVD. Sunny Cluck is qualified separately on another clean AVD using the exact same APK, with actual Play touch and subsequent distinct rendered geometry frames proving native game timer progression. Both fixtures require final instrumentation success. Hidden editors defer native text population while preserving the exact loaded source and per-example drafts, so large Lua games need not lay out invisible code editors.

Android status errors are tappable for the bounded full diagnostic in a native dialog with selectable text and explicit Copy. URL query/fragment credentials and common secret fields are redacted. The native DevTools Console retains recent native load/input errors for the current document, including failures that occurred before an engine console could be queried.

### Signing-cohort migration and automatic updates

Version 0.1.3 (manifest versionCode 4) uses a new signing cohort. Android cannot
update an existing installation signed with the retired certificate in place.
The public release must clearly expose a manual migration APK link and a warning:
uninstalling the previous version may delete its local data. Keep the legacy
version 3 APK and its original `android/update.json` feed unchanged, so version 3
does not advertise an incompatible upgrade.

New installations on the new signer use the separate HTTPS feed
`https://leonisaurov.github.io/webrender-engine/android/update-v2.json`. The
schema includes the exact verified certificate fingerprint:

```json
{"schema":2,"package":"dev.aurora.browser","versionCode":4,"versionName":"0.1.3","size":123,"sha256":"<actual APK SHA-256>","signerSha256":"<actual signer SHA-256>","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-4.apk"}
```

The updater requires the feed signer to match the installed APK before it offers
a download, requires a monotonic version and its immutable matching APK URL,
and rechecks the exact archive signer, package, version, size and digest before
launching Android's explicit installer. Missing/unavailable feeds are harmless.
The testing fixture uses the actual PackageManager-installed signing identity;
it verifies rejection of the retired signer, missing/malformed signer, schema 1,
downgrade and mismatched APK URL. Publish only a verified owner-backed signer
and its actual APK/hash. Never advertise an ephemeral CI signer.
