# Phase X-A — Canvas 2D foundation

Starting checkpoint: qualified Phase IX SHA `9a316ada3c2488e855a97983df0790a429a8e3bb` on `integration/aurora-graphics`.

Selected immutable source: Graphics E1b commit `31156648a81488ff6d0e8aa947e48017d64f2e64`, which contains the Canvas 2D-only service before later WebGL and WebGPU coupling. The integration includes its bounded QuickJS RPC bridge, contexts and surface accounting, intrinsic dimensions and resize, gradients, patterns, paths, text, image transfer, ImageData, Path2D, OffscreenCanvas, ImageBitmap, image-source restrictions, demo fixtures and original unit/browser regressions.

The current `ScriptRuntime` owns the canvas registry. The Phase IX `loadDocument` path disposes both guest runtimes before replacing the DOM, so integration deliberately does not restore the older realm-refresh mechanism. `dispose()` clears graphics resources. DOM disconnection does not release a surface: a detached canvas remains usable while its realm remains active. The Aurora painter draws the backend bitmap in normal box paint order with existing content geometry, object-fit, overflow clipping, rounded clipping, transforms, opacity and scrolling.

The Phase X-A workflow compares against a build from the exact Phase IX base and runs with software Chromium inside a loopback-only network namespace. It records the browser and uploads canvas differential and lifecycle artifacts. X-A remains unqualified until hosted CI runs on the exact published integration SHA and all assertions pass. This supported subset is not a claim of complete Canvas 2D conformance.
