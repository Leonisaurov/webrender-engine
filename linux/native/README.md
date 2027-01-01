# Native Linux Aurora (L0 experimental)
Build with the existing shared Aurora engine bundle (the Android entry is still
the platform boundary; Linux uses its recorder and script-disabled branch,
not a fork of the renderer). The host embeds pinned QuickJS-NG in a C process,
uses Pango for metrics/layout and Cairo for paint. GTK4 presents the same image.
No JVM, browser engine, or host QuickJS filesystem helpers are linked.

```sh
QUICKJS_NG_SOURCE_DIR=/path/to/pinned/quickjs bash scripts/build-linux-native.sh
artifacts/aurora-linux/aurora-linux artifacts/aurora-linux/aurora-engine.js linux/native/fixture.html 420 300 frame.png --window
```

The fixture is local, static and script-disabled; all external networking is
refused. This is not a general-purpose browser. The prototype supports solid
rectangles, paths, text, clip, save/restore and basic affine transforms.
Unsupported display commands fail closed. Native input, resize, page navigation,
persistent storage, async network, font/image resources, media, live Lua and JS
are deferred; page APIs will use the shared JS-1D contract.
The GTK window gate exercises X11 via Xvfb. Wayland/physical-device compatibility
is not claimed by this gate. The PNG is the actual Cairo output, not a mockup.

## L1 native browser

```sh
artifacts/aurora-linux/aurora-browser artifacts/aurora-linux/aurora-engine.js https://example.org/
```

L1 adds a GTK4 address bar, home/back/forward/reload/stop, native click/wheel/keyboard
and viewport controls. A dedicated worker owns each QuickJS context. Browser
controls remain responsive while the bounded HTTP(S) transport executes.
Only GET HTML (UTF-8), linked CSS, small PNGs, bounded ICO icons and bounded SVG text resources are admitted; native
Pango system fonts provide text metrics. SVG bytes are parsed by Aurora’s existing SVG renderer, including CSS background resources through a privileged bounded native image decoder (active SVG and external references refused). Nested offscreen display lists are replayed by Cairo with a six-level recursion cap, shared command limit and 16 Mi-pixel cumulative offscreen budget. Remote fonts, other images,
animations, downloads, clipboard/IME, page JavaScript/Lua, cookies, credentials,
and complete browser-grade security are not supported. The native renderer's
existing Android platform bridge is reused without a second page API runtime.
ICO image resources (not OS desktop icons) accept validated directory frames with bounded PNG payloads or uncompressed Windows BITMAPINFOHEADER 1/4/8/24/32-bit indexed/RGB DIB payloads. Frame selection uses largest supported area then depth; GdkPixbuf is a platform ICO codec for the bounded 4/8/24/32-bit DIB subset, while PNG and validated one-bit palette/AND mask output use Cairo. No browser engine, site-specific favicon service, or script execution is introduced. Cache admission retains the former 4,194,304 decoded-pixel ceiling across PNG/ICO/SVG, with up to 32 distinct surfaces rather than the previous unconditional four-image limit. Existing HTTP(S) request/byte limits remain unchanged. Unsupported compressed/other ICO DIB variants, standalone JPEG/GIF/WebP/BMP and data: URLs are not claimed. Loopback-native icon fixtures compare original PNG/ICO/SVG colors, transparent masks and budget refusal with independent Chromium reference probes, plus malformed and redirect-policy controls. This is a generic image compatibility fix, not proof that any particular remote site's icon responses are reachable.
HTTP/HTTPS redirects reject non-web schemes and HTTPS downgrade, and TLS uses
libcurl system trust. Do not consider this a hardened general-purpose browser.
A diagnostic directory is optional (fixture testing only; it records page input
and rendered frames, so never use for private pages). Ctrl+L focuses the address,
Alt+Left/Right navigates history, Alt+Home goes to the homepage, Ctrl+R reloads, Esc stops, Ctrl+Q closes.
A missing global Intl in the pinned QuickJS-NG privileged renderer is represented by an empty object; existing engine code then uses its code-point fallback when Intl.Segmenter is absent. It does not polyfill grapheme segmentation or expose any page scripting API. Decoration rendering is checked with a colored underline, not claimed pixel/segmentation parity.

L0 qualification remains mandatory; L1 adds hosted Xvfb/X11 mouse/keyboard/
scroll/resize and local HTTP/TLS tests, plus native GTK Wayland presentation
under Weston headless. No claims regarding actual physical desktop GPUs.

## L1 live website target
Launch without an explicit URL for the official DuckDuckGo HTML homepage:

```sh
artifacts/aurora-linux/aurora-browser artifacts/aurora-linux/aurora-engine.js
```

The homepage is https://html.duckduckgo.com/html (DuckDuckGo's official non-JavaScript HTML service). Home/Alt+Home takes you there. Explicit addresses still work; the address bar also accepts an explicit `? search terms` request, constructing a GET URL for the HTML endpoint. Plain text does not silently become a web query. No system default browser settings change. Shared form submission supports GET only and intentionally refuses POST rather than disguising it as GET. Native search form POST and unsupported image/font/paint features remain real limitations; this is not a claim of full DuckDuckGo compatibility.

Hosted qualification retains the deterministic fixture first, including actual GTK window capture. The separate live observation records genuine native Cairo output, reference Chromium screenshots and DOM/network metadata, and reports unavailable endpoints or challenges without retries. Chromium is test-only, never part of the native product. Use the resulting qualification.json for actual live outcome; a successful CI fixture is not proof the external website was reachable. Never use evidence capture on a private website.

Private downloaded site snapshots can be served from an isolated directory with `python3 -m http.server 8765 --bind 127.0.0.1 --directory /path/to/snapshot-folder` and opened at `http://127.0.0.1:8765/index.html`. Keep real local relative assets in that directory; file: and data: image URLs remain unsupported. Snapshot bytes are not bundled or published by this repository and should not be confused with live-site qualification.

The native browser uncovered a shared painter defect: plain URL backgrounds used an identical offscreen cache key before and after the image loaded. The small shared cache-key change includes readiness and intrinsic size, allowing the pending blank raster to be replaced. Native exact-pixel PNG/SVG backgrounds and a separate real Chromium-hosted Aurora delayed-image regression cover the transition; this is a shared paint correctness fix, not a CSS layout rewrite.

Native CSS repeated image backgrounds replay bounded CanvasPattern rect commands with their pattern transform, transparent non-repeat, full repeat and exact repeat-x/repeat-y clipping. Pattern sources may be real decoded images or existing bounded offscreen display lists. Unsupported other pattern shapes remain explicit refusals. Bounded linear/radial gradient commands replay in Cairo; conic remains unsupported. The native fixture exercises phase and both one-axis clipping directions with exact two-color SVG tiles. Existing web background gates are measured against the exact pre-hunk painter when a candidate fails; matching failures are reported, not treated as successful CSS conformance.

The authentic compact SVG logo exposed a shared SVG path grammar defect: adjacent decimal tokens were merged and exponents/arc flags misclassified. A common scanner now feeds drawing, marker geometry and precise path bounds; valid compact groups match explicit-spaced equivalents, and malformed incomplete groups stop at the last complete prefix. Original synthetic tests cover compact path pixels and independent viewBox/clip-rule/group-opacity, without copying DuckDuckGo artwork. Live input checks use the actual Aurora viewport image to find the field rather than Chromium coordinates.

The native host recognizes only the shared painter's exact axis-aligned two-million-pixel one-axis clipping sentinel and intersects it with the current Cairo viewport clip before drawing. It does not expand generic path coordinate limits. Actual synthetic scroll and clipped-child pixels exercise this path. The original SVG structural probes remain exact; only group opacity color probes admit a measured one-LSB Cairo/Chromium rounding difference (full-crop mismatch is separately recorded).
Live DDG reports matched 640×400 Aurora and normal reference content viewport PNGs, red-on-white exact and >16 RGB difference maps and pixel statistics, not a claim of deterministic equality because external responses can change. Native GTK chrome screenshots remain separate. Recompute an authentic saved pair with `python3 tests/linux-native-live-diff.py native.png reference.png output-dir`. Responsive background URL switching is characterized separately with distinct local assets and actual resize, without silently reporting a known missing refresh as pass.

The independently verified Android layout-derived style provenance correction (82089bd84cc67b0470bd48e2b4a58ed2189493e2) is reconciled on Linux by exact blobs where compatible and source-specific two-site substitutions in layout.ts. Two local origins, an intentionally wrong-origin decoy, ordinary and derived layout contexts, actual old/wrong vs candidate Cairo pixels, and original curve/arc/opacity comparisons against shared Aurora-on-web Canvas and normal Chromium SVG are qualified separately. Repeated live queries are not necessary for later visual checkpoints; the ordinary homepage is captured once and prior deterministic input/network/scroll gates remain required.

Matched original SVG curve/arc diagnostic at 088181951160821f033a2c2aca1c4a18acf104d1 isolated geometry from native replay: Cairo vs direct Aurora Canvas had no >64 or interior >16 differences; both Aurora paths differed from independent Chromium SVG. The shared SVG arc center formula incorrectly put the negative center sign inside square root; the narrowly corrected ordinary, projected and marker-tangent implementations preserve the signed coefficient (as precise path bounds already do). Same-run old/new original fixtures include all flag combinations, rotated ellipses, radius normalization, degeneracies, marker orientation and clip/opacity; exact center negative/positive checks and matched red maps quantify improvement. No external query replay or public captured assets.

## L2/L3 native desktop shell

The native shell displays a compact dark toolbar and footer, with accessible icon names and keyboard shortcuts. The addressed document remains independent of the chrome theme. The current title is extracted from Aurora's already-parsed document; it is plain text, truncated, and never executed. A bounded URL history and document-scoped queued input protect a newly loaded page from clicks/text intended for the preceding page. Enter and click submit ordinary GET forms through the shared renderer. POST remains unsupported.

Ctrl+L or F6 selects the address; Ctrl+K or the search icon opens an explicit `? ` draft (nothing is sent before Enter). Bare dotted hosts and localhost with optional numeric port receive HTTPS, never automatic HTTP fallback. Explicit HTTP(S) addresses retain their scheme. Non-web schemes or credentials are rejected by the transport. The loading spinner/Stop affordance and visible error status are distinct; the full status is available on hover. The document title appears in the native window title and footer. The address is updated from successful navigations including Enter-submitted forms.

Hosted X11 acceptance checks the actual window at ordinary and narrow sizes. The Wayland smoke runs on real GTK's Wayland backend under Weston and captures an actual GTK widget-tree texture from the active GSK renderer; it is not a compositor screen capture or physical Wayland input test. Page scripting remains disabled. No GTK theme is imposed on rendered webpage content. Remote fonts, IME, browser-grade site isolation and other remaining L1 limitations still apply.

The pre-polish native L2 reference is `fff4272729cf53bf040460e29d8c363dd323c079` ([run 53051628845](https://github.com/Leonisaurov/webrender-engine/actions/runs/53051628845), artifact 18364704208, `x11/native-form-get-window.png`, 760×540). Compare it with the same actual GET result window after the L3 chrome; page viewport pixels are checked separately.

## L4 bounded native transport

This stage extends the L1 GET-only description: HTML and linked CSS are decoded inside the native transport from bounded bytes, using BOM first, then HTTP Content-Type charset, then the first complete HTML meta declaration in the first 1024 bytes or leading CSS @charset, otherwise strict UTF-8. The explicit label allowlist covers UTF-8, UTF-16 BOM and selected European encodings including Windows-1252 (HTML Latin-1/ASCII labels). Invalid, conflicting, unsupported and decoded control-character inputs fail explicitly; no arbitrary iconv label or silent retry is used.

Native user click/keyboard form activation can now submit bounded application/x-www-form-urlencoded POST to the same origin, reusing the shared renderer's successful form-control collection. Page JS and Lua remain off; no implicit cookies, credentials, file uploads, multipart or cross-origin POST. The 64 KiB body is never persisted in history. 301/302/303 POST redirects become GET; 307/308 preserve the body only to the same origin, without TLS downgrade. A result reached by POST cannot be reloaded or restored through history without a new explicit form submission; POST→GET redirects permit ordinary GET reload. Cancellation never retries a potentially admitted POST. Browser-grade authentication, cross-origin forms and persistent history are deferred. The status may report a refusal; use the original form for a deliberate new submission.

Hosted loopback X11 acceptance exercises actual keyboard and mouse input, declared encodings, CSS decoding, refusal, POST navigation and paging, redirect, reload/history and cancellation. A separate deliberately marked single normal Google homepage observation records HTTP charset and rendering outcome without challenge interaction/retries; success of deterministic transport tests alone does not establish live-site compatibility.

The native resource settlement slice reuses the independently qualified shared adaptive plain-URL tracker (9c9b18c / 7e8a9daf), exact media logical-token boundary and existing Linux stylesheet URL provenance. The script-disabled native host drains bounded pending QuickJS resource jobs after the originating UI frame and delivers one existing scheduled frame callback if needed. It scopes this internal action to the currently committed document/epoch and never starts a perpetual scheduler/animation loop. Focus-triggered images and compact media-query changes are tested with original local PNGs, delayed network replies and real Cairo image pixels without any subsequent input. General asynchronous networking, remote fonts, and CSS animation scheduling remain outside this slice.

The independently qualified mandatory line-break max-content correction (08c139c, native run 53054686038) is transferred only within maxContentOfChildren and checked with the same original synthetic form/table/BR controls against the prior exact source. It is not an assertion of arbitrary Google visual parity; the one live charset observation is retained separately.

The default native form focus indicator now comes from the shared UA cascade (qualified 9e00c59d / e70f546f) rather than an unconditional painter overlay. Author outline:none and width:0 are respected; default focus and keyboard visibility remain, and custom dashed outlines are independently matched. The white focused image asset is tested in the same original fixture with actual idle repaint (no extra input). The input width is not artificially stretched to the enclosing search form.

Same-origin POST includes the serialized source Origin header and explicit URL-encoded Content-Type. GET redirects/reloads do not carry it. The request body is not retained in history; no ambient cookies, auth headers or form referer are added. Synthetic server records verify these constraints.

## L5 Linux version detection

Linux has an independent monotonic release code in `linux/native/version.h` (currently 5 / 0.1.5). The qualified browser accepts `--version` without loading GTK or a page and shows its exact compiled source revision. Dirty local builds identify as unversioned rather than claiming an exact release.

On startup Aurora checks only `https://leonisaurov.github.io/webrender-engine/linux/update.json` on a separate bounded native thread. A validated higher Linux version shows a persistent "Nueva versión" indicator and non-modal Spanish details panel; the current page stays usable. "Versiones" opens the panel, "Buscar ahora" or Ctrl+Shift+U checks manually, and "Cancelar" or Escape cancels the open check. Use `--no-update-check` to opt out of the automatic request for that invocation; manual checks remain available. Smoke/qualification invocations never automatically contact the production feed.

The feed is a strict flat JSON schema 1: Linux/x86_64, positive monotonic versionCode, versionName, exact sourceRevision, bounded size, lowercase SHA-256, release notes and exact trusted versioned HTTPS archive URL. TLS is verified, no redirects or ambient credentials/proxy environment are accepted, no page URL is sent, and no telemetry or guest script is used. A newer version offers an explicit "Ver descarga (.tar.gz)" link to the external browser and the published SHA-256 to verify before use. Aurora does not download, overwrite, extract, install or execute this archive itself and does not claim the external browser's saved bytes were verified. The feed and package are not separately signed; HTTPS and SHA-256 are not a code-signing substitute. Same/older/invalid manifests never offer a download.

The actual native startup and UI are tested with a separately named executable built from the same browser source plus a compile-time loopback HTTPS-only fixture seam. The distributed binary has no feed/CA override. Fixture tests cover valid new/current/older, strict JSON, wrong arch/path/size/digest, invalid TLS, redirect, slow/timeout/cancel/offline, manual UI, and close while checking. Root-window evidence captures the actual GTK panel; the test fixture never requests an archive.

### Preparing the independent Linux feed

After exact hosted CI has verified the artifact, `scripts/prepare-linux-update.py <qualified-artifact-directory> <output-directory>` creates the immutable `aurora-linux-x86_64-5.tar.gz` and `update.json`. It checks the binary/engine hashes, source SHA and executable-reported version, verifies ELF64 x86_64, preserves executable permission bits and builds deterministic archive bytes. For future releases increment versionCode before requalifying; pass `--previous-manifest` from the currently published Linux feed to reject downgrade or reuse of a version with different content. The CI workflow checks repeated archive bytes and launches the unpacked product with `--version` on the hosted runner.

Publish only the verified archive and manifest to the existing Pages `linux/` directory (archive first, then manifest); keep old archive URLs immutable and separate from the Android update feed. This branch's workflow only prepares them, not publishes. Until the independent feed exists, startup checks fail gracefully and ordinary navigation is unaffected.

### L10: native tab shell and default compact browsing

One GTK window owns the application updater. Up to eight tabs each own an
independent existing Aurora Page/runtime, navigation history, viewport, form
state and worker. Switching tabs does not navigate or reload; a background
network response remains associated with its original tab. Closing cancels that
tab's outstanding generation and releases the worker/page; closing the final
tab leaves an empty new tab rather than replaying requests.

The normal window's client area belongs entirely to the page. Native floating
top controls appear at the top edge or Ctrl+L and hide after pointer departure.
The side panel appears at its configured left/right edge or Ctrl+B. Both are
actual GTK overlays, never reserved page padding or a second scrollbar. The
gear opens Configuración / Versiones with existing verified update, install,
restart and rollback actions; Ctrl+Shift+U remains available. Errors and loading
are transient floating feedback, not a footer strip. F11 enters OS fullscreen;
the same edge controls work without changing viewport dimensions, and Escape
leaves fullscreen or dismisses chrome. The panel's Left/Right control changes
side for the running session. Ctrl+T creates an empty tab; Ctrl+W closes;
Ctrl+Tab / Ctrl+Shift+Tab cycle.

Page scripts remain disabled. Tab labels have actual document titles.

### L11: bounded native tab metadata and local suggestions

The native engine reads declared rel=icon links from the already-parsed head,
including its existing head compatibility path. Raw references and the first declared base are resolved by native GLib URI handling (including trailing slash), not a page-script URL API.
At most two same-origin HTTP(S) candidates, 512 KiB each, are requested only
following real navigation. No implicit favicon.ico probes, cross-origin
redirects, cookies or popular-site prefetch. A two-worker bounded I/O pool
keeps page input/navigation independent; only the original document owner
decodes PNG/ICO/SVG with existing native decoders and publishes a 32px surface
through document/epoch checks. Decode memory is isolated from page resources;
Aurora’s embedded web favicon remains the fallback. Site SVG still uses Aurora.

Address suggestions are local: six fixed popular destinations and bounded
session-only committed history; credentials, query/fragment URLs, POST results
and unsubmitted drafts are excluded. Debounced matches never make network
requests. Up/Down select, Enter navigates, Tab completes only, Escape dismisses;
mouse row activation is explicit. Remote DuckDuckGo autocomplete is not enabled
because the third-party endpoint/terms were not established. Persistent
sessions/bookmarks, remote suggestions and broader icon formats remain separate.

### L12: native viewport queue

Each tab keeps at most one adjacent pending resize; subsequent GTK allocations
replace its dimensions under a mutex until the worker takes ownership. Input
and navigation commands remain ordering barriers. One final geometry command
is admitted even when input is saturated, without increasing the queue for
later adjacent geometry updates. All layout and paint semantics are unchanged.

Matched native X11 hosted qualification sent a 76-event WM resize burst to exact
L11 and the candidate. L11 drew 41 resize frames with 36 queue-busy warnings;
the candidate drew 7 with 69 coalesced and no warnings. The same post-burst idle
observation was included in 14.25s and 4.41s drain measurements respectively.
Final 910x570 pixels matched the independent single-resize L11 control exactly;
an actual resize/tap/resize ordering and real Wayland resource-window parity
also passed. This is resize stress evidence, not general page-loading speed.

### L13: bounded graphical replay, stable backdrop fallback and guest color scheme

Native replay admits only single blur(0–60px) on full nested source canvases
with integer unit translation/source-over. The renderer uses bounded visible
tiles and correct overlapping transparent premultiplied halos, preserving
exact earlier admitted native pixels and exact forced-tile seams. The
large Gaussian approximation is compared independently with Chromium.
Arbitrary filter chains, URL filters, transform/crop/scale of filtered
images and unsupported operators still fail closed. Natural ceil-sized
fractional destination-in nested masks preserve the existing clip and
transparent-source semantics. The pre-existing outer source-over fractional
edge rounding remains separate.

Immutable recorder snapshots validate the actual live save stack and close
only the copy; synthetic restores count toward byte and command limits.
A bounded frame-local exact parsed raster memo retains at most 4 Mi source
pixels / 16 surfaces, charges all logical nested commands/depth on hits, and
never crosses frames. For a narrowly validated current-root backdrop prefix
only, the host can copy an independent origin-zero source strip plus one
sampling row from already-painted Cairo pixels. This requires exact
structural equality, only validated state-only intervening root commands,
correct synthetic terminal restores, a full transparent initial clear and
same ARGB32 target dimensions/identity. A mismatch falls back to strict
normal replay. The 16 Mi pixel raster and blur-work limits, command/depth
and 1 MiB serialized display-list limits remain unchanged.

The shared painter now restores canvas state even if backdrop draw fails.
A failed restore itself remains an error. Existing translucent background
fallback when a backdrop filter cannot be recorded is retained and bounded
per-paint count/reason is available in paint statistics. Nébula's original
local page has complete physical top/middle/bottom/return scroll acceptance
at 640×400 and 1100×700 in light and dark diagnostic variants. Eight desktop
scroll frames in the dedicated diagnostic exceeded the unchanged 1 MiB
serialization limit and used one backdrop fallback per frame. There is no
claim of complete Chromium visual or site-script interaction parity; page
JavaScript and Lua remain disabled. The rejected broad crop, descendant
dominance, compact format and AOT experiments are not included.

The immersive sidebar now has native Auto/Claro/Oscuro guest color-scheme
controls. Auto follows the desktop setting; explicit modes persist per-user
and apply to active and inactive tabs without navigation. The shared guest
`prefers-color-scheme` media query and associated recascade are updated, not
a forced page stylesheet or site-specific JavaScript toggle. Hosted X11
acceptance exercises real controls, desktop changes, reload and restart;
headless Weston verifies persisted first-frame Wayland mode, not physical
Wayland input. The guest theme is independent from Aurora's chrome.
