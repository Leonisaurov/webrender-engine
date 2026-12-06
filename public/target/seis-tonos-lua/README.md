# Seis Tonos · Guqin en Lua

This is a small Aurora port of the three melody patterns from `lua/partitura.lua` in [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos), revision `4dc51d7` (MIT). It runs page source directly in Aurora's official Lua 5.4.9 WebAssembly runtime.

The HTML supplies the presentation and the Lua files supply the interactions and rhythm data. The page exercises Aurora's shared DOM, static Lua modules, event listeners, userdata, `localStorage`, `requestAnimationFrame`, and `task.spawn` / `task.wait`. It remembers the selected melody and string across same-origin document navigations while the `Engine` instance is alive; Aurora keeps this data in memory and does not write it to disk.

The rhythm board follows the source pieces and timing rules: each note falls for 1,500 ms, notes are 620 ms apart, hits are accepted within ±240 ms, and a clean hit is within ±90 ms. Practice counts hits, misses, streak, and best score. Concert starts with three lives, awards 100 base points plus a clean-hit bonus, and multiplies points by streak up to ×4. Use keyboard 1–7 or tap one of the seven lane buttons. Space stops a running game; outside the game it starts the visual score walk.

This is still a silent visual demo: Aurora Lua has no audio playback API, and the app does not pause automatically when its page becomes hidden. It does not include the complete Guqin site or its original interactive JavaScript. See `../../../../SEIS_TONOS_INTEGRATION.md` for the integration status and remaining gaps.
