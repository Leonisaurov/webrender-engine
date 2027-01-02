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

## Isolated ALSA file/null test device

The optional CMake flag `AURORA_MEDIA_TEST_AUDIO=ON` and explicit
runtime `AURORA_LINUX_MEDIA_AUDIO_TEST=1`, **in addition to** the
existing lab admission, exercise a native ALSA device API with an
embedded file PCM / null slave configuration. No ambient default
device or user ALSA config is used. The default compilation refuses
the optional runtime flag. Authenticated fixture admission precedes
opening the device. Exact negotiated format is F32_LE mono 44100 Hz;
the PCM decoder retains only the existing finite bounded window.
The shared portable clock paces which decoded sample ranges are
submitted; accepted frame counts, ALSA delay/availability, and
monotonic host timestamps are captured. Pause submits no additional
frames; seek changes the sample cursor and replay begins at zero.
The ALSA file PCM itself records the actual accepted audio bytes,
which CI independently compares to the corresponding slices of the
FFmpeg reference. The finite window and local device are drained and
closed on cancellation. The original compile-off GTK and visual
tests also run unchanged, before the opt-in variant.

This is actual native ALSA API/device-layer consumption and recorded
PCM, **not a hardware device, physical audio output, measured
hardware audio latency or A/V hardware-clock synchronization**.
The null slave consumes immediately; the portable monotonic clock
still supplies pacing. No browser, released package or external
media support is enabled.

## Browser-native host adapter, not an HTML MediaElement

The L18 diagnostic branch adds a separate compile-off-by-default
`aurora-browser-media-test` target. Only explicit `--media-fixture`
plus the existing runtime gate can attach the same bounded lab to a
native GTK overlay inside the real browser tab. No URL is accepted
in fixture mode; normal navigation and update controls are blocked.
The overlay is a native host adapter, not a claim of HTML video
layout or WebIDL/MediaElement integration. The same decoder and
clock translation unit is reused, not duplicated. Closing the pane
does not close the browser, and leaving the tab pauses the clip.
Closing the tab/browser or attempting navigation releases the owner.
The test uses actual X11 browser widget pixels and native controls,
checks ALSA file/null output against the independent reference,
and then confirms new tab creation/closure in the same live browser.
The normal browser target remains unchanged when the opt-in is off.
No remote media, hardware audio output, or browser release support.

## Actual shared MediaController HTML video qualification

A second diagnostic-only `--media-dom-fixture` mode builds the fixed HTML
video document internally without HTTP transport. Its real shared MediaSession
uses the Linux fixture MediaBackendFactory installed in the native engine
entry and delegates load, play, pause, seek, clock, and cleanup to the same
worker-owned finite media core. The decoded frame is exposed only as a private
native image ID in the existing recorder/Cairo replay path. All remote requests
are refused in the fixture; ordinary targets have no native media hook.
This is a single authenticated local AVC/AAC clip and fixed DOM; volume, mute,
rate change, general media sources, live/remote streams and hardware audio
remain outside this gate. Native audio still uses the file/null virtual PCM.

## Actual HTML video volume and mute control qualification

The worker-owned device adapter applies bounded gain only to the samples being
submitted, retaining the original decoded reference. Each control change first
accounts for samples due under the old gain, and paused changes submit nothing.
Physical shared HTML controls exercise mute, half gain and full gain restoration,
including real volumechange DOM events. CI reconstructs exact mixed PCM from
independent FFmpeg PCM slices and native gain/write receipts. This does not
qualify audio-only HTML, physical hardware audio, playback rate, arbitrary input
or remote streaming; compile/runtime opt-in and authenticated fixture remain.

## Actual HTML audio-only local fixture

The explicit audio fixture target uses a separately authenticated generated
AAC-only file and the same parser, playback clock, decoder and device mixer.
The parser accepts one AAC plus optional AVC; native admission checks exact
expected track count. The shared MediaController handles the actual HTML audio
element with no video allocation or display-list image. Native controls and
sample bounds are tested as for video, including mute, half gain, paused
full gain, seek, EOS, replay, DOM events and tab teardown. The test additionally
requires empty decoded video buffers and real GTK controls matching native
Cairo output. No general media source or hardware audio support is claimed.

## Bounded HTTP transfer milestone

Explicit `--media-http-fixture` uses a built-in local-origin HTML document and
one fixed loopback media URL. The existing Linux native bounded, cancellable
HTTP transport performs a same-origin GET and redirect, then the existing
finite fixture decoder accepts only compiled SHA-256 bytes. The source clip
is absent from the browser working directory. Tampered bytes and cross-origin
redirects are refused before opening codec/device ownership. This is a finite
whole-file transfer, not incremental streaming or Range support. The existing
portable incremental player currently depends on WebCodecs/AudioContext, so
native replacement adapters are not qualified by this gate.
