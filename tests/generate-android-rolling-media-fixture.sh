#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=android/runtime/smoke-test-app/assets/native-media
mkdir -p "$out"
# Longer original, non-music and text-free moving fixture. Six actual 1s fMP4
# random-access fragments; the native rolling session admits them separately.
ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'testsrc2=size=160x96:rate=15:duration=6' -f lavfi -i 'aevalsrc=0.08*sin(2*PI*(220*t+12*t*t)):s=44100:d=6' -c:v libx264 -profile:v baseline -level 3.0 -threads 1 -pix_fmt yuv420p -g 15 -keyint_min 15 -sc_threshold 0 -c:a aac -movflags +frag_keyframe+empty_moov+default_base_moof "$out/rolling.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/rolling.mp4" -an -pix_fmt yuv420p -fps_mode passthrough -f rawvideo "$out/rolling-reference.yuv"
ffmpeg -hide_banner -loglevel error -y -i "$out/rolling.mp4" -vn -acodec pcm_s16le -f s16le "$out/rolling-reference.pcm"
ffprobe -v error -select_streams v:0 -show_frames -show_entries frame=best_effort_timestamp_time -of json "$out/rolling.mp4" > "$out/rolling-reference.json"
sha256sum "$out"/rolling*
