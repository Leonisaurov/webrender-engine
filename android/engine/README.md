# Aurora engine bridge for Android

`android/engine/entry.ts` bundles Aurora's existing `RenderEngine` for QuickJS-NG.
The bundle deliberately excludes the browser-host QuickJS WebAssembly runtime.
It uses the same Aurora HTML parser, CSS cascade, layout engine and paint engine
as the web frontend. Documents with executable classic scripts also attach an
isolated, bounded QuickJS guest runtime.

The Android entry supplies native Android `Paint` text advances and font
metrics through a bounded JNI bridge, a GET-only resource backend, and a Canvas
recorder. The recorder returns a batched JSON display
list for the Java `AuroraSurfaceView`; the Java view rasterizes those
Aurora-selected operations with Android Canvas.
The entry retains the current `RenderEngine` for the lifetime of the loaded
page. `scrollAt` feeds a wheel event through the engine's `InputController`,
`tapAt` feeds mouse down/up events so fragment links use the existing
same-page scroll behavior, and `setViewport` triggers a reflow after Android
changes the available surface size. External `engine.navigate` requests are
returned to Java, which starts the next HTTP(S) document load. The Java loader
coalesces queued scroll deltas and resize events, then schedules one full
repaint at a time. The recorder rejects a frame before serialization when it
would exceed 10,000 commands or 1 MiB.

Native form clicks and page calls to `form.requestSubmit()` run Aurora's basic
constraint validation and cancelable submit event before serializing successful
named controls for GET navigation through the same Java callback.
`requestSubmit()` preserves its submitter, including `formaction`/`formmethod`
overrides; `form.submit()` skips validation and the submit event as the DOM API
requires. Existing query strings and fragments are preserved. Submissions are
capped at 1,024 entries and 64 KiB; POST and other methods are refused. The
isolated guest RPC also preserves JavaScript exception names for rejected
submitter arguments. `new FormData(form, submitter)` snapshots successful text
controls, includes an eligible submitter, and synchronously dispatches a mutable
`FormDataEvent`; disabled controls and unsupported file controls are omitted.
The page DOM bridge also exposes Aurora's descendant `getElementsByTagName()`
and `getElementsByClassName()` queries plus recursive `Node.normalize()`; those
operations use the engine DOM mutation path so text changes still invalidate
layout and reach MutationObservers. `Text` and `Comment` expose `data`,
`nodeValue`, `length`, and the CharacterData mutators; `Text.splitText()` inserts
its new node beside the original. Container `textContent` excludes comments.
The document proxy also forwards Aurora's inherited `Node` tree operations
(`appendChild`, `insertBefore`, `removeChild`, `replaceChild`, `contains`,
`hasChildNodes`, `getRootNode`, and `normalize`) and exposes the Document
`nodeType`, `nodeName`, `nodeValue`, and `textContent` semantics. The bridge test
checks returned node identity and tree membership across append/remove calls.
Aurora's `cloneNode()` now creates same-type text, comment, fragment, doctype,
and document nodes, keeps owner-document links, and deep-clones document roots.
The guest wrappers also use `Node`, `Document`, `HTMLDocument`, `Element`,
`HTMLElement`, `SVGElement`, `MathMLElement`, `CharacterData`, `Text`, `Comment`,
`DocumentType`, and `DocumentFragment` prototypes. `instanceof`, `Node` constants,
identity/equality checks, and `compareDocumentPosition()` operate on Aurora node
identities and tree order. Namespace prefixes and bindings are available through
`prefix`, `lookupPrefix()`, `lookupNamespaceURI()`, and `isDefaultNamespace()`.
`childNodes`, `children`, `getElementsBy*`, document collections, form controls,
and select options reflect current Aurora nodes on access. `querySelectorAll()`
returns a static `NodeList`; collection iterators read a bounded snapshot.

The text bridge measures the first CSS font-family candidate with Android
`Paint`, including size, weight, italic style, letter spacing and stretch. It
returns advances, ascent/descent, line height, x-height and digit advances.
The Canvas display list preserves letter spacing and font stretch, and the
Android renderer applies both when drawing the measured text.
QuickJS keeps a per-engine LRU; Java keeps a bounded process-wide LRU. Requests
are limited to 16 KiB and 4,096 UTF-16 characters, and JNI permits at most
8,192 calls in one evaluation. Missing, oversized, invalid or saturated native
measurements fall back to the old deterministic width estimate. HTTP(S)
`@font-face` and page `FontFace` can register TTF/OTF downloads up to 512 KiB;
`local()` sources resolve to Android `Typeface` families. The process cache is
capped at 6 MiB and 16 entries. WOFF/WOFF2 and variable-font axes are not
supported. API 23 uses regular/bold and italic variants, while arbitrary font
weights are enabled on API 28 and newer.

The display list covers clear, solid rectangles, text, dashed/solid lines,
fill/stroke paths with optional line dashes, Canvas save/restore, path clipping,
and bounded nested offscreen canvases drawn
with source cropping, destination scaling, and group alpha. Android uses a
clipped `saveLayer` when opacity or transparent clearing requires isolation;
ordinary opaque nested canvases draw directly to avoid an extra full-size bitmap.
Circular and elliptical arcs plus tangent `arcTo()` curves are recorded as
bounded cubic Bézier segments. Linear, radial,
and conic Canvas gradients retain their color stops and render through Android
shaders. Radial gradients with separate focal and outer circles are approximated
with Android's centered radial shader. `CanvasPattern` tiles can use decoded
HTTP(S) raster images or recorder-owned offscreen canvases, including the
repetition mode and `setTransform()` matrix. Pattern tiles become bounded
native `BitmapShader` inputs; Android 11 and older use clamped edges on
non-repeating axes. Raster images are decoded by Android `BitmapFactory` and
referenced by stable `imageId` values. The bitmap cache is capped at 6 MiB and
each decoded or offscreen tile at 1.25 million pixels. Page Canvas `filter`
accepts bounded blur, brightness, contrast, grayscale, hue rotation, invert,
opacity, saturate, and sepia functions. Blur uses Android's bounded alpha-mask
blur and approximates Canvas behavior; raster-image blur is not pixel-exact.
Bounded `shadowBlur`, `shadowColor`, and offsets reach native `Paint` for shape
and text commands; zero-blur offsets draw explicit hard shadows. Page text
supports `strokeText()` and uses native `Paint` to honor `maxWidth`.
Immediate Canvas commands (`fillRect()`, `clearRect()`, `strokeRect()`, text,
and `drawImage()`) carry the current affine matrix to Android Canvas, including
rotation and skew. Path vertices are transformed while recording; Path2D
stroke widths, dash lengths and offsets scale under uniform transforms, while
skew and non-uniform scaling use an average approximation. Page
Canvas exposes SVG-backed `Path2D`, path copy/addPath transforms,
`isPointInPath()`, `isPointInStroke()`, `reset()`, and context attributes.
Guest paths are capped at 128 objects and 16,384 combined segments; curve hit
tests flatten to bounded line segments and stroke hit tests approximate joins
and dashes.
`miterLimit` and `imageSmoothingQuality` are accepted in guest Canvas state;
Android currently uses one filtered sampling mode for all three smoothing
quality values. `putImageData()` transfers bounded RGBA pixel buffers through
the display list with a 512 KiB aggregate pixel limit. `getImageData()` draws a
bounded region into a short-lived native bitmap and returns row-major sRGB
RGBA bytes; reads are limited to 8,192 pixels and 64 calls per evaluation.
Page `createImageBitmap()` also accepts raster `Blob`s up to 512 KiB, transfers
their encoded bytes through a chunked bounded RPC, and decodes them on Android's
resource worker before creating a native image reference. Same-page Blob object
URLs also load through `HTMLImageElement.src`, `setAttribute("src", ...)`, `innerHTML`,
and `insertAdjacentHTML()`; the
image emits load/error and an in-flight load survives later URL revocation. SVG
Blob decoding, Blob URL navigation, and larger encoded inputs remain unsupported.
Pixels outside the canvas are transparent. Until image origin/CORS provenance
is wired into the bridge, any raster image conservatively taints its canvas and
blocks readback, including same-origin images. `drop-shadow()` and advanced
blend modes are still not connected. HTTP(S) document, stylesheet/import, SVG
text, raster image and TTF/OTF font resources pass through the Android network
bridge.
The engine remains alive across touch input so it can scroll, activate fragment
links, and return HTTP(S) links to the native Activity. Android touch down,
move, up and cancel events are routed as touch `PointerEvent`s and multi-contact
`TouchEvent`s with bounded `TouchList` and `Touch` objects. Android pointer IDs,
primary-contact state, pressure and contact dimensions reach Aurora; scroll
coalescing retains the latest position for every active pointer. API 35 run
[49425804606](https://github.com/Leonisaurov/webrender-engine/actions/runs/49425804606)
verified simultaneous contacts and their TouchLists.
Classic page JavaScript runs in a separate QuickJS guest runtime through an
allowlisted RPC. The guest has its own memory, stack, source, message-size and
CPU limits. The guest bridge includes Canvas/Path2D, a bounded
FontFace/FontFaceSet subset, bounded Fetch/XHR binary bodies (`ArrayBuffer`,
typed views, and `Blob`) plus multipart `FormData`, Blob/File, URL object URLs,
and page stream classes for buffered request and response bodies. Same-origin
static and dynamic ES modules include re-exports, import metadata, and resolved
top-level await within graph and network limits. API 35 run
[49425804606](https://github.com/Leonisaurov/webrender-engine/actions/runs/49425804606)
verified modules, multitouch, pointer capture, and Activity visibility/repaint.
That run also exposed concurrent Blob-image decode quota failures and a CSSOM
fixture that exceeded one guest timer's execution budget; both have local fixes
awaiting the next emulator run. Network bodies remain buffered, and workers,
persistent cookies, CSP, renderer-wide SOP/CORS and exact browser API parity
remain incomplete.

Nested display lists are checked before JSON creation and again at the native
parser boundary. The total frame is limited to 10,000 commands, 1 MiB, 12
nested canvases, 128 saved states, and 4,096 segments per path. Oversized or
cyclic canvas graphs fail with a renderer error instead of recursing or
allocating an unbounded payload.

Build the asset from the repository root with:

```sh
npm run build:android-engine
```

The default destination is `android/browser/assets/aurora-engine.js`; it is a
generated APKC input and should not be committed. An alternate output path can
be passed as the first argument.
