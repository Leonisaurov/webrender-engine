# Finite local native media lab (experimental, not shipped)

This separate GTK4 test executable qualifies one small, synthetic baseline
AVC/AAC fragmented MP4 without Chromium/WebKit/MediaSource or libavformat.
It uses exact portable parser and playback clock source from
`d0a3452039e064b23f3e8b12ef7b7dc863b14fee` (Git blob IDs
`6d8eaa99668a0ceb1cb4b928d83b1d596f37cf99` and
`619e2844f8b104a700f8a02ae65977422790ef83` respectively). QuickJS-NG
executes the trusted portable demultiplexer and monotonic finite-window
scheduler; codec sample bytes selected by that parser enter FFmpeg's
native *libavcodec* AVC/AAC decoders. Video is converted with libswscale
into bounded Cairo surfaces that a physical GTK drawing area paints.

The generated fixture and trusted bundle have compile-time SHA-256
allowlists. No network or guest-script API exists in this target. The
fixed relative files are admitted only with explicit
`AURORA_LINUX_MEDIA_LAB=1`. The normal Linux browser build, packaging,
updater, remote scripting and web/Android media routes do not use this
target. The fixture has a moving synthetic video test pattern and a
single swept non-musical test signal; it is not protected content.

CI independently decodes with the FFmpeg CLI as the reference, compares
YUV and PCM bytes, uses actual X11 physical button presses for play,
pause, seek, resume, EOS, replay and cancel, captures the native GTK
window, and compares displayed texels with the decoded image bytes.
The PCM data is decoded and verified; a virtual audio tick follows the
shared clock. There is **no physical audio output, A/V hardware sync or
live stream**, no general file selection, adaptive/remote playback,
codec fallback, encrypted media, or browser DOM integration. The clip
has bounded encoded bytes, packet count, dimensions, frames and PCM
sample count. At close the timer is removed and held native surfaces and
QuickJS runtime are destroyed.

See the exact CI run's report.json and raw artifacts for results, not
this design note. Heavy builds/test generation execute only in hosted CI.
