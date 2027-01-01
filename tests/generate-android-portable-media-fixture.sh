#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=android/runtime/smoke-test-app/assets/native-media
mkdir -p "$out"
# Original synthetic moving pattern and non-musical chirp, three fMP4 fragments.
ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'testsrc2=size=160x96:rate=15:duration=3' -f lavfi -i 'aevalsrc=0.08*sin(2*PI*(220*t+12*t*t)):s=44100:d=3' -c:v libx264 -profile:v baseline -level 3.0 -threads 1 -pix_fmt yuv420p -g 15 -keyint_min 15 -sc_threshold 0 -c:a aac -movflags +frag_keyframe+empty_moov+default_base_moof "$out/program.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/program.mp4" -an -pix_fmt yuv420p -fps_mode passthrough -f rawvideo "$out/video-reference.yuv"
ffmpeg -hide_banner -loglevel error -y -i "$out/program.mp4" -vn -acodec pcm_s16le -f s16le "$out/audio-reference.pcm"
ffprobe -v error -select_streams v:0 -show_frames -show_entries frame=best_effort_timestamp_time -of json "$out/program.mp4" > "$out/video-reference.json"
node --input-type=module -e 'import {build} from "esbuild"; await build({entryPoints:["tests/android-portable-media-bridge.ts"],bundle:true,format:"iife",platform:"neutral",target:"es2020",outfile:"android/runtime/smoke-test-app/assets/native-media/demux.js"});'
sha256sum "$out"/*
