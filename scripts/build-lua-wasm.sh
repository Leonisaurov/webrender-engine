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

printf 'Building official Lua %s from %s\n' "$LUA_VERSION" "$LUA_SRC"
"$EMCC" \
  -O2 \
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
