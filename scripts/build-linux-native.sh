#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source_dir="${QUICKJS_NG_SOURCE_DIR:?set pinned QuickJS-NG checkout}"
test "$(git -C "$source_dir" rev-parse HEAD)" = 6ec23107805f2bec02cd06d70eceee037c6095b9
out="${AURORA_LINUX_OUT:-$PWD/artifacts/aurora-linux}"
mkdir -p "$out"
node scripts/build-linux-engine.mjs "$out/aurora-engine.js"
source_sha="$(git rev-parse HEAD)"
if ! git diff --quiet || ! git diff --cached --quiet; then source_sha=unversioned; fi
test_update=OFF
targets=(aurora-linux aurora-browser)
if [ "${AURORA_LINUX_UPDATE_TEST:-0}" = 1 ]; then test_update=ON;targets+=(aurora-browser-update-test aurora-browser-update-test-next);fi
embedded=()
if [ "${AURORA_LINUX_EMBED_BUNDLE:-0}" = 1 ]; then embedded+=(-DAURORA_EMBEDDED_ENGINE="$out/aurora-engine.js"); else embedded+=(-DAURORA_EMBEDDED_ENGINE=); fi
pilot=OFF
script_auto=OFF
if [ "${AURORA_LINUX_SCRIPT_TEST_AUTO_BUILD:-0}" = 1 ]; then script_auto=ON; fi
if [ "${AURORA_LINUX_BUILD_JS1D_PILOT:-0}" = 1 ]; then pilot=ON; fi
lua_pilot_args=(-DAURORA_ENABLE_LUA_PILOT=OFF)
if [ "${AURORA_LINUX_BUILD_LUA_PILOT:-0}" = 1 ]; then
  lua_pilot_args=(-DAURORA_ENABLE_LUA_PILOT=ON "-DLUA_SOURCE_DIR=${LUA_SOURCE_DIR:?set verified Lua source directory}" "-DLUA_PATCHED_STRING_SOURCE=${LUA_PATCHED_STRING_SOURCE:?set patched string source}")
fi
media_args=(-DAURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT=OFF -DAURORA_MEDIA_PACKAGED=OFF)
if [ "${AURORA_LINUX_NATIVE_MEDIA_QUALIFICATION:-0}" = 1 ] || [ "${AURORA_LINUX_NATIVE_MEDIA_BETA:-0}" = 1 ]; then
  node_modules/.bin/esbuild linux/native/media-lab/entry.ts --bundle --format=iife --platform=neutral --target=es2020 --outfile="$out/media-bundle.js"
  media_sha="$(sha256sum "$out/media-bundle.js" | cut -d' ' -f1)"
  media_args=(-DAURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT=ON -DAURORA_MEDIA_PACKAGED=OFF "-DAURORA_MEDIA_BUNDLE_SHA=$media_sha")
  if [ "${AURORA_LINUX_NATIVE_MEDIA_BETA:-0}" = 1 ]; then
    node -e 'const fs=require("fs"),b=fs.readFileSync(process.argv[1]);if(!b.length||b.length>1048576)process.exit(2);fs.writeFileSync(process.argv[2],"static const unsigned char aurora_media_bundle[]={"+Array.from(b).join(",")+"};\n")' "$out/media-bundle.js" "$out/embedded_media.h"
    media_args+=(-DAURORA_MEDIA_PACKAGED=ON "-DAURORA_EMBEDDED_MEDIA_HEADER=$out/embedded_media.h")
  fi
fi
cmake -S linux/native -B "$out/build" "${media_args[@]}" "${embedded[@]}" -DCMAKE_BUILD_TYPE=Release -DQUICKJS_NG_SOURCE_DIR="$source_dir" -DAURORA_SOURCE_SHA="$source_sha" -DAURORA_BUILD_UPDATE_TEST="$test_update" "${lua_pilot_args[@]}" -DAURORA_ENABLE_JS1D_PILOT="$pilot" -DAURORA_SCRIPT_AUTOMATED_QUALIFICATION="$script_auto"
cmake --build "$out/build" --target "${targets[@]}" --parallel 2
cp "$out/build/aurora-linux" "$out/aurora-linux"
cp "$out/build/aurora-browser" "$out/aurora-browser"
if [ "$test_update" = ON ]; then cp "$out/build/aurora-browser-update-test" "$out/aurora-browser-update-test";cp "$out/build/aurora-browser-update-test-next" "$out/aurora-browser-update-test-next";fi
cd "$out"
sha256sum aurora-linux aurora-browser aurora-engine.js > SHA256SUMS
if [ "${AURORA_LINUX_NATIVE_MEDIA_QUALIFICATION:-0}" = 1 ]; then sha256sum media-bundle.js >> SHA256SUMS; fi
