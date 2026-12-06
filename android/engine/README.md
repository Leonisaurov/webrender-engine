# Aurora engine bridge for Android

`android/engine/entry.ts` bundles Aurora's existing `RenderEngine` for QuickJS-NG.
The bundle deliberately excludes the browser-host QuickJS WebAssembly runtime.
For a document without executable `<script>` elements it uses the same Aurora
HTML parser, CSS cascade, layout engine and paint engine as the web frontend.

The Android entry supplies approximate text metrics, a GET-only resource
backend, and a Canvas recorder. The recorder returns a batched JSON display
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
The display list covers clear, solid rectangles, text, lines, and fill/stroke
paths with move, line, quadratic, cubic and close segments. Android Canvas
preserves command alpha and path fill rules. Circular arcs are sampled into
line segments by the recorder. Gradients currently fall back to their first
stop; images, offscreen compositing, filters, clipping fidelity, and web fonts
are not connected. HTTP(S) document, stylesheet/import, and SVG text resources
pass through the Android network bridge. The engine remains alive across touch
input so it can scroll, activate fragment links, and return HTTP(S) links to
the native Activity. Guest JavaScript stays disabled; the entry rejects
executable page scripts instead of evaluating them in the privileged context.

Build the asset from the repository root with:

```sh
npm run build:android-engine
```

The default destination is `android/browser/assets/aurora-engine.js`; it is a
generated APKC input and should not be committed. An alternate output path can
be passed as the first argument.
