#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
test -s "$out/aurora-browser-smoke.apk"
test -s "$out/aurora-runtime-smoke-test.apk"
timeout 60s adb install -r "$out/aurora-browser-smoke.apk"
timeout 60s adb install -r "$out/aurora-runtime-smoke-test.apk"
trap 'timeout 20s adb logcat -d -t 5000 > "$out/paint-transaction-logcat.txt" 2>&1 || true' EXIT
timeout --foreground 480s adb shell am instrument -w -r -e suite paint-transaction com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation 2>&1 | tee "$out/paint-transaction.log"
if [[ "${1:-candidate}" == baseline ]]; then
  grep -Fq 'PAINT_TRANSACTION_EXPECTED_REFUSAL 0' "$out/paint-transaction-logcat.txt" "$out/paint-transaction.log" 2>/dev/null || {
    timeout 20s adb logcat -d -t 5000 > "$out/paint-transaction-logcat.txt"
    grep -Fq 'PAINT_TRANSACTION_EXPECTED_REFUSAL 0' "$out/paint-transaction-logcat.txt"
  }
  grep -Eq 'INSTRUMENTATION_RESULT: failure=.*(save stack|save/restore)' "$out/paint-transaction.log"
  grep -Fxq 'INSTRUMENTATION_CODE: 0' "$out/paint-transaction.log"
else
  grep -Fq 'AURORA_NATIVE_PAINT_TRANSACTION_OK refusals=3 resizes=180 balanced=true reload=true' "$out/paint-transaction.log"
  grep -Fxq 'INSTRUMENTATION_CODE: -1' "$out/paint-transaction.log"
fi
