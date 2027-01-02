#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
# Preserve original decoder and clock regression independently of the packaged owner.
bash tests/native-linux-media-lab.sh
old="$root/artifacts/linux-native-media-lab"
out="$root/artifacts/linux-packaged-media"
mkdir -p "$out"
export AURORA_LINUX_OUT="$out" AURORA_LINUX_EMBED_BUNDLE=1 AURORA_LINUX_BUILD_JS1D_PILOT=1 AURORA_LINUX_BUILD_LUA_PILOT=1
AURORA_LINUX_NATIVE_MEDIA_BETA=1 bash scripts/build-linux-native.sh
"$out/aurora-browser" --version | tee "$out/browser-version.txt"
grep "source=$GITHUB_SHA$" "$out/browser-version.txt"
printf '%s\n' "$GITHUB_SHA" > "$out/SOURCE_SHA"
"$out/aurora-browser" --media-capability | grep -Fx 'AURORA-NATIVE-MEDIA-V1|contained-local-beta|END'
# Use current production archive builder without changing member set or version policy.
previous_args=()
if [ -n "${AURORA_PREVIOUS_PUBLIC_MANIFEST:-}" ]; then previous_args=(--previous-manifest "$AURORA_PREVIOUS_PUBLIC_MANIFEST"); fi
notes="${AURORA_LINUX_RELEASE_NOTES:-Isolated candidate: bounded native media beta (not published).}"
python3 scripts/prepare-linux-update.py "$out" "$out/distribution" "${previous_args[@]}" --notes "$notes"
python3 scripts/prepare-linux-update.py "$out" "$out/repeated" --previous-manifest "$out/distribution/update.json" --notes "$notes"
archive="$(find "$out/distribution" -maxdepth 1 -name '*.tar.gz' -print)"
cmp "$archive" "$out/repeated/$(basename "$archive")"
mkdir "$out/extracted";tar -xzf "$archive" -C "$out/extracted"
package="$(find "$out/extracted" -mindepth 1 -maxdepth 1 -type d)"
test -n "$package"
(cd "$package" && sha256sum -c SHA256SUMS && ./run.sh --version && test "$(find . -mindepth 1 -maxdepth 1 -printf '%f\n' | sort | paste -sd, -)" = 'README.txt,SHA256SUMS,SOURCE_SHA,aurora-browser,aurora-engine.js,run.sh')
! test -e "$package/media-bundle.js"
if "$package/run.sh" --experimental-media-spec nonexistent.json > "$out/legacy-spec-refusal.txt" 2>&1; then exit 1; fi
grep -Fx "Unknown option" "$out/legacy-spec-refusal.txt"
grep -F 'Experimental native media is disabled by default' "$package/README.txt"
# Actual package, not a lab executable. Only CI selects virtual sink; no old
# diagnostic environment, permission file or external media bundle used.
export GDK_BACKEND=x11 GDK_SCALE=1 GSK_RENDERER=cairo GTK_A11Y=none
unset AURORA_LINUX_MEDIA_LAB AURORA_LINUX_MEDIA_TEST_SINK || true
timeout --foreground 120s xvfb-run -a -s '-screen 0 1024x768x24' python3 tests/linux-ordinary-script-optin.py "$package/aurora-browser" "$package/aurora-engine.js" "$out/script-regression"
mkdir -p "$out/video-source" "$out/audio-source"
cp "$old"/{fixture.mp4,ref.yuv,ref.f32} "$out/video-source/"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'aevalsrc=0.07*sin(2*PI*(410*t+17*t*t)):s=44100' -af 'atrim=end_sample=122880' -c:a aac -ac 1 -b:a 48k -movflags +frag_keyframe+empty_moov+default_base_moof -frag_duration 850000 "$out/audio-source/fixture.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/audio-source/fixture.mp4" -map 0:a:0 -vn -acodec pcm_f32le -f f32le "$out/audio-source/ref.f32"
python3 tests/split-native-media-fixture.py "$out/video-source"
python3 tests/split-native-media-fixture.py "$out/audio-source"
export AURORA_MEDIA_PACKAGE="$package"
cd "$out"
for kind in video audio; do
  for mode in play close navigate disable default default-noenv wrong-document redirect corrupt cross-spec bad-manifest decoder-invalid system-alsa; do
    if [ "$kind" = audio ] && [[ "$mode" != play && "$mode" != disable && "$mode" != system-alsa ]]; then continue; fi
    if [ "$kind" = video ] && [ "$mode" = system-alsa ]; then continue; fi
    dir="$kind-$mode";mkdir "$dir"
    (cd "$dir" && timeout --foreground 45s xvfb-run -a -s '-screen 0 1024x768x24' python3 "$root/tests/native-linux-normal-media.py" "$out/$kind-source" "$kind" "$mode")
  done
done
