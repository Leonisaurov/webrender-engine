# Aurora Android browser shell

This is a small Java project laid out for APKC. It contains a native address field and a native Android `Canvas` surface. The surface consumes one immutable JSON display-list array per frame and draws `clear`, `rect`, `text`, `line` (including dash patterns), filled or stroked `path` (including dash patterns), `save`, `restore`, `clip`, and `image` commands in order. Images can contain a bounded Aurora offscreen-canvas command list or a native bitmap ID for a decoded raster resource. Raster sources are downsampled to at most 1.25 million pixels and held in a 6 MiB least-recently-used cache; draw lists carry only the ID, not encoded image bytes. Replacing the whole list is the bridge boundary. Drawing commands are processed together in `AuroraSurfaceView.onDraw`.

At startup, the Activity asynchronously reads `assets/aurora-engine.js` and `assets/fixtures/hello.html`, creates `NativeQuickJsRuntime` on one confined thread, evaluates the bundle, and awaits `AuroraAndroid.load(html, width, height, url)`. A valid result replaces the initial deterministic Canvas fixture. Missing assets, JNI libraries, runtime errors, and malformed command lists leave the fixture visible and show the reason in the UI. The address field accepts HTTP and HTTPS URLs and routes top-level documents and text resources through Aurora's native network backend.

The page surface forwards touch drags as wheel scroll input to Aurora's `InputController` and forwards taps as mouse down/up events. Focused text, search, email, URL, telephone, number, password, and multiline controls request Android's soft keyboard through a native `InputConnection`; committed/composing text, selection, deletion, and navigation keys return to Aurora's input controller. Fragment links scroll inside the retained page engine. Other HTTP(S) links return a navigation request to Java, which starts the next document load; the Java address bar updates with that URL. Scroll deltas are coalesced on the QuickJS worker, the worker queue is bounded, and each queued frame yields back to navigation and resize work. A new navigation drops stale queued input and viewport updates. The surface also forwards size changes so Aurora reflows when the keyboard, window size, or orientation changes.

Aurora's frame scheduler uses Android `Choreographer` for display frames and a bounded main-handler bridge for timers. JNI posts frame/timer IDs to Android; the loader queues each callback back onto the QuickJS owner thread before Aurora evaluates it. Activity pause removes pending display callbacks, resume restores them, and document close cancels frames and timers. The renderer stops its frame loop when no animation, input, or repaint work remains. CSS keyframes and transitions can therefore update the native display list; guest page scripts remain disabled, so page-authored animation callbacks and timers are unavailable.

The native bridge currently carries header-free GET requests for top-level documents, stylesheets/imports, SVG text, and raster image resources. Android's `BitmapFactory` decodes raster data into the bounded bitmap cache; the display list retains image IDs so every repaint avoids copying base64 or pixel arrays through QuickJS and JNI. The bridge uses Android's default TLS certificate and hostname checks, connect/read timeouts, a 30-second total request deadline, a 4 MiB response-body limit, and at most eight redirects. Redirect chains cannot downgrade from HTTPS to HTTP. URLs with user-info, non-HTTP(S) schemes, and methods other than GET are rejected. The bridge sends and stores no cookies, and it strips `Set-Cookie` response headers. Cleartext is enabled so explicit HTTP navigation works; the Android engine rejects HTTP subresources initiated by HTTPS pages, and the JNI bridge blocks HTTPS-to-HTTP redirects. Text runs use Android `Paint` metrics and drawing for available system fonts, including letter spacing and font stretch, with bounded measurement caching and a 8,192-call JNI ceiling per evaluation. `@font-face` downloads are not loaded into Android `Typeface`; API 23 uses regular/bold and italic variants, while arbitrary weights require API 28 or newer.

This remains an experimental static renderer. Page JavaScript is disabled and is neither downloaded nor evaluated. CSS animations and transitions are scheduled natively, but webpages cannot run custom script listeners, timers, or `requestAnimationFrame`. Form clicks dispatch a cancelable `submit` event, apply Aurora's basic native constraint validation, and support GET navigation with named successful controls serialized into the action URL while preserving its query and fragment. Serialization is capped at 1,024 entries and a 64 KiB URL; an oversized submission is stopped. POST and other form methods are rejected without navigation. Because page JavaScript is disabled, pages cannot run custom submit listeners or cancel a submission. Linear, radial, and conic Canvas gradients use native Android shaders; focal radial gradients are approximated. Pixel readback/writeback, filters, blend modes, shadows, and web fonts are not connected to native Canvas. HTTPS-initiated HTTP resources are blocked, but other browser-origin policies such as SOP, CORS, CSP, and origin-scoped storage are not implemented. Explicit HTTP navigation is unencrypted. Do not use this build for untrusted general-purpose browsing.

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
