#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
python3 scripts/android-fixture-server.py --port 4174 --directory android/browser/assets/fixtures > "$out/pointer-trace-fixture.log" 2>&1 &
server=$!
trap 'rc=$?; timeout 20s adb logcat -d -s AuroraTouchTrace:I AuroraSmoke:I "*:S" > "$out/pointer-trace-logcat.txt" 2>&1 || true; kill "$server" 2>/dev/null || true; exit "$rc"' EXIT
for i in $(seq 1 40); do if curl --fail --silent http://127.0.0.1:4174/multi-touch.html | grep -q AURORA_MULTI_TOUCH_READY; then break; fi; sleep 1; done
curl --fail --silent http://127.0.0.1:4174/multi-touch.html | grep -q AURORA_MULTI_TOUCH_READY
adb reverse tcp:4174 tcp:4174
adb install -r "$out/aurora-browser-smoke.apk"
adb install -r "$out/aurora-runtime-smoke-test.apk"
adb shell wm size 320x640
adb shell wm density 160
timeout --foreground 150s adb shell am instrument -w -r -e suite multi-touch-trace com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation 2>&1 | tee "$out/pointer-trace-instrumentation.log"
grep -Fq 'AURORA_MULTI_TOUCH_DIAGNOSTIC 5/5' "$out/pointer-trace-instrumentation.log"
