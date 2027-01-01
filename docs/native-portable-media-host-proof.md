# Native portable media host panel qualification
This branch is an instrumentation-only host pilot, not HTMLMediaElement or
MediaBackendFactory parity, and not a browser release. The Android engine
continues to pass mediaBackendFactory:null. The actual MainActivity and
BrowserTab render a controlled local HTML document; the harness adds a native
Canvas/controls panel to that tab's existing viewport. Default product behavior
is unchanged. The pilot requires an actual touch gesture, one player/session
owner, exact owned fixture origin/path, no guest API, and stops on actual
navigation, tab switch/closure or Activity pause/destruction. Reflection is
limited to test code and is not an intended production integration mechanism.

## Future production boundary
* MediaBackend.load(url,signal): validate document/top-level ownership, URL
  admission, actual fMP4/manifest index and cancellation, then expose only
  qualified media metadata. Load cancellation must close HTTP/codec generations.
* MediaPlayback: guarded property/state and event projection into the engine's
  existing MediaSession; user activation from the actual trusted DOM input
  event, not a synthetic event or a native test panel. TimeRanges must reflect
  retained/seekable/played windows; volume/mute/rate/loop and all unsupported
  states need explicit qualification or refusal.
* MediaFrame.paint(ctx,...): Android recorder accepts native image/pixel
  resources, not an HTMLVideoElement or arbitrary Bitmap object. A bounded
  generation-owned opaque frame capability and renderer acceptance/release
  protocol are required, including clipping/compositing, element transforms,
  canvas drawImage/readback and retirement after navigation. Do not place
  base64 video frames in the display list every tick.
* PageLoader already owns document epochs and scheduler. A native media owner
  must attach there and dispose before epoch replacement, not globally in
  NativeQuickJsRuntime or by polling private tab fields. Background-tab policy
  and user activation/event bridging must be coordinated with JS-1D.
  
Qualified scope: controlled single-rendition baseline AVC/AAC-LC fMP4 exact
index and byte ranges, API35 x86_64 emulator, native MediaCodec/AudioTrack,
no MediaSource/WebView/MediaExtractor. Native HLS/DASH parsing, adaptive quality,
external origins, codecs, encrypted media, hardware presentation metrics and
full browser media APIs remain separate gates. No release APK or keys uploaded.
