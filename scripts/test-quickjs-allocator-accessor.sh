#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
qjs="$(realpath "$1")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cc -std=gnu11 -D_GNU_SOURCE -O1 -I"$qjs" "$qjs/quickjs.c" "$qjs/libregexp.c" "$qjs/libunicode.c" "$qjs/dtoa.c" \
 "$root/scripts/test-quickjs-allocator-accessor.c" -lm -lpthread -ldl -o "$work/allocator"
"$work/allocator"
