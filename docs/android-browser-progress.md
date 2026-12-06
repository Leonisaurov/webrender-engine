# Aurora Android Browser progress checkpoint

This checkpoint follows the full mission in `android-browser-mission.md`.

## Branch and worktree

- Feature branch: `feat/android-browser`
- Worktree: `/workspace/webrender-android`
- Starting point: fetched `origin/main`, commit `94438a63e8b532da01bc47da458a8a77c217ae53` (`Support CSS environment variables`)
- The original checkout `/workspace/webrender-engine` remains untouched, including its pre-existing untracked `dist/` build.

## Mission status

- [x] Preserve the user-provided mission in this branch.
- [x] Create and push the feature branch from the fetched `origin/main` in an isolated worktree.
- [x] Audit the current architecture, dependencies, runtime, graphics, UI, resource, and security boundaries.
- [x] Run the baseline build, type check, and browser regression suites.
- [x] Document the incremental architecture and compatibility/security limits.
- [x] Add and verify the first scheduler and network adapter seams with regression tests.
- [ ] Replace Canvas/DOM/text/image/font dependencies with Android-native-capable backends.
- [ ] Add an Android app that renders pages through Aurora and builds with APKC.
- [ ] Run device/emulator tests, Android security tests, performance checks, and benchmarks.
- [x] Recheck `origin/main` and prepare a reviewable draft pull request without merging.
- [ ] Deliver an installable Aurora browser APK and reproducible artifact checks.

## Build-tool steering and environment

The user explicitly directed this project to use `Leonisaurov/apkc` and not Gradle; that instruction overrides the Gradle preference in section 13 of the preserved mission. No Gradle command or project has been used.

The APKC repository is checked out at `/workspace/apkc`, pinned to `e7bfd01bdd76f829fe6a714dabb0749298efb629`. Its Go tests pass. The APKC executable was built from that commit at `/workspace/.toolchains/apkc/apkc`. A temporary Java package smoke app built into an APK, passed `unzip -t`, and showed the expected manifest metadata. This verifies APKC packaging and signing only; it is not an Aurora browser APK.

Go 1.27.4, Temurin JDK 21, Android SDK platform 36, build-tools 36.1.0, platform-tools 37.0.3, and NDK 28.2.13676358 are installed outside the application checkout. The user accepted the Android SDK license. APKC doctor resolves the Java compiler, Android SDK, D8, AAPT2, zipalign, apksigner, and ADB when the environment variables in the setup instructions are exported. There is no usable device or `/dev/kvm`; `adb devices` cannot start its daemon because it tries to create `/home/agent/.android` on a read-only filesystem.

## Architecture audit and decision

The audit found that the existing renderer is a browser-hosted TypeScript engine, not an Android-ready library. `RenderEngine` requires `HTMLCanvasElement`; paint, SVG, and clipping code use Canvas 2D and offscreen canvases; text metrics query host canvas/DOM; resources use `Image`, `FontFace`, `document.fonts`, `window.location`, and host fetch; input binds browser events; and JavaScript uses a QuickJS WebAssembly loader. The Android UI must not substitute WebView or another browser engine.

The documented path is to keep Aurora responsible for parsing, layout, hit testing, and display decisions, then replace host graphics, text, image/font resources, input, storage, network policy, scheduling, and QuickJS loading behind explicit interfaces. Native Android Canvas/Skia may rasterize Aurora-issued drawing operations. Guest JavaScript must remain isolated from the privileged runtime and native objects. The current seams are preparatory only; they do not make the renderer runnable on Android.

## Baseline and regression evidence

At the starting commit, `npm run build` and `npm run typecheck` passed. Browser checks passed 152/152 unit assertions, 13/13 interactions, SVG clip-path, and final UI/render smoke. The 186-case feature suite had one existing failure: `CSS.supports('mask-image', 'url(a.svg),')` accepted an invalid trailing comma.

The follow-up fixed that CSS list-validation bug, injected a `SchedulerBackend` with lifecycle cleanup, and routed document, stylesheet, `@import`, external script/SVG, and guest `fetch`/XHR requests through an injectable `NetworkBackend`. The backend uses normalized request and response data instead of requiring a web `Response` object. Tests check backend injection, request metadata, guest fetch, cancellation, and scheduler cleanup. The default web backend preserves browser-host fetch behavior. The network seam does not implement CORS, same-origin policy, CSP, cookies, origin storage, or a secure Android network stack; image decoding and fonts still use host browser APIs.

Latest verification after these changes: `npm run build`, `npm run typecheck`, and `git diff --check` passed. Browser checks passed 152/152 unit assertions, scheduler lifecycle, network metadata/cancellation, 186/186 feature cases, 13/13 interactions, SVG clip-path, and final UI/render smoke with an empty problem list. Test output is isolated under `/tmp/aurora-android-final.*`.

## Remaining blockers to a browser APK

There is no Android app source, manifest, native graphics backend, portable text/image/font pipeline, native QuickJS runtime, or Android-specific navigation/security layer yet. APKC cannot compile the TypeScript renderer or build the missing JNI/runtime components by itself. A placeholder APK would not render web pages through Aurora, so no browser APK is claimed. General-purpose web browsing must remain out of scope until origin isolation, request policy, guest-JS containment, lifecycle, and resource limits are implemented and tested.

## Checkpoint log

- 2026-12-05: Preserved the original mission, fetched and recorded `origin/main`, created the isolated `feat/android-browser` worktree, and pushed the branch.
- 2026-12-05: Completed the six-front read-only architecture audit and recorded the platform and security boundaries.
- 2026-12-05: Honored the APKC/no-Gradle instruction, built and tested the pinned APKC source, installed the Android/JDK/Go toolchain, and verified a temporary Java APK packaging smoke test.
- 2026-12-05: Added scheduler and network seams, routed guest fetch/XHR through normalized responses, added lifecycle/cancellation tests, and fixed the CSS invalid-list case; all current build, type, browser and APKC checks passed.
- 2026-12-05: Saved reproducible APKC/SDK install and startup instructions in the cloud environment configuration draft. The draft still needs review and publication to apply to future environments.
- 2026-12-05: Rechecked `origin/main` (still `94438a63e8b532da01bc47da458a8a77c217ae53`), pushed the verified checkpoint, and opened draft PR #1 without merging.
