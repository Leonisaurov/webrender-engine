#!/usr/bin/env bash
set -Eeuo pipefail
repo_root="$(cd "$(dirname "$0")/../../.." && pwd)"
out="${1:-$repo_root/artifacts/js-fidelity/js1d/portable-abi}"
qjs_dir="${QJS_SOURCE_DIR:?set QJS_SOURCE_DIR to the pinned bellard/quickjs checkout}"
qjs_ng_dir="${QJS_NG_SOURCE_DIR:?set QJS_NG_SOURCE_DIR to the pinned quickjs-ng checkout}"
mkdir -p "$out"
test "$(git -C "$qjs_dir" rev-parse HEAD)" = f1139494d18a2053630c5ed3384a42bb70db3c53
test "$(git -C "$qjs_ng_dir" rev-parse HEAD)" = 6ec23107805f2bec02cd06d70eceee037c6095b9
make -C "$qjs_dir" -j2 libquickjs.a
cc -std=c11 -D_GNU_SOURCE -I"$qjs_dir" "$repo_root/experiments/js1d/portable-quickjs-abi/abi-poc.c" \
  "$qjs_dir/libquickjs.a" -lm -ldl -lpthread -o "$out/quickjs-native"
"$out/quickjs-native" | tee "$out/quickjs-native.log"

mkdir -p "$out/qjs-ng-obj"
for source in dtoa.c libregexp.c libunicode.c quickjs.c; do
  cc -O2 -D_GNU_SOURCE -I"$qjs_ng_dir" -c "$qjs_ng_dir/$source" -o "$out/qjs-ng-obj/${source%.c}.o"
done
ar rcs "$out/qjs-ng-obj/libqjs.a" "$out"/qjs-ng-obj/*.o
cc -std=c11 -D_GNU_SOURCE -DQJS_NG -I"$qjs_ng_dir" "$repo_root/experiments/js1d/portable-quickjs-abi/abi-poc.c" \
  "$out/qjs-ng-obj/libqjs.a" -lm -ldl -lpthread -o "$out/quickjs-ng-native"
"$out/quickjs-ng-native" | tee "$out/quickjs-ng-native.log"

if command -v emcc >/dev/null 2>&1; then
  for variant in quickjs quickjs-ng; do
    if [[ "$variant" == quickjs ]]; then src="$qjs_dir"; define=; extra=(cutils.c); else src="$qjs_ng_dir"; define=-DQJS_NG; extra=(); fi
    emcc -O2 -std=c11 -D_GNU_SOURCE -DCONFIG_VERSION=\"2025-09-13\" -DJS1D_WASM_BUILD $define -I"$src" \
      "$repo_root/experiments/js1d/portable-quickjs-abi/abi-poc.c" \
      "$src/quickjs.c" "$src/dtoa.c" "$src/libregexp.c" "$src/libunicode.c" "${extra[@]/#/$src/}" \
      -lm -sENVIRONMENT=node -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH=1 \
      -o "$out/${variant}-wasm.cjs"
    node "$out/${variant}-wasm.cjs" | tee "$out/${variant}-wasm.log"
  done
else
  echo 'WASM compile skipped: emcc is not installed' | tee "$out/wasm-not-tested.txt"
fi
find "$out" -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > "$out/SHA256SUMS"
sha256sum "$repo_root/experiments/js1d/portable-quickjs-abi/abi-poc.c" >> "$out/SHA256SUMS"
