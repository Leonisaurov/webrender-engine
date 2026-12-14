#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
LUA_VERSION="5.4.9"
LUA_URL="https://www.lua.org/ftp/lua-${LUA_VERSION}.tar.gz"
LUA_SHA256="2335b6c582a52654f94612bf10d2f4672805d05329aa6568b1d8cd9e5c6fb8e6"

EMCC="${EMCC:-emcc}"
NODE="${NODE:-node}"
OUT_DIR="${OUT_DIR:-${TMPDIR:-/tmp}/aurora-lua-${LUA_VERSION}-wasm}"
RUNTIME_OUT_DIR="${RUNTIME_OUT_DIR:-$REPO_ROOT/public/lua-wasm}"
TEMP_DIR=""

cleanup() {
  if [[ -n "$TEMP_DIR" ]]; then
    rm -rf -- "$TEMP_DIR"
  fi
}
trap cleanup EXIT

fail() {
  printf 'build-lua-wasm: %s\n' "$*" >&2
  exit 1
}

if ! command -v "$EMCC" >/dev/null 2>&1; then
  fail "Emscripten compiler '$EMCC' not found; activate a pinned emsdk before building."
fi

LUA_SRC="${LUA_SRC:-}"
if [[ -z "$LUA_SRC" ]]; then
  for candidate in \
    "$REPO_ROOT/../../work/lua-${LUA_VERSION}/src" \
    "/workspace/work/lua-${LUA_VERSION}/src"; do
    if [[ -f "$candidate/lua.h" ]]; then
      LUA_SRC="$candidate"
      break
    fi
  done
fi

if [[ -n "$LUA_SRC" && -f "$LUA_SRC/src/lua.h" ]]; then
  LUA_SRC="$LUA_SRC/src"
fi

if [[ -z "$LUA_SRC" || ! -f "$LUA_SRC/lua.h" ]]; then
  if ! command -v curl >/dev/null 2>&1 || ! command -v sha256sum >/dev/null 2>&1; then
    fail "Lua source not found; set LUA_SRC or provide curl and sha256sum to fetch the pinned source."
  fi
  TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurora-lua-${LUA_VERSION}.XXXXXX")"
  archive="$TEMP_DIR/lua-${LUA_VERSION}.tar.gz"
  curl --fail --location --silent --show-error "$LUA_URL" --output "$archive"
  printf '%s  %s\n' "$LUA_SHA256" "$archive" | sha256sum --check --status \
    || fail "official Lua ${LUA_VERSION} tarball checksum mismatch"
  tar -xzf "$archive" -C "$TEMP_DIR"
  LUA_SRC="$TEMP_DIR/lua-${LUA_VERSION}/src"
fi

if ! grep -Eq '^#define[[:space:]]+LUA_VERSION_RELEASE[[:space:]]+"9"' "$LUA_SRC/lua.h"; then
  fail "expected official Lua ${LUA_VERSION} source at '$LUA_SRC'"
fi

mkdir -p "$OUT_DIR"
mapfile -t LUA_C_SOURCES < <(
  find "$LUA_SRC" -maxdepth 1 -type f -name '*.c' \
    ! -name 'lua.c' ! -name 'luac.c' ! -name 'ltests.c' ! -name 'onelua.c' \
    -print | sort
)
if [[ ${#LUA_C_SOURCES[@]} -eq 0 ]]; then
  fail "no Lua C sources found in '$LUA_SRC'"
fi

if [[ -z "$TEMP_DIR" ]]; then
  TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurora-lua-${LUA_VERSION}-patched.XXXXXX")"
fi
PATCHED_LSTRLIB="$TEMP_DIR/lstrlib.c"
"$NODE" "$SCRIPT_DIR/patch-lua-string-budget.mjs" "$LUA_SRC/lstrlib.c" "$PATCHED_LSTRLIB"
PATCHED_SOURCE=0
for source_index in "${!LUA_C_SOURCES[@]}"; do
  if [[ "${LUA_C_SOURCES[$source_index]}" == "$LUA_SRC/lstrlib.c" ]]; then
    LUA_C_SOURCES[$source_index]="$PATCHED_LSTRLIB"
    PATCHED_SOURCE=1
    break
  fi
done
if [[ "$PATCHED_SOURCE" != 1 ]]; then
  fail "could not substitute budgeted Lua string library source"
fi

printf 'Building official Lua %s from %s\n' "$LUA_VERSION" "$LUA_SRC"
"$EMCC" \
  -O2 \
  -DLUA_COMPAT_5_3 \
  -I"$REPO_ROOT/src/engine/lua/wasm" \
  -I"$LUA_SRC" \
  "$SCRIPT_DIR/lua-wasm-smoke.c" \
  "${LUA_C_SOURCES[@]}" \
  -o "$OUT_DIR/lua-wasm-smoke.js" \
  -s WASM=1 \
  -s WASM_BIGINT=1 \
  -s MODULARIZE=1 \
  -s EXPORT_ES6=1 \
  -s EXPORT_NAME=createLuaWasmSmokeModule \
  -s ENVIRONMENT=web,worker,node \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=16777216 \
  -s MAXIMUM_MEMORY=134217728 \
  -s STACK_SIZE=1048576 \
  -s EXPORTED_FUNCTIONS='["_main","_lua_wasm_smoke","_luaL_newstate","_lua_newstate","_lua_close","_luaL_loadbufferx","_lua_pcallk","_lua_sethook","_luaL_requiref","_luaopen_base","_luaopen_table","_luaopen_string","_luaopen_math","_luaopen_utf8","_luaopen_coroutine"]'

if ! command -v "$NODE" >/dev/null 2>&1; then
  fail "Lua Wasm built, but Node '$NODE' is required to run the exported API smoke test."
fi
"$NODE" "$REPO_ROOT/tests/lua-wasm-smoke.mjs" "$OUT_DIR/lua-wasm-smoke.js"

mkdir -p "$RUNTIME_OUT_DIR"
printf 'Building Aurora Lua adapter %s into %s\n' "$LUA_VERSION" "$RUNTIME_OUT_DIR"
"$EMCC" \
  -O2 \
  -DLUA_COMPAT_5_3 \
  -I"$REPO_ROOT/src/engine/lua/wasm" \
  -I"$LUA_SRC" \
  "$REPO_ROOT/src/engine/lua/wasm/aurora_lua.c" \
  "${LUA_C_SOURCES[@]}" \
  --no-entry \
  -o "$RUNTIME_OUT_DIR/aurora-lua.js" \
  -s WASM=1 \
  -s WASM_BIGINT=1 \
  -s MODULARIZE=1 \
  -s EXPORT_ES6=1 \
  -s EXPORT_NAME=createAuroraLuaModule \
  -s ENVIRONMENT=web,worker,node \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=16777216 \
  -s MAXIMUM_MEMORY=134217728 \
  -s STACK_SIZE=1048576 \
  -s EXPORTED_RUNTIME_METHODS='["UTF8ToString","stringToUTF8","lengthBytesUTF8","HEAPU8","HEAPU32","HEAP32"]' \
  -s EXPORTED_FUNCTIONS='["_aurora_lua_create","_aurora_lua_close","_aurora_lua_force_gc","_aurora_lua_begin_handle_gc_window","_aurora_lua_finish_handle_gc_window","_aurora_lua_execute","_aurora_lua_load_module_source","_aurora_lua_push_caller_source","_aurora_lua_pcall","_aurora_lua_register_interface","_aurora_lua_push_method","_aurora_lua_register_global","_aurora_lua_register_table_method","_aurora_lua_push_object","_aurora_lua_reference","_aurora_lua_push_reference","_aurora_lua_unref","_aurora_lua_registry_index","_aurora_lua_instruction_limit","_aurora_lua_memory_remaining","_aurora_lua_resume","_aurora_lua_close_thread","_aurora_lua_tostring","_lua_gettop","_lua_settop","_lua_type","_lua_isinteger","_lua_toboolean","_lua_tointegerx","_lua_tonumberx","_lua_tolstring","_luaL_tolstring","_lua_rawlen","_lua_touserdata","_lua_tothread","_lua_topointer","_lua_getglobal","_lua_setglobal","_lua_pushnil","_lua_pushboolean","_lua_pushinteger","_lua_pushnumber","_lua_pushlstring","_lua_pushstring","_lua_pushvalue","_lua_createtable","_lua_rawset","_lua_rawseti","_lua_rawgeti","_lua_getfield","_lua_setfield","_lua_rawget","_lua_newthread","_lua_xmove","_malloc","_free"]'

cp "$SCRIPT_DIR/lua-license.txt" "$RUNTIME_OUT_DIR/LUA-LICENSE.txt"
chmod 644 "$RUNTIME_OUT_DIR/aurora-lua.js" "$RUNTIME_OUT_DIR/aurora-lua.wasm" "$RUNTIME_OUT_DIR/LUA-LICENSE.txt"
