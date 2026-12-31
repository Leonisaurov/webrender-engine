#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source_dir="${QUICKJS_NG_SOURCE_DIR:?set pinned QuickJS-NG checkout}"
test "$(git -C "$source_dir" rev-parse HEAD)" = 6ec23107805f2bec02cd06d70eceee037c6095b9
out="${AURORA_LINUX_OUT:-$PWD/artifacts/aurora-linux}"
mkdir -p "$out"
node scripts/build-android-engine.mjs "$out/aurora-engine.js"
cmake -S linux/native -B "$out/build" -DCMAKE_BUILD_TYPE=Release -DQUICKJS_NG_SOURCE_DIR="$source_dir"
cmake --build "$out/build" --target aurora-linux aurora-browser --parallel 2
cp "$out/build/aurora-linux" "$out/aurora-linux"
cp "$out/build/aurora-browser" "$out/aurora-browser"
cd "$out"
sha256sum aurora-linux aurora-browser aurora-engine.js > SHA256SUMS
