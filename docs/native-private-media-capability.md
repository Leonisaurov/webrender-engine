# Diagnostic native HTML media capability

The production Android engine still uses mediaBackendFactory:null. CI generates a
second diagnostic entry from exact source with the existing MediaBackend
interface enabled only for a controlled fixture. CI-only Java resolver overlay
is applied to the local Actions checkout before the ephemeral APKC test build,
never committed into Android production sources or published. Diagnostic
SurfaceView uses the actual HTML video MediaController, painter, recorder,
DisplayList parser, native Canvas and physically dispatched control clicks; a
separate actual browser tab owns the surface for the test. Normal BrowserTab
PageLoader remains unchanged. This is not a production browser media factory or
full HTMLMediaElement/guest parity.

The private channel contains bounded commands and metadata-only frame
descriptors. Reserved f00d-prefixed 64-hex IDs cannot fall into the ordinary
image resource cache in the diagnostic build. A view-bound UI-owned registry
holds at most three 160x96 immutable bitmaps; document/seek epoch reset recycles
old frames. Draw resolution validates exact source dimensions and source
rectangle, and refuses foreign view, stale IDs, and closed owners. No video
pixels or native objects cross QuickJS host IPC; only an opaque frame descriptor
and normal recorder image command. The diagnostic surface scope is thread-local,
installed only for actual onDraw, removed in finally.

Physical native touch events activate the existing HTML controls. A synthetic
private play request without an activation is rejected before transport. Host
snapshots dispatch real MediaSession DOM events. Future production integration
still needs the actual PageLoader-owned lifecycle and thread-safe frame lease
handoff, proper cross-platform trusted DOM activation, TimeRanges, volume/mute/
rate/loop, audio-only source handling, native HLS/DASH/adaptation, full guest API
and renderer clipping/compositing/readback parity. No public APK or keys.
