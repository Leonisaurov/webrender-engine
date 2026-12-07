#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
LUA_VERSION="5.4.9"
LUA_URL="https://www.lua.org/ftp/lua-${LUA_VERSION}.tar.gz"
LUA_SHA256="2335b6c582a52654f94612bf10d2f4672805d05329aa6568b1d8cd9e5c6fb8e6"

CC="${CC:-cc}"
NODE="${NODE:-node}"
TEMP_DIR=""
OUT_DIR="${OUT_DIR:-}"

cleanup() {
  if [[ -n "$TEMP_DIR" ]]; then
    rm -rf -- "$TEMP_DIR"
  fi
}
trap cleanup EXIT

fail() {
  printf 'build-lua-native-harness: %s\n' "$*" >&2
  exit 1
}

if ! command -v "$CC" >/dev/null 2>&1; then
  fail "C compiler '$CC' not found."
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

if ! grep -Eq '^#define[[:space:]]+LUA_VERSION_RELEASE[[:space:]]+"9"' "$LUA_SRC/lua.h" ||
   ! grep -Eq '^#define[[:space:]]+LUA_VERSION_NUM[[:space:]]+504' "$LUA_SRC/lua.h"; then
  fail "expected Lua ${LUA_VERSION} source at '$LUA_SRC'"
fi

if [[ -z "$OUT_DIR" ]]; then
  if [[ -z "$TEMP_DIR" ]]; then
    TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurora-lua-native-${LUA_VERSION}.XXXXXX")"
  fi
  OUT_DIR="$TEMP_DIR/build"
fi
mkdir -p "$OUT_DIR"

mapfile -t LUA_C_SOURCES < <(
  find "$LUA_SRC" -maxdepth 1 -type f -name '*.c' \
    ! -name 'lua.c' ! -name 'luac.c' ! -name 'ltests.c' ! -name 'onelua.c' \
    -print | LC_ALL=C sort
)
if [[ ${#LUA_C_SOURCES[@]} -eq 0 ]]; then
  fail "no Lua C sources found in '$LUA_SRC'"
fi

if [[ -z "$TEMP_DIR" ]]; then
  TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurora-lua-native-${LUA_VERSION}-patched.XXXXXX")"
fi
PATCHED_LSTRLIB="$TEMP_DIR/lstrlib.c"
if ! command -v "$NODE" >/dev/null 2>&1; then
  fail "Node '$NODE' is required to patch the pinned Lua string library."
fi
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

printf 'Building native official Lua %s ABI harness from %s\n' "$LUA_VERSION" "$LUA_SRC"
"$CC" \
  -std=c99 \
  -O2 \
  -DLUA_COMPAT_5_3 \
  -I"$REPO_ROOT/src/engine/lua/wasm" \
  -I"$LUA_SRC" \
  "$SCRIPT_DIR/lua-native-harness.c" \
  "${LUA_C_SOURCES[@]}" \
  -lm \
  -o "$OUT_DIR/lua-native-harness"

"$OUT_DIR/lua-native-harness"
