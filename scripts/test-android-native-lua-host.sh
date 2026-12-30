#!/usr/bin/env bash
# Host qualification using the exact pinned Lua/QuickJS sources and budget patch.
# Usage: bash scripts/test-android-native-lua-host.sh <quickjs-dir> <lua-source-dir> <android-engine-bundle>
set -Eeuo pipefail
if [[ $# != 3 ]]; then echo 'Usage: test-android-native-lua-host.sh QUICKJS_DIR LUA_SOURCE_DIR ENGINE_BUNDLE' >&2; exit 2; fi
repo="$(cd "$(dirname "$0")/.." && pwd)"
quickjs="$(cd "$1" && pwd)"
lua="$(cd "$2" && pwd)"
bundle="$(realpath "$3")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cc="${CC:-cc}"
node "$repo/scripts/patch-lua-string-budget.mjs" "$lua/lstrlib.c" "$work/lstrlib-budget.c"
mapfile -t lua_sources < <(find "$lua" -maxdepth 1 -type f -name '*.c' ! -name lua.c ! -name luac.c ! -name ltests.c ! -name onelua.c ! -name lstrlib.c | sort)
sources=("${lua_sources[@]}" "$work/lstrlib-budget.c" "$quickjs/quickjs.c" "$quickjs/libregexp.c" "$quickjs/libunicode.c" "$quickjs/dtoa.c" "$repo/android/runtime/native/lua_host.c")
for source in "${sources[@]}"; do
  "$cc" -std=gnu11 -D_GNU_SOURCE -DLUA_COMPAT_5_3 -DAURORA_NATIVE_LUA_TEST=1 -O0 -I"$lua" -I"$quickjs" -I"$repo/src/engine/lua/wasm" \
    -c "$source" -o "$work/$(basename "$source").o"
done
ar rcs "$work/libnative-lua-smoke.a" "$work"/*.o
for test in lua-native-host-smoke lua-native-engine-smoke; do
  "$cc" -std=gnu11 -DAURORA_NATIVE_LUA_TEST=1 -I"$quickjs" "$repo/scripts/$test.c" "$work/libnative-lua-smoke.a" \
    -lm -lpthread -ldl -o "$work/$test"
done
"$work/lua-native-host-smoke"
"$work/lua-native-engine-smoke" "$bundle"
