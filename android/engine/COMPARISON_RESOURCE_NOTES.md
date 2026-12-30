# Android comparison resource and memory qualification

The native comparison URL base is the published project root. During the
physical Android investigation, HTTPS probes returned HTTP 200 for Nebula's
HTML, styles.css, app.js, hero-dashboard.svg, InterVariable.woff2, Hacker News
HTML and its stylesheet. No global URL translation is justified.

The previous 64 MiB native host reproduced heap exhaustion during the
Nebula final layout after fetching the actual classic JS, stylesheet, fonts
and SVGs. HN additionally reached a missing `Intl` error in text segmentation.
The candidate retains the 64 MiB host cap. Native Android enables the existing
GC boundary during initial/repeated style and layout batches, releases the old
document before allocating a new document, and defers its invisible initial
paint (the Java surface receives only the completed frame). Normal web engines
do not enable these platform options. Native image loading parses external SVG
once and retains a raster fallback when the content is not SVG. URL resolution
preserves directory and empty path segments, uses the initiator base and final
redirected document URL, and handles CSS background declarations relative to
their source stylesheet in platform-resolved engines. Bounded synchronous
resource diagnostics are available from `AuroraAndroid.getResourceDiagnostics()`.

## Observed desktop native fixture qualification

Pinned Pages source d48641be98935725603a132e066e42366db29ed5, Android engine
bundle executed in pinned native QuickJS, 64 MiB heap and 512 KiB stack; classic
guest JS ran in an isolated native QuickJS runtime, with the real guest adapter
RPC. Desktop test replaced the Android platform scheduler/network/font/bitmap
bridges only. The exact fixture navigation sequence at 390 CSS px width:

| Document | Height | Display-list bytes | Allocated host heap |
|---|---:|---:|---:|
| Nebula | 320 | 351102 | 46654928 |
| Nebula | 750 | 466398 | 47898752 |
| Hacker News | 320 | 73970 | 41406536 |
| Nebula repeated | 750 | 501348 | 48201360 |

All four rendered, with empty error and warning arrays; each Nebula load
requested HTML, stylesheet, both remote font registrations, app.js and
exactly four native SVGs (no raster retries). HN's stylesheet requests
`triangle.svg` but the deployed asset is `hn-triangle.svg`: the former URL
returned HTTP 404, the latter HTTP 200. Do not disguise this fixture naming
mismatch with Android URL aliases. The CSS source-base regression verifies
that the actual request resolves under `target-sites/assets/`.

Focused regressions: `node tests/android-url-origin.mjs` and
`node tests/android-svg-resources.mjs` (native SVG dispatch/cache/fallback,
no-Intl fallback, CSS source-base correctness). TypeScript and native Android
engine bundle passed. Desktop fixture validation does not qualify Android
Java Typeface WOFF2 decoding, physical-device networking/timing, or the WebView
reference. Those remain to be checked on Android through its existing smoke APK.
