# Aurora portable media demo (isolated preview)

This standalone player is opt-in, not a change to the production browser's
MediaSource implementation. It plays the controlled synthetic moving pattern
and chirp (no third-party media) using the qualified manifest parser and
Aurora-owned fragmented MP4 demux, scheduling and playback clock. WebCodecs
decodes AVC/AAC, Canvas 2D displays video, and Web Audio outputs PCM.

Build from repository root (Node 24, dependencies installed, FFmpeg):

    bash tests/generate-portable-long-stream-fixtures.sh
    node scripts/build-portable-media-demo.mjs
    node scripts/serve.mjs --port 3000 --dir dist

Open /portable-media-demo/ on that local server. The standalone build is not
included in the ordinary production build or deployed automatically. Serve via
localhost or HTTPS for secure-context WebCodecs.

Choose HLS or DASH before playback. Select a quality or alternate renditions
in the controlled demo. Actual play/pause/resume, sparse seek, buffer/clock
display and stop/cancel are wired to the portable manifest player. Unsupported
capabilities or manifest/codec errors are explicit; there is no silent
MediaSource/HTMLMediaElement fallback. Early seeking refuses targets too close
to ambiguous declared boundaries until an exact index is discovered.

This is deliberately a muxed, unencrypted AVC/AAC-LC fMP4 VOD subset, not a
general replacement for live HLS/DASH, DRM, arbitrary public streams or native
platform decoding. Full-segment HTTP requests are same-origin only.
