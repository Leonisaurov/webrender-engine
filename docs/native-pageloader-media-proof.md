# CI-only normal PageLoader media path

The production source and Android media factory are unchanged (null). The
qualification workflow creates an isolated ephemeral APKC test overlay from
exact source. The final test enables a static instrumentation switch before
MainActivity creation, making normal AuroraNativePageLoader load the diagnostic
Android entry. Only the exact owned local fixture URL receives the private
MediaBackend. Ordinary prior gates run with the switch disabled.

The actual BrowserTab surface is the registry owner. Existing PageLoader
generation replacement and tab visibility/closure invalidate the media owner
and cancel its actual HTTP request; runtime-thread cleanup closes both codecs,
AudioTrack and demux runtime. Native physical SurfaceView tap is the only
control activation wrapper. Guest console observes private channel names as
undefined. Frame updates go through existing PageLoader callback/DisplayList and
a UI-owned bounded registry; old document/seek and other surface tokens cannot
resolve. The actual document URL is used for diagnostic host location.

This is not a release feature. Decoding/admission still executes synchronously
on the PageLoader runtime owner in this bounded experiment; the eventual
production integration must move codec work to a dedicated worker with bounded
generation-safe command/event/frame leases and qualify responsiveness under
real pages. Backgrounding a diagnostic tab stops/retires it; reselecting does
not autoplay (reload required for a new session). No external URLs, arbitrary
manifest, encrypted/adaptive/audio-only support, full guest media contract,
readback/compositor parity or APK distribution is claimed.
