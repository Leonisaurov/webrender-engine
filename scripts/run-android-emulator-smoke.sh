#!/usr/bin/env bash
set -euo pipefail

output_dir="android/runtime/build/runtime-smoke"
mkdir -p "$output_dir"

python3 -m http.server 4174 --bind 0.0.0.0 \
  --directory android/browser/assets/fixtures \
  > "$output_dir/local-fixture-server.log" 2>&1 &
fixture_server_pid=$!
trap 'kill "$fixture_server_pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 40); do
  if curl --fail --silent http://127.0.0.1:4174/network.html >/dev/null; then break; fi
  sleep 1
done
curl --fail --silent http://127.0.0.1:4174/network.html >/dev/null

adb install -r "$output_dir/aurora-browser-smoke.apk"
adb install -r "$output_dir/aurora-runtime-smoke-test.apk"

adb shell am start -W -n dev.aurora.browser/.MainActivity \
  | tee "$output_dir/activity-start.log"
for attempt in $(seq 1 40); do
  adb shell uiautomator dump /sdcard/aurora-window.xml >/dev/null 2>&1 || true
  adb shell cat /sdcard/aurora-window.xml > "$output_dir/activity-window.xml" 2>/dev/null || true
  if grep -Fq "Aurora fixture verified" "$output_dir/activity-window.xml"; then
    break
  fi
  if grep -Fq "Aurora fixture load failed:" "$output_dir/activity-window.xml"; then
    cat "$output_dir/activity-window.xml"
    exit 1
  fi
  sleep 2
done
grep -Fq "Aurora fixture verified" "$output_dir/activity-window.xml"

adb exec-out screencap -p > "$output_dir/aurora-welcome-emulator.png"

adb shell am instrument -w -r \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$output_dir/instrumentation.log"
grep -Fq "QUICKJS_INSTRUMENTATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_ACTIVITY_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
adb exec-out screencap -p > "$output_dir/aurora-http-page-emulator.png"
adb shell dumpsys meminfo dev.aurora.browser > "$output_dir/browser-meminfo.txt"
adb logcat -d -t 3000 > "$output_dir/logcat.txt"
grep -Fq "AURORA_ENGINE_RENDER_OK" "$output_dir/logcat.txt"
grep -Fq "SURFACE_FIXTURE_TEST Canvas fixture and path tests passed" "$output_dir/logcat.txt"
