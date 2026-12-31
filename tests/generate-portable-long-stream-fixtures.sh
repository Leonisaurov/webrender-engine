#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir="${PORTABLE_LONG_FIXTURE_DIR:-public/target/media-test}"
mkdir -p "$dir"
# Synthetic, reproducible, non-music chirp and moving test pattern, 12 actual
# random-access fMP4 fragments. Same audio source/encoder for both renditions.
for pair in 'low 160:90' 'high 320:180'; do
  read -r rendition scale <<< "$pair"
  ffmpeg -hide_banner -loglevel error -y     -f lavfi -i 'testsrc2=size=160x90:rate=15:duration=12'     -f lavfi -i 'aevalsrc=0.10*sin(2*PI*(220*t+12*t*t)):s=44100:d=12'     -vf "scale=$scale" -c:v libx264 -profile:v baseline -level 3.0 -threads 1     -pix_fmt yuv420p -g 15 -keyint_min 15 -sc_threshold 0 -c:a aac     -movflags +frag_keyframe+empty_moov+default_base_moof "$dir/portable-long-$rendition.mp4"
done
