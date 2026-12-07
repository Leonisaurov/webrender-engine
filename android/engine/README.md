# Aurora engine bridge for Android

`android/engine/entry.ts` bundles Aurora's existing `RenderEngine` for QuickJS-NG.
The bundle deliberately excludes the browser-host QuickJS WebAssembly runtime.
For a document without executable `<script>` elements it uses the same Aurora
HTML parser, CSS cascade, layout engine and paint engine as the web frontend.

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

Native form clicks run Aurora's basic constraint validation and submit event,
then serialize successful named controls for GET navigation through the same
Java callback. Submitter `formaction`/`formmethod`, existing query strings, and
fragments are preserved. Submissions are capped at 1,024 entries and 64 KiB;
POST and other methods are refused. Page scripts are disabled, so a page cannot
install its own submit listener.

The text bridge measures the first CSS font-family candidate with Android
`Paint`, including size, weight, italic style, letter spacing and stretch. It
returns advances, ascent/descent, line height, x-height and digit advances.
The Canvas display list preserves letter spacing and font stretch, and the
Android renderer applies both when drawing the measured text.
QuickJS keeps a per-engine LRU; Java keeps a bounded process-wide LRU. Requests
are limited to 16 KiB and 4,096 UTF-16 characters, and JNI permits at most
8,192 calls in one evaluation. Missing, oversized, invalid or saturated native
measurements fall back to the old deterministic width estimate. Only Android
system fonts are available; `@font-face` files are not loaded. API 23 uses
regular/bold and italic variants, while arbitrary font weights are enabled on
API 28 and newer.

The display list covers clear, solid rectangles, text, dashed/solid lines,
fill/stroke paths with optional line dashes, Canvas save/restore, path clipping,
and bounded nested offscreen canvases drawn
with source cropping, destination scaling, and group alpha. Android uses a
clipped `saveLayer` when opacity or transparent clearing requires isolation;
ordinary opaque nested canvases draw directly to avoid an extra full-size bitmap.
Circular arcs are sampled into line segments by the recorder. Linear, radial,
and conic Canvas gradients retain their color stops and render through Android
shaders. Radial gradients with separate focal and outer circles are approximated
with Android's centered radial shader. HTTP(S) raster `Image` sources are
decoded by Android `BitmapFactory` and referenced by stable `imageId` values in
the display list; recorder-owned offscreen canvases use nested bounded command
lists. The bitmap cache is capped at 6 MiB and each decode at 1.25 million
pixels. Pixel readback/writeback, filters, blend modes, shadows, and web fonts
are still not connected. HTTP(S) document, stylesheet/import,
SVG text, and raster image resources pass through the Android network bridge.
The engine remains alive across touch input so it can scroll, activate fragment
links, and return HTTP(S) links to the native Activity. Guest JavaScript stays
disabled; the entry rejects executable page scripts instead of evaluating them
in the privileged context.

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
