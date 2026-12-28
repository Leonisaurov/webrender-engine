#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir=public/target/media-test
mkdir -p "$dir"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=red:s=160x90:r=15:d=1 -f lavfi -i color=c=lime:s=160x90:r=15:d=1 -f lavfi -i color=c=blue:s=160x90:r=15:d=1 -f lavfi -i sine=frequency=440:duration=3 -filter_complex '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]' -map '[v]' -map 3:a -c:v libvpx -threads 1 -c:a libvorbis "$dir/clip.webm"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=440:duration=3 -c:a pcm_s16le "$dir/tone.wav"
ffmpeg -hide_banner -loglevel error -y -i "$dir/clip.webm" -c:v libx264 -threads 1 -pix_fmt yuv420p -c:a aac "$dir/clip.mp4"
# Actual fragmented ISO BMFF for MSE; split into init + moof/mdat units.
ffmpeg -hide_banner -loglevel error -y -i "$dir/clip.webm" -c:v libx264 -profile:v baseline -level 3.0 -threads 1 -pix_fmt yuv420p -g 15 -keyint_min 15 -sc_threshold 0 -c:a aac -movflags +frag_keyframe+empty_moov+default_base_moof "$dir/fragmented.mp4"
node tests/pack-media-segments.mjs
ffmpeg -hide_banner -loglevel error -y -i "$dir/clip.webm" -vf scale=320:180 -c:v libx264 -profile:v baseline -level 3.0 -threads 1 -pix_fmt yuv420p -g 15 -keyint_min 15 -sc_threshold 0 -c:a aac -movflags +frag_keyframe+empty_moov+default_base_moof "$dir/fragmented-high.mp4"
node tests/pack-adaptive-fixtures.mjs
node tests/pack-transport-fixtures.mjs
