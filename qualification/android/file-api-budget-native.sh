#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
mkdir -p "$out"
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
python3 scripts/android-fixture-server.py --port 4174 --directory android/browser/assets/fixtures > "$out/file-budget-http.log" 2>&1 &
server=$!
cleanup() {
  local rc=$?
  timeout 15s adb logcat -d -v threadtime > "$out/file-budget-logcat.txt" 2>&1 || true
  adb reverse --remove tcp:4174 >/dev/null 2>&1 || true
  kill "$server" 2>/dev/null || true
  exit "$rc"
}
trap cleanup EXIT
for _ in $(seq 1 40); do if curl -fsS http://127.0.0.1:4174/pixel.png >/dev/null; then break; fi; sleep 1; done
curl -fsS http://127.0.0.1:4174/pixel.png >/dev/null
timeout 30s adb reverse tcp:4174 tcp:4174
timeout 90s adb install -r "$out/aurora-browser-smoke.apk"
timeout 90s adb install -r "$out/aurora-runtime-smoke-test.apk"
adb shell pm list instrumentation | tee "$out/file-budget-instrumentation-components.txt"
grep -Eq '^instrumentation:com\.aurora\.runtime\.smoketest/(com\.aurora\.runtime\.smoketest)?\.QuickJsInstrumentation \(target=dev\.aurora\.browser\)$' "$out/file-budget-instrumentation-components.txt"
timeout --foreground 300s adb shell am instrument -w -r -e suite file-api-budget \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$out/file-budget-instrumentation.log"
grep -Fq 'INSTRUMENTATION_RESULT: result=AURORA_GUEST_TERMINATION_LIFECYCLE_OK small=3/3 aggregate=3/3' "$out/file-budget-instrumentation.log"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/file-budget-instrumentation.log"
