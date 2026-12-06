# Seis Tonos · Guqin en Lua

This is a small Aurora port of the three melody patterns from `lua/partitura.lua` in [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos), revision `4dc51d7` (MIT). It runs page source directly in Aurora's official Lua 5.4.9 WebAssembly runtime.

The HTML supplies the presentation and the Lua file supplies the interactions. The Lua code exercises Aurora's shared DOM, event listeners, userdata, `localStorage`, and `task.spawn` / `task.wait`. It remembers the selected melody and string across same-origin document navigations while the `Engine` instance is alive; Aurora keeps this data in memory and does not write it to disk. It does not include the original site's generated JavaScript, audio engine, keyboard controls, or the complete Guqin page.

The visible string buttons, 1–7 keyboard shortcuts, and timed score walk are a visual demonstration only; no sound is generated. Space starts the score walk. See `../../../../SEIS_TONOS_INTEGRATION.md` for the integration status and remaining gaps.
