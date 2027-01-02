#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
bash tests/native-linux-media-lab.sh
old="$root/artifacts/linux-native-media-lab"
out="$root/artifacts/linux-normal-media"
mkdir -p "$out"
export AURORA_LINUX_OUT="$out" AURORA_LINUX_EMBED_BUNDLE=1 AURORA_LINUX_BUILD_JS1D_PILOT=1 AURORA_LINUX_BUILD_LUA_PILOT=1
# The default build must not recognize the media permission option.
AURORA_LINUX_NATIVE_MEDIA_QUALIFICATION=0 bash scripts/build-linux-native.sh
if "$out/aurora-browser" "$out/aurora-engine.js" --experimental-media-spec nonexistent.json > "$out/compile-off.txt" 2>&1; then exit 1; fi
grep -F 'Unknown option' "$out/compile-off.txt"
AURORA_LINUX_NATIVE_MEDIA_QUALIFICATION=1 bash scripts/build-linux-native.sh
"$out/aurora-browser" --version | grep "source=$GITHUB_SHA$"
# Reuse the authenticated native decoder fixture and independently generated
# AAC-only source, but load real ordinary HTML over native HTTP in both.
mkdir -p "$out/video-source" "$out/audio-source"
cp "$old"/{fixture.mp4,ref.yuv,ref.f32} "$out/video-source/"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'aevalsrc=0.07*sin(2*PI*(410*t+17*t*t)):s=44100' \
  -af 'atrim=end_sample=122880' -c:a aac -ac 1 -b:a 48k \
  -movflags +frag_keyframe+empty_moov+default_base_moof -frag_duration 850000 "$out/audio-source/fixture.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/audio-source/fixture.mp4" -map 0:a:0 -vn -acodec pcm_f32le -f f32le "$out/audio-source/ref.f32"
python3 tests/split-native-media-fixture.py "$out/video-source"
python3 tests/split-native-media-fixture.py "$out/audio-source"
export GDK_BACKEND=x11 GDK_SCALE=1 GSK_RENDERER=cairo GTK_A11Y=none
# Same normal binary with no media approval must continue to run the existing
# independent, per-document JS/Lua consent and revocation gate.
timeout --foreground 120s xvfb-run -a -s '-screen 0 1024x768x24' python3 tests/linux-ordinary-script-optin.py "$out/aurora-browser" "$out/aurora-engine.js" "$out/script-regression"
cd "$out"
for kind in video audio; do
  for mode in play close navigate default wrong-document wrong-source redirect corrupt cross-spec; do
    # Redundant network refusal cases are shared with the video path.
    if [ "$kind" = audio ] && [[ "$mode" != play && "$mode" != close ]]; then continue; fi
    dir="$kind-$mode";mkdir "$dir";cp media-bundle.js "$dir/"
    (cd "$dir" && timeout --foreground 45s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-normal-media.py" "$out/$kind-source" "$kind" "$mode")
  done
done

# Second independent path: explicit in-app media enable on normal static pages.
export AURORA_MEDIA_UI_TEST=1
for kind in video audio; do
  for mode in play close navigate disable default wrong-document redirect corrupt cross-spec bad-manifest; do
    if [ "$kind" = audio ] && [[ "$mode" != play && "$mode" != disable ]]; then continue; fi
    dir="ui-$kind-$mode";mkdir "$dir";cp media-bundle.js "$dir/"
    (cd "$dir" && timeout --foreground 45s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-normal-media.py" "$out/$kind-source" "$kind" "$mode")
  done
done
