# Aurora Browser Android progress checkpoint

This checkpoint tracks the mission in [`android-browser-mission.md`](android-browser-mission.md). It deliberately separates an installable experimental milestone from general-purpose browser readiness.

## Branch and worktree

- Feature branch: `feat/android-browser`
- Worktree: `/workspace/webrender-android`
- Feature work started from `origin/main` at `94438a63e8b532da01bc47da458a8a77c217ae53`.
- Integrated `origin/main` at `069f5e66c16e3e4c14c0a4eed5db01e89390facb` in merge commit `a8ba3f2`.
- Draft PR #1 is open at `https://github.com/Leonisaurov/webrender-engine/pull/1`; it must remain unmerged.
- The original `/workspace/webrender-engine` checkout is not the working tree for this project.

## Mission status

- [x] Preserve the mission and audit host dependencies, architecture, UI, resources, graphics, runtime, and security boundaries.
- [x] Keep web defaults intact while adding injected scheduler, text, network, and script-runtime seams.
- [x] Build Aurora's TypeScript engine bundle for QuickJS-NG without bundling the browser-host QuickJS WebAssembly runtime.
- [x] Add native QuickJS-NG JNI with memory, stack, thread-owner, and interrupt limits.
- [x] Add batched native Canvas display-list drawing for clear, rectangles, text, lines, and paths.
- [x] Add a native Activity address field, HTTP(S) GET navigation, touch scrolling, fragment links, and Java-routed HTTP(S) links.
- [x] Add a bounded cookie-free Android HTTP bridge with platform TLS validation, redirect limits, timeout and body limits, and HTTPS downgrade/mixed-content checks.
- [x] Add APKC build scripts for installable smoke APKs and both `arm64-v8a` and `x86_64` JNI libraries. No Gradle project or command is used.
- [x] Add browser-engine, Canvas-path, input, scripting-disabled, and APK instrumentation checks.
- [x] Add GitHub Actions to run engine regressions, APKC packaging, and an API 35 x86_64 Android emulator; include HTTP fixture rendering, screenshot, logcat, and memory artifacts.
- [x] Document architecture, compatibility, and the current security boundary.
- [x] Merge the latest `origin/main` into this branch and rerun verification without discarding either side's work.
- [ ] Push the integrated branch and complete the Android emulator workflow; inspect its screenshot, logs, instrumentation, APKs, and memory artifact.
- [ ] Update draft PR #1 with final build/CI evidence; do not merge it.

## Experimental limits and blocked completion criteria

This branch can load static HTML and CSS through Aurora, paint its current display list through Android Canvas, scroll, activate fragment links, and request another HTTP(S) URL. It does **not** meet the full browser mission yet:

- Page JavaScript is disabled; no guest QuickJS context is connected.
- Raster images and web fonts are not decoded/rendered; Android text measurement is heuristic.
- Gradients, clipping, filters, shadows, compositing, offscreen surfaces, and other Canvas features are partial or absent.
- CORS, SOP, CSP, origin storage, cookies/sessions, form POST, downloads, cancellation, and comprehensive permissions are absent.
- There are no tabs, history controls, bookmarks, downloads UI, private mode, accessibility tree, pinch zoom, selection, or complete keyboard/IME support.
- Android Choreographer scheduling, animation, rotation/resize behavior, and performance benchmarks remain unverified.
- The app is experimental and must not be recommended for untrusted general browsing.

## Build and test evidence

The integrated build script is `scripts/build-android-runtime-smoke.sh`. It pins Leonisaurov/APKC at `e7bfd01bdd76f829fe6a714dabb0749298efb629` and QuickJS-NG at `6ec23107805f2bec02cd06d70eceee037c6095b9`. SDK platform/build-tools 36/36.1.0, NDK 28.2.13676358, CMake 3.31.6, and JDK 21 are required. The script builds `android/runtime/build/runtime-smoke/aurora-browser-smoke.apk` and `aurora-runtime-smoke-test.apk`, checks their zip archives/signatures, and confirms both JNI ABIs. CI signing uses an ephemeral test key; no production signing secret exists.

Local evidence on integrated commit `a8ba3f2`:

- `npm run typecheck` and `npm run build` passed after the merge.
- Engine regressions passed: 152/152 unit checks, 186/186 feature checks, 13/13 interactions, SVG clip-path, markers, text/tspan, external SVG use/filter, opacity, scheduler, network, text-backend, lazy-script, and Android script-disable/image-boundary checks.
- Android bridge tests passed: Canvas event input, path serialization, viewport scroll, fragment taps, Java-routed navigation, URL resolution, HTTP stylesheet loading, and redirect/mixed-content URL checks.
- APKC rebuilt both APKs with arm64 and x86_64 JNI, verified their archives/signatures, and reported `go vet ./...` and `go test ./...` passing for the pinned APKC checkout. No Android emulator has run yet.

Run the emulator workflow after pushing the branch. It starts a local fixture server on the Actions runner, boots the emulator, installs both APKs, verifies the Activity, tests Aurora's HTTP document/CSS path and address field, and saves welcome/page screenshots, instrumentation output, logcat, and memory output for 30 days.

## Cloud environment

The onboarding setup draft installs JDK/Go/Android SDK+NDK/CMake and APKC, with license acceptance that the user approved. Saving the draft does not apply it; environment settings still require review/save and publication before a future environment will use it.

## Checkpoint log

- 2026-12-05: Preserved the full mission, created and pushed `feat/android-browser`, completed the six-front audit, installed toolchains, and opened draft PR #1.
- 2026-12-05: Added scheduler/network seams and regression tests; saved the APKC/no-Gradle Cloud setup draft.
- 2026-12-06: Bundled Aurora into QuickJS-NG, implemented Android Canvas display lists and input, added native HTTP(S) GET navigation, built both APKC APKs, and added GitHub Actions emulator validation.
- 2026-12-06: Integrated upstream `069f5e66c16e3e4c14c0a4eed5db01e89390facb` at merge commit `a8ba3f2`; preserved its CSS/SVG/grid/runtime changes alongside Android platform seams and reran browser, SVG, Android bridge, APKC, and APK verification.
- Pending: push the integrated branch, inspect the Android emulator workflow artifacts, and update PR #1 with CI evidence.
