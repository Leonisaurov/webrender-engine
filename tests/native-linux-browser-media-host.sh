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

# Bounded actual HTTP transport: browser process cannot read the source clip
# from its working directory. The existing native transport follows one fixed
# same-origin redirect, then the decoder admits only the authenticated bytes.
cd "$out"
mkdir -p http-server html-http
cp fixture.mp4 http-server/
echo success >http-server/mode
python3 "$root/tests/linux-media-http-fixture.py" "$out/http-server" >http-server/server.log 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
for i in $(seq 1 100); do grep -q SERVER_READY http-server/server.log && break; sleep .05; done
grep -q SERVER_READY http-server/server.log
cp media-bundle.js ref.yuv ref.f32 html-http/
cd html-http
test ! -e fixture.mp4
if env -u AURORA_LINUX_MEDIA_LAB ../aurora-browser-media-test ../aurora-engine.js --media-http-fixture > default-denied.txt 2>&1; then exit 1; fi
grep -F 'Explicit authenticated local media fixture required' default-denied.txt
AURORA_MEDIA_HTTP_TEST=1 AURORA_MEDIA_GAIN_TEST=1 timeout --foreground 60s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-html-video.py"
for mode in corrupt cross; do
    echo "$mode" > "$out/http-server/mode"
    mkdir "$mode";cp media-bundle.js "$mode/"
    (cd "$mode" && timeout --foreground 30s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/linux-media-http-negative.py")
done
python3 - "$out/http-server/server.log" <<'PY'
from pathlib import Path
import sys,re
s=Path(sys.argv[1]).read_text()
assert re.findall(r"REQUEST mode=(\w+) path=(\S+) range=(\S+)",s)==[
 ("success","/fixture.mp4","none"),("success","/finite-fragmented.mp4","none"),
 ("corrupt","/fixture.mp4","none"),("corrupt","/finite-fragmented.mp4","none"),
 ("cross","/fixture.mp4","none")],s
print(s)
PY

# Actual incremental decoder feed: separately authenticated init/fragments.
cd "$out"
python3 "$root/tests/split-native-media-fixture.py" "$out/http-server"
manifest_sha="$(sha256sum "$out/http-server/fragment-manifest.json"|cut -d' ' -f1)"
part_requests="$(python3 -c 'import json,sys;print(len(json.load(open(sys.argv[1])))+1)' "$out/http-server/fragment-manifest.json")"
cmake -S "$root/linux/native" -B "$out/build" -DCMAKE_BUILD_TYPE=Release \
  -DQUICKJS_NG_SOURCE_DIR="$QUICKJS_NG_SOURCE_DIR" -DAURORA_SOURCE_SHA="$GITHUB_SHA" \
  -DAURORA_BUILD_MEDIA_HOST_TEST=ON -DAURORA_MEDIA_FIXTURE_SHA="$manifest_sha" -DAURORA_MEDIA_BUNDLE_SHA="$bundle_sha"
cmake --build "$out/build" --target aurora-browser-media-test --parallel 2
mkdir -p html-fragments/positive html-fragments/negative
cp "$out/build/aurora-browser-media-test" html-fragments/
cp aurora-engine.js html-fragments/
cp media-bundle.js ref.yuv ref.f32 html-fragments/positive/
cp media-bundle.js html-fragments/negative/
echo fragment-success > "$out/http-server/mode"
(cd html-fragments/positive && AURORA_MEDIA_FRAGMENT_TEST=1 AURORA_MEDIA_FRAGMENT_REQUESTS="$part_requests" timeout --foreground 60s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-html-video.py")
echo fragment-corrupt > "$out/http-server/mode"
(cd html-fragments/negative && AURORA_MEDIA_FRAGMENT_TEST=1 timeout --foreground 30s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/linux-media-http-negative.py")
cat "$out/http-server/server.log"

# Progressive phase is a distinct opt-in on the same authenticated fixture.
# The original finite/default/redirect/audio gain/corruption gates above remain.
cd "$out"
for check in play close navigate corrupt; do
    mkdir -p "html-fragments/progressive-$check"
    cp media-bundle.js ref.yuv ref.f32 "html-fragments/progressive-$check/"
    if [ "$check" = corrupt ]; then echo fragment-progressive-corrupt > "$out/http-server/mode"; else echo fragment-progressive > "$out/http-server/mode"; fi
    (cd "html-fragments/progressive-$check" && AURORA_PROGRESSIVE_CASE="$check" timeout --foreground 45s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-progressive-media.py")
    # A cancelled server handler may still wait before noticing the disconnected
    # client. Let that independent local handler finish before the next case.
    sleep 4
done
cat "$out/http-server/server.log"

# Distinct progressive audio-only admission using an independently authenticated
# clip with no video track. The same decoder/clock/PCM and native HTML controls
# must support actual pause+buffered seek+resume before the final fragment.
cd "$out"
kill "$server_pid"; wait "$server_pid" || true
mkdir -p audio-http-server html-audio-fragments
ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'aevalsrc=0.07*sin(2*PI*(410*t+17*t*t)):s=44100' \
  -af 'atrim=end_sample=122880' -c:a aac -ac 1 -b:a 48k \
  -movflags +frag_keyframe+empty_moov+default_base_moof -frag_duration 850000 "$out/audio-http-server/fixture.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/audio-http-server/fixture.mp4" -map 0:a:0 -vn -acodec pcm_f32le -f f32le "$out/html-audio-fragments/ref.f32"
python3 "$root/tests/split-native-media-fixture.py" "$out/audio-http-server"
audio_manifest_sha="$(sha256sum "$out/audio-http-server/fragment-manifest.json"|cut -d' ' -f1)"
cmake -S "$root/linux/native" -B "$out/build" -DCMAKE_BUILD_TYPE=Release \
  -DQUICKJS_NG_SOURCE_DIR="$QUICKJS_NG_SOURCE_DIR" -DAURORA_SOURCE_SHA="$GITHUB_SHA" \
  -DAURORA_BUILD_MEDIA_HOST_TEST=ON -DAURORA_MEDIA_FIXTURE_SHA="$audio_manifest_sha" -DAURORA_MEDIA_BUNDLE_SHA="$bundle_sha"
cmake --build "$out/build" --target aurora-browser-media-test --parallel 2
cp "$out/build/aurora-browser-media-test" aurora-engine.js html-audio-fragments/
echo fragment-progressive-audio > "$out/audio-http-server/mode"
python3 "$root/tests/linux-media-http-fixture.py" "$out/audio-http-server" >audio-http-server/server.log 2>&1 &
server_pid=$!
for i in $(seq 1 100); do grep -q SERVER_READY audio-http-server/server.log && break; sleep .05; done
grep -q SERVER_READY audio-http-server/server.log
for check in play close; do
    mkdir -p "html-audio-fragments/$check"
    cp media-bundle.js html-audio-fragments/ref.f32 "html-audio-fragments/$check/"
    if (cd "html-audio-fragments/$check" && env -u AURORA_LINUX_MEDIA_LAB ../aurora-browser-media-test ../aurora-engine.js --media-progressive-audio-fixture) > "html-audio-fragments/$check/default-off.txt" 2>&1; then exit 1; fi
    grep -F 'Explicit authenticated local media fixture required' "html-audio-fragments/$check/default-off.txt"
    (cd "html-audio-fragments/$check" && AURORA_AUDIO_PROGRESSIVE_CASE="$check" timeout --foreground 45s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-progressive-audio.py")
    sleep 4
done
cat "$out/audio-http-server/server.log"
