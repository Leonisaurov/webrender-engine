#!/usr/bin/env bash
set -euo pipefail
# Optional host-only WISP module; ordinary builds do not require Go.
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="${1:-$root/dist/assets}"
mkdir -p "$dest"
dest="$(cd "$dest" && pwd)"
src="${AURORA_WISP_SOURCE:-$root/transport/wisp}"
(
 cd "$src"
 GOOS=js GOARCH=wasm CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o "$dest/wisp.wasm" .
)
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$dest/wisp-wasm-exec.js"
cp "$root/src/ui/wisp-worker.js" "$dest/wisp-worker.js"
sha256sum "$dest/wisp.wasm" "$dest/wisp-wasm-exec.js" "$dest/wisp-worker.js"
