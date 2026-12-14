#!/usr/bin/env bash
set -euo pipefail
node --input-type=module -e 'import {build} from "esbuild";await build({entryPoints:["tests/graphics-compositor-browser-entry.ts"],bundle:true,format:"esm",outfile:"dist/target/graphics-compositor-lab.js"})'
node scripts/serve.mjs --port 3000 --dir dist > artifacts/graphics-e1/server.log 2>&1 &
a=$!
node "$GRAPHICS_BASE_DIR/scripts/serve.mjs" --port 3001 --dir "$GRAPHICS_BASE_DIR/dist" > artifacts/graphics-baseline/server.log 2>&1 &
b=$!
trap 'kill "$a" "$b" 2>/dev/null || true' EXIT
for port in 3000 3001; do
  for i in {1..20}; do curl -fsS "http://127.0.0.1:$port/target/graphics-boot.html" >/dev/null && break; sleep 1; done
  curl -fsS "http://127.0.0.1:$port/target/graphics-boot.html" >/dev/null
done
status=0
BASE_URL=http://127.0.0.1:3001 GRAPHICS_BASELINE=1 GRAPHICS_OUT=artifacts/graphics-baseline timeout -k 5s 100s node tests/graphics-canvas2d.mjs 2>&1 | tee artifacts/graphics-baseline/test.log || status=1
GRAPHICS_OUT=artifacts/graphics-e1 timeout -k 5s 100s node tests/graphics-canvas2d.mjs 2>&1 | tee artifacts/graphics-e1/test.log || status=1
GRAPHICS_OUT=artifacts/graphics-e1 timeout -k 5s 100s node tests/graphics-canvas2d-advanced.mjs 2>&1 | tee artifacts/graphics-e1/advanced-test.log || status=1
GRAPHICS_OUT=artifacts/graphics-e1 timeout -k 5s 100s node tests/graphics-webgl.mjs 2>&1 | tee artifacts/graphics-e1/gl-test.log || status=1
GRAPHICS_OUT=artifacts/graphics-e1 timeout -k 5s 120s node tests/graphics-damage.mjs 2>&1 | tee artifacts/graphics-e1/damage-test.log || status=1
GRAPHICS_OUT=artifacts/graphics-e1 timeout -k 5s 60s node tests/graphics-compositor-browser.mjs 2>&1 | tee artifacts/graphics-e1/compositor-test.log || status=1
GRAPHICS_OUT=artifacts/graphics-e1 timeout -k 5s 120s node tests/graphics-webgpu.mjs 2>&1 | tee artifacts/graphics-e1/gpu-test.log || status=1
GRAPHICS_OUT=artifacts/graphics-e1 timeout -k 5s 150s node tests/graphics-stress.mjs 2>&1 | tee artifacts/graphics-e1/stress-test.log || status=1
exit "$status"
