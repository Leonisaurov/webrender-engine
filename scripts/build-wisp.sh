#!/usr/bin/env bash
set -euo pipefail
# Optional host-only WISP module; ordinary builds do not require Go.
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="${1:-$root/dist/assets}"
mkdir -p "$dest"
dest="$(cd "$dest" && pwd)"
src="${AURORA_WISP_SOURCE:-$root/transport/wisp}"
# Explicit WISP-only maintained toolchain. Prevent an implicit toolchain download
# or building the module and copying a loader from different installations.
export GOTOOLCHAIN=local
if [[ "$(go env GOVERSION)" != go1.27.5 ]]; then
  echo "Aurora WISP requires Go 1.27.5 (found $(go env GOVERSION))" >&2; exit 1
fi
wisp_goroot="$(go env GOROOT)"
(
 cd "$src"
 GOOS=js GOARCH=wasm CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o "$dest/wisp.wasm" .
)
cp "$wisp_goroot/lib/wasm/wasm_exec.js" "$dest/wisp-wasm-exec.js"
echo '0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14  wisp-wasm-exec.js' | (cd "$dest" && sha256sum -c -)
cp "$root/src/ui/wisp-worker.js" "$dest/wisp-worker.js"
mkdir -p "$dest/wisp-licenses"
cp "$root/transport/wisp/LICENSE-apkc.txt" "$dest/wisp-licenses/LICENSE-apkc.txt"
cp "$root/transport/wisp/LICENSE-MPL-2.0.txt" "$dest/wisp-licenses/LICENSE-MPL-2.0.txt"
cp "$root/transport/wisp/NOTICE.md" "$dest/wisp-licenses/NOTICE.md"
cp "$wisp_goroot/LICENSE" "$dest/wisp-licenses/LICENSE-go.txt"
rm -f "$dest/wisp-licenses/TEST-FIXTURE.txt"
if [[ -n "${AURORA_WISP_SOURCE:-}" ]]; then
  printf '%s\n' 'Fixture trust roots only — not a production distribution.' > "$dest/wisp-licenses/TEST-FIXTURE.txt"
else
  (cd "$root"; echo '69d60370b6d680784c6be5dfbf5065e794d9333042a8af5099712536938b350b  transport/wisp/ca-bundle.pem' | sha256sum -c -)
fi
sha256sum "$dest/wisp.wasm" "$dest/wisp-wasm-exec.js" "$dest/wisp-worker.js"
