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

L1 adds a GTK4 address bar, back/forward/reload/stop, native click/wheel/keyboard
and viewport controls. A dedicated worker owns each QuickJS context. Browser
controls remain responsive while the bounded HTTP(S) transport executes.
Only GET HTML (UTF-8), linked CSS and small PNGs are admitted; native
Pango system fonts provide text metrics. Remote fonts, other images,
animations, downloads, clipboard/IME, page JavaScript/Lua, cookies, credentials,
and complete browser-grade security are not supported. The native renderer's
existing Android platform bridge is reused without a second page API runtime.
HTTP/HTTPS redirects reject non-web schemes and HTTPS downgrade, and TLS uses
libcurl system trust. Do not consider this a hardened general-purpose browser.
A diagnostic directory is optional (fixture testing only; it records page input
and rendered frames, so never use for private pages). Ctrl+L focuses the address,
Alt+Left/Right navigates history, Ctrl+R reloads, Esc stops, Ctrl+Q closes.

L0 qualification remains mandatory; L1 adds hosted Xvfb/X11 mouse/keyboard/
scroll/resize and local HTTP/TLS tests, plus native GTK Wayland presentation
under Weston headless. No claims regarding actual physical desktop GPUs.
