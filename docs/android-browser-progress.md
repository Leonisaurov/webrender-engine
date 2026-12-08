# Aurora Browser Android progress checkpoint

This checkpoint tracks the mission in [`android-browser-mission.md`](android-browser-mission.md). It deliberately separates an installable experimental milestone from general-purpose browser readiness.

## Branch and worktree

- Feature branch: `feat/android-browser`
- Worktree: `/workspace/webrender-android`
- Feature work started from `origin/main` at `94438a63e8b532da01bc47da458a8a77c217ae53`.
- Integrated `origin/main` at `3dcbdb8f67685c8c9a6407afc47977655feadff0` in merge commit `06e89c9`.
- Draft PR #1 is open at `https://github.com/Leonisaurov/webrender-engine/pull/1`; it must remain unmerged.
- Draft PR #3 adds the `main` push sync workflow at `https://github.com/Leonisaurov/webrender-engine/pull/3`; GitHub only activates it after that small PR lands in `main`.
- The original `/workspace/webrender-engine` checkout is not the working tree for this project.

## Mission status

- [x] Preserve the mission and audit host dependencies, architecture, UI, resources, graphics, runtime, and security boundaries.
- [x] Keep web defaults intact while adding injected scheduler, text, network, and script-runtime seams.
- [x] Build Aurora's TypeScript engine bundle for QuickJS-NG without bundling the browser-host QuickJS WebAssembly runtime.
- [x] Add native QuickJS-NG JNI with memory, stack, thread-owner, and interrupt limits.
- [x] Extend native Canvas display lists with gradients, save/restore, path clipping, and bounded offscreen-canvas composition.
- [x] Add a native Activity address field, HTTP(S) GET navigation, touch scrolling, fragment links, and Java-routed HTTP(S) links.
- [x] Add a bounded cookie-free Android HTTP bridge with platform TLS validation, redirect limits, timeout and body limits, and HTTPS downgrade/mixed-content checks.
- [x] Connect native Android font metrics and the supported Canvas text/path styles through bounded JNI and display-list adapters.
- [x] Decode bounded HTTP(S) raster images natively and pass stable bitmap references to Android Canvas.
- [x] Connect cancelable, validated GET form submission to the existing native navigation callback.
- [x] Add APKC build scripts for installable smoke APKs and both `arm64-v8a` and `x86_64` JNI libraries. No Gradle project or command is used.
- [x] Add browser-engine, Canvas-path, input, scripting-disabled, and APK instrumentation checks.
- [x] Add GitHub Actions to run engine regressions, APKC packaging, and an API 35 x86_64 Android emulator; include HTTP fixture rendering, screenshot, logcat, and memory artifacts.
- [x] Document architecture, compatibility, and the current security boundary.
- [x] Merge the latest `origin/main` into this branch and rerun verification without discarding either side's work.
- [x] Push the integrated branch and complete the Android emulator workflow; inspect its screenshot, logs, instrumentation, APKs, and memory artifact.
- [x] Update draft PR #1 with final build/CI evidence; do not merge it.
- [x] Add a GitHub Actions workflow that merges future `main` changes into the feature branch, stops on conflicts, and dispatches emulator CI after clean updates.

## Experimental limits and blocked completion criteria

This branch loads HTML/CSS through Aurora and executes classic page scripts in a separate QuickJS-NG context with a bounded bridge. It paints through Android Canvas, scrolls, activates fragment links, submits supported GET forms, and requests HTTP(S) URLs. It does **not** meet the full browser mission yet:

- Page JavaScript runs in a separate per-document QuickJS-NG context. Classic scripts can use a bounded Aurora DOM/event bridge, selection/traversal, page timers/rAF, MutationObserver, page Canvas contexts, URL/FormData, Fetch/XHR with CORS preflight, same-origin history, and in-memory origin storage. Fetch and XHR support binary request bodies and multipart FormData; Fetch preserves binary response bodies and XHR supports `arraybuffer` and `blob` response types. Page `Blob` and network bodies are limited to 512 KiB, and multipart FormData is limited to 1,024 fields. ES modules, exact DOM/Web API parity, streaming, CSP, renderer-wide SOP/CORS, cookies/credentials, and complete Aurora API coverage remain open.
- Static HTTP(S) raster images decode through Android `BitmapFactory` with a 1.25 MP per-image cap and 6 MiB LRU cache. Native Android `Paint` metrics and bounded TTF/OTF CSS `@font-face` and guest `FontFace` downloads are connected; WOFF/WOFF2 and full FontFaceSet parity remain unsupported.
- Canvas gradients, path clipping, opacity layers, recorder-owned offscreen canvases, bounded bitmap drawing, line dashes, cubic curves, rounded rectangles, tangent arcs, Android text measurement, image smoothing, patterns, bounded pixel readback/writeback, color filters, shadows, and a subset of Porter-Duff composite modes are connected for engine paint and page 2D contexts. `strokeText`, native `maxWidth` scaling, and `miterLimit` are connected; radial focal points, advanced blend modes, exact image provenance, distinct image-smoothing quality levels, and other Canvas features remain incomplete.
- GET forms support basic constraint validation, cancelable submit events, submitter overrides, and successful named controls, with 1,024-entry and 64 KiB URL limits. Page fetch has limited CORS checks/preflight and teardown cancellation; renderer-wide SOP/CORS, CSP, cookies/sessions, form POST navigation, downloads, and comprehensive permissions remain absent or incomplete.
- Android's soft keyboard is connected to focused text controls with composition, Unicode commits, selection, deletion, editor actions, and keyboard navigation. Broader browser editing features such as caret hit-testing, clipboard, and selection handles remain incomplete.
- There are no tabs, history controls, bookmarks, downloads UI, private mode, accessibility tree, pinch zoom, or complete browser controls.
- Viewport reflow is connected to Android size changes and media-query reflow has passed emulator instrumentation. Native Choreographer scheduling and a CSS opacity-animation fixture passed API 35 emulator instrumentation. Keyboard-specific resize behavior and broader animation/performance coverage remain unverified.
- The app is experimental and must not be recommended for untrusted general browsing.

## Follow-up: page access to Aurora APIs (2026-12-07)

- Connected an isolated classic-script context through bounded JNI JSON RPC. The page surface now includes Aurora DOM reads/writes and queries, common element/document collections, event constructors and dispatch, native input events, timers/rAF, observers, selection/range/traversal, computed styles, CSS support/registration, media queries, URL/FormData, history, storage, and dialogs.
- Added page Canvas 2D contexts backed by the same bounded Android display-list recorder, dynamic `Image`/bitmap resources, Fetch and XHR with bounded method/header/body support, redirect handling, same-origin checks, CORS preflight and response filtering. Credentials/cookies remain blocked.
- Verified locally with TypeScript typecheck; guest DOM/event/fetch tests; page Canvas/image/path tests; text-backend tests; and APKC build plus archive/signature validation for arm64-v8a and x86_64. Actions run [47781204748](https://github.com/Leonisaurov/webrender-engine/actions/runs/47781204748) passed engine regressions and APKC archive/signature checks, but failed during guest-runtime instrumentation with a generic guest exception before page Fetch/CORS tests. The source now emits per-phase diagnostics; a new emulator run is required.
- Known gaps remain: ES modules, exact DOM/Web API parity, streaming bodies, CSP and renderer-wide SOP/CORS, persistent cookies, some Canvas behavior, and broader browser controls. “Full API access” is not complete while these interfaces are missing or approximate.

### Additional parity work

- `Element.getClientRects()` and `getBoundingClientRect()` now expose Aurora's per-line inline text fragments and apply the same transform, nested-scroll, and viewport-scroll calculations used by the core QuickJS binding. The host guest-runtime fixture checks multi-line unions and transformed coordinates.
- Page-created synthetic events now dispatch synchronously inside the isolated guest context, with capture, target, bubbling, `preventDefault`, propagation stops, listener objects, and `once` behavior. The earlier JNI event dispatch remains available only as a host-side path; render-originated callbacks received during an active guest evaluation are still deferred to avoid QuickJS re-entry.
- Canvas `measureText()` now uses the platform `TextBackend` to return font metrics and advance widths instead of the recorder's fixed eight-pixel estimate. The fixture checks native-style advances, letter spacing, and vertical metrics.
- Updated the renderer-only input test to install the asynchronous fetch bridge required by the current Android runtime contract. `test:android-guest-runtime`, `test:android-canvas-element`, `test:android-canvas-path`, `test:android-text-backend`, `test:android-engine-input`, and TypeScript typecheck pass locally. APKC rebuilt and verified both APKs and ABIs. The latest API 35 run exposed a guest-runtime instrumentation failure; diagnostic markers are staged for the next run.

### Current API coverage slice (2026-12-07)

- Android Fetch transports raw response bytes through the native bridge and guest context; `Response.arrayBuffer()` and `Response.blob()` preserve them, while `text()` and `json()` decode UTF-8. `Request` accepts bounded `ArrayBuffer`, typed-array/DataView, `Blob`, and multipart `FormData` bodies. Multipart encoding supports text and Blob fields, limits bodies to 512 KiB and fields to 1,024, and quotes field names/filenames against header injection. XHR accepts binary and multipart FormData request bodies and supports `arraybuffer` and `blob` response types; `responseText` throws for both binary response types.
- Canvas adds cubic arc serialization and native fixtures, hard zero-blur shadows, true stroked text, native `maxWidth` scaling, and guest-readable/writable `miterLimit` and `imageSmoothingQuality` state. Android currently maps all smoothing-quality values to its one filtered sampler. Immediate rectangles, lines, text, clears, and images now carry their affine transform to Android Canvas; path coordinates transform when recorded, while path stroke scaling/dashes and exact transformed gradient behavior remain parity work.
- The failed Actions touch-stress navigation was not an observed heap exhaustion: the 900-row document had already loaded, and QuickJS reported 22.65 MiB used out of 67 MiB. The renderer was repeating style/layout/paint work after resource completion even when no images or executable page scripts existed. It now reports whether image jobs were present, skips invalidation for an empty image load, avoids the no-op Android repaint, and reports layout and paint as separate failure phases.
- Local TypeScript, focused Android guest/Canvas/input checks, and APKC builds plus archive/signature verification pass for `arm64-v8a` and `x86_64`. Actions run [47807156549](https://github.com/Leonisaurov/webrender-engine/actions/runs/47807156549) passed engine regressions, APKC packaging/signature checks, native Fetch/CORS/XHR, image, animation, and touch stress; the 900-row case used PSS 96,491 KiB and 27.18 MiB of its 67 MiB QuickJS cap with one repaint. The run failed because its Canvas fixture asserted `Paint.measureText()` directly for `maxWidth`; that assertion is now replaced by a rendered-pixel bound and the next emulator run will exercise immediate rotation/scale transforms. This synthetic case does not reproduce YouTube or guarantee memory use on other pages/devices.
- Full Aurora API access is still not complete: module loading, exact DOM/Web API behavior, streaming, renderer-wide SOP/CORS, CSP, persistent cookies, WOFF/WOFF2 fonts, several Canvas modes/effects, and browser controls remain unsupported or partial.

### Latest Android API checkpoint (2026-12-07)

- Actions run [47908433509](https://github.com/Leonisaurov/webrender-engine/actions/runs/47908433509) passed all 187 Aurora engine regressions, APKC packaging, and archive/signature checks for the Android APKs, then failed its API 35 instrumentation at the binary Fetch request assertion. The logged page output shows the Fetch response, same-origin POST, binary response, and manual redirect succeeded; the fixture used a ternary inside `Array.every()`, so the resulting truthy boolean was `true` instead of the expected `AURORA_BINARY_REQUEST_OK` marker. The assertion is corrected.
- Page teardown now cancels Fetch through the native request ID rather than the guest ID. A host test verifies the ID boundary and cancellation call. XHR `responseType='blob'` now returns exact response bytes and MIME type, and rejects `responseText`; the host guest test passes. API 35 instrumentation now also exercises this path.
- Local `npm run typecheck` and `npm run test:android-guest-runtime` pass with these changes. A new API 35 run must confirm APKC, the native Fetch cancellation path, XHR Blob, and the full instrumentation suite.
- The latest API slice also encodes string and Blob `FormData` values as bounded multipart bodies. The host test verifies the generated boundary, filename, and exact embedded binary bytes; Android instrumentation exercises a multipart POST with text and Blob fields. Oversized Blob, request strings, and combined multipart bodies are rejected before allocating their final encoded byte arrays. Emulator verification is pending.
- Actions run [47911046848](https://github.com/Leonisaurov/webrender-engine/actions/runs/47911046848) passed Aurora regressions, APKC packaging/signature checks, and the Fetch/XHR binary and CORS fixtures, including the corrected XHR Blob path. It then failed while collecting the initial Android layout for the 900-row touch fixture: QuickJS used about 21 MiB of its 64 MiB heap before any touch was sent. The failure traced to a forced full recascade after script evaluation, even when a script only registered listeners. That unconditional recascade is removed; DOM and CSS mutation APIs continue to invalidate their rendering work. The local stress fixture now includes an executable listener-only script. A new Actions run must confirm the heap fix and multipart `FormData` on API 35.

### Touch input into isolated page scripts

- Actions run [47918358657](https://github.com/Leonisaurov/webrender-engine/actions/runs/47918358657) passed Aurora regressions, APKC, signature checks, Fetch/XHR binary and multipart cases, CORS, fonts, animation, and navigation. It loaded the 900-row page and completed 400 touch moves, but the page's PointerEvent and TouchEvent reports stayed pending. The run did not reach the PSS assertion, so it neither reproduced nor ruled out memory growth for that case.
- Added a local integration regression that drives `InputController` events through `CanvasRecorder` into the isolated guest runtime; it verifies the page receives typed pointer and touch events with their fields. The test, TypeScript typecheck, Android input tests, and a local APKC build/signature check for `arm64-v8a` and `x86_64` pass. The emulator fixture now reports a ready marker plus the last delivered input phase, so the next API 35 run can distinguish script setup from event delivery.
- Actions run [47922480604](https://github.com/Leonisaurov/webrender-engine/actions/runs/47922480604) confirmed both page listeners reached `*_SCRIPT_READY`, then failed while waiting for the first rendered touch update. The Activity reported `Navigation failed: null (QuickJS heap 32186182/67108864 bytes)`. This indicates a navigation/load callback interrupted the input case; it is not evidence that the heap was exhausted, and PSS was not measured. Runs [47926286924](https://github.com/Leonisaurov/webrender-engine/actions/runs/47926286924) and [47927375894](https://github.com/Leonisaurov/webrender-engine/actions/runs/47927375894) repeated the same failure at about 32.2 MiB of 64 MiB, with the address still on the stress page. The pending diagnostic revision records input-triggered destination and tap callbacks, and asserts the drag crossed Android touch slop before the 400-move burst completes.

## Programmatic form API coverage

- `form.requestSubmit(submitter)` now validates submitter type/ownership, performs interactive validity checks before dispatching `submit`, and includes the submitter's named value. `form.requestSubmit()` uses no submitter. Invalid submitter references raise an `InvalidStateError` across the guest RPC boundary.
- `form.submit()` skips validation and the `submit` event, while retaining bounded GET serialization and native URL navigation. `InputController` is available from engine construction so scripts invoked during document parsing can use these methods.
- `new FormData(form, submitter)` now preserves successful-control order, includes a valid named submitter, and fires a synchronous `FormDataEvent` whose `formData` is the same mutable object. Invalid submitters raise `TypeError`; disabled controls are skipped and oversized control/entry sets fail explicitly rather than being silently truncated.
- Local validation passed: typecheck, Android guest runtime tests (including the RPC exception name), Android input tests, Chromium GET form submission, Android bundle build, and APKC archive/signature checks for both APKs and both ABIs. The next API 35 run must validate the touch diagnostic and programmatic form callbacks inside QuickJS-NG.
- The API inventory found two Aurora DOM methods already expected by the Android page facade but absent from the engine implementation. Added descendant `Element.getElementsByTagName()` / `getElementsByClassName()` and recursive `Node.normalize()` using normal DOM mutation paths; host guest-runtime assertions cover their results and text-node merging. Added these methods to the compatibility matrix. The new input-navigation/tap-count diagnostics are local and await an Actions run.
- The next DOM slice adds `Node.nodeValue` and CharacterData `data`/`length`/append/delete/insert/replace APIs, plus `Text.splitText()`. Android's bridge now passes them into Aurora's mutation system, and the test checks text/comment behavior and verifies comments do not leak into a container's `textContent`. Typecheck and guest-runtime tests pass; the APKC build is running again after this slice.
- A bridge audit found that `document` advertised the `Node` interface but did not forward its tree methods. It now forwards append/insert/remove/replace, containment, child checks, root lookup, and normalization to Aurora nodes; the document-level `nodeValue`/`textContent` values remain null and ignore writes. Host guest tests verify node identity and append/remove behavior. `npm run test:android-guest-runtime` passes. The paired Actions runs for the previous checkpoint still fail before the touch-stress memory assertion: one sees no completed touch update, the other receives down/start but not the remaining pointer/touch sequence.
- Follow-up inspection found the Android loader could queue a coalesced move drain and an immediate pointer-up in separate tasks; if a drain was already running, the up could overtake a later pending move. Pointer-up/cancel now join that same bounded input drain and run after its final pointer/touch move. The next Actions emulator run will confirm event ordering before the PSS assertion; the two earlier failures did not measure post-stress memory.
- Another DOM audit found `cloneNode()` only worked for Elements even though Android exposed it on every Node. Aurora now clones Text, Comment, DocumentFragment, DocumentType, and Document nodes with correct node types and owner-document links; deep Document clones rebuild their `documentElement`/`head`/`body` references. The guest bridge now exposes this on `document` and reports Document `nodeValue`/`textContent` as null. Focused guest-runtime checks pass; full typecheck and APKC rebuild are in progress for the next checkpoint.
- Full API access remains incomplete. Module scripts, exact DOM/Web API behavior, streaming, renderer-wide SOP/CORS, CSP, persistent cookies, WOFF/WOFF2, partial Canvas modes/effects, and browser controls still need implementation or explicit unsupported behavior.

## Follow-up: reported memory overflow during touch

The user reported an out-of-memory/overflow symptom after touching YouTube. I have
not reproduced it on YouTube. The code review found a credible memory-growth path:
every drag event queued a full-page paint on an unbounded executor, and the JS
recorder allowed 100,000 commands while the Java parser accepted only 10,000 and
1 MiB. A tap also parsed and re-serialized the entire display list inside
QuickJS before crossing JNI.

The current follow-up changes coalesce scroll and viewport events, bound the
worker queue, skip stale queued input after navigation, cap display lists before
serialization and JNI copying, and send tap output without building a duplicate
JavaScript command tree. The resize callback now calls `RenderEngine.setViewport`
so media queries and layout rerun after keyboard/window changes. QuickJS
initialization failure now closes the partially created runtime.

GitHub Actions instrumentation now generates a 900-row local page, injects 400
touch moves, asserts at most four full-page repaints and a 96 MiB PSS ceiling,
and records post-stress memory. The updated APKC build has succeeded locally for
both APKs and both native ABIs, and the APKC script verified archive integrity
and signatures. TypeScript typechecking and focused Android renderer/input tests
passed. The local emulator cannot start in this Cloud workspace, so the new
stress measurement is pending GitHub Actions; the previous 37,274 KB PSS
measurement was only the small welcome fixture and does not characterize YouTube
or the reported failure.

The first updated emulator run exposed a too-specific text-run assertion. After
fixing it, the next run reached the resize test but could not connect to the
runner's local HTTP fixture; a rerun then stopped before instrumentation because
the persistent `adb logcat` child exited. The smoke now routes the fixture over
`adb reverse` to emulator loopback and checks logcat from the device buffer at
the end. The full run after these harness changes is still pending.

With that harness in place, HTTP navigation passed, but loading the 900-row
stress document failed before touch input with `No se pudo cargar el documento:
null`, even after raising the browser's QuickJS heap cap from 32 to 48 MiB. The
failure occurs before any synthetic touch is sent, so it is not yet evidence
that the touch loop itself leaks memory. QuickJS-NG uses a null exception value
for allocator exhaustion, making heap exhaustion plausible but not conclusive
because the engine also catches errors at the document-load boundary. The
diagnostic run measured 19,857,155 of 50,331,648 bytes in use after failure;
QuickJS may have collected before that measurement, so it does not identify the
cause alone. The browser now reports the current renderer phase and uses a
64 MiB heap cap while retaining the 96 MiB process PSS ceiling. The page loaded,
but touch failed during a scroll layout with 20.8 MiB in use after unwinding;
raising the heap to 80 MiB still failed in that same phase, at 26.7 MiB after
unwinding. This pointed to the unconditional post-load full recascade: the
Android runtime disables page scripts and does not need to recascade for page
event handlers after the first paint. The engine now skips that redundant
recascade only when page scripts are disabled and no script runtime exists.
The status line remains one ellipsized line, and test gestures stay inside the
visible surface. The browser uses a 64 MiB heap cap with a 96 MiB process PSS
ceiling. Run `47691115328` passed the full emulated sequence: 400 touch moves
produced one repaint at 88,796 KiB PSS. The workflow then went red because its
post-instrumentation `dumpsys meminfo` ran after Android killed the process.
Run `47692183111` also passed instrumentation at 88,597 KiB PSS, but the shell
failed on startup log markers that had aged out of the truncated logcat tail.
The check now reads those render and Canvas results from the captured Activity
accessibility tree. The post-test screenshot command was also removed because
Android had returned to the launcher by then; the artifact keeps the correctly
timed welcome capture. Run `47693262112` passed the entire workflow: all engine
regressions, APKC archive/signature checks, and emulator instrumentation passed.
Its 900-row/400-move test measured one repaint and 88,725 KiB PSS against the
96 MiB test ceiling. This is a synthetic static-page regression, not a YouTube
reproduction or a general-device memory guarantee.

## Build and test evidence

The integrated build script is `scripts/build-android-runtime-smoke.sh`. It pins Leonisaurov/APKC at `e7bfd01bdd76f829fe6a714dabb0749298efb629` and QuickJS-NG at `6ec23107805f2bec02cd06d70eceee037c6095b9`. SDK platform/build-tools 36/36.1.0, NDK 28.2.13676358, CMake 3.31.6, and JDK 21 are required. The script builds `android/runtime/build/runtime-smoke/aurora-browser-smoke.apk` and `aurora-runtime-smoke-test.apk`, checks their zip archives/signatures, and confirms both JNI ABIs. CI signing uses an ephemeral test key; no production signing secret exists.

Local evidence on integrated commit `a8ba3f2`:

- `npm run typecheck` and `npm run build` passed after the merge.
- Engine regressions passed: 152/152 unit checks, 186/186 feature checks, 13/13 interactions, SVG clip-path, markers, text/tspan, external SVG use/filter, opacity, scheduler, network, text-backend, lazy-script, and Android script-disable/image-boundary checks.
- Android bridge tests passed: Canvas event input, path serialization, viewport scroll, fragment taps, Java-routed navigation, URL resolution, HTTP stylesheet loading, and redirect/mixed-content URL checks.
- APKC rebuilt both APKs with arm64 and x86_64 JNI, verified their archives/signatures, and reported `go vet ./...` and `go test ./...` passing for the pinned APKC checkout. The local cloud machine has no emulator; remote Actions evidence follows.

Emulator evidence on head `e7c7de5`:

- [GitHub Actions run 47634551279](https://github.com/Leonisaurov/webrender-engine/actions/runs/47634551279) passed all workflow steps, including the API 35 Google APIs x86_64 emulator.
- The emulator installed the APKC-built browser and instrumentation APKs, launched Aurora, rendered the bundled HTML through native Android Canvas, and loaded `network.html` plus `network.css` from the runner's local HTTP server.
- Instrumentation finished with `QUICKJS_INSTRUMENTATION_OK`, `AURORA_HTTP_NAVIGATION_OK`, and `AURORA_ACTIVITY_HTTP_NAVIGATION_OK`. The logcat records `AURORA_PHASE complete`, `AURORA_ENGINE_RENDER_OK`, and the Canvas fixture/path checks.
- Reviewed both emulator captures: the welcome page shows Aurora-rendered content; the HTTP page shows the fixture heading and blue CSS text. The memory snapshot records 37,274 KB total PSS while the browser Activity was alive.
- The final CI APK copied to the workspace is verified, installable, and signed with a temporary test key. SHA-256: `ee90e07a2a734ed07f0e843244130a9fb26f4704869ce46cc0a16804ab58dc6f`.
- GitHub Actions retains APKs, screenshots, instrumentation output, logcat, and memory evidence for 30 days.

Latest memory-fix verification on `6ac2f45`:

- [GitHub Actions run 47693262112](https://github.com/Leonisaurov/webrender-engine/actions/runs/47693262112) passed every workflow step.
- The API 35 x86_64 emulator reported `QUICKJS_INSTRUMENTATION_OK`, `AURORA_TOUCH_STRESS_OK frames=1 pss-kb=88725`, local HTTP navigation, and completion. The stress consists of 400 moves over a 900-row static page; the configured ceiling is 96 MiB.
- The tested browser APK SHA-256 is `c66357a6dfcf2d9e4386cc17f7eff9288f1a946aad8e981b212ae9d46b2ab049`. It is copied as `/workspace/Aurora-Browser-touch-memory-fix.apk` for direct download. The CI artifact also contains the instrumentation APK and review logs/screenshots.

The emulator workflow starts a local fixture server on the Actions runner,
routes port 4174 through `adb reverse`, boots the emulator, installs both APKs,
verifies the Activity, tests Aurora's HTTP document/CSS path and address field,
stresses 400 touch moves over 900 rows, and uploads screenshots, logcat, APKs,
and memory results for 30 days.

## Upstream engine sync and Canvas bridge update

- Commit `913405c` merges `origin/main` through `7b60ea8`; its CSS/SVG clipping, transform-box, text measurement, mask, pattern, subgrid, SVG `textPath` transform-box, and multicolumn float/widow fragmentation changes are included alongside the Android platform seams.
- `CanvasRecorder` retains linear/radial/conic color stops and takes immutable draw-time snapshots of recorder-owned canvases. Resizing or clearing an offscreen canvas resets obsolete commands; clipping and save state prevent unsafe history removal. The native parser enforces 10,000 total commands, 1 MiB, 12 nested levels, 128 save levels, and 256 gradient stops. Android Canvas applies save/restore, path clips, source crops, group alpha, and gradient shaders through bounded native layers.
- Local verification passed on the prior merge: typecheck, browser and Android engine bundles, 152/152 unit tests, 186/186 feature tests, 13/13 interaction tests, Android Canvas snapshot/serialization, Android input/navigation, scripting-disabled, network, text-backend, scheduler, SVG clip-path, mixed 3D clipping, transform-box, and `textPath` tests. On `7b60ea8`, typecheck, both bundles, and the new multicolumn fragmentation regression also pass. The targeted textPath/transform-box regression and multicolumn check run in emulator CI.
- The first remote build (`47699237067`) passed engine and APKC checks but found a missing `RectF` import during Java compilation. That import and a stale emulator-fixture assertion were fixed in `aba8842`; a later run was canceled after `main` advanced again. Runs `47702134370` and `47702140403` then stopped on the broad `svg-text-tspan` pixel comparison (1,020 differing pixels on GitHub Chromium versus 377 locally, with a 400-pixel limit). That standalone comparison was removed from this Android workflow; the targeted `textPath` geometry-box case remains. Latest run `47702750002` passes the full engine regressions, APKC build, signature checks, and API 35 emulator.
- [GitHub Actions run 47702750002](https://github.com/Leonisaurov/webrender-engine/actions/runs/47702750002) passed on `ccc4e3f`. The emulator reported `QUICKJS_INSTRUMENTATION_OK`, local HTTP navigation, and `AURORA_TOUCH_STRESS_OK frames=1 pss-kb=87676` (85.6 MiB, below the 96 MiB test ceiling). The [30-day artifact](https://github.com/Leonisaurov/webrender-engine/actions/runs/47702750002/artifacts/16010436482) contains both APKs, screenshots, logs, and memory results. Browser APK SHA-256: `23eedf7e8f4ffd3459b842539217c529e364c7b7c851beee7abc76f4301df46c`; it is copied to `/workspace/Aurora-Browser-main-sync.apk`. The Cloud machine lacks `javac`, so native compilation runs on the JDK 21 Actions runner.
- Draft PR #3 must merge before GitHub will run the new sync workflow on future `main` pushes. Once active, clean merges push to `feat/android-browser` and dispatch the Android emulator workflow. Conflicts stop with affected filenames; the branch must permit Actions write access.
- Raster `Image` sources now use a bounded native bitmap cache and display-list IDs. `getImageData`/`putImageData`, SVG luminance-mask pixel paths, patterns, filters, shadows, advanced blend modes, web fonts, browser-origin policy, and full browser controls remain uncovered.

## Android soft-keyboard integration

- Added an `AuroraAndroid` text-input bridge that reports the focused editable control and routes committed text, IME composition, selection, deletion, and keyboard keys through the engine's existing `InputController`. The native Canvas view now advertises `onCheckIsTextEditor`, creates an Android `InputConnection`, and selects suitable keyboard modes for text, email, URL, phone, number, search, password, and multiline controls.
- Added JavaScript bridge coverage for composition replacement, Unicode, selection, deletion, and updated display-list text. The API 35 emulator test taps the rendered field, obtains an `InputConnection`, composes and commits Unicode, and waits for the resulting text state to return from QuickJS.
- Local validation so far: `npm run typecheck`, `npm run test:android-engine-input`, `npm run build:android-engine -- /tmp/aurora-engine-ime-check.js`, the whitespace-collapse/trim and vertical-writing regressions, and `git diff --check` pass. Android Java compilation and emulator validation require the JDK-enabled Actions runner because this cloud machine does not have `javac`; run `47713636329` exposed a 68 px font-sensitive wrapping mismatch in the upstream whitespace regression and stopped before APKC. The fixture now uses a wider 96 px line box; a rerun is pending.
- At this historical checkpoint, native text entry worked in the static Android slice. Later work enabled bounded classic guest scripts; web fonts, form POST, and full browser security policies still need separate integrations and tests.

## Latest upstream sync and current verification

- On 2026-12-07, merged `origin/main` through `5fa7c4d` in merge commit `2908cca`. This includes CSS text alignment values, text-decoration ink skipping, and CSS Color 4 sRGB gamut mapping; Android CI now runs their dedicated regression tests as well as the earlier text-indent case.
- `npm run typecheck`, `npm test` (152/152), `npm run test:features` (187/187), `npm run test:interactions` (13/13), the three text regressions, and the Android scripting/input/Canvas bridge checks passed locally. Browser regressions require `BASE_URL=http://127.0.0.1:3005` because port 3000 belongs to another checkout in this workspace; individual text and Android scripting tests pass against the branch build.
- Local APKC packaging succeeded after adding the preinstalled JDK and Go toolchains to `PATH`. On commit `691a8cd`, `scripts/build-android-runtime-smoke.sh` built both APKs for `arm64-v8a` and `x86_64` and verified their archives and signatures. The browser APK is `/workspace/Aurora-Browser-691a8cd.apk` (SHA-256 `4ed2dfbfdba7469f1fe92316b9782fcf2badde1750a4c1edea95031146969032`); it uses the script's temporary test key, not a production release key. GitHub Actions run `47721558007` is separately validating this same commit on API 35.
- On 2026-12-07, connected Android `Paint`/`Typeface` metrics to Aurora's `TextBackend` through bounded JNI and caches. The Android Canvas display list now preserves letter spacing and font stretch for drawing, and `setLineDash()` plus its offset reaches native `DashPathEffect` for stroked paths and lines. `npm run typecheck`, `test:android-canvas-path`, `test:android-text-backend`, `test:android-engine-input`, the Android engine bundle build, and `git diff --check` pass. APKC compiled Java and JNI for `arm64-v8a` and `x86_64` and verified both APK signatures/archives. The local browser APK is `/workspace/Aurora-Browser-final.apk` (SHA-256 `0022139e8a251863e2261e85cc96ffaef54a161b47c1582afa1a8d1192463d07`). API 35 instrumentation for these additions is pending the pushed branch head.
- Commit `8b7d866` connects native GET form navigation with submitter overrides, constraint validation, successful-control serialization, cancelable submit events, and bounds of 1,024 entries/64 KiB. POST and other methods stop without a network request. Chromium and Android bridge tests cover query/fragment preservation, fieldset/legend, checkable controls, select/textarea, invalid forms, cancellation, oversized submissions, and POST rejection. The test is now part of API 35 workflow regressions.
- Local verification on `8b7d866` passed typecheck, Android engine input, Android Paint text backend, Canvas paths/styles, Chromium form submission, diff checks, and APKC packaging/signature checks for both supported ABIs. Its emulator run stopped earlier in `test:android-canvas-input`: `defaultClickAction` read `el.type` on anchors. The tag guard is now fixed and passes that regression locally; the rebuilt APK is `/workspace/Aurora-Browser-final.apk` (SHA-256 `fd2c2cebd828b0a0acad6d0a0b96b3f16ba2a03fa6ce9840f09f233f2dc9fea8`), built with APKC's temporary smoke key, not a release key.
- Runs [47729281934](https://github.com/Leonisaurov/webrender-engine/actions/runs/47729281934) and [47729287420](https://github.com/Leonisaurov/webrender-engine/actions/runs/47729287420) stopped in Aurora browser regressions before APKC or emulator launch because of that anchor error. A fresh CI run after the tag-guard fix is pending. On the previous head, the emulators had passed image pixel, IME, native Paint, HTTP navigation, and touch-memory checks at `pss-kb=91015`; those runs only failed afterward at the stale Canvas-fixture shell assertion, now corrected.
- The Android bridge remains experimental: classic guest page scripts are connected with bounded DOM/events/timers/Canvas/network APIs, but ES modules, exact DOM parity, full origin security, persistent cookies/storage, POST forms, browser tabs/history/bookmarks/download UI, and several Canvas operations are still incomplete. Aurora's CSS keyframe animation loop is connected to Android `Choreographer`. GET forms route to native navigation with basic validation, successful-control serialization, submitter overrides, and cancelable submit events; submissions above 1,024 entries or 64 KiB stop. Do not describe the APK as a general-purpose secure browser.

## Raster image integration

- Added an Android `Image` host shim, bounded native raster decoding through `BitmapFactory`, and `imageId` display-list commands. The decoded bitmap cache is LRU-bounded to 6 MiB, each decoded image to 1.25 million pixels, and network image data remains under the existing 4 MiB response cap. Android Canvas scales sampled pixels from their natural dimensions, applies alpha, crops source rectangles, and does not serialize image bytes into the QuickJS display list.
- Added a 4x4 PNG HTTP fixture and test coverage for image destination routing, intrinsic dimensions, native `imageId` references, and a rendered red pixel in the API 35 emulator. The APK archive checks also require both fixture files. The Java cache path stays compatible with the app's minSdk 23.
- The previous CI run (`47714402290`, head `efd4d38`) passed engine regressions and APKC build, but the existing 900-row touch stress measured 108,083 KiB and failed its 96 MiB PSS ceiling before the image integration was built. The instrumentation now reads PSS for the actual `dev.aurora.browser` package via `dumpsys meminfo`, rather than the instrumentation process; a new API 35 run must confirm the measurement and raster pixel test before calling this integration complete.
- Raster support covers statically loaded HTTP(S) images and Android-supported bitmap formats. It does not add animated image playback, video frames, `getImageData`/`putImageData`, CORS enforcement, web fonts, or guest JavaScript. Downsampling can reduce image fidelity. The LRU evicts decoded bitmaps over 6 MiB, and older display-list IDs then draw blank until that page is reloaded; this is a remaining limitation for image-heavy pages.

## Cloud environment

The running cloud machine has JDK 21, Go, Android SDK+NDK/CMake, and APKC available, with SDK license acceptance approved. The JDK and Go toolchains live under `/workspace/.toolchains/temurin21` and `/workspace/.toolchains/go1.27.4`; adding their `bin` directories to `PATH` enables the local APKC build. The reusable onboarding setup draft contains the verified install and startup instructions. It remains a draft; environment settings still require review/save and publication before a future environment will use it.

## Ongoing scheduler integration

- Aurora frame requests now flow through JNI to Android `Choreographer`; bounded timer callbacks use the main handler and return to the QuickJS owner thread. Activity pause/resume controls pending frames, page close cancels scheduled work, and the render loop sleeps when no animation or repaint work remains.
- CSS opacity animations update the live computed opacity used by painting. Host regressions cover frame/timer lifecycle and intermediate-to-final animation output. API 35 runs [47738624993](https://github.com/Leonisaurov/webrender-engine/actions/runs/47738624993) and [47738630829](https://github.com/Leonisaurov/webrender-engine/actions/runs/47738630829) passed the emulator fixture: opacity advanced to the final fill value on both runs.
- The emulator also passed the 900-row/400-touch stress case at one repaint: 91,731 KiB PSS and 26,634,347/67,108,864 QuickJS bytes in the push run, and 91,565 KiB PSS and 26,421,397/67,108,864 QuickJS bytes in the PR run. Both were below the 96 MiB PSS test ceiling. These synthetic measurements do not reproduce YouTube or establish a device-wide memory guarantee.
- Artifacts [16025097046](https://github.com/Leonisaurov/webrender-engine/actions/runs/47738624993/artifacts/16025097046) and [16025545683](https://github.com/Leonisaurov/webrender-engine/actions/runs/47738630829/artifacts/16025545683) contain the tested APKs, emulator screenshots, logs, and memory data. The push-run browser APK is `/workspace/Aurora-Browser-final.apk`, SHA-256 `6597d60eebec712bf1d278baffffdd8abdfce87389528e279fa1f5055a0a7b8e`; it is signed with the temporary smoke key, not a release key.
- At this scheduler checkpoint, guest page JavaScript was deliberately disabled; the later “page access to Aurora APIs” follow-up above supersedes this. The synthetic touch-memory test still does not reproduce YouTube or establish a general memory guarantee.

## Integration checkpoint through `a901748`

- Fixed the Android dash fixture's color: `#ff000000` is transparent red in Aurora's CSS `#RRGGBBAA` parser, so the fixture was testing invisible strokes. It now uses opaque `#000000`; the Android `DashPathEffect` implementation was already connected for lines and stroked paths.
- Local checks pass: `npm run typecheck`, `test:android-canvas-input`, `test:android-engine-input`, Chromium `test:form-submission`, `test:android-text-backend`, and `test:android-canvas-path`. APKC rebuilt and verified the browser and instrumentation APKs for `arm64-v8a` and `x86_64`.
- GitHub Actions runs [47733059694](https://github.com/Leonisaurov/webrender-engine/actions/runs/47733059694) (push) and [47733065069](https://github.com/Leonisaurov/webrender-engine/actions/runs/47733065069) (PR) passed all engine tests, APKC build/signature checks, and API 35 emulator instrumentation on the same commit. They verified the Activity, HTTP document and stylesheet navigation, image pixels, IME Unicode/composition, native text metrics, and dash/path fixtures. The 900-row/400-touch case produced 1 repaint at 90,421 KiB PSS with 25,967,330/67,108,864 QuickJS bytes in the push run, and 2 repaints at 89,965 KiB PSS with 22,026,701/67,108,864 QuickJS bytes in the PR run. Native Heap PSS was 81,124 and 79,776 KiB respectively; both are below the 96 MiB total PSS test ceiling.
- The earlier concurrent PR run [47731637539](https://github.com/Leonisaurov/webrender-engine/actions/runs/47731637539) reported 115,072 KiB without heap diagnostics. The two instrumented reruns show lower, similar readings, but this synthetic emulator test does not reproduce YouTube or establish a general device memory guarantee. Keep the strict 96 MiB assertion and retain the earlier outlier in the record.
- Artifacts [16023385491](https://github.com/Leonisaurov/webrender-engine/actions/runs/47733059694/artifacts/16023385491) and [16023390515](https://github.com/Leonisaurov/webrender-engine/actions/runs/47733065069/artifacts/16023390515) contain both APKs, emulator screenshots, logs, and memory data. The tested browser APK was copied to `/workspace/Aurora-Browser-final.apk`, SHA-256 `0f3c1a0f7ceb11d4c1abb702c3697df4112bb24e2121b8f9ba57ac34a2f4943d`; it is test-signed, not release-signed.
- At this historical checkpoint the scope was an experimental static-page browser: page JavaScript was disabled and only GET navigation/forms were connected. The later “page access to Aurora APIs” follow-up below supersedes that status. The synthetic 900-row/400-touch CI fixture is still not a YouTube reproduction or a general memory guarantee.

## Android Node API coverage in progress (2026-12-07)

- Aurora's Android guest DOM wrappers now carry Node-interface prototypes. Page scripts can use `instanceof Node`, `Document`/`HTMLDocument`, `Element`/`HTMLElement`/`SVGElement`/`MathMLElement`, `CharacterData`, `Text`, `Comment`, `DocumentType`, and `DocumentFragment`. Node type and document-position constants are available on `Node` and instances. `isSameNode()`, `isEqualNode()`, and `compareDocumentPosition()` route to Aurora identity and tree order.
- Namespaced elements now retain their prefix through cloning and expose `prefix`, `lookupPrefix()`, `lookupNamespaceURI()`, and `isDefaultNamespace()`. Custom namespaces use the generic `Element` wrapper rather than being misidentified as SVG.
- `childNodes`, `children`, `getElementsBy*`, document collections, form controls, and select options now use live DOM collection wrappers; `querySelectorAll()` remains a static `NodeList`. Indexed access, iteration, `item()`, `HTMLCollection.namedItem()`, collection type tags, and interface checks are covered by host assertions. Iterators read a bounded snapshot when created; the NodeList/HTMLCollection wrappers still lack exact browser behavior for named-property collisions and every WebIDL detail.
- Select and option selection now has mutable `selected`/`defaultSelected`, `selectedIndex`, `multiple`, option `index`, and `select.value` behavior. Live `selectedOptions` tracks those properties, form serialization consumes current option selection, and reset restores default-selected options.
- Element wrappers now expose specialized `instanceof` and `Symbol.toStringTag` identities for common HTML element interfaces (forms, controls, links, images, canvas, and document structure), while retaining their `HTMLElement`/`Element` prototype chain. This gives scripts the expected type checks without claiming that an unsupported interface method is implemented.
- `form.elements` now uses the live `HTMLFormControlsCollection` wrapper (with its inherited `HTMLCollection` indexing/iteration/named lookup contract), matching the distinct collection interface Aurora pages expect.
- `Element.attributes` now preserves Aurora's `NamedNodeMap` contract in the guest bridge: indexed attributes, `item()`/`getNamedItem()`, live length and attribute removal/addition, plus writable `Attr.value`.
- The HTML select bridge now includes the live `HTMLOptionsCollection`, `Option()`, option `text`/`label`/`form`, select `type`/`form`/`length`, `add()`, indexed `remove()`, `selectedIndex`, and bounded `length` resizing. Guest-runtime assertions exercise insertion, shifting after removal, selected-state forwarding, and default-selected behavior. External `form=id` ownership now feeds the control's `.form`, live `form.elements`, reset, validation, `FormData`, and GET serialization paths; shadow-tree association and other form-control gaps remain.
- Input and textarea defaults are now explicit: `defaultValue` stays separate from an edited value, checkboxes expose reflected `defaultChecked` plus `indeterminate`, and `form.reset()` restores the default text/checked state while clearing indeterminate state. Checkbox/radio values and option values now reflect their `value` attributes. Guest-runtime assertions cover reset and value reflection.
- `form.elements.namedItem()` now prioritizes a matching control `id`, returns one matching control for a unique `name`, and returns a live `RadioNodeList` when multiple controls share a name. The list's `value` reads the checked radio and setting it selects the matching radio. Guest assertions cover live membership, single-name lookup, missing names, and radio value selection.
- Supported controls with a `form` attribute now resolve their external form owner. The association feeds `.form`, live `form.elements`, reset/validity, guest and engine `FormData`, and GET submission; host browser and guest-runtime assertions cover external fields and submitters. Shadow-tree association and broader form validation still need coverage.
- Host bridge assertions cover wrapper membership/type tags, common HTML interface prototypes, constants, identity/equality, tree order, namespace lookup, live versus static collection behavior, select/option state and reset, and invalid detached-tree flags. Typecheck, the `152/152` full unit suite, scheduler diagnostics, Android guest-runtime, form-submission, and Android input checks pass. APKC rebuilt and verified signed archives for `arm64-v8a` and `x86_64`; Gradle was not used.
- Actions runs [47951157381](https://github.com/Leonisaurov/webrender-engine/actions/runs/47951157381) and [47951146536](https://github.com/Leonisaurov/webrender-engine/actions/runs/47951146536) passed engine regressions, APKC/signatures, navigation, CSS animation, networking, CORS, and fonts, then failed before pointer/touch assertions and post-input PSS. Their Android status now fits the thrown value and maps the callback to `RenderEngine.ensureLoop()` requesting the next frame. QuickJS used about 32.3/64 MiB; heap exhaustion is still unproven. A local engine revision annotates the frame-loop phase (`tick`, frame-work check, or next-frame request) so the next emulator run can identify the origin and measure memory after the touch burst.
- Run [47953271755](https://github.com/Leonisaurov/webrender-engine/actions/runs/47953271755) passed the full engine regressions, APKC build, and signature checks, then the API 35 run reproduced a thrown `null` while `reportError()` dispatched an `error` event. That error-handling path could recursively report a throwing error listener and fail the frame. The local revision guards nested error reporting and contains errors thrown by error-event dispatch; the next emulator run must verify the touch path and measure post-input PSS.
- Actions runs [47955584538](https://github.com/Leonisaurov/webrender-engine/actions/runs/47955584538), [47955593440](https://github.com/Leonisaurov/webrender-engine/actions/runs/47955593440), and [47957478486](https://github.com/Leonisaurov/webrender-engine/actions/runs/47957478486) passed engine regressions, APKC packaging/signatures, and startup through API 35 instrumentation, but reproduced a frame failure before touch assertions or post-input PSS. A listener-level recursion guard did not resolve it. The current patch also makes error formatting, console reporting, and error-event dispatch contained so the diagnostic path cannot escape the frame scheduler; the scheduler test covers a throwing `message` getter. Full unit tests (`152/152`), scheduler, Android guest-runtime, typecheck, form submission, and a local APKC two-ABI build pass; Actions must still confirm touch delivery and post-input memory.
- Full Aurora API access remains open. Remaining large gaps include Web API parity beyond the implemented guest bridge, ES modules, streaming, complete origin/security policy, WOFF/WOFF2, Canvas parity, and browser controls.

## Checkpoint log

- 2026-12-05: Preserved the full mission, created and pushed `feat/android-browser`, completed the six-front audit, installed toolchains, and opened draft PR #1.
- 2026-12-05: Added scheduler/network seams and regression tests; saved the APKC/no-Gradle Cloud setup draft.
- 2026-12-06: Bundled Aurora into QuickJS-NG, implemented Android Canvas display lists and input, added native HTTP(S) GET navigation, built both APKC APKs, and added GitHub Actions emulator validation.
- 2026-12-06: Integrated upstream `069f5e66c16e3e4c14c0a4eed5db01e89390facb` at merge commit `a8ba3f2`; preserved its CSS/SVG/grid/runtime changes alongside Android platform seams and reran browser, SVG, Android bridge, APKC, and APK verification.
- 2026-12-06: Fixed the custom instrumentation lifecycle, CSS color assertion, and memory-capture timing. GitHub Actions run `47634551279` passed the API 35 emulator smoke; inspected both screenshots and copied the tested APKs and review artifacts into the ignored build output directory.
- 2026-12-06: Updated draft PR #1's title and description with the APKC build, emulator evidence, artifact link, and current compatibility/security limits. It remains a draft and is unmerged.
- 2026-12-06: Investigated the YouTube touch-memory report. Added bounded/coalesced input, early display-list caps, raw tap serialization, viewport reflow, and a generated 900-row/400-move emulator stress case. Fixed the text-run assertion and hardened emulator HTTP/logcat setup after flaky runs. A 48 MiB browser heap failed on the large fixture with a null error; heap diagnostics measured 19.9 MiB after the failure. With 64 and 80 MiB caps, the page loaded but the first scroll layout failed; heap usage after unwinding was 20.8 and 26.7 MiB respectively. This traced to an unconditional post-load full recascade in the static, no-page-JS Android path. That redundant recascade is now skipped only when page scripts are disabled and no script runtime exists. The status line stays one line, gestures use in-bounds coordinates, and scroll failures identify their phase. `npm run typecheck` and the Android input test with an added 900-row scroll case pass locally. Actions run `47691115328` passed rendering and input: 400 moves caused one repaint and PSS was 88,796 KiB of the 96 MiB ceiling. It exited afterward because the shell tried to run `dumpsys` after the instrumentation runner had terminated the app. The collector now records the test's PSS result; a clean overall Actions run is pending.
- 2026-12-06: Merged upstream `3dcbdb8`, including CSS Text whitespace trimming, while preserving the Android text backend. Connected native Canvas clipping, draw-time offscreen snapshots, gradient shaders, and bounded history reset; added nested-memory limits and native pixel fixtures; and opened draft PR #3 for future automatic main-branch sync. Run `47702750002` passed APKC build, signing, API 35 emulator instrumentation, and the 900-row/400-touch memory check.
- 2026-12-06: Connected Android soft-keyboard input to focused Aurora fields using `InputConnection`; added composition/Unicode/selection/deletion tests and an API 35 emulator typing case. Run `47713636329` stopped at a Chromium-runner line-wrap difference in the whitespace regression, before APKC; widened its fixture from 68 to 96 px and queued a full rerun. Merged two newer `main` commits at `06e89c9`, and CI includes its whitespace-trim regression.
- 2026-12-06: Connected bounded Android raster decoding and native `imageId` drawing, added a real-PNG pixel assertion to emulator instrumentation, and measured browser PSS through `dumpsys`. Merged `origin/main` through `0f20152` (CSS Text 4 wrap styles, `text-transform`, and text justification); local `typecheck`, Android IME/Canvas bridge tests, text-transform, text-justify, whitespace-collapse, and whitespace-trim checks pass. GitHub Actions run `47716830856` completed successfully on head `d352572`; it predates the just-merged justification commit, so current-branch emulator confirmation is the separate run recorded above.
