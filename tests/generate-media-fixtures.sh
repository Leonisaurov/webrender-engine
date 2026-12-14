#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir=public/target/media-test
mkdir -p "$dir"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=red:s=160x90:r=15:d=1 -f lavfi -i color=c=lime:s=160x90:r=15:d=1 -f lavfi -i color=c=blue:s=160x90:r=15:d=1 -f lavfi -i sine=frequency=440:duration=3 -filter_complex '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]' -map '[v]' -map 3:a -c:v libvpx -threads 1 -c:a libvorbis "$dir/clip.webm"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=440:duration=3 -c:a pcm_s16le "$dir/tone.wav"
ffmpeg -hide_banner -loglevel error -y -i "$dir/clip.webm" -c:v libx264 -threads 1 -pix_fmt yuv420p -c:a aac "$dir/clip.mp4"
