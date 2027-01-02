#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
out="$root/artifacts/linux-native-media-lab"
mkdir -p "$out"
# Original animation and one non-musical swept signal. Integer AAC source
# length (130 blocks) avoids a fractional last compressed-audio packet.
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i 'testsrc2=size=96x64:rate=10:duration=3' \
  -f lavfi -i 'aevalsrc=0.08*sin(2*PI*(220*t+12*t*t)):s=44100' \
  -af 'atrim=end_sample=133120' \
  -c:v libx264 -profile:v baseline -pix_fmt yuv420p -g 10 -keyint_min 10 \
  -sc_threshold 0 -bf 0 -threads 1 -c:a aac -ac 1 -b:a 48k \
  -movflags +frag_keyframe+empty_moov+default_base_moof \
  "$out/fixture.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/fixture.mp4" -map 0:v:0 -an -fps_mode passthrough -pix_fmt yuv420p -f rawvideo "$out/ref.yuv"
ffmpeg -hide_banner -loglevel error -y -i "$out/fixture.mp4" -map 0:a:0 -vn -acodec pcm_f32le -f f32le "$out/ref.f32"
ffprobe -v error -show_streams -show_packets -show_format -print_format json "$out/fixture.mp4" > "$out/ffprobe.json"
# Type-independent, source-matched bundle. No code from the media file.
node_modules/.bin/esbuild linux/native/media-lab/entry.ts --bundle --format=iife --platform=neutral --target=es2020 --outfile="$out/media-bundle.js"
fixture_sha="$(sha256sum "$out/fixture.mp4" | cut -d' ' -f1)"
bundle_sha="$(sha256sum "$out/media-bundle.js" | cut -d' ' -f1)"
test "$(git -C "$QUICKJS_NG_SOURCE_DIR" rev-parse HEAD)" = 6ec23107805f2bec02cd06d70eceee037c6095b9
cmake -S linux/native/media-lab -B "$out/build" -DCMAKE_BUILD_TYPE=Release \
  -DQUICKJS_NG_SOURCE_DIR="$QUICKJS_NG_SOURCE_DIR" \
  -DAURORA_MEDIA_FIXTURE_SHA="$fixture_sha" -DAURORA_MEDIA_BUNDLE_SHA="$bundle_sha" -DAURORA_MEDIA_TEST_AUDIO=OFF
cmake --build "$out/build" --target aurora-native-media-lab --parallel 2
export GDK_BACKEND=x11 GDK_SCALE=1 GSK_RENDERER=cairo GTK_A11Y=none
cd "$out"
# Disabled or altered local content must fail before GTK/decoders run.
if env -u AURORA_LINUX_MEDIA_LAB ./build/aurora-native-media-lab > default-denied.txt 2>&1; then echo 'unexpected default admission'; exit 1; fi
grep -F 'explicit local media lab disabled' default-denied.txt
mkdir -p negative
cp fixture.mp4 negative/fixture.mp4
printf x >> negative/fixture.mp4
if (cd negative && AURORA_LINUX_MEDIA_LAB=1 ../build/aurora-native-media-lab) > altered-denied.txt 2>&1; then echo 'unexpected changed fixture admission'; exit 1; fi
grep -F 'authenticated fixture or bundle digest mismatch' altered-denied.txt
timeout --foreground 45s xvfb-run -a -s '-screen 0 800x600x24' python3 "$root/tests/native-linux-media-lab.py"

# The existing lab remains a compile-off default and must reject attempts
# to request the test-only device. Then explicitly build just the opt-in
# adapter, reusing the same authenticated clip/bundle and decoder.
if AURORA_LINUX_MEDIA_LAB=1 AURORA_LINUX_MEDIA_AUDIO_TEST=1 ./build/aurora-native-media-lab > audio-compile-off-denied.txt 2>&1; then echo 'unexpected compile-off audio admission'; exit 1; fi
grep -F 'ALSA test PCM not compiled' audio-compile-off-denied.txt
test ! -e audio-consumed.f32
cmake -S "$root/linux/native/media-lab" -B "$out/build" -DAURORA_MEDIA_TEST_AUDIO=ON
cmake --build "$out/build" --target aurora-native-media-lab --parallel 2
mkdir -p "$out/audio-device/build" "$out/audio-device/negative"
cp fixture.mp4 media-bundle.js ref.yuv ref.f32 "$out/audio-device/"
cp build/aurora-native-media-lab "$out/audio-device/build/"
cd "$out/audio-device"
if env -u AURORA_LINUX_MEDIA_LAB AURORA_LINUX_MEDIA_AUDIO_TEST=1 ./build/aurora-native-media-lab > audio-default-denied.txt 2>&1; then echo 'unexpected audio default admission'; exit 1; fi
grep -F 'explicit local media lab disabled' audio-default-denied.txt
cp fixture.mp4 negative/fixture.mp4
printf x >> negative/fixture.mp4
if (cd negative && AURORA_LINUX_MEDIA_LAB=1 AURORA_LINUX_MEDIA_AUDIO_TEST=1 ../build/aurora-native-media-lab) > audio-altered-denied.txt 2>&1; then echo 'unexpected changed fixture audio admission'; exit 1; fi
grep -F 'authenticated fixture or bundle digest mismatch' audio-altered-denied.txt
test ! -e audio-consumed.f32
test ! -e negative/audio-consumed.f32
AURORA_MEDIA_AUDIO_TEST_MODE=1 timeout --foreground 45s xvfb-run -a -s '-screen 0 800x600x24' python3 "$root/tests/native-linux-media-lab.py"
