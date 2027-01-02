#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
bash tests/native-linux-media-lab.sh
old="$root/artifacts/linux-native-media-lab"
out="$root/artifacts/linux-browser-media-host"
mkdir -p "$out"
cp "$old"/{fixture.mp4,media-bundle.js,ref.yuv,ref.f32} "$out/"
node scripts/build-linux-engine.mjs "$out/aurora-engine.js"
# Source slices from exact generated trusted bundle for native exception correlation.
sed -n '44912,44936p;45060,45092p;57415,57435p' "$out/aurora-engine.js" > "$out/engine-source-trace.txt"
cat "$out/engine-source-trace.txt"
fixture_sha="$(sha256sum "$out/fixture.mp4"|cut -d' ' -f1)"
bundle_sha="$(sha256sum "$out/media-bundle.js"|cut -d' ' -f1)"
cmake -S linux/native -B "$out/build" -DCMAKE_BUILD_TYPE=Release \
  -DQUICKJS_NG_SOURCE_DIR="$QUICKJS_NG_SOURCE_DIR" \
  -DAURORA_SOURCE_SHA="$(git rev-parse HEAD)" -DAURORA_BUILD_MEDIA_HOST_TEST=ON \
  -DAURORA_MEDIA_FIXTURE_SHA="$fixture_sha" -DAURORA_MEDIA_BUNDLE_SHA="$bundle_sha"
cmake --build "$out/build" --target aurora-browser aurora-browser-media-test --parallel 2
cp "$out/build/aurora-browser-media-test" "$out/"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
"$out/aurora-browser-media-test" --version | grep "source=$GITHUB_SHA$"
cd "$out"
export GDK_BACKEND=x11 GDK_SCALE=1 GSK_RENDERER=cairo GTK_A11Y=none
export XDG_CONFIG_HOME="$out/config" XDG_DATA_HOME="$out/data"
if build/aurora-browser aurora-engine.js --media-fixture > compile-off.txt 2>&1; then exit 1; fi
grep -F 'Unknown option' compile-off.txt
if env -u AURORA_LINUX_MEDIA_LAB ./aurora-browser-media-test aurora-engine.js --media-fixture > default-off.txt 2>&1; then exit 1; fi
grep -F 'Explicit authenticated local media fixture required' default-off.txt
if AURORA_LINUX_MEDIA_LAB=1 ./aurora-browser-media-test aurora-engine.js https://example.invalid --media-fixture > remote-denied.txt 2>&1; then exit 1; fi
grep -F 'Explicit authenticated local media fixture required' remote-denied.txt
mkdir -p negative
cp fixture.mp4 media-bundle.js aurora-engine.js negative/
printf x >> negative/fixture.mp4
if (cd negative && AURORA_LINUX_MEDIA_LAB=1 xvfb-run -a ../aurora-browser-media-test aurora-engine.js --media-fixture) > altered-denied.txt 2>&1; then exit 1; fi
grep -F 'authenticated fixture or bundle digest mismatch' altered-denied.txt
test ! -e negative/audio-consumed.f32
AURORA_MEDIA_AUDIO_TEST_MODE=1 AURORA_MEDIA_BROWSER_TEST_MODE=1 timeout --foreground 60s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-media-lab.py"

# A second process with actual DOM <video>, no overlay pane; same binaries,
# decoded fixture and independent reference. Default/remote modes still refuse.
mkdir -p html-video
cp fixture.mp4 media-bundle.js ref.yuv ref.f32 html-video/
cd html-video
if env -u AURORA_LINUX_MEDIA_LAB ../aurora-browser-media-test ../aurora-engine.js --media-dom-fixture > default-denied.txt 2>&1; then exit 1; fi
grep -F 'Explicit authenticated local media fixture required' default-denied.txt
timeout --foreground 60s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-html-video.py"

# Fresh document and sink: physical media controls change mute/volume while
# playing, then restore full gain while paused. Verify independent reference.
cd "$out"
mkdir -p html-video-gain
cp fixture.mp4 media-bundle.js ref.yuv ref.f32 html-video-gain/
cd html-video-gain
AURORA_MEDIA_GAIN_TEST=1 timeout --foreground 60s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-html-video.py"

# Separate authenticated AAC-only local fixture; the same portable parser,
# clock, decoder and backend, with no native video frame allocation.
cd "$out"
mkdir -p html-audio
cp media-bundle.js html-audio/
ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'aevalsrc=0.08*sin(2*PI*(330*t+9*t*t)):s=44100' \
  -af 'atrim=end_sample=133120' -c:a aac -ac 1 -b:a 48k \
  -movflags +frag_keyframe+empty_moov+default_base_moof "$out/html-audio/fixture.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/html-audio/fixture.mp4" -map 0:a:0 -vn -acodec pcm_f32le -f f32le "$out/html-audio/ref.f32"
audio_sha="$(sha256sum "$out/html-audio/fixture.mp4"|cut -d' ' -f1)"
cmake -S "$root/linux/native" -B "$out/build" -DCMAKE_BUILD_TYPE=Release \
  -DQUICKJS_NG_SOURCE_DIR="$QUICKJS_NG_SOURCE_DIR" -DAURORA_SOURCE_SHA="$GITHUB_SHA" \
  -DAURORA_BUILD_MEDIA_HOST_TEST=ON -DAURORA_MEDIA_FIXTURE_SHA="$audio_sha" -DAURORA_MEDIA_BUNDLE_SHA="$bundle_sha"
cmake --build "$out/build" --target aurora-browser-media-test --parallel 2
cp "$out/build/aurora-browser-media-test" "$out/html-audio/"
cd "$out/html-audio"
if env -u AURORA_LINUX_MEDIA_LAB ./aurora-browser-media-test ../aurora-engine.js --media-audio-fixture > default-denied.txt 2>&1; then exit 1; fi
grep -F 'Explicit authenticated local media fixture required' default-denied.txt
if AURORA_LINUX_MEDIA_LAB=1 ./aurora-browser-media-test ../aurora-engine.js https://example.invalid --media-audio-fixture > remote-denied.txt 2>&1; then exit 1; fi
grep -F 'Explicit authenticated local media fixture required' remote-denied.txt
AURORA_MEDIA_AUDIO_ONLY=1 AURORA_MEDIA_GAIN_TEST=1 timeout --foreground 60s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-html-video.py"
