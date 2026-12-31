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
