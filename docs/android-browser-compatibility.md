# Aurora Browser Android compatibility and security matrix

This matrix describes the current experimental APKC prototype. Baseline emulator evidence exists in GitHub Actions run `47634551279`; the latest memory and touch-coalescing changes have passed the stress instrumentation in runs `47691115328` and `47692183111`, but a clean full workflow rerun is pending.

| Capability | Current status | Evidence / next verification |
| --- | --- | --- |
| HTML parser and custom DOM | Runs inside the native QuickJS-NG engine bundle | The bundle includes the Aurora TypeScript parser/DOM and renders a local HTML fixture into an Android Canvas bitmap. |
| CSS cascade and layout | Runs Aurora's existing implementation; common static layout is supported | Existing engine suites pass locally; broaden real-page fixtures and classify engine gaps separately from Android backend gaps. |
| Paint | Android native Canvas consumes a batched display list for clear, rectangles, lines, text, and fill/stroke paths (`M/L/Q/C/Z`). The recorder and JNI bridge cap frames at 1 MiB and 10,000 commands. | Path and pixel tests cover native output. Gradients currently use their first stop; clipping, images, shadows, filters, blending, and offscreen composition are incomplete. The frame cap reports an error for overlarge pages; it does not make those pages render correctly. |
| Text | Android Canvas draws text with system typefaces; Aurora layout uses a heuristic Android `TextBackend` | No web fonts; line widths, shaping, bidi, kerning, fallback, emoji, and complex scripts have not been verified against Android metrics. |
| Images and web fonts | Not rendered from Android network resources | Browser-host image/font APIs are unavailable. Missing raster images resolve as unavailable; external SVG text loads may render through Aurora's SVG painter. |
| HTTP and HTTPS navigation | Native address bar accepts absolute HTTP(S) or prepends HTTPS to a hostname; Aurora fetches top-level HTML and CSS/import/SVG GETs through JNI | Java `HttpURLConnection` uses platform TLS verification, connect/read/total timeout, 4 MiB body bound, eight redirects, no cookies, and no HTTPS→HTTP redirect. Emulator workflow tests local HTTP plus linked CSS. Public HTTPS navigation is not covered by the deterministic fixture. |
| Mixed content and request policy | HTTPS-initiated HTTP subresources are rejected; explicit HTTP navigation remains enabled | CORS, SOP, CSP, cache, compression, cancellation, permissions, content-type enforcement, and comprehensive origin policy are incomplete. Do not use with untrusted general browsing. |
| Guest JavaScript | Disabled | Executable page scripts are not fetched or evaluated. The native QuickJS runtime is privileged motor code only; no per-document guest runtime is connected. |
| Touch input and links | Drag maps to Aurora scroll; taps activate same-page anchors and request HTTP(S) navigation through Java. Scroll deltas are coalesced and the runtime queue is bounded. | Host tests cover scroll and link routing; the previous emulator run verified Activity navigation. A new 400-move stress test checks repaint coalescing and PSS on a 900-row page. Pinch zoom, pointer fidelity, text selection, long press, keyboard/IME, and accessibility tree are absent. |
| Navigation controls and sessions | One address field, Load action, status/error text | Back/forward, stop/reload, tabs, history, bookmarks, downloads, session restore, private mode, and default-browser intents are not implemented. |
| Android runtime safety | Browser QuickJS-NG context has a 64 MiB memory limit, 512 KiB stack limit, and per-evaluation time budget; page JS is disabled | JNI has owner-thread checks and an interrupt test. Android lifecycle, in-flight network cancellation, resource pressure, and malicious-document hardening need additional testing. |
| APK and build | APKC creates installable signed smoke/debug APKs containing arm64-v8a and x86_64 JNI libraries | Script verifies archives and APK signatures. Signing uses an ephemeral CI key; there is no production release key or Play release configuration. No Gradle is used. |
| Emulator CI | Pinned GitHub Actions workflow builds engine/native APKs, boots API 35 x86_64, launches app, instruments local HTTP rendering, and records the welcome screenshot, logcat, and memory | Run `47691115328` passed resize, 900-row page rendering, and 400 touch moves with one repaint at 88,796 KiB PSS. Run `47692183111` also passed at 88,597 KiB PSS; the shell then rejected startup markers missing from its truncated logcat tail. The collector now saves PSS from instrumentation and checks render results in the Activity accessibility tree. Artifacts are configured to retain for 30 days. |
| Prohibited browser engines | No WebView/Chromium/Gecko/WebKit dependency is intended or staged | Inspect APK contents for prohibited engine packages/libraries on each build. Android Canvas is only the rasterizer; Aurora owns parsing/layout/paint decisions. |

## Required before general-purpose browsing

- Isolated guest JavaScript runtime per document, with Aurora DOM bindings and tested memory/CPU/lifecycle limits.
- Enforced SOP, CORS, CSP, mixed-content policy, origin-scoped storage/cookies, and request cancellation.
- Native image decoding, web font loading, and verified text measurement/shaping.
- Complete graphics coverage for clipping, gradients, image painting, shadows, filters, compositing, and offscreen surfaces.
- Browser controls and verified implementations for history, forms, tabs, downloads, permissions, and private data.
- API/ABI device tests, compatibility fixtures, security tests, and reproducible performance measurements.

The build must remain labeled experimental until those gates are satisfied. The current APK can exercise Aurora's static document path and local HTTP(S) GET flow, but it is not safe to recommend as a general-purpose browser for untrusted websites.
